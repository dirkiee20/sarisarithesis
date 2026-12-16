import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/core/pos_rules.dart';
import 'package:sarisari_pro/core/staff_role.dart';
import 'package:sarisari_pro/services/thermal_printer.dart';
import 'package:sarisari_pro/services/summary_sync_service.dart';
import 'package:sarisari_pro/data/database/database_helper.dart';
import 'package:sarisari_pro/data/models/transaction_model.dart';
import 'package:sarisari_pro/data/models/transaction_item_model.dart';
import 'package:sarisari_pro/data/repositories/transaction_repository.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('offers match barcode and complete pairs only', () {
    const lines = [
      PriceLine(56000, quantity: 5, barcode: 'A'),
      PriceLine(11200, barcode: 'B')
    ];
    final pair =
        Ticket(lines, const Offer('Pair', 'bogo', 1, barcode: 'A'), 12);
    expect(pair.amounts, [33600, 11200]);
    expect(pair.vat, 4800);
    expect(
        Ticket(lines, const Offer('Half', 'percent', 50, barcode: 'B'), 12)
            .amounts,
        [56000, 5600]);
    expect(
        Ticket(lines, const Offer('Less', 'fixed', 999, barcode: 'B'), 0)
            .amounts,
        [56000, 0]);
    expect(
        Ticket(lines, const Offer('Pair', 'bogo', 1, barcode: 'B'), 0).discount,
        0);
    expect(Ticket(const [PriceLine(4), PriceLine(4)], null, 12).vat, 1);
  });
  test('inventory cannot sell even with stale permissions', () {
    StaffRole.set('inventory');
    StaffRole.overrides = {'checkout': true, 'reports': true};
    expect(StaffRole.allows('checkout'), isFalse);
    expect(StaffRole.allows('reports'), isFalse);
    expect(StaffRole.allows('stock'), isTrue);
    StaffRole.overrides = {};
    StaffRole.set('owner');
  });
  test('mixed basket removes VAT only from eligible products, then takes 20%',
      () {
    for (final type in ['senior', 'pwd']) {
      final ticket = Ticket(const [
        PriceLine(11200, eligible: true),
        PriceLine(11200),
        PriceLine(5000, eligible: true, standard: false)
      ], Offer(type, type, 20), 12);
      expect(ticket.amounts, [8000, 11200, 4000]);
      expect(ticket.relief, 1200);
      expect(ticket.vat, 1200);
      expect(ticket.excluded, 12000);
      expect(ticket.discount, 3000);
    }
  });
  test('fixed amount applies once, is capped, and rounding preserves totals',
      () {
    const lines = [PriceLine(101), PriceLine(101), PriceLine(101)];
    expect(Ticket(lines, const Offer('Sale', 'fixed', 1), 0).amounts,
        [68, 67, 68]);
    expect(Ticket(lines, const Offer('Sale', 'fixed', 10), 0).total, 0);
    expect(Ticket(lines, const Offer('Sale', 'percent', 10), 0).total, 273);
  });
  test('receipt printer packs ESC/POS pixels and limits network targets', () {
    expect(ThermalPrinter.local('192.168.1.25'), isTrue);
    expect(ThermalPrinter.local('127.0.0.1'), isFalse);
    expect(ThermalPrinter.local('8.8.8.8'), isFalse);
    expect(
        ThermalPrinter.raster(
            Uint8List.fromList([0, 0, 0, 255, 255, 255, 255, 255]), 2, 1),
        [29, 118, 48, 0, 1, 0, 1, 0, 128]);
  });
  test(
      'checkout saves tax and discount snapshots and rolls back a revoked offer',
      () async {
    sqfliteFfiInit();
    final db = await DatabaseHelper.instance
        .openForTesting(databaseFactoryFfiNoIsolate, inMemoryDatabasePath);
    DatabaseHelper.useForTesting(db);
    addTearDown(() async {
      DatabaseHelper.useForTesting(null);
      await db.close();
    });
    SharedPreferences.setMockInitialValues({
      'auth_user_id': 'a',
      'auth_user_role': 'cashier',
      'auth_tenant_id': 't'
    });
    final prefs = await SharedPreferences.getInstance();
    await StaffRole.load();
    await PosRules.save(prefs, 't', {
      'paper': 58,
      'taxType': 'vat',
      'vatRate': 12,
      'discounts': [
        {'name': 'Senior', 'enabled': true, 'value': 20, 'type': 'senior'}
      ]
    });
    final now = DateTime.now();
    final id = await db.insert('products', {
      'name': 'Item',
      'category': 'General',
      'cost_price': 50,
      'selling_price': 112,
      'benefit_eligible': 1,
      'stock': 3,
      'created_at': now.toIso8601String(),
      'updated_at': now.toIso8601String()
    });
    final repo = TransactionRepository();
    Future<int> sell() => repo.createTransaction(
        TransactionModel(totalProfit: 0, totalAmount: 0, paymentAmount: 100),
        [
          TransactionItemModel(
              transactionId: 0,
              productId: id,
              productName: 'Item',
              unitPrice: 112,
              costPrice: 50,
              quantity: 1,
              subtotal: 112,
              profit: 62)
        ],
        offer: PosRules.offers.single,
        expectedCents: 8000);
    await expectLater(sell(), throwsStateError);
    await StaffRole.sync(prefs, {'discounts': true});
    final result = await repo.getTransactionById(await sell());
    expect(result!.totalAmount, 80);
    expect(result.totalProfit, 30);
    expect(result.changeAmount, 20);
    expect(result.vatRelief, 12);
    expect(result.discount, 20);
    expect((await db.query('products')).single['stock'], 2);
    final day = DateTime(now.year, now.month, now.day);
    final payload = await SummarySyncService()
        .buildSummaryPayload(day, day.add(const Duration(days: 1)));
    expect(payload['sales']['discountTotal'], 20);
    expect(payload['sales']['netRevenue'], 80);
    expect(payload['metadata']['vatExcluded'], 80);
    await prefs.setString('auth_user_id', 'b');
    expect(await repo.getTransactionById(result.id!), isNull);
    await StaffRole.sync(
        prefs, {'reports': true, 'products': true, 'stock': true});
    expect(StaffRole.allows('products'), isFalse);
    expect(StaffRole.allows('stock'), isFalse);
    expect(await repo.getTransactionById(result.id!), isNull);
    StaffRole.set('manager');
    expect((await repo.getTransactionById(result.id!))!.totalAmount, 80);
  });
}
