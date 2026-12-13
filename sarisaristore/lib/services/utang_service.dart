import 'package:sqflite/sqflite.dart' as sqflite;

import '../data/database/database_helper.dart';
import 'live/live_sync_service.dart';
import 'shift_service.dart';

double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;

class Customer {
  const Customer({
    required this.id,
    required this.name,
    this.contact,
    this.note,
    this.creditLimit,
    required this.balance,
    this.lastActivityAt,
  });

  final String id;
  final String name;
  final String? contact;
  final String? note;
  final double? creditLimit;
  final double balance;
  final DateTime? lastActivityAt;

  bool get overLimit => creditLimit != null && balance > creditLimit!;

  factory Customer.fromRow(Map<String, Object?> row) => Customer(
        id: row['id'] as String,
        name: row['name'] as String,
        contact: row['contact'] as String?,
        note: row['note'] as String?,
        creditLimit: row['credit_limit'] == null ? null : _num(row['credit_limit']),
        balance: _num(row['balance']),
        lastActivityAt: DateTime.tryParse('${row['last_activity_at']}')?.toLocal(),
      );
}

class CreditEntry {
  const CreditEntry({
    required this.id,
    required this.type,
    required this.amount,
    this.paymentMethod,
    this.reference,
    this.note,
    this.cashierName,
    required this.occurredAt,
    required this.synced,
  });

  final String id;
  final String type;
  final double amount;
  final String? paymentMethod;
  final String? reference;
  final String? note;
  final String? cashierName;
  final DateTime occurredAt;
  final bool synced;

  bool get isPayment => type == 'payment';

  factory CreditEntry.fromRow(Map<String, Object?> row) => CreditEntry(
        id: row['id'] as String,
        type: row['entry_type'] as String,
        amount: _num(row['amount']),
        paymentMethod: row['payment_method'] as String?,
        reference: row['reference'] as String?,
        note: row['note'] as String?,
        cashierName: row['cashier_name'] as String?,
        occurredAt: DateTime.tryParse('${row['occurred_at']}')?.toLocal() ?? DateTime.now(),
        synced: row['synced'] == 1,
      );
}

/// Utang (store credit). Customers and their balances are shared by the
/// branch's phones through the server, so a customer who took goods on credit
/// during one cashier's shift can pay during another's.
class UtangService {
  UtangService({sqflite.Database? database}) : _override = database;
  final sqflite.Database? _override;

  Future<sqflite.Database> get _db async => _override ?? await DatabaseHelper.instance.database;

  Future<List<Customer>> customers({String query = '', bool owingOnly = false}) async {
    final db = await _db;
    final where = <String>['is_archived = 0'];
    final args = <Object?>[];
    if (query.trim().isNotEmpty) {
      where.add('(name LIKE ? OR contact LIKE ?)');
      args..add('%${query.trim()}%')..add('%${query.trim()}%');
    }
    if (owingOnly) where.add('balance > 0.004');
    final rows = await db.query(
      'customers',
      where: where.join(' AND '),
      whereArgs: args,
      orderBy: 'balance > 0.004 DESC, balance DESC, name COLLATE NOCASE',
    );
    return rows.map(Customer.fromRow).toList();
  }

  Future<Customer?> customer(String id) async {
    final db = await _db;
    final rows = await db.query('customers', where: 'id = ?', whereArgs: [id], limit: 1);
    return rows.isEmpty ? null : Customer.fromRow(rows.first);
  }

  Future<double> totalOutstanding() async {
    final db = await _db;
    final rows = await db.rawQuery('SELECT COALESCE(SUM(balance), 0) AS t FROM customers WHERE balance > 0');
    return _num(rows.first['t']);
  }

  Future<List<CreditEntry>> entries(String customerId) async {
    final db = await _db;
    final rows = await db.query(
      'credit_entries',
      where: 'customer_id = ?',
      whereArgs: [customerId],
      orderBy: 'occurred_at DESC',
    );
    return rows.map(CreditEntry.fromRow).toList();
  }

