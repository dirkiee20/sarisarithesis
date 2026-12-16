import '../core/staff_role.dart';
import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite/sqflite.dart' as sqflite;

import '../core/api_client.dart';
import '../data/database/database_helper.dart';
import 'app_alerts.dart';
import 'live/live_sync_service.dart';

double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;

class ShiftInfo {
  const ShiftInfo({
    required this.id,
    required this.userId,
    required this.cashierName,
    required this.openingCash,
    required this.startedAt,
    this.shiftKind = 'cashier',
    this.branchId,
  });

  final String id;

  /// 'cashier' or 'manager' (the owner selling counts as a manager). One of
  /// each can be on shift in a branch at the same time.
  final String shiftKind;
  final String? branchId;
  bool get isManagerShift => shiftKind == 'manager';
  final String? userId;
  final String cashierName;
  final double openingCash;
  final DateTime startedAt;

  factory ShiftInfo.fromJson(Map<String, dynamic> json) => ShiftInfo(
        id: '${json['id']}',
        branchId: json['branch_id']?.toString(),
        userId: json['user_id']?.toString(),
        cashierName: '${json['cashier_name'] ?? 'Cashier'}',
        openingCash: _num(json['opening_cash']),
        startedAt: DateTime.tryParse('${json['started_at']}')?.toLocal() ?? DateTime.now(),
        shiftKind: json['shift_kind'] == 'manager' ? 'manager' : 'cashier',
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'branch_id': branchId,
        'user_id': userId,
        'cashier_name': cashierName,
        'opening_cash': openingCash,
        'started_at': startedAt.toIso8601String(),
        'shift_kind': shiftKind,
      };
}

/// Another cashier is on shift in this branch.
class ShiftTakenException implements Exception {
  const ShiftTakenException(this.shift);
  final ShiftInfo shift;

  @override
  String toString() => '${shift.cashierName} is still on shift.';
}

/// What the drawer should hold at the end of a shift.
class ShiftTotals {
  const ShiftTotals({
    required this.transactionCount,
    required this.salesTotal,
    required this.cashSales,
    required this.gcashSales,
    required this.creditSales,
    required this.creditCollectedCash,
    required this.creditCollectedGcash,
    required this.cashExpenses,
    required this.openingCash,
  });

  final int transactionCount;
  final double salesTotal;
  final double cashSales;
  final double gcashSales;
  final double creditSales;
  final double creditCollectedCash;
  final double creditCollectedGcash;
  final double cashExpenses;
  final double openingCash;

  double get expectedCash => openingCash + cashSales + creditCollectedCash - cashExpenses;

  Map<String, dynamic> toJson() => {
        'transactionCount': transactionCount,
        'salesTotal': salesTotal,
        'cashSales': cashSales,
        'gcashSales': gcashSales,
        'creditSales': creditSales,
        'creditCollectedCash': creditCollectedCash,
        'cashExpenses': cashExpenses,
      };
}

/// Per branch, one cashier and one manager can be on shift at the same time,
/// each on their own phone with their own drawer. A person starts a shift
/// (after the phone has pulled the branch's latest stock), sells, then ends
/// it by counting the drawer. The next cashier can only start after the
/// previous cashier's shift ends (the same for managers).
///
/// While on shift the phone reports its running totals, so a manager or the
/// owner can see the shift's sales and end it for the person if needed.
class ShiftService extends ChangeNotifier {
  ShiftService._();
  static final ShiftService instance = ShiftService._();
  static const _key = 'current_shift';

  sqflite.Database? databaseOverride;
  ShiftInfo? _mine;
  bool _loaded = false;

  /// This user's open shift on this phone, if any.
  ShiftInfo? get current => _mine;
  bool get onShift => _mine != null;

  Future<sqflite.Database> get _db async => databaseOverride ?? await DatabaseHelper.instance.database;

