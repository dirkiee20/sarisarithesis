import '../../core/staff_role.dart';
import '../../core/pos_rules.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite/sqflite.dart' as sqflite;

import '../../core/api_client.dart';
import '../../data/database/database_helper.dart';
import '../device_branch_service.dart';

/// Random (version 4) UUIDs for records made on this phone, so the server and
/// other phones can refer to them before they are synced.
String newLiveId() {
  final r = Random.secure();
  final b = List<int>.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}

/// Who is using the phone and which branch it works in.
class LiveContext {
  const LiveContext({
    required this.userId,
    required this.userName,
    required this.role,
    required this.tenantId,
    required this.branchId,
  });

  final String userId;
  final String userName;
  final String role;
  final String tenantId;

  /// Null means "my branch" (the server decides: staff's own, owner's main).
  final String? branchId;

  bool get isOwner => role == 'owner';
  String get branchKey => branchId ?? '';

  static Future<LiveContext?> load() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('auth_token');
    if (token == null || token.isEmpty) return null;
    var userId = prefs.getString('auth_user_id');
    if (userId == null || userId.isEmpty) {
      // Signed in before the app stored the user id.
      try {
        final response = await apiClient.get('/auth/me');
        userId = ((response.data as Map)['user'] as Map)['id']?.toString();
        if (userId != null) await prefs.setString('auth_user_id', userId);
      } catch (_) {
        return null;
      }
    }
    if (userId == null) return null;
    final role = prefs.getString('auth_user_role') ?? 'owner';
    final branchId = role == 'owner'
        ? await DeviceBranchService().branchIdFor(DateTime.now())
        : prefs.getString('auth_branch_id');
    return LiveContext(
      userId: userId,
      userName: prefs.getString('auth_user_name') ?? 'Cashier',
      role: role,
      tenantId: prefs.getString('auth_tenant_id') ?? '',
      branchId: (branchId == null || branchId.isEmpty) ? null : branchId,
    );
  }
}

/// The server calls, swappable in tests.
abstract class LiveApi {
  Future<List<Map<String, dynamic>>> push(String? branchId, List<Map<String, dynamic>> items);
  Future<Map<String, dynamic>> changes(String? branchId, int since);
}

class DioLiveApi implements LiveApi {
  const DioLiveApi();

  @override
  Future<List<Map<String, dynamic>>> push(String? branchId, List<Map<String, dynamic>> items) async {
    final response = await apiClient.post('/live/push', data: {
      if (branchId != null) 'branchId': branchId,
      'items': items,
    });
    return ((response.data as Map)['results'] as List).map((r) => Map<String, dynamic>.from(r as Map)).toList();
  }

  @override
  Future<Map<String, dynamic>> changes(String? branchId, int since) async {
    final device = LiveSyncService.instance.checkoutDevice;
    final response = await apiClient.get('/live/changes', options: Options(
      headers: {if (device != null) 'X-Checkout-Device': device},
    ), queryParameters: {
      'pricingVersion': 2,
      'since': since,
      if (branchId != null) 'branchId': branchId,
    });
    return Map<String, dynamic>.from(response.data as Map);
  }
}

/// Changes waiting to reach the server, in the order they happened.
class Outbox {
  static Future<void> add(
    sqflite.DatabaseExecutor db,
    String kind,
    Map<String, dynamic> payload, {
    required String branchKey,
  }) async {
    await db.insert('sync_outbox', {
      'actor_id': (await SharedPreferences.getInstance()).getString('auth_user_id'),
      'id': newLiveId(),
      'kind': kind,
      'payload': jsonEncode(payload),
      'branch_key': branchKey,
      'created_at': DateTime.now().toIso8601String(),
    });
  }

  /// [priceScope] says where a changed selling price applies: 'branch' (this
  /// branch only) or 'store' (every branch). Left out when the price did not
  /// change.
  static Map<String, dynamic> productPayload(
    Map<String, Object?> row, {
    int? initialStock,
    bool deleted = false,
    String? priceScope,
  }) =>
      {
        'id': row['server_id'],
        'name': row['name'],
        'category': row['category'],
        'barcode': row['barcode'],
        'description': row['description'],
        'costPrice': row['cost_price'],
        'sellingPrice': row['selling_price'],
        'isDeleted': deleted,
        if (initialStock != null) 'initialStock': initialStock,
        if (priceScope != null) 'priceScope': priceScope,
      };

