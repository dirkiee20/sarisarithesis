// Add/Edit product: the product picture and Scan product with the store's
// own trained model.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:sarisari_owner/core/on_device/product_detector.dart';
import 'package:sarisari_owner/core/on_device/scan_from_detections.dart';
import 'package:sarisari_owner/core/live_service.dart';
import 'package:sarisari_owner/core/on_device/yolo_decoder.dart';
import 'package:sarisari_owner/core/photo_resize.dart';
import 'package:sarisari_owner/core/product_scan_service.dart';
import 'package:sarisari_owner/screens/products/product_form_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

Detection box(int cls, [double score = 0.8]) =>
    Detection(classIndex: cls, score: score, x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.3);

Uint8List photo({int w = 1600, int h = 1200}) {
  final image = img.Image(width: w, height: h);
  img.fill(image, color: img.ColorRgb8(30, 160, 60));
  return Uint8List.fromList(img.encodeJpg(image, quality: 90));
}

class FakeDetector implements ProductDetector {
  FakeDetector(this.labels, this.found);
  @override
  final List<String> labels;
  final List<Detection> found;
  @override
  Future<List<Detection>> detect(Uint8List imageBytes) async => found;
}

/// Never reaches the server; [cloud] decides what the cloud would answer.
class TestScanService extends ProductScanService {
  TestScanService({ProductDetector? model, this.cloud})
      : super(detector: () async => model);
  final ProductScan Function()? cloud;
  int cloudCalls = 0;

  @override
  Future<ProductScan> cloudScan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    List<({String id, String name})> catalog = const [],
  }) async {
    cloudCalls++;
    if (cloud == null) throw const ProductScanException('Photo scanning is not set up on the server yet.');
    return cloud!();
  }
}


/// google_fonts looks for Inter in the app's assets before downloading it;
/// tests cannot download, so serve it (as Roboto from the Flutter SDK).
void serveInterFont() {
  const weights = ['Thin', 'ExtraLight', 'Light', 'Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black'];
  final root = Platform.environment['FLUTTER_ROOT'] ?? '';
  final font = File('$root/bin/cache/artifacts/material_fonts/Roboto-Regular.ttf');
  final bytes = font.existsSync() ? font.readAsBytesSync() : Uint8List(0);
  final manifest = {
    for (final w in weights) 'fonts/Inter-$w.ttf': [{'asset': 'fonts/Inter-$w.ttf'}],
  };
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMessageHandler('flutter/assets', (message) async {
    final key = Uri.decodeFull(utf8.decode(message!.buffer.asUint8List(message.offsetInBytes, message.lengthInBytes)));
    if (key == 'AssetManifest.bin') return const StandardMessageCodec().encodeMessage(manifest);
    if (key.startsWith('fonts/Inter-')) return ByteData.sublistView(bytes);
    return null;
  });
}

const labels = ['Mega Sardines in Tomato Sauce 155g', 'Plastic Cup', "Nature's Spring Water"];