  // Store checkout ownership in the same SQLite database as sales. Clearing
  // the grant serializes against in-flight sales before the final sync.
  String? _device;
  String? _sellingShift;
  // Persist checkout mode so a restart cannot give a shared manager offline access.
  String _mode = 'active';
  bool get managerOffline => holdsCheckout && _mine!.isManagerShift && _mode == 'solo';
  bool _changing = false;
  bool get holdsCheckout => !_changing && _mine != null && _sellingShift == _mine!.id &&
      (_mode == 'active' || _mode == 'solo');
  bool get canSell {
    if(!StaffRole.allows('checkout'))return false;
    if (!holdsCheckout) return false;
    if (!_mine!.isManagerShift || managerOffline) return true;
    final sync = LiveSyncService.instance;
    return sync.online && (!sync.cashierOnDuty || sync.cashierOnline);
  }

  String get checkoutStatus {
    if(!StaffRole.allows('checkout'))return 'Checkout disabled by the store owner.';
    if (_mode == 'waiting') return 'Waiting for the manager to sync. Checkout will start automatically.';
    if (_changing || _mode == 'switching') return 'Synchronizing checkout…';
    if (managerOffline) return 'You can sell offline. When a cashier joins, sync to sell together online.';
    final sync = LiveSyncService.instance;
    if (_mine?.isManagerShift == true) {
      if (!sync.online) return 'Connect to the internet to make a manager sale.';
      if (sync.cashierOnDuty && !sync.cashierOnline) {
        return 'The cashier is offline or has not taken checkout. Wait for them to reconnect or end their shift.';
      }
      if (holdsCheckout) return 'Each sale is checked online. You can sell alongside an online cashier.';
    }
    if (holdsCheckout) return 'This device has checkout. You can sell offline.';
    if (sync.sellingName != null) return '${sync.sellingName} has checkout on another device. Wait for handover.';
    return 'Connect to take checkout before selling on this device.';
  }

  Future<void> _loadRegister() async {
    final db = await _db;
    await db.execute('''CREATE TABLE IF NOT EXISTS checkout_device (
      id INTEGER PRIMARY KEY CHECK(id = 1), device TEXT NOT NULL, selling_shift TEXT
    )''');
    final columns = await db.rawQuery('PRAGMA table_info(checkout_device)');
    if (!columns.any((column) => column['name'] == 'mode')) {
      await db.execute("ALTER TABLE checkout_device ADD COLUMN mode TEXT NOT NULL DEFAULT 'active'");
    }
    await db.rawInsert('INSERT OR IGNORE INTO checkout_device(id,device) VALUES (1,?)', [newLiveId()]);
    final row = (await db.query('checkout_device')).single;
    _device = row['device'] as String;
    LiveSyncService.instance.checkoutDevice = _device;
    _sellingShift = row['selling_shift'] as String?;
    _mode = row['mode'] as String;
  }

  Future<void> _setSeller(String? id, {String mode = 'active'}) async {
    final db = await _db;
    await db.update('checkout_device', {'selling_shift': id, 'mode': mode}, where: 'id = 1');
    _sellingShift = id;
    _mode = mode;
    notifyListeners();
  }

  Future<void> _drain() async {
    final sync = LiveSyncService.instance;
    await sync.idle();
    if (!await sync.syncNow() || sync.pending != 0) {
      throw Exception('Connect and sync all pending sales before transferring checkout.');
    }
  }

  Future<String> _requestMode(ShiftInfo shift, {bool release = false}) async {
    final response = await apiClient.post('/live/shifts/${shift.id}/selling', data: {
      'branchId': shift.branchId, 'deviceId': _device, 'release': release,
      'adaptiveCheckout': true,
      if (shift.isManagerShift) 'onlineCheckout': true,
    });
    final data = response.data as Map;
    if (data['waitingForManager'] == true) return 'waiting';
    if (!release && data['selling'] != true) throw Exception('Checkout unavailable.');
    return data['managerOffline'] == true ? 'solo' : 'active';
  }

