import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_picker/image_picker.dart';
import 'package:sarisari_pro/core/api_client.dart';
import 'package:sarisari_pro/data/models/product_model.dart';
import 'package:sarisari_pro/presentation/add_product_screen/add_product_screen.dart';
import 'package:sarisari_pro/presentation/photo_restock/photo_restock_screen.dart';
import 'package:sarisari_pro/presentation/photo_restock/photo_viewer_screen.dart';
import 'package:sarisari_pro/services/product_service.dart';
import 'package:sarisari_pro/services/stock_recognition_service.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sizer/sizer.dart';

/// 1x1 PNG, so Image.memory has real image bytes to work with.
final Uint8List _pngBytes = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
);

final _catalog = [
  ProductModel(id: 1, name: 'Ligo Sardines 155g', category: 'Canned Goods', costPrice: 20, sellingPrice: 25, stock: 3),
  ProductModel(id: 2, name: 'Argentina Corned Beef 150g', category: 'Canned Goods', costPrice: 28, sellingPrice: 35, stock: 0),
  ProductModel(id: 3, name: 'Coca-Cola Mismo', category: 'Beverages', costPrice: 13, sellingPrice: 16, stock: 40),
];

class _FakeAdapter implements HttpClientAdapter {
  final int status;
  final Map<String, dynamic> body;
  RequestOptions? lastRequest;

