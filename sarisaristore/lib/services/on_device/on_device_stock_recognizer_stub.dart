import 'dart:typed_data';

import 'package:flutter/services.dart';

import '../../data/models/product_model.dart';
import '../stock_recognition_service.dart';

/// Web stand-in for the on-phone product model: browsers can't run
/// TensorFlow Lite, so no model counts as bundled and the cloud is used.
class OnDeviceStockRecognizer implements StockRecognizer {
  OnDeviceStockRecognizer();

  static Future<bool> isModelBundled({AssetBundle? bundle}) async => false;

  @override
  Future<StockRecognitionResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<ProductModel> catalog,
  }) {
    throw const StockRecognitionException(
      'The on-phone product model only runs in the phone app.',
    );
  }

  void close() {}
}

/// No on-phone model in the browser.
Future<OnDeviceStockRecognizer?> bundledOnDeviceRecognizer() async => null;

/// In the browser, recognition always goes through the cloud.
Future<StockRecognizer> resolveStockRecognizer() async => StockRecognitionService();