  /// Stops selling a product in this phone's branch only.
  static Future<void> addBranchRemoval(sqflite.DatabaseExecutor db, String serverId, {required String branchKey}) =>
      add(db, 'branchRemoval', {'id': newLiveId(), 'productId': serverId}, branchKey: branchKey);

  /// Queues a product's picture (a data: URL) for the server. It is sent
  /// after the product itself, in outbox order, by [LiveSyncService].
  static Future<void> addProductImage(
    sqflite.DatabaseExecutor db,
    int localProductId,
    String dataUrl, {
    required String branchKey,
  }) =>
      add(db, productImageKind, {'localId': localProductId, 'image': dataUrl}, branchKey: branchKey);

  /// Not sent with /live/push: uploaded on its own to the product's image.
  static const productImageKind = 'productImage';

  /// The product's server id, giving it one if it has none yet.
  static Future<String> serverIdFor(sqflite.DatabaseExecutor db, int productId) async {
    final rows = await db.query('products', columns: ['server_id'], where: 'id = ?', whereArgs: [productId], limit: 1);
    final existing = rows.isEmpty ? null : rows.first['server_id'] as String?;
    if (existing != null && existing.isNotEmpty) return existing;
    final id = newLiveId();
    await db.update('products', {'server_id': id}, where: 'id = ?', whereArgs: [productId]);
    return id;
  }
}

/// Keeps this phone's copy of the branch's products, stock and utang in step
/// with the server and the branch's other phones.
///
/// Every local change is written to the outbox in the same database
/// transaction as the change itself, then pushed right away. Every few
/// seconds the phone also pulls what other phones changed. Local stock is
/// always the server's count plus this phone's changes not yet sent.
class LiveSyncService extends ChangeNotifier {
  LiveSyncService._();
  static final LiveSyncService instance = LiveSyncService._();

  LiveApi api = const DioLiveApi();

  /// Uploads a product's picture with product maintenance access.
  Future<void> Function(String productId, String dataUrl) uploadImage = (productId, dataUrl) async {
    await apiClient.put('/live/products/$productId/image', data: {'image': dataUrl});
  };
  sqflite.Database? databaseOverride;
  Duration interval = const Duration(seconds: 10);

  Timer? _timer;
  Future<bool>? _running;
  bool _again = false;

  DateTime? lastSyncAt;
  String? lastError;

  /// Set while the server refuses this account (store suspended, account
  /// over the plan's user limit, branch closed). Sales stay on the phone.
  String? blockedMessage;
  bool online = false;
  int pending = 0;
  int rejected = 0;

  static const _blockingCodes = {'STORE_SUSPENDED', 'STORE_CANCELLED', 'PLAN_USER_LIMIT', 'BRANCH_CLOSED'};

  /// Bumps whenever pulled data changed local products or customers, so
  /// screens know to reload.
  int revision = 0;

  /// The branch's open shift as of the last pull (null: nobody on shift).
  Map<String, dynamic>? branchShift;
  bool shiftKnown = false;
  String? checkoutDevice;
  bool cashierOnDuty = false;
  bool cashierOnline = false;
  String? sellingName;

  /// Called after each pull with the branch's open shift.
  Future<void> Function(Map<String, dynamic>? shift, LiveContext context)? onShift;

  Future<sqflite.Database> get _db async => databaseOverride ?? await DatabaseHelper.instance.database;

  bool get running => _timer != null;

  void start() {
    _timer?.cancel();
    _timer = Timer.periodic(interval, (_) => kick());
    kick();
  }

  void stop() {
    _timer?.cancel();
    _timer = null;
    shiftKnown = false;
    branchShift = null;
    cashierOnDuty = false;
    cashierOnline = false;
    sellingName = null;
    online = false;
  }

  void kick() => unawaited(syncNow());

  /// Waits until no sync is running.
  Future<void> idle() async {
    while (_running != null) {
      await _running;
    }
  }

  /// Push waiting changes, then pull. Concurrent calls share one run and
  /// trigger one more right after it.
  Future<bool> syncNow() {
    if (_running != null) {
      _again = true;
      return _running!;
    }
    final run = _sync().whenComplete(() {
      _running = null;
      if (_again) {
        _again = false;
        kick();
      }
    });
    _running = run;
    return run;
  }

