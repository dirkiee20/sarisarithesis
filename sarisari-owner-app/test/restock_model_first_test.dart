import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/live_service.dart';
import 'package:sarisari_owner/core/on_device/product_detector.dart';
import 'package:sarisari_owner/core/on_device/restock_from_detections.dart';
import 'package:sarisari_owner/core/on_device/yolo_decoder.dart';
import 'package:sarisari_owner/core/restock_recognition_service.dart';

Detection box(int cls, [double score = 0.8]) =>
    Detection(classIndex: cls, score: score, x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.3);

class FakeDetector implements ProductDetector {
  FakeDetector(this.labels, this.found);
  @override
  final List<String> labels;
  final List<Detection> found;
  @override
  Future<List<Detection>> detect(Uint8List imageBytes) async => found;
}

/// Never reaches the server; [cloud] decides what the server would answer,
/// and no [cloud] means the phone is offline.
class TestRestockService extends RestockRecognitionService {
  TestRestockService({ProductDetector? model, this.cloud}) : super(detector: () async => model);
  final RestockResult Function()? cloud;
  int cloudCalls = 0;

  @override
  Future<RestockResult> cloudRecognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<LiveStockItem> catalog,
  }) async {
    cloudCalls++;
    if (cloud == null) throw const RestockRecognitionException('Could not read the photo right now. Please try again.');
    return cloud!();
  }
}

const labels = [
  'Coca-Cola Mismo 290ml',
  "Nature's Spring Water 500ml",
  'Wilkins Distilled Water',
];

final catalog = [
  LiveStockItem({'id': 'p1', 'name': 'Coca-Cola Mismo 290ml', 'stock': 4}),
  LiveStockItem({'id': 'p2', 'name': "Nature's Spring Water 500ml", 'stock': 10}),
];

Future<RestockResult> run(TestRestockService service) =>
    service.recognize(imageBytes: Uint8List(4), mediaType: 'image/jpeg', catalog: catalog);

void main() {
  test('counts the trained products on the phone and never asks the server', () async {
    final service = TestRestockService(
      model: FakeDetector(labels, [box(0), box(0), box(0), box(1)]),
      cloud: () => const RestockResult(items: [], unmatched: []),
    );
    final result = await run(service);
    expect({for (final i in result.items) i.productName: i.quantity},
        {'Coca-Cola Mismo 290ml': 3, "Nature's Spring Water 500ml": 1});
    expect(result.items.first.productId, 'p1');
    expect(service.cloudCalls, 0);
  });

  test('a brand the model knows but the store does not sell is listed, not added', () async {
    final service = TestRestockService(model: FakeDetector(labels, [box(2), box(2)]));
    final result = await run(service);
    expect(result.items, isEmpty);
    expect(result.unmatched.single.label, 'Wilkins Distilled Water');
    expect(result.unmatched.single.quantity, 2);
    expect(service.cloudCalls, 0);
  });

  test('online, a product the model was not trained on goes to the server', () async {
    final service = TestRestockService(
      model: FakeDetector(labels, const []),
      cloud: () => const RestockResult(
        items: [RestockItem(productId: 'p9', productName: 'Lucky Me Pancit Canton', quantity: 5)],
        unmatched: [],
      ),
    );
    final result = await run(service);
    expect(result.items.single.productName, 'Lucky Me Pancit Canton');
    expect(service.cloudCalls, 1);
  });

  test('offline, a product the model was not trained on adds nothing', () async {
    final service = TestRestockService(model: FakeDetector(labels, const []));
    final result = await run(service);
    expect(result.items, isEmpty);
    expect(result.unmatched, isEmpty);
    expect(result.photoIssue, contains('trained on'));
    expect(service.cloudCalls, 1);
  });

  test('without a model on the phone the server is used', () async {
    final service = TestRestockService(
      cloud: () => const RestockResult(
        items: [RestockItem(productId: 'p1', productName: 'Coca-Cola Mismo 290ml', quantity: 2)],
        unmatched: [],
      ),
    );
    final result = await run(service);
    expect(result.items.single.quantity, 2);
    expect(service.cloudCalls, 1);
  });

  test('hard-to-see units are flagged for checking', () {
    final result = restockFromDetections([box(0, 0.3), box(0, 0.4)], labels, catalog);
    expect(result.items.single.confidence, 'low');
    expect(result.items.single.note, contains('check the count'));
  });
}
