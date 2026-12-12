import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:tflite_flutter/tflite_flutter.dart';

import 'image_preprocessor.dart';
import 'product_detector.dart';
import 'yolo_decoder.dart';

const bool canRunModel = true;

ProductDetector? createDetector(List<String> labels) => TfliteProductDetector(labels);

/// Runs the bundled YOLO .tflite export with TensorFlow Lite.
class TfliteProductDetector implements ProductDetector {
  TfliteProductDetector(this.labels, {this.options = const YoloDecoderOptions()});

  @override
  final List<String> labels;
  final YoloDecoderOptions options;
  Interpreter? _interpreter;

  Future<Interpreter> _load() async {
    if (_interpreter != null) return _interpreter!;
    final interpreter = await Interpreter.fromAsset(
      productModelAsset,
      options: InterpreterOptions()..threads = 4,
    );
    interpreter.allocateTensors();
    return _interpreter = interpreter;
  }

  @override
  Future<List<Detection>> detect(Uint8List imageBytes) async {
    final interpreter = await _load();
    final input = interpreter.getInputTensor(0);
    final layout = inputLayoutFor(input.shape);
    final boxed = await compute(letterboxImage, LetterboxRequest(imageBytes, layout.size));
    input.data = encodeInput(boxed, input.type, input.params, channelsFirst: layout.channelsFirst);
    interpreter.invoke();
    final output = interpreter.getOutputTensor(0);
    return decodeYoloOutput(
      decodeOutput(output.data, output.type, output.params),
      output.shape,
      numClasses: labels.length,
      inputSize: layout.size,
      options: options,
    );
  }
}

class InputLayout {
  final int size;
  final bool channelsFirst;
  const InputLayout(this.size, {required this.channelsFirst});
}

/// Accepts `[1, size, size, 3]` (NHWC) and `[1, 3, size, size]` (NCHW).
InputLayout inputLayoutFor(List<int> shape) {
  if (shape.length == 4 && shape[0] == 1) {
    if (shape[3] == 3 && shape[1] == shape[2]) return InputLayout(shape[1], channelsFirst: false);
    if (shape[1] == 3 && shape[2] == shape[3]) return InputLayout(shape[2], channelsFirst: true);
  }
  throw FormatException(
      'Unsupported model input shape $shape; export the model with a square image size (e.g. imgsz=640).');
}

Uint8List encodeInput(LetterboxedImage boxed, TensorType type, QuantizationParams params,
    {bool channelsFirst = false}) {
  if (type == TensorType.float32) {
    return boxed.toFloat32(channelsFirst: channelsFirst).buffer.asUint8List();
  }
  final bytes = channelsFirst ? boxed.toPlanar() : boxed.rgb;
  if (type == TensorType.uint8) return bytes;
  if (type == TensorType.int8) {
    final scale = params.scale == 0 ? 1 / 255 : params.scale;
    final out = Int8List(bytes.length);
    for (var i = 0; i < bytes.length; i++) {
      out[i] = ((bytes[i] / 255.0) / scale + params.zeroPoint).round().clamp(-128, 127);
    }
    return out.buffer.asUint8List();
  }
  throw FormatException('Unsupported model input type $type; export a float32 or int8 model.');
}

Float32List decodeOutput(Uint8List bytes, TensorType type, QuantizationParams params) {
  final copy = Uint8List.fromList(bytes);
  if (type == TensorType.float32) return Float32List.view(copy.buffer);
  if (type == TensorType.int8) return dequantize(Int8List.view(copy.buffer), params.scale, params.zeroPoint);
  if (type == TensorType.uint8) return dequantize(copy, params.scale, params.zeroPoint);
  throw FormatException('Unsupported model output type $type.');
}
