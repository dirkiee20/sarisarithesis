import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/data/models/product_model.dart';
import 'package:sarisari_pro/services/product_scan_service.dart';
import 'package:sarisari_pro/services/stock_recognition_service.dart';

final _bytes = Uint8List.fromList([1, 2, 3]);
final _catalog = [
  ProductModel(id: 1, name: "Nature's Spring Water 500ml", category: 'Beverages', costPrice: 10, sellingPrice: 15, stock: 4),
];

StockRecognitionResult _result({List<RecognizedStockItem> items = const [], bool onDevice = false}) =>
    StockRecognitionResult(
      items: items,
      unmatched: const [],
      photoIssue: items.isEmpty ? 'None of the products your model was trained on were found in this photo.' : null,
      scansUsed: 0,
      scanLimit: null,
      onDevice: onDevice,
    );

const _natures = RecognizedStockItem(
  productId: 1, productName: "Nature's Spring Water 500ml", label: "Nature's Spring Water 500ml",
  quantity: 2, confidence: 'high',
);
const _wilkins = RecognizedStockItem(
  productId: 9, productName: 'Wilkins Distilled 500ml', label: 'Wilkins', quantity: 1, confidence: 'high',
);

class _Recognizer implements StockRecognizer {
  final StockRecognitionResult? result;
  final StockRecognitionException? error;
  int calls = 0;

  _Recognizer({this.result, this.error});

  @override
  Future<StockRecognitionResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<ProductModel> catalog,
  }) async {
    calls++;
    if (error != null) throw error!;
    return result!;
  }
}

class _Scanner implements ProductScanner {
  final ProductScanResult? result;
  final StockRecognitionException? error;
  int calls = 0;

  _Scanner({this.result, this.error});

  @override
  Future<ProductScanResult> scan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    required List<ProductModel> catalog,
  }) async {
    calls++;
    if (error != null) throw error!;
    return result!;
  }
}

Future<StockRecognitionResult> _recognize(StockRecognizer r) =>
    r.recognize(imageBytes: _bytes, mediaType: 'image/jpeg', catalog: _catalog);

Future<ProductScanResult> _scan(ProductScanner s) =>
    s.scan(imageBytes: _bytes, mediaType: 'image/jpeg', categories: const ['Beverages'], catalog: _catalog);

void main() {
  group('Photo restock: model first, then the cloud', () {
    test('a trained product is counted on the phone and the cloud is not asked', () async {
      final cloud = _Recognizer(result: _result(items: [_wilkins]));
      final result = await _recognize(ModelThenCloudRecognizer(
        model: _Recognizer(result: _result(items: [_natures], onDevice: true)),
        cloud: cloud,
      ));
      expect(result.onDevice, isTrue);
      expect(result.items.single.productName, "Nature's Spring Water 500ml");
      expect(cloud.calls, 0);
    });

    test('a bottle the model was not trained on goes to the cloud when it is reachable', () async {
      final cloud = _Recognizer(result: _result(items: [_wilkins]));
      final result = await _recognize(ModelThenCloudRecognizer(
        model: _Recognizer(result: _result(onDevice: true)),
        cloud: cloud,
      ));
      expect(cloud.calls, 1);
      expect(result.onDevice, isFalse);
      expect(result.items.single.label, 'Wilkins');
    });

    test('offline, a bottle the model was not trained on adds nothing', () async {
      final result = await _recognize(ModelThenCloudRecognizer(
        model: _Recognizer(result: _result(onDevice: true)),
        cloud: _Recognizer(error: const StockRecognitionException('No internet connection.')),
      ));
      expect(result.onDevice, isTrue);
      expect(result.items, isEmpty);
      expect(result.unmatched, isEmpty);
    });
  });

  group('Scan product: model first, then the cloud', () {
    const notFound = ProductScanResult(
      product: null,
      photoIssue: 'None of the products your model was trained on were found in this photo.',
      onDevice: true,
    );
    const cloudRead = ProductScanResult(product: ScannedProduct(name: 'Wilkins Distilled 500ml'));

    test('a trained product is read on the phone', () async {
      final cloud = _Scanner(result: cloudRead);
      final result = await _scan(ModelThenCloudProductScanner(
        model: _Scanner(result: const ProductScanResult(
          product: ScannedProduct(name: "Nature's Spring Water 500ml"),
          onDevice: true,
        )),
        cloud: cloud,
      ));
      expect(result.product?.name, "Nature's Spring Water 500ml");
      expect(cloud.calls, 0);
    });

    test('an untrained product is read by the cloud when it is reachable', () async {
      final result = await _scan(ModelThenCloudProductScanner(model: _Scanner(result: notFound), cloud: _Scanner(result: cloudRead)));
      expect(result.product?.name, 'Wilkins Distilled 500ml');
      expect(result.onDevice, isFalse);
    });

    test('offline, an untrained product is not filled in', () async {
      final result = await _scan(ModelThenCloudProductScanner(
        model: _Scanner(result: notFound),
        cloud: _Scanner(error: const StockRecognitionException('No internet connection.')),
      ));
      expect(result.product, isNull);
      expect(result.photoIssue, contains('None of the products your model was trained on'));
    });
  });
}