  Future<bool> _sync() async {
    final context = await LiveContext.load();
    if (context == null) return false;
    final prefs = await SharedPreferences.getInstance();
    try {
      if (prefs.getString('live_tenant') != context.tenantId) {
        for (final key in prefs.getKeys().where((k) => k.startsWith('live_cursor_')).toList()) {
          await prefs.remove(key);
        }
        await prefs.remove('live_stock_branch');
        await prefs.setString('live_tenant', context.tenantId);
      }
      final cursorKey = 'live_cursor_${context.branchKey}';
      final cursor = prefs.getInt(cursorKey) ?? 0;
      if (cursor == 0 && StaffRole.allows("products")) await _bootstrap(context, prefs);

      await _flush(context, prefs);
      final changes = await api.changes(context.branchId, cursor);
      if (prefs.getString('auth_user_id') != context.userId) return false;
      if(changes['userId']==context.userId && prefs.getString('auth_user_id')==context.userId){
        if (changes['role'] is String && changes['role'] != context.role) {
          StaffRole.set(changes['role']);
          await prefs.setString('auth_user_role', StaffRole.role);
        }
        await StaffRole.sync(prefs,changes['feature_access'] as Map?);
        if(changes['pos'] is Map)await PosRules.save(prefs,context.tenantId,changes['pos']);
      }
      final changed = await _apply(changes);
      await prefs.setInt(cursorKey, (changes['cursor'] as num?)?.toInt() ?? cursor);

      branchShift = changes['shift'] == null ? null : Map<String, dynamic>.from(changes['shift'] as Map);
      final open = (changes['openShifts'] as List? ?? const []).cast<Map>();
      final cashier = open.where((s) => s['shift_kind'] == 'cashier').firstOrNull;
      cashierOnDuty = cashier != null;
      cashierOnline = cashier?['checkout_online'] == true;
      sellingName = (branchShift?['selling'] == true) ? (branchShift?['cashier_name'])?.toString() : null;
      shiftKnown = true;
      // Skip if someone else signed in on this phone while this ran.
      if ((await SharedPreferences.getInstance()).getString('auth_user_id') == context.userId) {
        await onShift?.call(branchShift, context);
      }

      online = true;
      lastError = null;
      blockedMessage = null;
      lastSyncAt = DateTime.now();
      if (changed) revision++;
      await _countPending();
      notifyListeners();
      return true;
    } catch (e) {
      online = e is! DioException ||
          !(e.type == DioExceptionType.connectionError ||
              e.type == DioExceptionType.connectionTimeout ||
              e.type == DioExceptionType.receiveTimeout);
      lastError = e is DioException ? (e.response?.data is Map ? '${(e.response!.data as Map)['error']}' : e.message) : '$e';
      final data = e is DioException ? e.response?.data : null;
      blockedMessage = data is Map && _blockingCodes.contains(data['code']) ? '${data['error']}' : null;
      debugPrint('Live sync failed: $lastError');
      await _countPending();
      notifyListeners();
      return false;
    }
  }

  /// First sync of this branch on this phone: send the phone's catalog. Its
  /// stock counts only start the branch's stock if they are this branch's
  /// (an owner's phone that moved branches brings no counts along).
  Future<void> _bootstrap(LiveContext context, SharedPreferences prefs) async {
    final stockBranch = prefs.getString('live_stock_branch');
    final withStock = stockBranch == null || stockBranch == context.branchKey;
    final db = await _db;
    await db.transaction((txn) async {
      final rows = await txn.query('products', orderBy: 'id');
      for (final row in rows) {
        final serverId = await Outbox.serverIdFor(txn, row['id'] as int);
        await Outbox.add(
          txn,
          'product',
          Outbox.productPayload({...row, 'server_id': serverId}, initialStock: withStock ? row['stock'] as int : null),
          branchKey: context.branchKey,
        );
      }
    });
    await prefs.setString('live_stock_branch', context.branchKey);
  }

