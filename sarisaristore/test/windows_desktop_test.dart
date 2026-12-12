import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:sarisari_pro/core/device_platform.dart';
import 'package:sarisari_pro/data/database/database_helper.dart';
import 'package:sarisari_pro/data/database/device_database.dart';
import 'package:sarisari_pro/presentation/add_product_screen/widgets/product_scan_card.dart';
import 'package:sarisari_pro/services/barcode_scanner_service.dart';
import 'package:sizer/sizer.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

/// The Windows app: offline database on the computer, no phone camera.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const pathProvider = MethodChannel('plugins.flutter.io/path_provider');

  test('phones keep the camera and the on-phone model', () {
    expect(isDesktopApp, isFalse);
    expect(takesPhotosWithCamera, isTrue);
    expect(canRunOnDeviceModel, isTrue);
  });

  test('the Windows app keeps its database in a file that survives a restart', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.windows;
    final dir = await Directory.systemTemp.createTemp('sarisari_windows_');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(pathProvider, (call) async => dir.path);
    addTearDown(() async {
      debugDefaultTargetPlatformOverride = null;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(pathProvider, null);
      await dir.delete(recursive: true);
    });

    expect(isDesktopApp, isTrue);
    expect(takesPhotosWithCamera, isFalse);
    expect(canRunOnDeviceModel, isFalse);

    final path = await deviceDatabasePath('sarisari_pro.db');
    expect(path, p.join(dir.path, 'sarisari_pro.db'));
    final factory = deviceDatabaseFactory();
    expect(factory, same(databaseFactoryFfi));

    var db = await DatabaseHelper.instance.openForTesting(factory, path);
    await db.insert('categories', {'name': 'Canned goods', 'created_at': '2026-12-12T00:00:00Z'});
    await db.close();

    // Close the app and open it again: the data is still there, no internet needed.
    db = await DatabaseHelper.instance.openForTesting(factory, path);
    final rows = await db.query('categories', where: 'name = ?', whereArgs: ['Canned goods']);
    expect(rows, hasLength(1));
    await db.close();
    expect(File(path).existsSync(), isTrue);
  });

  Widget app(Widget child) => Sizer(
        builder: (context, orientation, deviceType) => MaterialApp(home: Scaffold(body: child)),
      );

  testWidgets('Windows: scanning a product chooses a photo file', (tester) async {
    var chose = 0;
    await tester.pumpWidget(app(ProductScanCard(
      scanning: false,
      onTakePhoto: () => fail('there is no camera on Windows'),
      onChooseFromGallery: () => chose++,
    )));

    expect(find.text('Take photo'), findsNothing);
    expect(find.text('Gallery'), findsNothing);
    await tester.tap(find.text('Choose photo'));
    expect(chose, 1);
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));

  testWidgets('phones still offer the camera and the gallery', (tester) async {
    await tester.pumpWidget(app(const ProductScanCard(scanning: false)));
    expect(find.text('Take photo'), findsOneWidget);
    expect(find.text('Gallery'), findsOneWidget);
  });

  testWidgets('Windows: a USB barcode scanner types the code into the scan box', (tester) async {
    String? scanned;
    await tester.pumpWidget(app(Builder(
      builder: (context) => TextButton(
        onPressed: () async => scanned = await BarcodeScannerService().scanBarcode(context),
        child: const Text('Scan'),
      ),
    )));

    await tester.tap(find.text('Scan'));
    await tester.pumpAndSettle();
    expect(find.text('Scan the product with a USB barcode scanner, or type the code.'), findsOneWidget);

    // A scanner sends the digits and then Enter.
    await tester.enterText(find.byKey(const Key('typed_barcode_field')), '4800016644290');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();

    expect(scanned, '4800016644290');
  }, variant: TargetPlatformVariant.only(TargetPlatform.windows));
}
