// A receipt for one sale: the store's header and TIN from the cached
// subscription, the sale's lines and payment, a PDF to print or share, and
// the Sales list that opens past receipts.
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pdf/pdf.dart';
import 'package:sarisari_pro/data/database/database_helper.dart';
import 'package:sarisari_pro/presentation/receipt/receipt_screen.dart';
import 'package:sarisari_pro/presentation/sales_history/sales_history_screen.dart';
import 'package:sarisari_pro/routes/app_routes.dart';
import 'package:sarisari_pro/services/receipt_service.dart';
import 'package:sarisari_pro/theme/app_theme.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sizer/sizer.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'support/test_fonts.dart';

late Database db;

const vatStore = {
  'store': {'name': "Aling Nena's Store", 'address': '12 Rizal St, Cebu City', 'phone': '0917 000 0000'},
  'tax': {'tin': '123-456-789-000', 'taxType': 'vat', 'taxTypeLabel': 'VAT-registered (12%)'},
};

Future<void> settle(WidgetTester tester, [int rounds = 6]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future.delayed(const Duration(milliseconds: 30)));
    await tester.pump(const Duration(milliseconds: 100));
  }
}

/// Saves a sale the way checkout does and returns its id.
Future<int> addSale({
  required String number,
  required DateTime at,
  required List<(String, double, int)> lines,
  String method = 'cash',
  double? paid,
  String? customer,
  String? cashier = 'Angel',
}) async {
  final total = lines.fold<double>(0, (sum, l) => sum + l.$2 * l.$3);
  final payment = paid ?? total;
  final id = await db.insert('transactions', {
    'transaction_number': number,
    'total_amount': total,
    'total_profit': 0,
    'transaction_date': at.toIso8601String(),
    'payment_method': method,
    'payment_amount': payment,
    'change_amount': method == 'credit' ? 0 : payment - total,
    'customer_name': customer,
    'cashier_name': cashier,
    'created_at': at.toIso8601String(),
  });
  for (final (name, price, qty) in lines) {
    await db.insert('transaction_items', {
      'transaction_id': id,
      'product_id': 1,
      'product_name': name,
      'unit_price': price,
      'cost_price': price * 0.8,
      'quantity': qty,
      'subtotal': price * qty,
      'profit': price * 0.2 * qty,
    });
  }
  return id;
}

Future<void> openDb(WidgetTester? tester) async {
  Future<void> open() async {
    db = await DatabaseHelper.instance.openForTesting(databaseFactoryFfiNoIsolate, inMemoryDatabasePath);
  }

  if (tester == null) {
    await open();
  } else {
    await tester.runAsync(open);
  }
  DatabaseHelper.useForTesting(db);
}

Future<void> pumpApp(WidgetTester tester, Widget home) async {
  tester.view.physicalSize = const Size(400 * 2, 900 * 2);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(Sizer(
    builder: (context, o, d) => MaterialApp(
      theme: AppTheme.lightTheme,
      home: home,
      routes: {AppRoutes.receipt: AppRoutes.routes[AppRoutes.receipt]!},
    ),
  ));
  await settle(tester);
}

