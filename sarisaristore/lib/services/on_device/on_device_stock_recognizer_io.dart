import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:tflite_flutter/tflite_flutter.dart';

import '../../core/device_platform.dart';
import '../../data/models/product_model.dart';
import '../stock_recognition_service.dart';
import 'detection_counter.dart';
import 'image_preprocessor.dart';
import 'yolo_decoder.dart';

/// Recognizes restock products with a YOLO model that runs on the phone.
/// Free and offline. The model and its labels are bundled as assets; see
/// sarisaristore/ml/README.md for how to train them.
class OnDeviceStockRecognizer implements StockRecognizer {
  static const String modelAsset = 'assets/product_detector.tflite';
  static const String labelsAsset = 'assets/product_labels.txt';

  final YoloDecoderOptions options;
  Interpreter? _interpreter;
  List<String>? _labels;

  OnDeviceStockRecognizer({this.options = const YoloDecoderOptions()});

  /// True when a trained model and its labels are bundled with the app.
  /// Always false in the Windows app, which has no TensorFlow Lite library,
  /// so it uses the server's recognition instead.
  static Future<bool> isModelBundled({AssetBundle? bundle}) async {
    if (!canRunOnDeviceModel) return false;
    try {
      final manifest = await AssetManifest.loadFromAssetBundle(bundle ?? rootBundle);
      final assets = manifest.listAssets();
      return assets.contains(modelAsset) && assets.contains(labelsAsset);
    } catch (_) {
      return false;
    }
  }

  Future<void> _load() async {
    _labels ??= parseLabels(await rootBundle.loadString(labelsAsset));
    if (_labels!.isEmpty) {
      throw const StockRecognitionException(
        'The product model has no labels. Re-export it with its product_labels.txt.',
      );
    }
    if (_interpreter == null) {
      final interpreterOptions = InterpreterOptions()..threads = 4;
      final interpreter = await Interpreter.fromAsset(modelAsset, options: interpreterOptions);
      interpreter.allocateTensors();
      _interpreter = interpreter;
    }
  }

  @override
  Future<StockRecognitionResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<ProductModel> catalog,
  }) async {
    try {
      await _load();
    } on StockRecognitionException {
      rethrow;
    } catch (e) {
      throw StockRecognitionException('The product model could not be loaded: $e');
    }

    final interpreter = _interpreter!;
    final labels = _labels!;
    final input = interpreter.getInputTensor(0);
    final layout = inputLayoutFor(input.shape);

    final LetterboxedImage boxed;
    try {
      boxed = await compute(letterboxImage, LetterboxRequest(imageBytes, layout.size));
    } on FormatException catch (e) {
      throw StockRecognitionException(e.message);
    }

    input.data = encodeInput(boxed, input.type, input.params, channelsFirst: layout.channelsFirst);
    interpreter.invoke();

    final output = interpreter.getOutputTensor(0);
    final detections = decodeYoloOutput(
      decodeOutput(output.data, output.type, output.params),
      output.shape,
      numClasses: labels.length,
      inputSize: layout.size,
      options: options,
    );
    return countDetections(detections, labels, catalog);
  }

  void close() {
    _interpreter?.close();
    _interpreter = null;
  }
}

/// One label per line, in the model's class order. Blank lines and lines
/// starting with # are ignored; an optional "0: " or "0 " index prefix is
/// stripped so Ultralytics-style lists work too.
List<String> parseLabels(String text) => text
    .split(RegExp(r'\r?\n'))
    .map((line) => line.trim())
    .where((line) => line.isNotEmpty && !line.startsWith('#'))
    .map((line) => line.replaceFirst(RegExp(r'^\d+\s*[:\s]\s*'), '').trim())
    .toList();

class InputLayout {
  final int size;
  final bool channelsFirst;
  const InputLayout(this.size, {required this.channelsFirst});
}

/// Accepts `[1, size, size, 3]` (NHWC) and `[1, 3, size, size]` (NCHW).
InputLayout inputLayoutFor(List<int> shape) {
  if (shape.length == 4 && shape[0] == 1) {
    if (shape[3] == 3 && shape[1] == shape[2]) {
      return InputLayout(shape[1], channelsFirst: false);
    }
    if (shape[1] == 3 && shape[2] == shape[3]) {
      return InputLayout(shape[2], channelsFirst: true);
    }
  }
  throw StockRecognitionException(
    'Unsupported model input shape $shape; export the model with a square image size (e.g. imgsz=640).',
  );
}

Uint8List encodeInput(
  LetterboxedImage boxed,
  TensorType type,
  QuantizationParams params, {
  bool channelsFirst = false,
}) {
  if (type == TensorType.float32) {
    return boxed.toFloat32(channelsFirst: channelsFirst).buffer.asUint8List();
  }
  final bytes = channelsFirst ? boxed.toPlanar() : boxed.rgb;
  if (type == TensorType.uint8) {
    return bytes;
  }
  if (type == TensorType.int8) {
    final scale = params.scale == 0 ? 1 / 255 : params.scale;
    final out = Int8List(bytes.length);
    for (var i = 0; i < bytes.length; i++) {
      out[i] = ((bytes[i] / 255.0) / scale + params.zeroPoint).round().clamp(-128, 127);
    }
    return out.buffer.asUint8List();
  }
  throw StockRecognitionException('Unsupported model input type $type; export a float32 or int8 model.');
}

Float32List decodeOutput(Uint8List bytes, TensorType type, QuantizationParams params) {
  final copy = Uint8List.fromList(bytes);
  if (type == TensorType.float32) return Float32List.view(copy.buffer);
  if (type == TensorType.int8) {
    return dequantize(Int8List.view(copy.buffer), params.scale, params.zeroPoint);
  }
  if (type == TensorType.uint8) {
    return dequantize(copy, params.scale, params.zeroPoint);
  }
  throw StockRecognitionException('Unsupported model output type $type.');
}

/// The on-phone model, or null when none is bundled.
Future<OnDeviceStockRecognizer?> bundledOnDeviceRecognizer() async {
  if (await OnDeviceStockRecognizer.isModelBundled()) {
    return _sharedOnDevice ??= OnDeviceStockRecognizer();
  }
  return null;
}

/// Uses the on-phone model when one is bundled, with cloud recognition for
/// photos where it finds none of its products; otherwise only the cloud.
Future<StockRecognizer> resolveStockRecognizer() async {
  final model = await bundledOnDeviceRecognizer();
  if (model != null) {
    return ModelThenCloudRecognizer(model: model, cloud: StockRecognitionService());
  }
  return StockRecognitionService();
}

OnDeviceStockRecognizer? _sharedOnDevice;