  Future<Customer> addCustomer({required String name, String? contact, String? note, double? creditLimit}) async {
    final trimmed = name.trim();
    if (trimmed.isEmpty) throw Exception('Enter the customer\'s name');
    final context = await LiveContext.load();
    final db = await _db;
    final dup = await db.query('customers', where: 'LOWER(name) = LOWER(?) AND is_archived = 0', whereArgs: [trimmed], limit: 1);
    if (dup.isNotEmpty) throw Exception('$trimmed is already on the list');
    final id = newLiveId();
    final now = DateTime.now().toIso8601String();
    await db.transaction((txn) async {
      await txn.insert('customers', {
        'id': id,
        'name': trimmed,
        'contact': contact?.trim().isEmpty ?? true ? null : contact!.trim(),
        'note': note?.trim().isEmpty ?? true ? null : note!.trim(),
        'credit_limit': creditLimit,
        'balance': 0,
        'updated_at': now,
      });
      await Outbox.add(
        txn,
        'customer',
        {'id': id, 'name': trimmed, 'contact': contact, 'note': note, 'creditLimit': creditLimit},
        branchKey: context?.branchKey ?? '',
      );
    });
    LiveSyncService.instance.kick();
    return (await customer(id))!;
  }

  /// Adds utang (inside the sale's database transaction when given).
  ///
  /// [items] are the sale's lines ({productId, name, quantity, unitPrice,
  /// subtotal}); they go to the server with the entry so the store can see
  /// what the utang is for.
  Future<void> addCredit(
    String customerId,
    double amount, {
    String? reference,
    String? note,
    List<Map<String, dynamic>>? items,
    sqflite.DatabaseExecutor? executor,
    LiveContext? context,
  }) async {
    await _entry(customerId, 'credit', amount,
        reference: reference, note: note, items: items, executor: executor, context: context);
  }

  /// A credit sale was voided: take its utang off the customer's balance.
  Future<void> addVoidCredit(
    String customerId,
    double amount, {
    String? reference,
    required sqflite.DatabaseExecutor executor,
    LiveContext? context,
  }) async {
    await _entry(customerId, 'payment', amount,
        method: 'void', reference: reference, note: 'Sale voided', executor: executor, context: context);
  }

  /// The customer pays some or all of their utang.
  Future<void> recordPayment(String customerId, double amount, {String method = 'cash', String? note}) async {
    if (amount <= 0) throw Exception('Enter how much they paid');
    await _entry(customerId, 'payment', amount, method: method, note: note);
    LiveSyncService.instance.kick();
  }

  Future<void> _entry(
    String customerId,
    String type,
    double amount, {
    String? method,
    String? reference,
    String? note,
    List<Map<String, dynamic>>? items,
    sqflite.DatabaseExecutor? executor,
    LiveContext? context,
  }) async {
    final ctx = context ?? await LiveContext.load();
    final shiftId = ShiftService.instance.current?.id;
    final id = newLiveId();
    final now = DateTime.now().toIso8601String();
    Future<void> write(sqflite.DatabaseExecutor ex) async {
      await ex.insert('credit_entries', {
        'id': id,
        'customer_id': customerId,
        'entry_type': type,
        'amount': amount,
        'payment_method': method,
        'reference': reference,
        'note': note,
        'cashier_name': ctx?.userName,
        'shift_id': shiftId,
        'occurred_at': now,
        'synced': 0,
      });
      await ex.rawUpdate(
        'UPDATE customers SET balance = balance + ?, last_activity_at = ?, updated_at = ? WHERE id = ?',
        [type == 'credit' ? amount : -amount, now, now, customerId],
      );
      await Outbox.add(
        ex,
        'creditEntry',
        {
          'id': id,
          'customerId': customerId,
          'type': type,
          'amount': amount,
          if (method != null) 'paymentMethod': method,
          if (reference != null) 'reference': reference,
          if (note != null) 'note': note,
          if (items != null && items.isNotEmpty) 'items': items,
          if (shiftId != null) 'shiftId': shiftId,
          'occurredAt': now,
        },
        branchKey: ctx?.branchKey ?? '',
      );
    }

    if (executor != null) {
      await write(executor);
    } else {
      final db = await _db;
      await db.transaction(write);
    }
    if (shiftId != null) ShiftService.instance.reportProgress();
  }
}