void main() {
  group('trained model results', () {
    test('counts the product the model saw', () {
      final scan = scanFromDetections([box(0), box(0), box(0, 0.9)], labels, const []);
      expect(scan.found, isTrue);
      expect(scan.name, 'Mega Sardines in Tomato Sauce 155g');
      expect(scan.quantity, 3);
      expect(scan.confidence, 'high');
      expect(scan.onDevice, isTrue);
      expect(scan.photoIssue, isNull);
    });

    test('a product the store does not sell yet comes first', () {
      final scan = scanFromDetections(
        [box(1), box(1), box(1), box(2)],
        labels,
        const [(id: 'p1', name: 'plastic cup')],
      );
      expect(scan.name, "Nature's Spring Water");
      expect(scan.existingName, isNull);
      expect(scan.photoIssue, contains('more than one product'));
    });

    test('a product already in the store is named as it is saved', () {
      final scan = scanFromDetections([box(1, 0.4)], labels, const [(id: 'p1', name: 'Plastic Cup 12oz')]);
      expect(scan.name, 'Plastic Cup 12oz');
      expect(scan.existingName, 'Plastic Cup 12oz');
      expect(scan.existingId, 'p1');
      expect(scan.confidence, 'low');
    });

    test('nothing found says so', () {
      final scan = scanFromDetections(const [], labels, const []);
      expect(scan.found, isFalse);
      expect(scan.photoIssue, contains('trained on'));
    });

    test('labels file allows index prefixes and comments', () {
      expect(parseLabels('# products\n0: Plastic Cup\n1 Mega Sardines\n\n'), ['Plastic Cup', 'Mega Sardines']);
    });
  });

  group('Scan product service', () {
    test('uses the model on the phone and never the server when it finds a product', () async {
      final service = TestScanService(model: FakeDetector(labels, [box(2), box(2)]));
      final scan = await service.scan(imageBytes: Uint8List(4), mediaType: 'image/jpeg', categories: const []);
      expect(scan.name, "Nature's Spring Water");
      expect(scan.quantity, 2);
      expect(scan.onDevice, isTrue);
      expect(service.cloudCalls, 0);
    });

    test('asks the server when the model knows nothing in the photo', () async {
      final service = TestScanService(
        model: FakeDetector(labels, const []),
        cloud: () => ProductScan(name: 'Lucky Me Pancit Canton', category: 'Instant Noodles'),
      );
      final scan = await service.scan(imageBytes: Uint8List(4), mediaType: 'image/jpeg', categories: const []);
      expect(scan.name, 'Lucky Me Pancit Canton');
      expect(service.cloudCalls, 1);
    });

    test('keeps the model message when the server cannot scan either', () async {
      final service = TestScanService(model: FakeDetector(labels, const []));
      final scan = await service.scan(imageBytes: Uint8List(4), mediaType: 'image/jpeg', categories: const []);
      expect(scan.found, isFalse);
      expect(scan.photoIssue, contains('trained on'));
    });

    test('without a bundled model the server is used', () async {
      final service = TestScanService(cloud: () => ProductScan(name: 'Coke 1.5L'));
      final scan = await service.scan(imageBytes: Uint8List(4), mediaType: 'image/jpeg', categories: const []);
      expect(scan.name, 'Coke 1.5L');
      expect(service.cloudCalls, 1);
    });

    test('reads the SRP and the matching product from the server answer', () {
      final scan = ProductScan.fromJson({
        'product': {'name': 'Bear Brand 33g', 'srp': 14.5, 'quantity': 1},
        'existing': {'ref': 'p9', 'name': 'Bear Brand Fortified 33g'},
      });
      expect(scan.srp, 14.5);
      expect(scan.existingId, 'p9');
      expect(ProductScan.fromJson({'product': {'name': 'x', 'srp': null}}).srp, isNull);
      expect(ProductScan.fromJson({'product': {'name': 'x', 'srp': 0}}).srp, isNull);
    });

    test('the trained model is bundled', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      expect(await isProductModelBundled(), isTrue);
    });
  });

  test('pictures are shrunk to a small JPG', () async {
    final picture = await shrinkProductPicture(photo());
    expect(picture, isNotNull);
    expect(picture!.mediaType, 'image/jpeg');
    final decoded = img.decodeJpg(picture.bytes)!;
    expect(decoded.width, productPictureMaxSide);
    expect(decoded.height, 600);
    expect(await shrinkProductPicture(Uint8List.fromList([1, 2, 3])), isNull);
  });

  group('Add product form', () {
    setUp(() {
      SharedPreferences.setMockInitialValues({});
      serveInterFont();
      rootBundle.clear();
    });

    Future<void> open(WidgetTester tester,
        {ProductScanService? scanService, List<ImageSource>? sources, List<LiveStockItem>? products}) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.6;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        home: ProductFormScreen(
          scanService: scanService ?? TestScanService(),
          loadProducts: products == null ? null : () async => products,
          pickImage: (source) async {
            sources?.add(source);
            return XFile.fromData(photo(w: 1200, h: 1200), name: 'product.jpg', mimeType: 'image/jpeg');
          },
        ),
      ));
      await tester.pump();
    }

    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 200; i++) {
        final busy = find.text('Reading the packaging...').evaluate().isNotEmpty ||
            find.byType(CircularProgressIndicator).evaluate().isNotEmpty;
        if (i >= 10 && !busy) break;
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
        await tester.pump(const Duration(milliseconds: 100));
      }
    }

    /// Lets pending requests time out so no timers outlive the test.
    Future<void> finish(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 30));
    }

    bool showsPicture(WidgetTester tester) => find
        .descendant(of: find.byKey(const Key('product-photo-preview')), matching: find.byType(Image))
        .evaluate()
        .isNotEmpty;

    testWidgets('has a photo picker; a picked photo shows and can be removed', (tester) async {
      final sources = <ImageSource>[];
      await open(tester, sources: sources);
      expect(find.textContaining('Photo  optional', findRichText: true), findsOneWidget);
      expect(find.byKey(const Key('photo-remove')), findsNothing);
      expect(showsPicture(tester), isFalse);

      await tester.tap(find.byKey(const Key('photo-gallery')));
      await settle(tester);
      expect(sources, [ImageSource.gallery]);
      expect(showsPicture(tester), isTrue);

      await tester.tap(find.byKey(const Key('photo-remove')));
      await tester.pump();
      expect(showsPicture(tester), isFalse);
      expect(find.byKey(const Key('photo-remove')), findsNothing);
      await finish(tester);
    });

    testWidgets('Scan product fills the form and uses the scan photo as the picture', (tester) async {
      await open(tester,
          scanService: TestScanService(model: FakeDetector(labels, [box(0), box(0), box(0)])));
      await tester.tap(find.text('Take photo'));
      await settle(tester);

      expect(find.widgetWithText(TextFormField, 'Mega Sardines in Tomato Sauce 155g'), findsOneWidget);
      expect(find.textContaining('trained product model on this phone'), findsOneWidget);
      expect(find.widgetWithText(TextFormField, 'Canned Goods'), findsOneWidget);
      expect(showsPicture(tester), isTrue);
      await finish(tester);
    });

    Future<void> showPrices(WidgetTester tester) async {
      await tester.scrollUntilVisible(find.text('Selling price'), 300, scrollable: find.byType(Scrollable).first);
      await tester.pump();
    }

    String? helperUnder(WidgetTester tester, String text) {
      final field = find.ancestor(of: find.text(text), matching: find.byType(TextField)).first;
      return tester.widget<TextField>(field).decoration?.helperText;
    }

    testWidgets('an SRP printed on the pack becomes the selling price, marked as such', (tester) async {
      await open(tester,
          scanService: TestScanService(cloud: () => ProductScan(name: 'Bear Brand Fortified 33g', srp: 14.5)));
      await tester.tap(find.text('Take photo'));
      await settle(tester);

      expect(find.textContaining('Selling price: ₱14.50, the SRP printed on the pack'), findsOneWidget);
      expect(find.textContaining('Enter the cost, and change the selling price'), findsOneWidget);
      await showPrices(tester);
      expect(find.text('14.50'), findsOneWidget);
      expect(helperUnder(tester, '14.50'), 'SRP printed on the pack');

      await tester.enterText(find.ancestor(of: find.text('14.50'), matching: find.byType(TextField)).first, '15');
      await tester.pump();
      expect(helperUnder(tester, '15'), isNull);
      await finish(tester);
    });

    testWidgets('a product already in the list fills its saved cost and price', (tester) async {
      await open(
        tester,
        scanService: TestScanService(
          cloud: () => ProductScan(name: 'Ligo Sardines 155g', existingName: 'Ligo Sardines 155g', existingId: 'p1', srp: 27),
        ),
        products: [
          LiveStockItem({'id': 'p1', 'name': 'Ligo Sardines 155g', 'cost_price': 20, 'selling_price': 25, 'stock': 3}),
        ],
      );
      await tester.tap(find.text('Take photo'));
      await settle(tester);

      expect(find.textContaining('Check the prices before saving'), findsOneWidget);
      // The store's own price wins over the SRP, which is pointed out.
      expect(find.textContaining('The pack shows an SRP of ₱27.00'), findsOneWidget);
      await showPrices(tester);
      expect(find.text('20.00'), findsOneWidget);
      expect(find.text('25.00'), findsOneWidget);
      expect(helperUnder(tester, '20.00'), 'Saved cost of Ligo Sardines 155g');
      expect(helperUnder(tester, '25.00'), 'Saved price of Ligo Sardines 155g');
      await finish(tester);
    });
  });
}
