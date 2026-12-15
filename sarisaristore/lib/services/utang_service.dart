import 'package:sqflite/sqflite.dart' as sqflite;

import '../core/api_client.dart';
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

/// One product taken on utang.
class UtangLine {
  const UtangLine({
    required this.name,
    required this.quantity,
    required this.unitPrice,
    required this.subtotal,
    this.priceEstimated = false,
    this.imagePath,
    this.serverProductId,
    this.imageVersion,
  });

  final String name;
  final int quantity;
  final double unitPrice;
  final double subtotal;

  /// The server rebuilt this line from an older sale, with today's price.
  final bool priceEstimated;

  /// The product's photo on this phone, if it has one.
  final String? imagePath;

  /// The product's id on the server, and its picture version there (null
  /// when the server has no picture), for showing the owner's photo.
  final String? serverProductId;
  final String? imageVersion;

  bool get hasLocalPhoto => imagePath != null && imagePath!.trim().isNotEmpty;
  bool get hasServerPhoto =>
      serverProductId != null && serverProductId!.isNotEmpty && imageVersion != null && imageVersion!.isNotEmpty;

  UtangLine withServerPhoto(String? productId, String? version) => UtangLine(
        name: name,
        quantity: quantity,
        unitPrice: unitPrice,
        subtotal: subtotal,
        priceEstimated: priceEstimated,
        imagePath: imagePath,
        serverProductId: productId ?? serverProductId,
        imageVersion: version,
      );
}

/// What each utang was for, keyed by credit entry id.
///
/// Lines from this phone's own sale ([local]) are exact and come first. The
/// server's lines ([server]) cover utang taken on the branch's other phones
/// and, for older entries, lines rebuilt from the sale's stock. A local line
/// with no photo on the phone takes the server's picture of the same product.
Map<String, List<UtangLine>> mergeUtangLines(
  Map<String, List<UtangLine>> local,
  Map<String, List<UtangLine>> server,
) {
  final versions = <String, String>{};
  for (final lines in server.values) {
    for (final l in lines) {
      if (l.hasServerPhoto) versions[l.serverProductId!] = l.imageVersion!;
    }
  }
  final out = <String, List<UtangLine>>{};
  for (final id in {...server.keys, ...local.keys}) {
    final mine = local[id];
    if (mine != null && mine.isNotEmpty) {
      out[id] = [
        for (final l in mine)
          !l.hasLocalPhoto && l.serverProductId != null && versions.containsKey(l.serverProductId)
              ? l.withServerPhoto(l.serverProductId, versions[l.serverProductId])
              : l,
      ];
    } else if (server[id] != null && server[id]!.isNotEmpty) {
      out[id] = server[id]!;
    }
  }
  return out;
}

/// One customer's utang history from the server (GET /live/customers/:id/entries).
typedef CustomerEntriesFetch = Future<List<Map<String, dynamic>>> Function(String customerId);

Future<List<Map<String, dynamic>>> _fetchCustomerEntries(String customerId) async {
  final response = await apiClient.get('/live/customers/$customerId/entries');
  final entries = (response.data as Map)['entries'] as List? ?? const [];
  return entries.map((e) => Map<String, dynamic>.from(e as Map)).toList();
}

/// Utang (store credit). Customers and their balances are shared by the
/// branch's phones through the server, so a customer who took goods on credit
/// during one cashier's shift can pay during another's.
class UtangService {
  UtangService({sqflite.Database? database, CustomerEntriesFetch? fetchEntries})
      : _override = database,
        _fetchEntries = fetchEntries ?? _fetchCustomerEntries;
  final sqflite.Database? _override;
  final CustomerEntriesFetch _fetchEntries;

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

