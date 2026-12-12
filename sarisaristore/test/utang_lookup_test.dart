import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/core/cashier_assistant.dart';
import 'package:sarisari_pro/core/utang_lookup.dart';
import 'package:sarisari_pro/data/database/database_helper.dart';
import 'package:sarisari_pro/services/local_utang_answer.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

UtangEntryInput e(String id, String type, double amount, int day, {String? ref, String? method}) => UtangEntryInput(
      id: id,
      type: type,
      amount: amount,
      occurredAt: DateTime(2026, 12, day),
      reference: ref,
      paymentMethod: method,
    );

void main() {
  group('openCredits', () {
    test('a payment pays the oldest utang first', () {
      final open = openCredits([
        e('c2', 'credit', 70, 2),
        e('c1', 'credit', 75, 1),
        e('p1', 'payment', 50, 3),
      ]);
      expect(open.map((o) => o.entry.id), ['c1', 'c2']);
      expect(open.first.remaining, 25);
      expect(open.last.remaining, 70);
    });

    test('a voided sale cancels its own utang, not the oldest', () {
      final open = openCredits([
        e('c1', 'credit', 75, 1, ref: 'TXN-1'),
        e('c2', 'credit', 40, 2, ref: 'TXN-2'),
        e('v2', 'payment', 40, 3, ref: 'TXN-2', method: 'void'),
      ]);
      expect(open.map((o) => o.entry.id), ['c1']);
      expect(open.single.remaining, 75);
    });

    test('fully paid utang is not listed', () {
      expect(openCredits([e('c1', 'credit', 20, 1), e('p1', 'payment', 20, 2)]), isEmpty);
    });
  });

  group('names', () {
    test('finds the name in a question', () {
      expect(nameInQuestion('magkano utang ni Aling Nena?'), 'nena');
      expect(nameInQuestion("How much does Nena Cruz owe and for what?"), 'nena cruz');
      expect(nameInQuestion("What's Mang Ben's utang?"), 'ben');
      expect(nameInQuestion('who owes utang?'), isNull);
    });

    test('a typo still matches', () {
      expect(nameScore('nina crus', 'Nena Cruz'), greaterThan(0.6));
      expect(nameScore('nena', 'Nena Cruz'), greaterThan(0.9));
      expect(nameScore('ben', 'Nena Cruz'), lessThan(0.5));
    });

    test('utang questions are spotted, and the phone parser leaves them alone', () {
      const parser = CashierAssistantParser();
      for (final q in ['magkano utang ni nena', 'how much does Nena owe and for what?', 'who owes utang?']) {
        expect(isUtangQuestion(q), isTrue, reason: q);
        final intent = parser.answer(q, const []).intent;
        expect(
          {CashierAssistantIntent.createSale, CashierAssistantIntent.addStock, CashierAssistantIntent.addExpense}
              .contains(intent),
          isFalse,
          reason: '$q -> $intent',
        );
      }
      expect(isUtangQuestion('sell 2 coke'), isFalse);
    });
  });

  group('answer from this phone', () {
    late Database db;

    setUp(() async {
      sqfliteFfiInit();
      db = await DatabaseHelper.instance.openForTesting(databaseFactoryFfiNoIsolate, inMemoryDatabasePath);
      final now = DateTime(2026, 12, 1).toIso8601String();
      await db.insert('products', {
        'id': 1, 'name': 'Lucky Me Pancit Canton', 'category': 'Noodles', 'cost_price': 12, 'selling_price': 15,
        'stock': 10, 'created_at': now, 'updated_at': now,
      });
      await db.insert('products', {
        'id': 2, 'name': 'Ligo Sardines 155g', 'category': 'Canned', 'cost_price': 20, 'selling_price': 25,
        'stock': 10, 'created_at': now, 'updated_at': now,
      });
      Future<void> sale(String number, int day, int productId, String name, int qty, double price) async {
        final id = await db.insert('transactions', {
          'transaction_number': number, 'total_amount': qty * price, 'total_profit': 0,
          'transaction_date': DateTime(2026, 12, day).toIso8601String(), 'payment_method': 'credit',
          'created_at': DateTime(2026, 12, day).toIso8601String(),
        });
        await db.insert('transaction_items', {
          'transaction_id': id, 'product_id': productId, 'product_name': name, 'unit_price': price,
          'cost_price': 0, 'quantity': qty, 'subtotal': qty * price, 'profit': 0,
        });
      }

      await sale('TXN-1', 1, 1, 'Lucky Me Pancit Canton', 5, 15);
      await sale('TXN-2', 2, 2, 'Ligo Sardines 155g', 2, 25);
      await db.insert('customers', {'id': 'cust-nena', 'name': 'Nena Cruz', 'balance': 75, 'updated_at': now});
      await db.insert('customers', {'id': 'cust-ben', 'name': 'Ben Reyes', 'balance': 0, 'updated_at': now});
      Future<void> entry(String id, String type, double amount, int day, String? ref) => db.insert('credit_entries', {
            'id': id, 'customer_id': 'cust-nena', 'entry_type': type, 'amount': amount, 'reference': ref,
            'payment_method': type == 'payment' ? 'cash' : null,
            'occurred_at': DateTime(2026, 12, day).toIso8601String(),
          });
      await entry('c1', 'credit', 75, 1, 'TXN-1');
      await entry('c2', 'credit', 50, 2, 'TXN-2');
      await entry('p1', 'payment', 50, 3, null);
    });

    tearDown(() => db.close());

    test("a customer's utang lists what is still unpaid and its products", () async {
      final text = await LocalUtangAnswer(database: db).answer('magkano utang ni Aling Nina Crus?');
      expect(text, contains('Nena Cruz owes ₱75.00'));
      expect(text, contains('₱25.00 (₱25.00 of ₱75.00 left)'));
      expect(text, contains('5 × Lucky Me Pancit Canton'));
      expect(text, contains('2 × Ligo Sardines 155g'));
      expect(text, contains('oldest utang first'));
    });

    test('who owes lists only customers with a balance', () async {
      final text = await LocalUtangAnswer(database: db).answer('who owes utang?');
      expect(text, contains('Nena Cruz: ₱75.00'));
      expect(text, isNot(contains('Ben')));
    });

    test('an unknown name says so', () async {
      final text = await LocalUtangAnswer(database: db).answer('utang ni Pedro');
      expect(text, contains("couldn't find"));
    });
  });
}
