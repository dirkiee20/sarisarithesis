// Restock by photo in the Owner app: the whole photo, full screen, counts
// added to a branch, and products not in the list opened in Add product
// already filled in.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:sarisari_owner/core/branch_scope.dart';
import 'package:sarisari_owner/core/live_service.dart';
import 'package:sarisari_owner/core/restock_recognition_service.dart';
import 'package:sarisari_owner/screens/products/photo_restock_screen.dart';
import 'package:sarisari_owner/screens/products/product_form_screen.dart';
import 'package:sarisari_owner/widgets/photo_viewer_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A 3:4 portrait photo, like a phone camera takes.
Uint8List portraitPhoto() {
  final image = img.Image(width: 300, height: 400);
  img.fill(image, color: img.ColorRgb8(60, 160, 200));
  return Uint8List.fromList(img.encodeJpg(image, quality: 90));
}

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

class FakeRecognizer extends RestockRecognitionService {
  FakeRecognizer(this.result);
  final RestockResult result;
  List<LiveStockItem>? sentCatalog;

  @override
  Future<RestockResult> recognize({
    required Uint8List imageBytes,
    required String mediaType,
    required List<LiveStockItem> catalog,
  }) async {
    sentCatalog = catalog;
    return result;
  }
}

final products = [
  LiveStockItem({
    'id': 'p1',
    'name': 'Ligo Sardines 155g',
    'category': 'Canned Goods',
    'stock': 7,
    'branches': [
      {'branchName': 'Main', 'stock': 3},
      {'branchName': 'Market stall', 'stock': 4},
    ],
  }),
];

final branches = [
  OwnerBranch.fromJson({'id': 'b1', 'name': 'Main', 'is_main': true}),
  OwnerBranch.fromJson({'id': 'b2', 'name': 'Market stall'}),
];

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    serveInterFont();
    rootBundle.clear();
  });

  Future<List<(String, String, int)>> open(WidgetTester tester, RestockResult result) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.6;
    addTearDown(tester.view.reset);
    final added = <(String, String, int)>[];
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: ElevatedButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                builder: (_) => OwnerPhotoRestockScreen(
                  pickImage: (_) async =>
                      XFile.fromData(portraitPhoto(), name: 'restock.jpg', mimeType: 'image/jpeg'),
                  recognizer: FakeRecognizer(result),
                  loadProducts: () async => products,
                  branches: branches,
                  addStock: (id, branchId, quantity) async => added.add((id, branchId, quantity)),
                ),
              )),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    for (var i = 0; i < 10; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    return added;
  }

  testWidgets('the whole photo shows, opens full screen, and counts go to the picked branch', (tester) async {
    final added = await open(
      tester,
      const RestockResult(
        items: [RestockItem(productId: 'p1', productName: 'Ligo Sardines 155g', quantity: 2, confidence: 'high')],
        unmatched: [],
        scansUsed: 3,
        scanLimit: 100,
      ),
    );

    expect(find.text('Found 1 product · 2 units'), findsOneWidget);
    final image = tester.widget<Image>(
      find.descendant(of: find.byKey(const Key('restock-photo')), matching: find.byType(Image)),
    );
    expect(image.fit, BoxFit.contain);
    // Main is the default branch: 3 in stock there.
    expect(find.text('Stock 3 → 5'), findsOneWidget);

    await tester.tap(find.byKey(const Key('restock-photo')));
    await tester.pumpAndSettle();
    expect(find.byType(PhotoViewerScreen), findsOneWidget);
    await tester.tap(find.text('Back to results'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('restock-branch')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Market stall').last);
    await tester.pumpAndSettle();
    expect(find.text('Stock 4 → 6'), findsOneWidget);

    await tester.tap(find.text('Add 2 to stock (1 item)'));
    await tester.pumpAndSettle();
    expect(added, [('p1', 'b2', 2)]);
    expect(find.byType(OwnerPhotoRestockScreen), findsNothing);
  });

  testWidgets('a product not in the list opens Add product filled in from the photo', (tester) async {
    await open(
      tester,
      const RestockResult(
        items: [],
        unmatched: [
          RestockUnmatched(
            label: "Nature's Spring Purified Drinking Water, 350 mL bottle",
            quantity: 1,
            note: 'The bottle appears nearly empty.',
          ),
        ],
        scansUsed: 9,
        scanLimit: 100,
      ),
    );

    expect(find.text('No products from your list were found'), findsOneWidget);
    await tester.scrollUntilVisible(find.byKey(const Key('add-unmatched-0')), 200,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(find.byKey(const Key('add-unmatched-0')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    final form = tester.widget<ProductFormScreen>(find.byType(ProductFormScreen));
    expect(form.prefill!.name, "Nature's Spring Purified Drinking Water, 350 mL bottle");
    expect(form.prefill!.quantity, 1);
    expect(form.prefill!.branchId, 'b1');
    expect(form.prefill!.photo, isNotNull);
    expect(find.text('Filled from your restock photo'), findsOneWidget);
    expect(find.text('Take photo'), findsNothing);
    expect(find.widgetWithText(TextFormField, "Nature's Spring Purified Drinking Water, 350 mL bottle"), findsOneWidget);

    // Saving pops with the saved product; the item is then marked as added.
    Navigator.of(tester.element(find.byType(ProductFormScreen))).pop(true);
    await tester.pumpAndSettle();
    expect(find.text('Added to your products with 1 in stock.'), findsOneWidget);

    // Let late font loads finish before the tree goes away.
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
    await tester.pump();
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 30));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
    await tester.pump();
  });
}