  /// The products of each utang that was sold on this phone, from the sale
  /// itself, with the phone's own product photos. Keyed by credit entry id.
  Future<Map<String, List<UtangLine>>> localLines(List<CreditEntry> entries) async {
    final byRef = <String, List<String>>{};
    for (final e in entries) {
      final ref = e.reference;
      if (e.isPayment || ref == null || ref.isEmpty) continue;
      byRef.putIfAbsent(ref, () => []).add(e.id);
    }
    if (byRef.isEmpty) return {};
    final db = await _db;
    final refs = byRef.keys.toList();
    final rows = await db.rawQuery(
      'SELECT t.transaction_number AS ref, ti.product_name, ti.quantity, ti.unit_price, ti.subtotal, '
      'p.image_path, p.server_id '
      'FROM transaction_items ti '
      'JOIN transactions t ON t.id = ti.transaction_id '
      'LEFT JOIN products p ON p.id = ti.product_id '
      'WHERE t.transaction_number IN (${List.filled(refs.length, '?').join(', ')}) '
      'ORDER BY ti.id',
      refs,
    );
    final out = <String, List<UtangLine>>{};
    for (final r in rows) {
      final line = UtangLine(
        name: r['product_name'] as String,
        quantity: (r['quantity'] as num).toInt(),
        unitPrice: _num(r['unit_price']),
        subtotal: _num(r['subtotal']),
        imagePath: r['image_path'] as String?,
        serverProductId: r['server_id'] as String?,
      );
      for (final id in byRef[r['ref']] ?? const <String>[]) {
        out.putIfAbsent(id, () => []).add(line);
      }
    }
    return out;
  }

  /// The products of each of this customer's utang as the server knows them
  /// (every phone in the branch, older entries rebuilt from the sale's stock).
  /// Products that have a photo on this phone use it. Throws when offline.
  Future<Map<String, List<UtangLine>>> serverLines(String customerId) async {
    final entries = await _fetchEntries(customerId);
    final raw = <String, List<Map<String, dynamic>>>{};
    final productIds = <String>{};
    for (final e in entries) {
      if (e['entry_type'] != 'credit') continue;
      final items = (e['items'] as List? ?? const []).map((i) => Map<String, dynamic>.from(i as Map)).toList();
      raw['${e['id']}'] = items;
      for (final i in items) {
        final pid = i['product_id'];
        if (pid is String && pid.isNotEmpty) productIds.add(pid);
      }
    }
    final photos = <String, String>{};
    if (productIds.isNotEmpty) {
      final db = await _db;
      final ids = productIds.toList();
      final rows = await db.query(
        'products',
        columns: ['server_id', 'image_path'],
        where: 'server_id IN (${List.filled(ids.length, '?').join(', ')}) AND image_path IS NOT NULL AND image_path != \'\'',
        whereArgs: ids,
      );
      for (final r in rows) {
        photos[r['server_id'] as String] = r['image_path'] as String;
      }
    }
    return {
      for (final entry in raw.entries)
        entry.key: [
          for (final i in entry.value)
            UtangLine(
              name: '${i['product_name'] ?? 'Item'}',
              quantity: _num(i['quantity']).round(),
              unitPrice: _num(i['unit_price']),
              subtotal: _num(i['subtotal']),
              priceEstimated: i['price_estimated'] == true,
              imagePath: photos[i['product_id']],
              serverProductId: i['product_id'] as String?,
              imageVersion: i['image_updated_at'] == null ? null : '${i['image_updated_at']}',
            ),
        ],
    };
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
    String? entryId,
    String? sellingDevice,
    String? sellingShift,
    List<Map<String, dynamic>>? items,
    sqflite.DatabaseExecutor? executor,
    LiveContext? context,
  }) async {
    await _entry(customerId, 'credit', amount,
        entryId: entryId, sellingDevice: sellingDevice, sellingShift: sellingShift,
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
    String? entryId,
    String? sellingDevice,
    String? sellingShift,
    List<Map<String, dynamic>>? items,
    sqflite.DatabaseExecutor? executor,
    LiveContext? context,
  }) async {
    final ctx = context ?? await LiveContext.load();
    final shiftId = sellingShift ?? ShiftService.instance.current?.id;
    final id = entryId ?? newLiveId();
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
          if (sellingDevice != null) 'deviceId': sellingDevice,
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
