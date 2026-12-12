import 'dart:convert';
import 'dart:typed_data';

import 'package:camera/camera.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sarisari_pro/core/api_client.dart';
import 'package:sarisari_pro/data/models/product_model.dart';
import 'package:sarisari_pro/presentation/add_product_screen/add_product_screen.dart';
import 'package:sarisari_pro/services/plan_service.dart';
import 'package:sarisari_pro/services/product_scan_service.dart';
import 'package:sarisari_pro/services/product_service.dart';
import 'package:sarisari_pro/services/stock_recognition_service.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sizer/sizer.dart';

final Uint8List _pngBytes = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
);

final _catalog = [
  ProductModel(id: 1, name: 'Ligo Sardines 155g', category: 'Food & Beverages', costPrice: 20, sellingPrice: 25, stock: 3),
];

const _proPlan = StorePlan(
  tier: 'pro', name: 'Pro', status: 'active', maxProducts: null,
  photoRestock: true, photoScansPerMonth: 100, photoScansUsed: 4,
);
const _freePlan = StorePlan(
  tier: 'free', name: 'Free', status: 'active', maxProducts: 50,
  photoRestock: false, photoScansPerMonth: 0, photoScansUsed: 0,
);

class _FakeAdapter implements HttpClientAdapter {
  final int status;
  final Map<String, dynamic> body;
  RequestOptions? lastRequest;

  _FakeAdapter(this.status, this.body);

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    lastRequest = options;
    return ResponseBody.fromString(jsonEncode(body), status, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

class _FakeProductService extends ProductService {
  Map<int, int>? addedQuantities;

  @override
  Future<List<ProductModel>> getAllProducts() async => _catalog;

  @override
  Future<int> addStockBatch(Map<int, int> quantities, {required String reason, String? notes}) async {
    addedQuantities = Map.of(quantities);
    return quantities.values.fold<int>(0, (a, b) => a + b);
  }
}

class _FakeRecognizer implements StockRecognizer {
  final StockRecognitionResult result;
  _FakeRecognizer(this.result);

  @override
  Future<StockRecognitionResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<ProductModel> catalog,
  }) async => result;
}

StockRecognitionResult _onPhone({
  List<RecognizedStockItem> items = const [],
  List<UnmatchedStockItem> unmatched = const [],
  String? photoIssue,
}) =>
    StockRecognitionResult(
      items: items, unmatched: unmatched, photoIssue: photoIssue,
      scansUsed: 0, scanLimit: null, onDevice: true,
    );

class _FakeScanner implements ProductScanner {
  final ProductScanResult result;
  List<String>? sentCategories;
  int calls = 0;

  _FakeScanner({required this.result});

  @override
  Future<ProductScanResult> scan({
    required Uint8List imageBytes,
    required String mediaType,
    required List<String> categories,
    required List<ProductModel> catalog,
  }) async {
    calls++;
    sentCategories = categories;
    return result;
  }
}

Future<void> _pumpScreen(
  WidgetTester tester, {
  required ProductScanner scanner,
  ProductService? productService,
  StorePlan plan = _proPlan,
}) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    Sizer(
      builder: (context, orientation, deviceType) => MaterialApp(
        routes: {'/stock-management-tab': (_) => const Scaffold(body: Text('Stock tab'))},
        home: AddProductScreen(
          pickImage: (_) async => XFile.fromData(_pngBytes, name: 'scan.png', mimeType: 'image/png'),
          requestCameraPermission: () async => true,
          productScanner: scanner,
          productService: productService ?? _FakeProductService(),
          loadPlan: () async => plan,
        ),
      ),
    ),
  );
  await tester.pump();
}

Future<String> _fieldText(WidgetTester tester, String hint) async {
  final finder = find.byWidgetPredicate((w) => w is TextField && w.decoration?.hintText == hint);
  await tester.scrollUntilVisible(finder, 200, scrollable: find.byType(Scrollable).first);
  return tester.widget<TextField>(finder).controller!.text;
}

/// Fonts load in the background in tests; let the relayout they trigger run
/// before the test ends.
Future<void> _settleFonts(WidgetTester tester) async {
  await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
  await tester.pump();
}

