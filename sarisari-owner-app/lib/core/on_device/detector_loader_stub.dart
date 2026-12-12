import 'product_detector.dart';

/// The web build cannot run TensorFlow Lite; Scan product uses the cloud.
const bool canRunModel = false;

ProductDetector? createDetector(List<String> labels) => null;