  // Called after the outbox flush and stock pull. A failed handover is
  // retried on the next successful pull, including after an app restart.
  Future<void> _reconcileCheckout(ShiftInfo shift, bool serverShared) async {
    if (_changing || _sellingShift != shift.id) return;
    final cashier = LiveSyncService.instance.cashierOnDuty;
    if (shift.isManagerShift) {
      final expectedMode = cashier ? 'active' : 'solo';
      if (_mode == expectedMode && serverShared == cashier) return;
    } else if (_mode != 'waiting') {
      return;
    }
    _changing = true;
    try {
      // Serialize with the sale transaction before checking for a late sale.
      // If the response is lost, stay blocked until the server confirms.
      if (shift.isManagerShift) await _setSeller(shift.id, mode: 'switching');
      final db = await _db;
      if ((await db.query('sync_outbox', limit: 1)).isNotEmpty) return;
      final mode = await _requestMode(shift);
      if (_mine?.id == shift.id) await _setSeller(shift.id, mode: mode);
    } finally {
      _changing = false;
      notifyListeners();
    }
  }

  Future<void> _changeCheckout(ShiftInfo shift, bool release) async {
    if (_changing) throw Exception('Checkout is synchronizing. Try again shortly.');
    _changing = true;
    notifyListeners();
    try {
      if (release) await _setSeller(null);
      await _drain();
      if (_mine?.id != shift.id) throw Exception('Your shift has changed.');
      final mode = await _requestMode(shift, release: release);
      if (!release) {
        if (mode == 'waiting') {
          await _setSeller(shift.id, mode: mode);
          throw Exception(checkoutStatus);
        }
        // The previous phone may have flushed sales between our pull and claim.
        await _drain();
        if (_mine?.id != shift.id) throw Exception('Your shift has changed.');
        await _setSeller(shift.id, mode: mode);
      }
    } finally {
      _changing = false;
      notifyListeners();
    }
  }

  Future<void> takeCheckout() async {
    if (canSell) return;
    final shift = _mine;
    if (shift == null) throw Exception('Start your shift before selling.');
    try {
      await _changeCheckout(shift, false);
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(data is Map ? data['error'] : 'Connect to take checkout.');
    }
  }

  /// Hands checkout over by hand: sends every waiting sale, then frees
  /// checkout so it can be taken on another phone. This phone stops selling
  /// first; if the sync or the handover fails, it keeps checkout.
  Future<void> handOverCheckout() async {
    final shift = _mine;
    if (shift == null) throw Exception('Start your shift first.');
    if (!holdsCheckout) throw Exception('This device does not have checkout.');
    final mode = _mode;
    try {
      await _changeCheckout(shift, true);
    } catch (e) {
      // Nothing was released on the server, so this phone can keep selling.
      if (_mine?.id == shift.id && _sellingShift == null) await _setSeller(shift.id, mode: mode);
      if (e is DioException) {
        final data = e.response?.data;
        throw Exception(data is Map && data['error'] != null ? data['error'] : 'Connect to hand over checkout.');
      }
      rethrow;
    }
  }

  /// The server checks the cashier phone immediately before the local sale
  /// commits. Approval follows these exact outbox IDs through upload retries.
  Future<void> approveManagerSale(ShiftInfo shift, List<String> eventIds) async {
    if (!holdsCheckout || shift.id != _mine?.id) throw Exception('Checkout changed.');
    try {
      final response = await apiClient.post('/live/shifts/${shift.id}/selling', data: {
        'branchId': shift.branchId,
        'deviceId': _device,
        'onlineCheckout': true,
        'saleIds': eventIds,
      });
      if ((response.data as Map)['approved'] != true) {
        throw Exception('The server could not approve the sale.');
      }
    } on DioException catch (e) {
      final data = e.response?.data;
      throw Exception(data is Map ? data['error'] : 'Connect to the internet to make a manager sale.');
    }
  }

