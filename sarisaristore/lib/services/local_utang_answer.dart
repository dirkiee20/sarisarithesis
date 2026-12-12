import 'package:sqflite/sqflite.dart' as sqflite;

import '../core/utang_lookup.dart';
import '../data/database/database_helper.dart';
import 'utang_service.dart';

/// Utang answers from this phone's own data. The phone answers first; the
/// store assistant on the server is asked only when the phone can't.
class LocalUtangAnswer {
  LocalUtangAnswer({sqflite.Database? database}) : _override = database;
  final sqflite.Database? _override;

  Future<sqflite.Database> get _db async => _override ?? await DatabaseHelper.instance.database;

  Future<String> answer(String question) async =>
      await tryAnswer(question) ??
      'I couldn\'t find a customer named "${nameInQuestion(question)}" on this phone. '
          'Check the spelling, or open Utang to see everyone.';

  /// The answer from this phone's data, or null when the phone can't answer
  /// (the question names a customer the phone doesn't have).
  Future<String?> tryAnswer(String question) async {
    final utang = UtangService(database: _override);
    final name = nameInQuestion(question);
    if (name == null) return _owingList(await utang.customers(owingOnly: true));

    final all = await utang.customers();
    final ranked = [
      for (final c in all) (c, nameScore(name, c.name)),
    ]..sort((a, b) => b.$2.compareTo(a.$2));
    final matches = ranked.where((r) => r.$2 >= 0.5).toList();
    if (matches.isEmpty) return null;
    final best = matches.first;
    final close = matches.where((r) => r.$2 >= best.$2 - 0.05).toList();
    if (close.length > 1 && best.$2 < 1) {
      final names = close.take(4).map((r) => '${r.$1.name} (${peso(r.$1.balance)})').join(', ');
      return 'More than one customer fits "$name": $names. Which one do you mean?';
    }
    return describeCustomer(best.$1);
  }

  Future<String> describeCustomer(Customer customer) async {
    final db = await _db;
    final rows = await db.query('credit_entries', where: 'customer_id = ?', whereArgs: [customer.id]);
    final entries = [
      for (final r in rows)
        UtangEntryInput(
          id: r['id'] as String,
          type: r['entry_type'] as String,
          amount: (r['amount'] as num).toDouble(),
          occurredAt: DateTime.tryParse('${r['occurred_at']}')?.toLocal() ?? DateTime.now(),
          reference: r['reference'] as String?,
          paymentMethod: r['payment_method'] as String?,
        ),
    ];
    final open = openCredits(entries);
    final itemsByEntry = <String, List<UtangItemLine>>{};
    for (final o in open) {
      final ref = o.entry.reference;
      if (ref == null || ref.isEmpty) continue;
      final items = await db.rawQuery(
        'SELECT ti.product_name, ti.quantity, ti.subtotal FROM transaction_items ti '
        'JOIN transactions t ON t.id = ti.transaction_id WHERE t.transaction_number = ?',
        [ref],
      );
      itemsByEntry[o.entry.id] = [
        for (final i in items)
          UtangItemLine(
            name: i['product_name'] as String,
            quantity: (i['quantity'] as num).toDouble(),
            subtotal: (i['subtotal'] as num).toDouble(),
          ),
      ];
    }
    return describeUtang(name: customer.name, balance: customer.balance, open: open, itemsByEntry: itemsByEntry);
  }

  String _owingList(List<Customer> owing) {
    if (owing.isEmpty) return 'Nobody owes the store anything right now.';
    final total = owing.fold<double>(0, (s, c) => s + c.balance);
    final b = StringBuffer('${owing.length} customer${owing.length == 1 ? ' owes' : 's owe'} ${peso(total)} in all:');
    for (final c in owing.take(10)) {
      b.write('\n• ${c.name}: ${peso(c.balance)}${c.overLimit ? ' (over limit)' : ''}');
    }
    if (owing.length > 10) b.write('\n…and ${owing.length - 10} more in Utang.');
    return b.toString();
  }
}
