import 'package:dio/dio.dart';
import 'package:sarisari_pro/core/staff_role.dart';
import 'package:sarisari_pro/widgets/custom_bottom_bar.dart';
import 'package:sarisari_pro/core/api_client.dart';
// Selling from the Products tab: swipe right or press + to add one, tap a
// product to pick how many (a tap alone adds nothing), swipe left to take one out, then pay at checkout and see the stock go down.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/data/database/database_helper.dart';
import 'package:sarisari_pro/presentation/products_tab/products.dart';
import 'package:sarisari_pro/routes/app_routes.dart';
import 'package:sarisari_pro/services/shift_service.dart';
import 'package:sarisari_pro/theme/app_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sizer/sizer.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'support/test_fonts.dart';

late Database db;

Future<void> settle(WidgetTester tester, [int rounds = 8]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<int> stockOf(WidgetTester tester, String name) async {
  late int stock;
  await tester.runAsync(() async {
    final rows = await db.query('products', where: 'name = ?', whereArgs: [name]);
    stock = rows.first['stock'] as int;
  });
  return stock;
}

Future<void> openProducts(WidgetTester tester, {String role='cashier'}) async {
  StaffRole.set(role);
  addTearDown(()=> StaffRole.set('owner'));
  SharedPreferences.setMockInitialValues({
    'auth_user_id': 'u1', 'auth_token':'test-only',
    'auth_user_name': 'Angel',
    'auth_user_role': role,
    // Selling needs an open shift.
    'current_shift': jsonEncode({
      'id': 's1',
      'user_id': 'u1',
      'cashier_name': 'Angel',
      'opening_cash': 500,
      'started_at': DateTime.now().toIso8601String(),
    }),
  });
  await tester.runAsync(() async {
    db = await DatabaseHelper.instance.openForTesting(databaseFactoryFfiNoIsolate, inMemoryDatabasePath);
    final now = DateTime.now().toIso8601String();
    for (final p in [
      ['Coca-Cola Mismo 290ml', 'Beverages', 13.0, 16.0, 3],
      ['SkyFlakes Crackers', 'Snacks', 7.5, 10.0, 0],
      ['Nescafe Classic Sachet', 'Beverages', 5.0, 7.0, 10],
    ]) {
      await db.insert('products', {
        'name': p[0], 'category': p[1], 'cost_price': p[2], 'selling_price': p[3],
        'stock': p[4], 'created_at': now, 'updated_at': now,
      });
    }
    DatabaseHelper.useForTesting(db);
    await db.execute("CREATE TABLE checkout_device (id INTEGER PRIMARY KEY,device TEXT,selling_shift TEXT, mode TEXT)");
    await db.execute("INSERT INTO checkout_device VALUES(1,'test-register','s1','active')");
    ShiftService.instance.resetForTesting();
    await ShiftService.instance.loadLocal();
  });
  DatabaseHelper.useForTesting(db);
  tester.view.physicalSize = const Size(400 * 2, 800 * 2);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(Sizer(
    builder: (context, o, d) => MaterialApp(
      theme: AppTheme.lightTheme,
      home: const ProductsTab(),
      routes: {
        AppRoutes.checkout: AppRoutes.routes[AppRoutes.checkout]!,
        AppRoutes.receipt: AppRoutes.routes[AppRoutes.receipt]!,
      },
    ),
  ));
  await settle(tester);
}

Future<void> swipe(WidgetTester tester, String name, {bool right = true}) async {
  await tester.drag(find.text(name), Offset(right ? 300 : -300, 0));
  await settle(tester, 12);
}

Future<void> finish(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await settle(tester, 3);
  await tester.pump(const Duration(seconds: 5)); // message timers
  await tester.runAsync(() => db.close());
}

void main() {
  setUpAll(() {
    serveInterFontForTests();
    // A checkout requires an authenticated register. Keep this widget test offline.
    apiClient.interceptors.insert(0,InterceptorsWrapper(onRequest:(o,h)=>h.reject(
      DioException(requestOptions:o,type:DioExceptionType.connectionError))));
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('plugins.flutter.io/path_provider'), (call) async => '/tmp');
  });

  testWidgets('inventory sees stock and editing but no sale actions', (tester) async {
    await openProducts(tester,role:'inventory');
    expect(CustomBottomBar.itemsFor(false).map((i)=>i.route),
      [AppRoutes.productsTab,AppRoutes.stockManagementTab,AppRoutes.account]);
    expect(find.byKey(const Key('quick-add-1')),findsNothing);
    expect(find.byTooltip('Cart'),findsNothing);
    await tester.tap(find.text('Nescafe Classic Sachet'));
    await settle(tester,4);
    expect(find.text('Edit product'),findsOneWidget);
    expect(find.text('Update stock'),findsOneWidget);
    expect(find.byKey(const Key('details-quantity')),findsNothing);
    await finish(tester);
  });

  testWidgets('swipe right and + add to the cart; swipe left takes one out; stock limits hold', (tester) async {
    await openProducts(tester);
    expect(find.byKey(const Key('cart-bar')), findsNothing);
    expect(find.textContaining('swipe right to add one'), findsOneWidget);
    expect(CustomBottomBar.itemsFor(false).map((i)=>i.route),isNot(contains(AppRoutes.stockManagementTab)));
    expect(find.byTooltip('Add Product'),findsNothing);

    await swipe(tester, 'Coca-Cola Mismo 290ml');
    expect(find.text('1 item in cart'), findsOneWidget);
    expect(find.text('₱16.00'), findsWidgets);

    await tester.tap(find.byKey(const Key('quick-add-1')));
    await settle(tester, 3);
    expect(find.text('2 items in cart'), findsOneWidget);

    await swipe(tester, 'Coca-Cola Mismo 290ml');
    expect(find.text('3 items in cart'), findsOneWidget);
    // Only 3 in stock.
    await swipe(tester, 'Coca-Cola Mismo 290ml');
    expect(find.text('3 items in cart'), findsOneWidget);
    expect(find.text('Only 3 Coca-Cola Mismo 290ml in stock'), findsOneWidget);

    await swipe(tester, 'Coca-Cola Mismo 290ml', right: false);
    expect(find.text('2 items in cart'), findsOneWidget);

    await swipe(tester, 'SkyFlakes Crackers');
    expect(find.text('SkyFlakes Crackers is out of stock'), findsOneWidget);
    expect(find.text('2 items in cart'), findsOneWidget);

    await swipe(tester, 'Nescafe Classic Sachet');
    expect(find.text('3 items in cart'), findsOneWidget);
    expect(find.text('₱39.00'), findsOneWidget);

    await tester.tap(find.text('Clear'));
    await settle(tester, 3);
    expect(find.byKey(const Key('cart-bar')), findsNothing);
    await finish(tester);
  });

  testWidgets('a tap opens the details and adds nothing until the button is pressed', (tester) async {
    await openProducts(tester);

    // A stray tap: the details open, the cart stays empty, closing adds nothing.
    await tester.tap(find.text('Nescafe Classic Sachet'));
    await settle(tester, 4);
    expect(find.byKey(const Key('product-details')), findsOneWidget);
    expect(find.byKey(const Key('cart-bar')), findsNothing);
    await tester.tapAt(const Offset(200, 40)); // outside the sheet
    await settle(tester, 4);
    expect(find.byKey(const Key('product-details')), findsNothing);
    expect(find.byKey(const Key('cart-bar')), findsNothing);

    // Pick 3 and add them.
    await tester.tap(find.text('Nescafe Classic Sachet'));
    await settle(tester, 4);
    await tester.tap(find.byKey(const Key('details-plus')));
    await tester.tap(find.byKey(const Key('details-plus')));
    await tester.pump();
    expect(find.text('Add 3 to cart · ₱21.00'), findsOneWidget);
    await tester.tap(find.byKey(const Key('details-add-to-cart')));
    await settle(tester, 4);
    expect(find.text('3 items in cart'), findsOneWidget);

    // Open it again: it starts at what the cart holds; down to 0 takes it out.
    await tester.tap(find.text('Nescafe Classic Sachet'));
    await settle(tester, 4);
    expect(find.text('Keep 3 in cart'), findsOneWidget);
    for (var i = 0; i < 3; i++) {
      await tester.tap(find.byKey(const Key('details-minus')));
    }
    await tester.pump();
    expect(find.text('Remove from cart'), findsOneWidget);
    await tester.tap(find.byKey(const Key('details-add-to-cart')));
    await settle(tester, 4);
    expect(find.byKey(const Key('cart-bar')), findsNothing);

    // Out of stock: nothing to add.
    await tester.tap(find.text('SkyFlakes Crackers'));
    await settle(tester, 4);
    expect(
      tester.widget<ElevatedButton>(find.byKey(const Key('details-add-to-cart'))).onPressed,
      isNull,
    );
    await finish(tester);
  });

  testWidgets('checkout with the exact amount sells the cart and lowers the stock', (tester) async {
    await openProducts(tester);
    await swipe(tester, 'Coca-Cola Mismo 290ml');
    await swipe(tester, 'Coca-Cola Mismo 290ml');
    await swipe(tester, 'Nescafe Classic Sachet');
    expect(find.text('₱39.00'), findsOneWidget);

    await tester.tap(find.byKey(const Key('checkout-button')));
    await settle(tester);
    expect(find.text('Cart (2)'), findsOneWidget);

    final complete = find.widgetWithText(ElevatedButton, 'Complete Purchase');
    // Cash is already chosen; no amount yet, so the button waits.
    expect(tester.widget<ElevatedButton>(complete).onPressed, isNull);
    await tester.tap(find.byKey(const Key('pay-exact')));
    await settle(tester, 2);
    expect(tester.widget<ElevatedButton>(complete).onPressed, isNotNull);

    await tester.tap(complete);
    await settle(tester, 12);

    // The sale's receipt shows in place of the checkout.
    expect(find.text('Cart (2)'), findsNothing);
    expect(find.text('Sale complete'), findsOneWidget);
    expect(find.text('THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE'), findsOneWidget);
    expect(find.text('2 x ₱16.00'), findsOneWidget);
    await tester.tap(find.byKey(const Key('receipt-done')));
    await settle(tester);

    // Back on Products, with the cart emptied.
    expect(find.text('Sale complete'), findsNothing);
    expect(find.byKey(const Key('cart-bar')), findsNothing);
    expect(await stockOf(tester, 'Coca-Cola Mismo 290ml'), 1);
    expect(await stockOf(tester, 'Nescafe Classic Sachet'), 9);
    await tester.runAsync(() async {
      final sales = await db.query('transactions');
      expect(sales, hasLength(1));
      expect(sales.first['total_amount'], 39.0);
    });
    await finish(tester);
  });

  testWidgets('items removed at checkout leave the cart; utang needs no payment amount', (tester) async {
    await openProducts(tester);
    await swipe(tester, 'Coca-Cola Mismo 290ml');
    await swipe(tester, 'Nescafe Classic Sachet');
    await tester.tap(find.byKey(const Key('checkout-button')));
    await settle(tester);

    await tester.tap(find.text('Credit'));
    await settle(tester, 2);
    expect(find.text('Down payment (optional)'), findsOneWidget);
    expect(find.text('Insufficient payment amount'), findsNothing);
    expect(
      tester.widget<ElevatedButton>(find.widgetWithText(ElevatedButton, 'Complete Purchase')).onPressed,
      isNotNull,
    );

    tester.state<NavigatorState>(find.byType(Navigator)).pop();
    await settle(tester);
    expect(find.text('2 items in cart'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('a product passed straight to checkout opens a one-product sale, not an empty cart', (tester) async {
    await openProducts(tester);
    final nav = tester.state<NavigatorState>(find.byType(Navigator));
    nav.pushNamed(AppRoutes.checkout, arguments: {
      'id': 1, 'name': 'Coca-Cola Mismo 290ml', 'category': 'Beverages', 'stock': 3, 'sellingPrice': '16.00',
    });
    await settle(tester);
    expect(find.text('Your cart is empty'), findsNothing);
    expect(find.text('Coca-Cola Mismo 290ml'), findsWidgets);
    await finish(tester);
  });
}
