import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:sarisari_pro/data/models/product_model.dart';
import 'package:sarisari_pro/services/on_device/detection_counter.dart';
import 'package:sarisari_pro/services/on_device/image_preprocessor.dart';
import 'package:sarisari_pro/services/on_device/on_device_stock_recognizer.dart';
import 'package:sarisari_pro/services/on_device/yolo_decoder.dart';

/// Builds a channels-first YOLO output `[1, 4 + classes, anchors]` from a list
/// of (cx, cy, w, h, classIndex, score) boxes, in pixels of [size].
Float32List channelsFirst(List<List<num>> boxes, {required int classes, int anchors = 50}) {
  final channels = 4 + classes;
  final data = Float32List(channels * anchors);
  for (var a = 0; a < boxes.length; a++) {
    final b = boxes[a];
    data[0 * anchors + a] = b[0].toDouble();
    data[1 * anchors + a] = b[1].toDouble();
    data[2 * anchors + a] = b[2].toDouble();
    data[3 * anchors + a] = b[3].toDouble();
    data[(4 + b[4].toInt()) * anchors + a] = b[5].toDouble();
  }
  return data;
}

final products = [
  ProductModel(id: 1, name: 'Ligo Sardines 155g', category: 'Canned Goods', costPrice: 20, sellingPrice: 25, stock: 3, barcode: '4800024556120'),
  ProductModel(id: 2, name: 'Argentina Corned Beef 150g', category: 'Canned Goods', costPrice: 28, sellingPrice: 35, stock: 0),
  ProductModel(id: 3, name: 'Coca-Cola Mismo', category: 'Beverages', costPrice: 13, sellingPrice: 16, stock: 40),
  ProductModel(id: 4, name: 'Coca-Cola 1.5L', category: 'Beverages', costPrice: 60, sellingPrice: 75, stock: 6),
];