  Future<void> _flush(LiveContext context, SharedPreferences prefs) async {
    final db = await _db;
    while (true) {
      if (prefs.getString('auth_user_id') != context.userId) return;
      final rows = await db.query('sync_outbox',
          where: 'actor_id IS NULL OR actor_id = ?', whereArgs: [context.userId],
          orderBy: 'seq', limit: 200);
      if (rows.isEmpty) return;
      if (rows.first['kind'] == Outbox.productImageKind) {
        if (!await _sendImage(db, rows.first)) return; // try again next time
        continue;
      }
      final branchKey = rows.first['branch_key'] as String? ?? '';
      final batch = rows
          .takeWhile((r) =>
              (r['branch_key'] as String? ?? '') == branchKey && r['kind'] != Outbox.productImageKind)
          .toList();
      final items = batch
          .map((r) => {...jsonDecode(r['payload'] as String) as Map<String, dynamic>, 'kind': r['kind']})
          .toList();
      if (prefs.getString('auth_user_id') != context.userId) return;
      final results = await api.push(branchKey.isEmpty ? null : branchKey, items);

      for (var i = 0; i < batch.length; i++) {
        final row = batch[i];
        final result = i < results.length ? results[i] : const {'ok': false, 'retry': true};
        // Never drop a sale from the handover queue, even on a permanent refusal.
        final sale = items[i]['reason'] == 'sale' || items[i]['type'] == 'credit';
        if (result['ok'] != true && (result['retry'] == true || sale)) {
          await db.update(
            'sync_outbox',
            {'attempts': (row['attempts'] as int) + 1, 'last_error': '${result['error']}'},
            where: 'seq = ?',
            whereArgs: [row['seq']],
          );
          return; // keep the order; try again next time
        }
        if (result['ok'] != true) {
          rejected++;
          debugPrint('Server refused ${row['kind']}: ${result['error']}');
        }
        // A product another phone created first: use its id from now on.
        final productId = result['productId'];
        if (row['kind'] == 'product' && productId != null && productId != items[i]['id']) {
          await db.update('products', {'server_id': productId}, where: 'server_id = ?', whereArgs: [items[i]['id']]);
        }
        await db.delete('sync_outbox', where: 'seq = ?', whereArgs: [row['seq']]);
      }
    }
  }

  /// Sends one queued product picture. False when it should be tried again
  /// later (offline, server busy); a refusal (no permission, a deleted
  /// product, a bad file) drops it so the queue moves on.
  Future<bool> _sendImage(sqflite.Database db, Map<String, Object?> row) async {
    final payload = jsonDecode(row['payload'] as String) as Map<String, dynamic>;
    final local = await db.query('products',
        columns: ['server_id'], where: 'id = ?', whereArgs: [payload['localId']], limit: 1);
    final serverId = local.isEmpty ? null : local.first['server_id'] as String?;
    if (serverId != null && serverId.isNotEmpty) {
      try {
        await uploadImage(serverId, payload['image'] as String);
      } on DioException catch (e) {
        final code = e.response?.statusCode;
        if (code == null || code == 401 || code == 429 || code >= 500) {
          await db.update(
            'sync_outbox',
            {'attempts': (row['attempts'] as int) + 1, 'last_error': '${e.message}'},
            where: 'seq = ?',
            whereArgs: [row['seq']],
          );
          return false;
        }
        rejected++;
        debugPrint('Server refused the product picture: ${e.response?.data}');
      }
    }
    await db.delete('sync_outbox', where: 'seq = ?', whereArgs: [row['seq']]);
    return true;
  }

  Future<int> productCount() async {
    final db = await _db;
    return sqflite.Sqflite.firstIntValue(await db.rawQuery('SELECT COUNT(*) FROM products')) ?? 0;
  }

  Future<void> _countPending() async {
    final db = await _db;
    pending = sqflite.Sqflite.firstIntValue(await db.rawQuery('SELECT COUNT(*) FROM sync_outbox')) ?? 0;
  }

