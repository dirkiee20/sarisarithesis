import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/data/database/database_helper.dart';
import 'package:sarisari_pro/services/utang_service.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

// The products behind each utang in a customer's history: from this phone's
// own sale first, otherwise from the server (other phones, older utang).
void main() {
  late Database db;

  setUp(() async {
    sqfliteFfiInit();
    db = await DatabaseHelper.instance.openForTesting(databaseFactoryFfiNoIsolate, inMemoryDatabasePath);
    final now = DateTime(2026, 12, 1).toIso8601String();
    await db.insert('products', {
      'id': 1, 'name': 'Lucky Me Pancit Canton', 'category': 'Noodles', 'cost_price': 12, 'selling_price': 15,
      'stock': 10, 'image_path': '/photos/canton.jpg', 'server_id': 'srv-canton', 'created_at': now, 'updated_at': now,
    });
    await db.insert('products', {
      'id': 2, 'name': 'Coke 1.5L', 'category': 'Drinks', 'cost_price': 60, 'selling_price': 75,
      'stock': 10, 'server_id': 'srv-coke', 'created_at': now, 'updated_at': now,
    });
    final txn = await db.insert('transactions', {
      'transaction_number': 'TXN-1', 'total_amount': 105, 'total_profit': 0,
      'transaction_date': now, 'payment_method': 'credit', 'created_at': now,
    });
    for (final item in [
      {'product_id': 1, 'product_name': 'Lucky Me Pancit Canton', 'unit_price': 15.0, 'quantity': 2, 'subtotal': 30.0},
      {'product_id': 2, 'product_name': 'Coke 1.5L', 'unit_price': 75.0, 'quantity': 1, 'subtotal': 75.0},
    ]) {
      await db.insert('transaction_items', {...item, 'transaction_id': txn, 'cost_price': 0, 'profit': 0});
    }
  });

  tearDown(() => db.close());

  CreditEntry entry(String id, String type, {String? ref}) => CreditEntry(
        id: id,
        type: type,
        amount: 105,
        reference: ref,
        occurredAt: DateTime(2026, 12, 1),
        synced: true,
      );

  test('utang sold on this phone lists its products with the phone\'s photos', () async {
    final lines = await UtangService(database: db).localLines([
      entry('c1', 'credit', ref: 'TXN-1'),
      entry('c2', 'credit', ref: 'TXN-FROM-OTHER-PHONE'),
      entry('p1', 'payment', ref: 'TXN-1'),
    ]);
    expect(lines.keys, ['c1']);
    expect(lines['c1']!.map((l) => '${l.quantity} × ${l.name} ${l.subtotal}'),
        ['2 × Lucky Me Pancit Canton 30.0', '1 × Coke 1.5L 75.0']);
    expect(lines['c1']!.first.imagePath, '/photos/canton.jpg');
    expect(lines['c1']!.last.hasLocalPhoto, isFalse);
    expect(lines['c1']!.last.serverProductId, 'srv-coke');
  });

  test('utang from another phone comes from the server, with local photos where the phone has them', () async {
    final service = UtangService(
      database: db,
      fetchEntries: (_) async => [
        {
          'id': 'c2',
          'entry_type': 'credit',
          'items': [
            {'product_id': 'srv-canton', 'product_name': 'Lucky Me Pancit Canton', 'quantity': 3, 'unit_price': 15,
             'subtotal': 45, 'price_estimated': false, 'image_updated_at': null},
            {'product_id': 'srv-coke', 'product_name': 'Coke 1.5L', 'quantity': 1, 'unit_price': 75,
             'subtotal': 75, 'price_estimated': true, 'image_updated_at': '2026-12-10T02:00:00.000Z'},
          ],
        },
        {'id': 'p9', 'entry_type': 'payment'},
      ],
    );
    final server = await service.serverLines('cust-1');
    expect(server.keys, ['c2']);
    final canton = server['c2']!.first;
    final coke = server['c2']!.last;
    expect(canton.imagePath, '/photos/canton.jpg');
    expect(coke.hasLocalPhoto, isFalse);
    expect(coke.hasServerPhoto, isTrue);
    expect(coke.priceEstimated, isTrue);
  });

  test('a local line without a photo takes the server picture of the same product', () {
    const local = {
      'c1': [
        UtangLine(name: 'Coke 1.5L', quantity: 1, unitPrice: 75, subtotal: 75, serverProductId: 'srv-coke'),
      ],
    };
    const server = {
      'c1': [
        UtangLine(name: 'Coke', quantity: 1, unitPrice: 70, subtotal: 70, serverProductId: 'srv-coke', imageVersion: 'v1'),
      ],
      'c2': [UtangLine(name: 'Bread', quantity: 2, unitPrice: 10, subtotal: 20)],
      'c3': <UtangLine>[],
    };
    final merged = mergeUtangLines(local, server);
    expect(merged.keys.toSet(), {'c1', 'c2'});
    // This phone's own sale wins (its name and price), with the server's picture.
    expect(merged['c1']!.single.name, 'Coke 1.5L');
    expect(merged['c1']!.single.unitPrice, 75);
    expect(merged['c1']!.single.imageVersion, 'v1');
    expect(merged['c2']!.single.name, 'Bread');
  });
}