void main() {
  group('decodeYoloOutput', () {
    test('two separate sardine cans count as two, duplicates of one can as one', () {
      final data = channelsFirst([
        [100, 100, 80, 120, 0, 0.91], // can 1
        [104, 102, 78, 118, 0, 0.62], // same can, weaker duplicate box
        [300, 100, 80, 120, 0, 0.88], // can 2
        [500, 400, 60, 60, 1, 0.20], // below threshold
      ], classes: 2);

      final detections = decodeYoloOutput(data, [1, 6, 50], numClasses: 2, inputSize: 640);

      expect(detections, hasLength(2));
      expect(detections.every((d) => d.classIndex == 0), isTrue);
      // Pixel coordinates are normalized to 0..1.
      expect(detections.first.x1, closeTo(60 / 640, 1e-6));
    });

    test('one can predicted as two look-alike products is counted once', () {
      final data = channelsFirst([
        [200, 200, 100, 100, 2, 0.80], // Coke Mismo
        [201, 200, 100, 100, 3, 0.55], // same bottle, also scored as Coke 1.5L
      ], classes: 4);

      final detections = decodeYoloOutput(data, [1, 8, 50], numClasses: 4, inputSize: 640);

      expect(detections, hasLength(1));
      expect(detections.single.classIndex, 2);
    });

    test('accepts already-normalized coordinates', () {
      final data = channelsFirst([
        [0.2, 0.2, 0.1, 0.1, 0, 0.9],
        [0.6, 0.6, 0.1, 0.1, 0, 0.9],
      ], classes: 1);

      final detections = decodeYoloOutput(data, [1, 5, 50], numClasses: 1, inputSize: 640);

      expect(detections, hasLength(2));
      expect(detections.first.x2, closeTo(0.25, 1e-6));
    });

    test('reads end-to-end (NMS-free) output: x1, y1, x2, y2, score, class', () {
      final data = Float32List(300 * 6);
      void put(int row, List<double> v) => data.setRange(row * 6, row * 6 + 6, v);
      put(0, [10, 10, 90, 130, 0.93, 1]);
      put(1, [110, 10, 190, 130, 0.87, 1]);
      put(2, [300, 300, 360, 380, 0.10, 0]); // below threshold

      final detections = decodeYoloOutput(data, [1, 300, 6], numClasses: 3, inputSize: 640);

      expect(detections.map((d) => d.classIndex), [1, 1]);
    });

    test('channels-last output [1, anchors, 4 + classes] is read correctly', () {
      const anchors = 20;
      final data = Float32List(anchors * 7); // 3 classes
      data.setRange(0, 7, [320, 320, 64, 64, 0.0, 0.0, 0.9]); // class 2
      data.setRange(7, 14, [100, 100, 32, 32, 0.8, 0.0, 0.0]); // class 0

      final detections = decodeYoloOutput(data, [1, anchors, 7], numClasses: 3, inputSize: 640);

      expect(detections.map((d) => d.classIndex).toList()..sort(), [0, 2]);
      expect(detections.firstWhere((d) => d.classIndex == 2).x1, closeTo(288 / 640, 1e-6));
    });

    test('a label file that does not match the model is reported clearly', () {
      expect(
        () => decodeYoloOutput(Float32List(7 * 10), [1, 7, 10], numClasses: 5, inputSize: 640),
        throwsA(isA<FormatException>().having((e) => e.message, 'message', contains('product_labels.txt'))),
      );
    });

    test('dequantizes int8 outputs', () {
      expect(dequantize([-128, 0, 127], 0.5, -128), [0.0, 64.0, 127.5]);
    });
  });

  group('letterbox', () {
    test('keeps aspect ratio and pads with gray like Ultralytics', () {
      // 200x100 red image -> 64x64 input: scaled to 64x32, padded 16 rows top and bottom.
      final source = img.Image(width: 200, height: 100);
      img.fill(source, color: img.ColorRgb8(255, 0, 0));

      final boxed = letterbox(source, 64);

      expect(boxed.rgb.length, 64 * 64 * 3);
      expect(boxed.scale, closeTo(0.32, 1e-9));
      expect(boxed.padTop, 16);
      expect(boxed.padLeft, 0);
      int pixel(int x, int y, int c) => boxed.rgb[(y * 64 + x) * 3 + c];
      expect([pixel(10, 5, 0), pixel(10, 5, 1), pixel(10, 5, 2)], [114, 114, 114]);
      expect([pixel(10, 30, 0), pixel(10, 30, 1), pixel(10, 30, 2)], [255, 0, 0]);
      expect(boxed.toFloat32()[((30 * 64) + 10) * 3], closeTo(1.0, 1e-6));
    });

    test('decodes real image bytes and applies EXIF rotation', () {
      final portrait = img.Image(width: 30, height: 60);
      img.fill(portrait, color: img.ColorRgb8(0, 0, 255));
      final jpg = img.encodeJpg(portrait);
      final boxed = letterboxImage(LetterboxRequest(Uint8List.fromList(jpg), 32));
      expect(boxed.originalWidth, 30);
      expect(boxed.originalHeight, 60);
      expect(boxed.padLeft, 8);
    });

    test('builds NHWC and NCHW model inputs from the same pixels', () {
      final source = img.Image(width: 2, height: 2);
      source.setPixelRgb(0, 0, 255, 0, 0);
      source.setPixelRgb(1, 0, 0, 255, 0);
      source.setPixelRgb(0, 1, 0, 0, 255);
      source.setPixelRgb(1, 1, 255, 255, 255);
      final boxed = letterbox(source, 2);

      // Interleaved RGB per pixel.
      expect(boxed.rgb, [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
      // Planar: all R, then all G, then all B.
      expect(boxed.toPlanar(), [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
      expect(boxed.toFloat32(channelsFirst: true)[1], 0.0);
      expect(boxed.toFloat32(channelsFirst: true)[4 + 1], 1.0);
    });

    test('recognizes both model input layouts', () {
      final nchw = inputLayoutFor([1, 3, 640, 640]);
      expect([nchw.size, nchw.channelsFirst], [640, true]);
      final nhwc = inputLayoutFor([1, 320, 320, 3]);
      expect([nhwc.size, nhwc.channelsFirst], [320, false]);
      expect(() => inputLayoutFor([1, 640, 480, 3]), throwsA(isA<Exception>()));
    });

    test('rejects files that are not images', () {
      expect(
        () => letterboxImage(LetterboxRequest(Uint8List.fromList([1, 2, 3]), 32)),
        throwsFormatException,
      );
    });
  });

  group('labels and product matching', () {
    test('parses plain and Ultralytics-style label lists', () {
      expect(
        parseLabels('# products\nLigo Sardines 155g\n\n1: Argentina Corned Beef 150g\r\n2 Coca-Cola Mismo\n'),
        ['Ligo Sardines 155g', 'Argentina Corned Beef 150g', 'Coca-Cola Mismo'],
      );
    });

    test('matches by barcode, by name ignoring punctuation, then by unique partial name', () {
      expect(matchLabelToProduct('4800024556120', products)?.id, 1);
      expect(matchLabelToProduct('argentina_corned_beef_150g', products)?.id, 2);
      expect(matchLabelToProduct('Ligo Sardines', products)?.id, 1);
      // "Coca-Cola" matches two products, so it is not guessed.
      expect(matchLabelToProduct('Coca-Cola', products), isNull);
      expect(matchLabelToProduct('Bear Brand 33g', products), isNull);
    });

    test('counts per product and lists unknown classes separately', () {
      const labels = ['Ligo Sardines 155g', 'Argentina Corned Beef 150g', 'Bear Brand 33g'];
      Detection d(int c, double s, double x) =>
          Detection(classIndex: c, score: s, x1: x, y1: 0, x2: x + 0.1, y2: 0.1);

      final result = countDetections([
        d(0, 0.92, 0.0), d(0, 0.88, 0.2), // 2 sardines
        d(1, 0.45, 0.4), // 1 corned beef, low confidence
        d(2, 0.8, 0.6), d(2, 0.8, 0.8), // 2 of a product not in the store
      ], labels, products);

      expect(result.onDevice, isTrue);
      expect(result.scanLimit, isNull);
      final sardines = result.items.firstWhere((i) => i.productId == 1);
      expect(sardines.quantity, 2);
      expect(sardines.confidence, 'high');
      final corned = result.items.firstWhere((i) => i.productId == 2);
      expect(corned.confidence, 'low');
      expect(corned.note, isNotNull);
      expect(result.unmatched.single.label, 'Bear Brand 33g');
      expect(result.unmatched.single.quantity, 2);
      expect(result.photoIssue, isNull);
    });

    test('reports an empty photo', () {
      final result = countDetections([], const ['x'], products);
      expect(result.items, isEmpty);
      expect(result.photoIssue, contains('No products were detected'));
    });
  });

  test('no model is bundled by default, so the app falls back to cloud recognition', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    expect(await OnDeviceStockRecognizer.isModelBundled(), isFalse);
  });
}