  Future<void> loadLocal() async {
    if (_loaded) return;
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    final userId = prefs.getString('auth_user_id');
    if (raw != null) {
      final shift = ShiftInfo.fromJson(jsonDecode(raw) as Map<String, dynamic>);
      _mine = shift.userId == userId ? shift : null;
    }
    await _loadRegister();
    _loaded = true;
    LiveSyncService.instance.onShift = onServerShift;
  }

  Future<void> _save(ShiftInfo? shift) async {
    _mine = shift;
    final prefs = await SharedPreferences.getInstance();
    if (shift == null) {
      await prefs.remove(_key);
    } else {
      await prefs.setString(_key, jsonEncode(shift.toJson()));
    }
    notifyListeners();
  }

  /// Each pull says who is on shift in the branch. If our shift is gone (the
  /// owner closed it), stop selling under it.
  Future<void> onServerShift(Map<String, dynamic>? shift, LiveContext context) async {
    final server = shift == null ? null : ShiftInfo.fromJson(shift);
    if (server != null && server.userId == context.userId) {
      if (_mine?.id != server.id || _mine?.branchId != server.branchId) await _save(server);
      await _reconcileCheckout(server, shift!['online_checkout'] == true);
      notifyListeners();
      // Keep the server's running totals fresh (at most once a minute here).
      final last = _lastReport;
      if (last == null || DateTime.now().difference(last) > const Duration(minutes: 1)) reportProgress();
    } else if (_mine != null) {
      _save(null);
    } else {
      notifyListeners();
    }
  }

  /// The branch's open shift right now (asks the server).
  Future<ShiftInfo?> branchShift() async {
    final context = await LiveContext.load();
    final response = await apiClient.get('/live/shifts/current', queryParameters: {
      if (context?.branchId != null) 'branchId': context!.branchId,
    });
    final shift = (response.data as Map)['shift'];
    return shift == null ? null : ShiftInfo.fromJson(Map<String, dynamic>.from(shift as Map));
  }

  /// Starts (or resumes) this user's shift. Pulls the latest stock first.
  Future<ShiftInfo> start(double openingCash) async {
    await loadLocal();
    final context = await LiveContext.load();
    if (context == null) throw Exception('Please sign in again.');
    await LiveSyncService.instance.syncNow();
    try {
      final response = await apiClient.post('/live/shifts/start', data: {
        if (context.branchId != null) 'branchId': context.branchId,
        'deviceId': _device,
        'openingCash': openingCash,
      });
      final shift = ShiftInfo.fromJson(Map<String, dynamic>.from((response.data as Map)['shift'] as Map));
      await _save(shift);
      try {
        await takeCheckout();
      } catch (e) {
        // A concurrent non-selling shift is valid.
        debugPrint('Shift open without checkout: $e');
      }
      return shift;
    } on DioException catch (e) {
      final data = e.response?.data;
      if (e.response?.statusCode == 409 && data is Map && data['code'] == 'SHIFT_TAKEN' && data['shift'] != null) {
        throw ShiftTakenException(ShiftInfo.fromJson(Map<String, dynamic>.from(data['shift'] as Map)));
      }
      rethrow;
    }
  }