void main() {
  // No font downloads in tests: a late font load relayouts after the test ends.
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  group('ProductScanService', () {
    setUp(() => SharedPreferences.setMockInitialValues({'auth_token': 'token-123'}));

    test('sends the photo, categories and products, and maps the answer', () async {
      final adapter = _FakeAdapter(200, {
        'product': {
          'name': 'Ligo Sardines in Tomato Sauce 155g', 'brand': 'Ligo', 'size': '155g',
          'category': 'Food & Beverages', 'suggestedCategory': null, 'description': null,
          'barcode': '4800024110103', 'quantity': 2, 'confidence': 'high',
        },
        'existing': {'ref': '1', 'name': 'Ligo Sardines 155g'},
        'photoIssue': null,
        'usage': {'used': 5, 'limit': 100},
      });
      apiClient.httpClientAdapter = adapter;

      final result = await ProductScanService().scan(
        imageBytes: _pngBytes,
        mediaType: 'image/png',
        categories: const ['Food & Beverages', 'Others'],
        catalog: _catalog,
      );

      expect(adapter.lastRequest!.path, '/stock-recognition/product');
      final sent = adapter.lastRequest!.data as Map;
      expect(sent['categories'], ['Food & Beverages', 'Others']);
      expect((sent['catalog'] as List).single['ref'], '1');
      expect(result.product!.barcode, '4800024110103');
      expect(result.existing!.id, 1);
      expect(result.scansUsed, 5);
      expect(result.scanLimit, 100);
    });

    test('a 402 becomes an upgrade message', () async {
      apiClient.httpClientAdapter = _FakeAdapter(402, {
        'error': 'This feature is not included in the Free plan. Upgrade to Pro to use it.',
        'upgradeRequired': true,
      });
      expect(
        () => ProductScanService().scan(
          imageBytes: _pngBytes, mediaType: 'image/png', categories: const [], catalog: const [],
        ),
        throwsA(isA<StockRecognitionException>().having((e) => e.upgradeRequired, 'upgradeRequired', true)),
      );
    });
  });

  group('Add product: Scan product', () {
    setUp(() => SharedPreferences.setMockInitialValues({'auth_token': 'token-123'}));

    testWidgets('fills in the form from the photo', (tester) async {
      final scanner = _FakeScanner(
        result: const ProductScanResult(
          product: ScannedProduct(
            name: 'Lucky Me Pancit Canton Chilimansi 60g',
            category: 'Food & Beverages',
            description: 'Instant fried noodles.',
            barcode: '4807770270291',
            quantity: 3,
            confidence: 'high',
          ),
          scansUsed: 5,
          scanLimit: 100,
        ),
      );
      await _pumpScreen(tester, scanner: scanner);

      expect(find.text('Scan product'), findsOneWidget);
      await tester.tap(find.text('Take photo'));
      await tester.pumpAndSettle();

      expect(scanner.calls, 1);
      expect(scanner.sentCategories, contains('Food & Beverages'));
      expect(find.textContaining('Starting stock: 3 units'), findsOneWidget);
      expect(find.textContaining('Enter the cost and selling price.'), findsOneWidget);
      expect(find.textContaining('5 of 100 photo scans used'), findsOneWidget);
      expect(await _fieldText(tester, 'Enter product name'), 'Lucky Me Pancit Canton Chilimansi 60g');
      expect(await _fieldText(tester, 'Enter product description (optional)'), 'Instant fried noodles.');
      expect(await _fieldText(tester, 'Enter or scan barcode'), '4807770270291');
      await tester.ensureVisible(find.text('Food & Beverages', skipOffstage: false).first);
      await tester.pumpAndSettle();
      expect(find.text('Food & Beverages'), findsWidgets);
      await _settleFonts(tester);
    });

    testWidgets('offers to add stock to a product the store already has', (tester) async {
      final products = _FakeProductService();
      final scanner = _FakeScanner(
        result: ProductScanResult(
          product: const ScannedProduct(name: 'Ligo Sardines in Tomato Sauce 155g', quantity: 2, confidence: 'high'),
          existing: _catalog.first,
        ),
      );
      await _pumpScreen(tester, scanner: scanner, productService: products);

      await tester.tap(find.text('Gallery'));
      await tester.pumpAndSettle();
      expect(find.text('Already in your products'), findsOneWidget);
      expect(find.textContaining('"Ligo Sardines 155g"'), findsOneWidget);

      await tester.tap(find.text('Add 2 to stock'));
      await tester.pumpAndSettle();
      expect(products.addedQuantities, {1: 2});
      expect(find.text('Stock tab'), findsOneWidget);
    });

    testWidgets('a photo with no product says what went wrong', (tester) async {
      final scanner = _FakeScanner(
        result: const ProductScanResult(product: null, photoIssue: 'The photo is too dark to read the packaging.'),
      );
      await _pumpScreen(tester, scanner: scanner);
      await tester.tap(find.text('Take photo'));
      await tester.pumpAndSettle();
      expect(find.text('The photo is too dark to read the packaging.'), findsOneWidget);
      expect(await _fieldText(tester, 'Enter product name'), '');
    });

    testWidgets('Free stores are asked to upgrade without using a scan', (tester) async {
      final scanner = _FakeScanner(result: const ProductScanResult(product: null));
      await _pumpScreen(tester, scanner: scanner, plan: _freePlan);
      await tester.tap(find.text('Take photo'));
      await tester.pumpAndSettle();
      expect(scanner.calls, 0);
      expect(find.textContaining('not included in the Free plan'), findsOneWidget);
    });
  });

  group('OnDeviceProductScanner (trained model)', () {
    Future<ProductScanResult> scan(StockRecognitionResult r) => OnDeviceProductScanner(_FakeRecognizer(r)).scan(
          imageBytes: _pngBytes, mediaType: 'image/png', categories: const ['Food & Beverages'], catalog: _catalog,
        );

    test('a trained product the store does not sell yet fills in name and count', () async {
      final result = await scan(_onPhone(unmatched: const [
        UnmatchedStockItem(label: 'Lucky Me Pancit Canton 60g', quantity: 4, confidence: 'high'),
      ]));
      expect(result.onDevice, isTrue);
      expect(result.existing, isNull);
      expect(result.product!.name, 'Lucky Me Pancit Canton 60g');
      expect(result.product!.quantity, 4);
      expect(result.photoIssue, isNull);
    });

    test('a product the store already sells is offered as a restock', () async {
      final result = await scan(_onPhone(items: const [
        RecognizedStockItem(productId: 1, productName: 'Ligo Sardines 155g', label: 'Ligo Sardines 155g', quantity: 2, confidence: 'high'),
      ]));
      expect(result.existing!.id, 1);
      expect(result.product!.category, 'Food & Beverages');
      expect(result.product!.quantity, 2);
    });

    test('new products come first, and more than one product is pointed out', () async {
      final result = await scan(_onPhone(
        items: const [RecognizedStockItem(productId: 1, productName: 'Ligo Sardines 155g', label: 'x', quantity: 9, confidence: 'high')],
        unmatched: const [
          UnmatchedStockItem(label: 'Bear Brand 33g', quantity: 1, confidence: 'high'),
          UnmatchedStockItem(label: 'Milo 22g', quantity: 3, confidence: 'medium'),
        ],
      ));
      expect(result.product!.name, 'Milo 22g');
      expect(result.photoIssue, contains('more than one product'));
    });

    test('nothing the model knows in the photo', () async {
      final result = await scan(_onPhone());
      expect(result.product, isNull);
      expect(result.photoIssue, contains('trained on'));
    });
  });

  testWidgets('a scan by the trained model says it used no scan', (tester) async {
    SharedPreferences.setMockInitialValues({'auth_token': 'token-123'});
    final scanner = OnDeviceProductScanner(_FakeRecognizer(_onPhone(unmatched: const [
      UnmatchedStockItem(label: 'Lucky Me Pancit Canton 60g', quantity: 4, confidence: 'high'),
    ])));
    await _pumpScreen(tester, scanner: scanner);
    await tester.tap(find.text('Take photo'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Read on this phone by your trained model'), findsOneWidget);
    expect(find.textContaining('Pick a category below'), findsOneWidget);
    expect(await _fieldText(tester, 'Enter product name'), 'Lucky Me Pancit Canton 60g');
    await _settleFonts(tester);
  });
}