Future<void> finish(WidgetTester tester) async {
  await tester.pumpWidget(const SizedBox());
  await settle(tester, 2);
  await tester.runAsync(() => db.close());
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() {
    serveInterFontForTests();
    ReceiptService.downloadFonts = false; // no internet in tests
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('plugins.flutter.io/path_provider'), (call) async => '/tmp');
  });

  group('store details', () {
    test('come from the cached subscription, with the VAT label for a VAT store', () async {
      SharedPreferences.setMockInitialValues({
        'store_subscription_json': jsonEncode(vatStore),
        'auth_branch_name': 'Public Market',
      });
      final store = await ReceiptStore.load();
      expect(store.name, "Aling Nena's Store");
      expect(store.branchName, 'Public Market');
      expect(store.address, '12 Rizal St, Cebu City');
      expect(store.tin, '123-456-789-000');
      expect(store.tinLabel, 'VAT Reg. TIN');
    });

    test('fall back to the signed-in store name, Non-VAT, with no TIN line', () async {
      SharedPreferences.setMockInitialValues({'auth_tenant_name': 'Tindahan ni Juan'});
      final store = await ReceiptStore.load();
      expect(store.name, 'Tindahan ni Juan');
      expect(store.tin, isNull);
      expect(store.tinLabel, 'Non-VAT Reg. TIN');
    });
  });

  group('receipt data and PDF', () {
    setUp(() => SharedPreferences.setMockInitialValues({'store_subscription_json': jsonEncode(vatStore)}));
    tearDown(() async => db.close());

    test('a cash sale has its change, and an utang sale what is still owed', () async {
      await openDb(null);
      final cash = await addSale(
        number: 'TXN-1',
        at: DateTime(2026, 12, 12, 9, 30),
        lines: [('Coca-Cola Mismo 290ml', 16, 2), ('Nescafe Classic Sachet', 7, 1)],
        paid: 50,
      );
      final utang = await addSale(
        number: 'TXN-2',
        at: DateTime(2026, 12, 12, 10),
        lines: [('Lucky Me Pancit Canton', 15, 4)],
        method: 'credit',
        paid: 20,
        customer: 'Mang Tonyo',
      );

      final service = ReceiptService();
      final a = (await service.load(cash))!;
      expect(a.sale.totalAmount, 39);
      expect(a.change, 11);
      expect(a.itemCount, 3);
      expect(a.paymentLabel, 'Cash');
      expect(a.sale.cashierName, 'Angel');
      expect(a.fileName, 'receipt-TXN-1.pdf');

      final b = (await service.load(utang))!;
      expect(b.isUtang, isTrue);
      expect(b.paid, 20);
      expect(b.onUtang, 40);
      expect(b.change, 0);

      expect(await service.load(999), isNull);
    });

    test('the PDF is made for a receipt printer and for a full page', () async {
      await openDb(null);
      final id = await addSale(
        number: 'TXN-3',
        at: DateTime(2026, 12, 12, 11),
        lines: [('Bear Brand Swak 33g', 12.5, 2)],
      );
      final service = ReceiptService();
      final data = (await service.load(id))!;
      for (final format in [null, PdfPageFormat.roll80, PdfPageFormat.a4]) {
        final bytes = await service.buildPdf(data, format: format);
        expect(String.fromCharCodes(bytes.take(5)), '%PDF-');
        expect(bytes.length, greaterThan(800));
      }
    });
  });

  group('screens', () {
    testWidgets('the receipt shows the store, TIN, lines, utang and the not-official notice', (tester) async {
      SharedPreferences.setMockInitialValues({'store_subscription_json': jsonEncode(vatStore)});
      await openDb(tester);
      late int id;
      await tester.runAsync(() async {
        id = await addSale(
          number: 'TXN-4',
          at: DateTime(2026, 12, 12, 14, 5),
          lines: [('Lucky Me Pancit Canton', 15, 4)],
          method: 'credit',
          paid: 20,
          customer: 'Mang Tonyo',
        );
      });
      await pumpApp(tester, ReceiptScreen(transactionId: id));

      expect(find.text('Receipt'), findsOneWidget);
      expect(find.text("Aling Nena's Store"), findsOneWidget);
      expect(find.text('VAT Reg. TIN: 123-456-789-000'), findsOneWidget);
      expect(find.text('TXN-4'), findsOneWidget);
      expect(find.text('Angel'), findsOneWidget);
      expect(find.text('Mang Tonyo'), findsOneWidget);
      expect(find.text('4 x ₱15.00'), findsOneWidget);
      expect(find.text('Subtotal'), findsOneWidget);
      expect(find.text('₱60.00'), findsNWidgets(3)); // line, subtotal and total
      expect(find.text('On utang'), findsOneWidget);
      expect(find.text('₱40.00'), findsOneWidget);
      expect(find.text('Change'), findsNothing);
      expect(find.text('VAT-registered (12%)'), findsOneWidget);
      expect(find.text(receiptNotOfficialLine), findsOneWidget);
      expect(find.byKey(const Key('receipt-print')), findsOneWidget);
      expect(find.byKey(const Key('receipt-share')), findsOneWidget);
      expect(find.byKey(const Key('receipt-done')), findsNothing); // only right after a sale
      await finish(tester);
    });

    testWidgets('Sales lists the day\'s sales and opens a receipt', (tester) async {
      SharedPreferences.setMockInitialValues({'store_subscription_json': jsonEncode(vatStore)});
      await openDb(tester);
      final today = DateTime.now();
      await tester.runAsync(() async {
        await addSale(
          number: 'TXN-OLD',
          at: today.subtract(const Duration(days: 1)),
          lines: [('SkyFlakes Crackers', 10, 1)],
        );
        await addSale(
          number: 'TXN-TODAY',
          at: DateTime(today.year, today.month, today.day, 0, 5),
          lines: [('Coca-Cola Mismo 290ml', 16, 2)],
          method: 'gcash',
          paid: 32,
        );
      });
      await pumpApp(tester, const SalesHistoryScreen());

      expect(find.textContaining('TXN-TODAY'), findsOneWidget);
      expect(find.textContaining('TXN-OLD'), findsNothing);
      expect(find.text('1 sale · ₱32.00'), findsOneWidget);
      expect(find.byKey(const Key('sales-next-day')), findsOneWidget);

      await tester.tap(find.textContaining('TXN-TODAY'));
      await settle(tester);
      expect(find.text('Receipt'), findsOneWidget);
      expect(find.text('GCash'), findsOneWidget);
      expect(find.text('2 x ₱16.00'), findsOneWidget);

      await tester.pageBack();
      await settle(tester);
      await tester.tap(find.byKey(const Key('sales-previous-day')));
      await settle(tester);
      expect(find.textContaining('TXN-OLD'), findsOneWidget);
      expect(find.textContaining('TXN-TODAY'), findsNothing);
      await finish(tester);
    });
  });
}