  Future<ShiftTotals> totals([ShiftInfo? shift]) async {
    final s = shift ?? _mine;
    if (s == null) throw StateError('No shift');
    final db = await _db;
    final sales = (await db.rawQuery('''
      SELECT
        COUNT(*) AS n,
        COALESCE(SUM(total_amount), 0) AS total,
        COALESCE(SUM(CASE WHEN COALESCE(payment_method, 'cash') = 'cash' THEN total_amount ELSE 0 END), 0)
          + COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN MIN(COALESCE(payment_amount, 0), total_amount) ELSE 0 END), 0) AS cash,
        COALESCE(SUM(CASE WHEN payment_method = 'gcash' THEN total_amount ELSE 0 END), 0) AS gcash,
        COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN total_amount - MIN(COALESCE(payment_amount, 0), total_amount) ELSE 0 END), 0) AS credit
      FROM transactions WHERE shift_id = ?
    ''', [s.id])).first;
    final collected = (await db.rawQuery('''
      SELECT
        COALESCE(SUM(CASE WHEN COALESCE(payment_method, 'cash') = 'cash' THEN amount ELSE 0 END), 0) AS cash,
        COALESCE(SUM(CASE WHEN payment_method = 'gcash' THEN amount ELSE 0 END), 0) AS gcash
      FROM credit_entries WHERE shift_id = ? AND entry_type = 'payment'
    ''', [s.id])).first;
    final expenses = (await db.rawQuery(
      'SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE shift_id = ?',
      [s.id],
    ))
        .first;
    return ShiftTotals(
      transactionCount: (sales['n'] as num).toInt(),
      salesTotal: _num(sales['total']),
      cashSales: _num(sales['cash']),
      gcashSales: _num(sales['gcash']),
      creditSales: _num(sales['credit']),
      creditCollectedCash: _num(collected['cash']),
      creditCollectedGcash: _num(collected['gcash']),
      cashExpenses: _num(expenses['total']),
      openingCash: s.openingCash,
    );
  }

  DateTime? _lastReport;
  Timer? _reportTimer;

  /// Sends this shift's running totals to the server a moment after a sale,
  /// utang entry or payout (several in a row are sent once). Ignores
  /// failures: the next sale or pull tries again.
  void reportProgress({Duration delay = const Duration(seconds: 2)}) {
    if (_mine == null) return;
    _reportTimer?.cancel();
    _reportTimer = Timer(delay, _sendProgress);
  }

  Future<void> _sendProgress() async {
    final shift = _mine;
    if (shift == null) return;
    _lastReport = DateTime.now();
    try {
      final t = await totals(shift);
      await apiClient.post('/live/shifts/${shift.id}/progress', data: {'totals': t.toJson()});
    } catch (e) {
      debugPrint('Shift totals not sent yet: $e');
    }
  }

  /// Ends the shift with the counted cash. Sends any waiting sales first so
  /// the next cashier starts with the right stock. Returns the server's
  /// closed shift (expected cash and difference).
  Future<Map<String, dynamic>> end({required double countedCash, String? notes}) async {
    final shift = _mine;
    if (shift == null) throw StateError('No shift');
    if (_changing) throw Exception('Wait for checkout to finish synchronizing.');
    _changing = true;
    notifyListeners();
    try {
      // A failed sync before we send /end leaves the offline grant usable.
      final held = _sellingShift == shift.id;
      final mode = _mode;
      await _setSeller(null);
      try {
        await _drain();
      } catch (_) {
        if (held && _mine?.id == shift.id) await _setSeller(shift.id, mode: mode);
        rethrow;
      }
      final shiftTotals = await totals(shift);
      final response = await apiClient.post('/live/shifts/${shift.id}/end', data: {
        'deviceId': _device,
        'countedCash': countedCash,
        'totals': shiftTotals.toJson(),
        if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
      });
      await _save(null);
      LiveSyncService.instance.kick();
      return Map<String, dynamic>.from((response.data as Map)['shift'] as Map);
    } finally {
      _changing = false;
      notifyListeners();
    }
  }

  /// Call once signed in: restores this phone's shift and starts live sync.
  static Future<void> startLive() async {
    await instance.loadLocal();
    LiveSyncService.instance.start();
    AppAlerts.instance.start();
  }

  /// Tests: forget in-memory state (as if the app restarted).
  @visibleForTesting
  void resetForTesting() {
    _reportTimer?.cancel();
    _mine = null;
    _loaded = false;
    LiveSyncService.instance.checkoutDevice = null;
  }

  Future<void> clearLocal() async {
    _mine = null;
    _loaded = false;
    LiveSyncService.instance.checkoutDevice = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
    notifyListeners();
  }
}
