import 'package:flutter/services.dart';

import 'detector_loader_stub.dart' if (dart.library.ffi) 'detector_loader_io.dart' as loader;
import '../device_platform.dart';
import 'yolo_decoder.dart';

/// The store's own trained product model (see sarisaristore/ml/README.md),
/// run on the phone. Free and offline, but it only knows the products it
/// was trained on. Not available in the web build.
abstract class ProductDetector {
  /// Class names, in the model's class order.
  List<String> get labels;

  Future<List<Detection>> detect(Uint8List imageBytes);
}

const String productModelAsset = 'assets/product_detector.tflite';
const String productLabelsAsset = 'assets/product_labels.txt';

/// True when a trained model and its labels are bundled with the app.
Future<bool> isProductModelBundled({AssetBundle? bundle}) async {
  try {
    final manifest = await AssetManifest.loadFromAssetBundle(bundle ?? rootBundle);
    final assets = manifest.listAssets();
    return assets.contains(productModelAsset) && assets.contains(productLabelsAsset);
  } catch (_) {
    return false;
  }
}

ProductDetector? _shared;
bool _checked = false;

/// The bundled model, or null when none is bundled or this platform cannot
/// run it (web). Loaded once and kept.
Future<ProductDetector?> bundledProductDetector() async {
  if (_shared != null || _checked) return _shared;
  _checked = true;
  // The Windows app has no TensorFlow Lite library: the server recognizes.
  if (!loader.canRunModel || !canRunOnDeviceModel || !await isProductModelBundled()) return null;
  final labels = parseLabels(await rootBundle.loadString(productLabelsAsset));
  if (labels.isEmpty) return null;
  return _shared = loader.createDetector(labels);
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
