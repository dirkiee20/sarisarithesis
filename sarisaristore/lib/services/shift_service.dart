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
  });

  final String id;

  /// 'cashier' or 'manager' (the owner selling counts as a manager). One of
  /// each can be on shift in a branch at the same time.
  final String shiftKind;
  bool get isManagerShift => shiftKind == 'manager';
  final String? userId;
  final String cashierName;
  final double openingCash;
  final DateTime startedAt;

  factory ShiftInfo.fromJson(Map<String, dynamic> json) => ShiftInfo(
        id: '${json['id']}',
        userId: json['user_id']?.toString(),
        cashierName: '${json['cashier_name'] ?? 'Cashier'}',
        openingCash: _num(json['opening_cash']),
        startedAt: DateTime.tryParse('${json['started_at']}')?.toLocal() ?? DateTime.now(),
        shiftKind: json['shift_kind'] == 'manager' ? 'manager' : 'cashier',
      );

  Map<String, dynamic> toJson() => {
        'id': id,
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

  Future<void> loadLocal() async {
    if (_loaded) return;
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    final userId = prefs.getString('auth_user_id');
    if (raw != null) {
      final shift = ShiftInfo.fromJson(jsonDecode(raw) as Map<String, dynamic>);
      _mine = shift.userId == userId ? shift : null;
    }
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
  void onServerShift(Map<String, dynamic>? shift, LiveContext context) {
    final server = shift == null ? null : ShiftInfo.fromJson(shift);
    if (server != null && server.userId == context.userId) {
      if (_mine?.id != server.id) _save(server);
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
    final context = await LiveContext.load();
    if (context == null) throw Exception('Please sign in again.');
    await LiveSyncService.instance.syncNow();
    try {
      final response = await apiClient.post('/live/shifts/start', data: {
        if (context.branchId != null) 'branchId': context.branchId,
        'openingCash': openingCash,
      });
      final shift = ShiftInfo.fromJson(Map<String, dynamic>.from((response.data as Map)['shift'] as Map));
      await _save(shift);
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
    await LiveSyncService.instance.syncNow();
    final shiftTotals = await totals(shift);
    final response = await apiClient.post('/live/shifts/${shift.id}/end', data: {
      'countedCash': countedCash,
      'totals': shiftTotals.toJson(),
      if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
    });
    await _save(null);
    LiveSyncService.instance.kick();
    return Map<String, dynamic>.from((response.data as Map)['shift'] as Map);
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
  }

  Future<void> clearLocal() async {
    _mine = null;
    _loaded = false;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
    notifyListeners();
  }
}