  _FakeAdapter(this.status, this.body);

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    lastRequest = options;
    return ResponseBody.fromString(
      jsonEncode(body),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class _FakeProductService extends ProductService {
  Map<int, int>? addedQuantities;
  String? addedReason;

  @override
  Future<List<ProductModel>> getAllProducts() async => _catalog;

  @override
  Future<int> addStockBatch(Map<int, int> quantities, {required String reason, String? notes}) async {
    addedQuantities = Map.of(quantities);
    addedReason = reason;
    return quantities.values.fold<int>(0, (a, b) => a + b);
  }
}

class _FakeRecognitionService extends StockRecognitionService {
  final StockRecognitionResult? result;
  final StockRecognitionException? error;
  int calls = 0;

  _FakeRecognitionService({this.result, this.error});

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

/// google_fonts looks for Inter in the app's assets before downloading it;
/// tests cannot download, so serve it (as Roboto from the Flutter SDK).
void _serveInterFont() {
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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  // No font downloads in tests: a late font load relayouts after the test ends.
  setUpAll(() {
    GoogleFonts.config.allowRuntimeFetching = false;
    _serveInterFont();
    rootBundle.clear();
  });

  group('StockRecognitionService', () {
    setUp(() {
      SharedPreferences.setMockInitialValues({'auth_token': 'token-123'});
    });

    test('sends the photo and catalog, and maps results to local products', () async {
      final adapter = _FakeAdapter(200, {
        'items': [
          {'ref': '1', 'productName': 'Ligo Sardines 155g', 'label': 'Ligo Sardines', 'quantity': 2, 'confidence': 'high', 'note': null},
          {'ref': '42', 'productName': 'Deleted product', 'label': 'x', 'quantity': 4, 'confidence': 'high', 'note': null},
        ],
        'unmatched': [
          {'label': 'Bear Brand 33g', 'quantity': 5, 'confidence': 'high', 'note': null},
        ],
        'photoIssue': null,
        'usage': {'used': 3, 'limit': 100},
      });
      apiClient.httpClientAdapter = adapter;

      final result = await StockRecognitionService().recognize(
        imageBytes: _pngBytes,
        mediaType: 'image/png',
        catalog: _catalog,
      );

      expect(result.items, hasLength(1));
      expect(result.items.single.productId, 1);
      expect(result.items.single.quantity, 2);
      expect(result.unmatched.single.label, 'Bear Brand 33g');
      expect(result.scansUsed, 3);
      expect(result.scanLimit, 100);

      final sent = adapter.lastRequest!;
      expect(sent.path, '/stock-recognition');
      expect(sent.headers['Authorization'], 'Bearer token-123');
      expect(sent.receiveTimeout, const Duration(seconds: 90));
      final data = sent.data as Map<String, dynamic>;
      expect(data['mediaType'], 'image/png');
      expect(base64Decode(data['image'] as String), _pngBytes);
      expect((data['catalog'] as List).first, {'ref': '1', 'name': 'Ligo Sardines 155g', 'category': 'Canned Goods'});
    });

    test('reports plan limits as an upgrade message', () async {
      apiClient.httpClientAdapter = _FakeAdapter(402, {
        'error': 'You have used all 100 photo restock scans included in the Pro plan this month.',
        'upgradeRequired': true,
      });

      expect(
        () => StockRecognitionService().recognize(imageBytes: _pngBytes, mediaType: 'image/png', catalog: _catalog),
        throwsA(isA<StockRecognitionException>()
            .having((e) => e.upgradeRequired, 'upgradeRequired', true)
            .having((e) => e.message, 'message', contains('100 photo restock scans'))),
      );
    });

    test('requires a signed-in store', () async {
      SharedPreferences.setMockInitialValues({});
      expect(
        () => StockRecognitionService().recognize(imageBytes: _pngBytes, mediaType: 'image/png', catalog: _catalog),
        throwsA(isA<StockRecognitionException>()),
      );
    });
  });

  group('PhotoRestockScreen', () {
    Future<bool?> pumpScreen(
      WidgetTester tester, {
      required _FakeProductService products,
      required _FakeRecognitionService recognizer,
      Future<XFile?> Function(ImageSource)? picker,
    }) async {
      tester.view.physicalSize = const Size(360, 740);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      bool? popped;
      await tester.pumpWidget(
        Sizer(
          builder: (context, orientation, deviceType) => MaterialApp(
            home: Builder(
              builder: (context) => Scaffold(
                body: Center(
                  child: ElevatedButton(
                    onPressed: () async {
                      popped = await Navigator.of(context).push<bool>(
                        MaterialPageRoute(
                          builder: (_) => PhotoRestockScreen(
                            pickImage: picker ??
                                (_) async => XFile.fromData(_pngBytes, name: 'restock.jpg', mimeType: 'image/jpeg'),
                            requestCameraPermission: () async => true,
                            productService: products,
                            recognitionService: recognizer,
                          ),
                        ),
                      );
                    },
                    child: const Text('open'),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      return popped;
    }

    testWidgets('two cans of sardines are counted, reviewed and added to stock', (tester) async {
      SharedPreferences.setMockInitialValues({'auth_token': 'token-123'});
      final products = _FakeProductService();
      final recognizer = _FakeRecognitionService(
        result: const StockRecognitionResult(
          items: [
            RecognizedStockItem(productId: 1, productName: 'Ligo Sardines 155g', label: 'Ligo Sardines', quantity: 2, confidence: 'high'),
            RecognizedStockItem(productId: 2, productName: 'Argentina Corned Beef 150g', label: 'Argentina Corned Beef', quantity: 3, confidence: 'medium', note: 'One can partly hidden'),
          ],
          unmatched: [UnmatchedStockItem(label: 'Bear Brand 33g', quantity: 5, confidence: 'high')],
          photoIssue: null,
          scansUsed: 4,
          scanLimit: 100,
        ),
      );

      await pumpScreen(tester, products: products, recognizer: recognizer);

      expect(recognizer.calls, 1);
      expect(find.text('Found 2 products · 5 units'), findsOneWidget);
      expect(find.text('Stock 3 → 5'), findsOneWidget);
      expect(find.text('Stock 0 → 3'), findsOneWidget);
      expect(find.text('One can partly hidden'), findsOneWidget);
      expect(find.textContaining('Scan 4 of 100 this month'), findsOneWidget);
      expect(tester.takeException(), isNull);

      // Cashier corrects the corned beef count from 3 to 2.
      await tester.tap(find.byTooltip('One less').at(1));
      await tester.pump();
      expect(find.text('Stock 0 → 2'), findsOneWidget);

      // Products not in the catalog are listed further down.
      await tester.scrollUntilVisible(find.text('Bear Brand 33g'), 200);
      expect(find.text('Not in your products'), findsOneWidget);
      expect(tester.takeException(), isNull);

      await tester.tap(find.text('Add 4 to stock (2 items)'));
      await tester.pumpAndSettle();

      expect(products.addedQuantities, {1: 2, 2: 2});
      expect(products.addedReason, 'Restock (photo scan)');
      expect(find.byType(PhotoRestockScreen), findsNothing);

      // Fonts load in the background in tests; let their relayout run
      // before the test ends.
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await tester.pump();
    });

    testWidgets('the whole photo shows and opens full screen', (tester) async {
      SharedPreferences.setMockInitialValues({'auth_token': 'token-123'});
      await pumpScreen(
        tester,
        products: _FakeProductService(),
        recognizer: _FakeRecognitionService(
          result: const StockRecognitionResult(
            items: [
              RecognizedStockItem(productId: 1, productName: 'Ligo Sardines 155g', label: 'Ligo Sardines', quantity: 2, confidence: 'high'),
            ],
            unmatched: [],
            photoIssue: null,
            scansUsed: 1,
            scanLimit: 100,
          ),
        ),
      );

      // Never cropped: the photo keeps its own shape.
      final image = tester.widget<Image>(
        find.descendant(of: find.byKey(const Key('restock-photo')), matching: find.byType(Image)),
      );
      expect(image.fit, BoxFit.contain);
      expect(find.text('Full screen'), findsOneWidget);

      await tester.tap(find.byKey(const Key('restock-photo')));
      await tester.pumpAndSettle();
      expect(find.byType(PhotoViewerScreen), findsOneWidget);
      expect(find.byKey(const Key('restock-photo-zoom')), findsOneWidget);

      await tester.tap(find.text('Back to results'));
      await tester.pumpAndSettle();
      expect(find.byType(PhotoViewerScreen), findsNothing);
      expect(find.text('Found 1 product · 2 units'), findsOneWidget);
    });

    testWidgets('a product not in the list opens Add product filled in from the photo', (tester) async {
      SharedPreferences.setMockInitialValues({'auth_token': 'token-123'});
      await pumpScreen(
        tester,
        products: _FakeProductService(),
        recognizer: _FakeRecognitionService(
          result: const StockRecognitionResult(
            items: [],
            unmatched: [
              UnmatchedStockItem(
                label: "Nature's Spring Purified Drinking Water, 350 mL bottle",
                quantity: 1,
                confidence: 'medium',
                note: 'The bottle appears nearly empty.',
              ),
            ],
            photoIssue: null,
            scansUsed: 9,
            scanLimit: 100,
          ),
        ),
      );

      expect(find.text('No products from your list were found'), findsOneWidget);
      await tester.scrollUntilVisible(find.byKey(const Key('add-unmatched-0')), 200);
      await tester.ensureVisible(find.byKey(const Key('add-unmatched-0')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('add-unmatched-0')));
      await tester.pumpAndSettle();

      final screen = tester.widget<AddProductScreen>(find.byType(AddProductScreen));
      expect(screen.prefill!.name, "Nature's Spring Purified Drinking Water, 350 mL bottle");
      expect(screen.prefill!.quantity, 1);
      expect(screen.prefill!.note, 'The bottle appears nearly empty.');
      expect(screen.prefill!.photo, isNotNull);
      expect(find.text('Filled from your restock photo'), findsOneWidget);

      // Saving pops back with true; the item is then marked as added.
      Navigator.of(tester.element(find.byType(AddProductScreen))).pop(true);
      await tester.pumpAndSettle();
      expect(find.byType(AddProductScreen), findsNothing);
      expect(find.text('Added to your products with 1 in stock.'), findsOneWidget);
      expect(find.byKey(const Key('add-unmatched-0')), findsNothing);

      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await tester.pump();
    });

    testWidgets('unticked products are not added', (tester) async {
      SharedPreferences.setMockInitialValues({'auth_token': 'token-123'});
      final products = _FakeProductService();
      final recognizer = _FakeRecognitionService(
        result: const StockRecognitionResult(
          items: [
            RecognizedStockItem(productId: 1, productName: 'Ligo Sardines 155g', label: 'Ligo', quantity: 2, confidence: 'high'),
            RecognizedStockItem(productId: 3, productName: 'Coca-Cola Mismo', label: 'Coke', quantity: 6, confidence: 'high'),
          ],
          unmatched: [],
          photoIssue: 'Part of the shelf is cut off.',
          scansUsed: 1,
          scanLimit: null,
        ),
      );

      await pumpScreen(tester, products: products, recognizer: recognizer);
      expect(find.text('Part of the shelf is cut off.'), findsOneWidget);

      // The bigger photo pushes the second line down, so scroll to it first.
      final coke = find.ancestor(of: find.text('Coca-Cola Mismo'), matching: find.byType(Card));
      await tester.scrollUntilVisible(find.text('Coca-Cola Mismo'), 200);
      await tester.ensureVisible(coke);
      await tester.pumpAndSettle();
      await tester.tap(find.descendant(of: coke, matching: find.byType(Checkbox)));
      await tester.pump();
      await tester.tap(find.text('Add 2 to stock (1 item)'));
      await tester.pumpAndSettle();

      expect(products.addedQuantities, {1: 2});
    });

    testWidgets('free plan sees an upgrade message without using the camera', (tester) async {
      SharedPreferences.setMockInitialValues({
        'auth_token': 'token-123',
        'store_subscription_json': jsonEncode({
          'plan': {
            'tier': 'free',
            'name': 'Free',
            'limits': {'maxProducts': 50, 'photoScansPerMonth': 0},
            'features': {'photo_restock': false},
          },
          'status': 'active',
          'usage': {'photoScansThisMonth': 0},
          'billing': {'state': 'free', 'label': 'Free plan'},
        }),
      });
      var pickerCalls = 0;
      final recognizer = _FakeRecognitionService();

      await pumpScreen(
        tester,
        products: _FakeProductService(),
        recognizer: recognizer,
        picker: (_) async {
          pickerCalls++;
          return null;
        },
      );

      expect(find.textContaining('not included in the Free plan'), findsOneWidget);
      expect(pickerCalls, 0);
      expect(recognizer.calls, 0);
    });

    testWidgets('scan quota errors are shown to the cashier', (tester) async {
      SharedPreferences.setMockInitialValues({'auth_token': 'token-123'});
      await pumpScreen(
        tester,
        products: _FakeProductService(),
        recognizer: _FakeRecognitionService(
          error: const StockRecognitionException('You have used all 100 photo restock scans.', upgradeRequired: true),
        ),
      );
      expect(find.text('You have used all 100 photo restock scans.'), findsOneWidget);
      expect(find.text('Add stock manually instead'), findsOneWidget);
    });
  });
}