  /// Applies pulled changes. Returns whether anything local changed.
  Future<bool> _apply(Map<String, dynamic> changes) async {
    final products = (changes['products'] as List? ?? const []).cast<Map>();
    final aliases = (changes['aliases'] as List? ?? const []).cast<Map>();
    final customers = (changes['customers'] as List? ?? const []).cast<Map>();
    final entries = (changes['creditEntries'] as List? ?? const []).cast<Map>();
    if (products.isEmpty && aliases.isEmpty && customers.isEmpty && entries.isEmpty) return false;

    final db = await _db;
    var changed = false;
    await db.transaction((txn) async {
      for (final a in aliases) {
        await txn.update('products', {'server_id': a['product_id']}, where: 'server_id = ?', whereArgs: [a['alias_id']]);
      }

      // This phone's changes the server has not seen yet.
      final pendingStock = <String, int>{};
      final pendingCredit = <String, double>{};
      for (final row in await txn.query('sync_outbox', where: "kind IN ('movement', 'creditEntry')")) {
        final p = jsonDecode(row['payload'] as String) as Map<String, dynamic>;
        if (row['kind'] == 'movement') {
          pendingStock.update('${p['productId']}', (v) => v + (p['delta'] as num).toInt(),
              ifAbsent: () => (p['delta'] as num).toInt());
        } else {
          final amount = (p['amount'] as num).toDouble() * (p['type'] == 'credit' ? 1 : -1);
          pendingCredit.update('${p['customerId']}', (v) => v + amount, ifAbsent: () => amount);
        }
      }

      for (final p in products) {
        if (await _applyProduct(txn, Map<String, dynamic>.from(p), pendingStock)) changed = true;
      }

      final now = DateTime.now().toIso8601String();
      for (final c in customers) {
        final id = c['id'] as String;
        await txn.insert(
          'customers',
          {
            'id': id,
            'name': c['name'],
            'contact': c['contact'],
            'note': c['note'],
            'credit_limit': c['credit_limit'],
            'balance': (c['balance'] as num).toDouble() + (pendingCredit[id] ?? 0),
            'is_archived': c['is_archived'] == true ? 1 : 0,
            'last_activity_at': c['last_activity_at'],
            'updated_at': now,
          },
          conflictAlgorithm: sqflite.ConflictAlgorithm.replace,
        );
        changed = true;
      }
      for (final e in entries) {
        await txn.insert(
          'credit_entries',
          {
            'id': e['id'],
            'customer_id': e['customer_id'],
            'entry_type': e['entry_type'],
            'amount': (e['amount'] as num).toDouble(),
            'payment_method': e['payment_method'],
            'reference': e['reference'],
            'note': e['note'],
            'cashier_name': e['cashier_name'],
            'shift_id': e['shift_id'],
            'occurred_at': e['occurred_at'],
            'synced': 1,
          },
          conflictAlgorithm: sqflite.ConflictAlgorithm.replace,
        );
        changed = true;
      }
    });
    return changed;
  }

  Future<bool> _applyProduct(
    sqflite.Transaction txn,
    Map<String, dynamic> p,
    Map<String, int> pendingStock,
  ) async {
    final serverId = p['id'] as String;
    var rows = await txn.query('products', where: 'server_id = ?', whereArgs: [serverId], limit: 1);
    if (rows.isEmpty && p['is_deleted'] != true) {
      // Same product this phone already had, not linked yet.
      final barcode = p['barcode'] as String?;
      rows = await txn.query(
        'products',
        where: barcode == null
            ? 'server_id IS NULL AND LOWER(name) = LOWER(?) AND LOWER(category) = LOWER(?)'
            : 'server_id IS NULL AND (barcode = ? OR (LOWER(name) = LOWER(?) AND LOWER(category) = LOWER(?)))',
        whereArgs: [if (barcode != null) barcode, p['name'], p['category']],
        limit: 1,
      );
    }
    final local = rows.isEmpty ? null : rows.first;

    if (p['is_deleted'] == true) {
      if (local == null) return false;
      await txn.delete('products', where: 'id = ?', whereArgs: [local['id']]);
      return true;
    }

    final tracked = p['tracked'] == true;
    final stock = tracked
        ? (p['stock'] as num).toInt() + (pendingStock[serverId] ?? 0)
        : (local?['stock'] as int? ?? 0);
    final now = DateTime.now().toIso8601String();
    final values = <String, Object?>{
      'server_id': serverId,
      'name': p['name'],
      'category': p['category'],
      'description': p['description'],
      'cost_price': (p['cost_price'] as num).toDouble(),
      'tax_mode':p['tax_mode']??'standard',
      'benefit_eligible':p['benefit_eligible']==true?1:0,
      'selling_price': (p['selling_price'] as num).toDouble(),
      'store_price': (p['store_price'] as num?)?.toDouble(),
      'stock': stock,
      'updated_at': now,
    };

    Future<void> write(Map<String, Object?> v) async {
      if (local == null) {
        await txn.insert('products', {...v, 'created_at': now});
      } else {
        await txn.update('products', v, where: 'id = ?', whereArgs: [local['id']]);
      }
    }

    try {
      await write({...values, 'barcode': p['barcode']});
    } on sqflite.DatabaseException {
      // Another local product holds that barcode.
      await write(values);
    }
    return local == null ||
        local['stock'] != stock ||
        local['name'] != p['name'] ||
        local['tax_mode']!=(p['tax_mode']??'standard') ||
        local['benefit_eligible']!=(p['benefit_eligible']==true?1:0) ||
        (local['selling_price'] as num).toDouble() != (p['selling_price'] as num).toDouble();
  }
}
