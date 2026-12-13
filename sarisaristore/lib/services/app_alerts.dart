import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite/sqflite.dart' as sqflite;

import '../core/money_format.dart';
import '../data/database/database_helper.dart';
import '../routes/app_routes.dart';
import 'app_settings.dart';
import 'live/live_sync_service.dart';
import 'utang_service.dart';

/// What an alert is about; picks its icon and color.
enum AlertKind { lowStock, utang, sync, info }

/// Alerts shown inside the app while it is open: low stock after a sale,
/// a daily utang reminder, and changes in the connection. The cashier turns
/// each kind on or off in Account > Notifications.
///
/// The app has no phone (push) notifications: nothing shows while it is
/// closed.
class AppAlerts {
  AppAlerts._();
  static final AppAlerts instance = AppAlerts._();

  /// Given to MaterialApp so alerts can show on whatever screen is open.
  static final GlobalKey<ScaffoldMessengerState> messengerKey = GlobalKey<ScaffoldMessengerState>();

  /// Given to MaterialApp's navigator so an alert's button can open a page.
  GlobalKey<NavigatorState>? navigatorKey;

  sqflite.Database? databaseOverride;
  Future<sqflite.Database> get _db async => databaseOverride ?? await DatabaseHelper.instance.database;

  static const _utangShownKey = '${AppSettings.keyPrefix}utang_reminder_day';

  bool _started = false;
  bool? _wasOnline;
  bool _hadPending = false;
  String? _lastBlocked;

  /// Called once signed in (with live sync): watches the connection and
  /// shows today's utang reminder.
  void start() {
    if (_started) return;
    _started = true;
    LiveSyncService.instance.addListener(_onSyncChanged);
    // Give the first sync time to bring the branch's customers.
    unawaited(Future<void>.delayed(const Duration(seconds: 8), remindUtangOncePerDay));
  }

  // ── Low stock ────────────────────────────────────────────────

  /// After a sale: names the sold products that are now low or out.
  Future<void> afterSale(Iterable<int> productIds) async {
    if (!AppSettings.instance.lowStockAlerts) return;
    final ids = productIds.toSet().toList();
    if (ids.isEmpty) return;
    try {
      final rows = await (await _db).query(
        'products',
        columns: ['name', 'stock'],
        where: 'id IN (${List.filled(ids.length, '?').join(', ')}) AND stock <= ?',
        whereArgs: [...ids, AppSettings.lowStockLevel],
        orderBy: 'stock ASC, name',
      );
      final message = lowStockMessage(rows
          .map((r) => LowStockItem('${r['name']}', (r['stock'] as num?)?.toInt() ?? 0))
          .toList());
      if (message == null) return;
      show(message, kind: AlertKind.lowStock, actionLabel: 'Stock', route: AppRoutes.stockManagementTab);
    } catch (e) {
      debugPrint('Low stock alert failed: $e');
    }
  }

  /// How many products are at the low-stock level right now.
  Future<int> lowStockCount() async {
    try {
      final rows = await (await _db)
          .rawQuery('SELECT COUNT(*) AS n FROM products WHERE stock <= ?', [AppSettings.lowStockLevel]);
      return (rows.first['n'] as num?)?.toInt() ?? 0;
    } catch (_) {
      return 0;
    }
  }

  @visibleForTesting
  static String? lowStockMessage(List<LowStockItem> items) {
    if (items.isEmpty) return null;
    String describe(LowStockItem i) => i.stock <= 0 ? '${i.name} is out of stock' : '${i.name} has ${i.stock} left';
    if (items.length == 1) return 'Low stock: ${describe(items.first)}.';
    if (items.length == 2) return 'Low stock: ${describe(items[0])}, and ${describe(items[1])}.';
    return 'Low stock: ${describe(items[0])}, and ${items.length - 1} more sold products are low.';
  }

  // ── Utang ─────────────────────────────────────────────────────

  /// Once a day, the first time the app is open: who owes the store.
  Future<void> remindUtangOncePerDay() async {
    if (!AppSettings.instance.utangReminders) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getString('auth_user_id') == null) return;
      final today = _day(DateTime.now());
      if (prefs.getString(_utangShownKey) == today) return;
      final owing = await UtangService(database: databaseOverride).customers(owingOnly: true);
      final message = utangMessage(owing, DateTime.now());
      if (message == null) return;
      await prefs.setString(_utangShownKey, today);
      show(message, kind: AlertKind.utang, actionLabel: 'Utang', route: AppRoutes.utang);
    } catch (e) {
      debugPrint('Utang reminder failed: $e');
    }
  }

  /// "3 customers owe ₱1,250.00 in utang. 1 is over their limit, 2 have had
  /// no payment or purchase in 30 days."
  @visibleForTesting
  static String? utangMessage(List<Customer> owing, DateTime now) {
    final customers = owing.where((c) => c.balance > 0.004).toList();
    if (customers.isEmpty) return null;
    final total = customers.fold<double>(0, (sum, c) => sum + c.balance);
    final count = customers.length;
    final first = '$count customer${count == 1 ? ' owes' : 's owe'} ${formatPeso(total)} in utang.';
    final overLimit = customers.where((c) => c.overLimit).length;
    final quiet = customers
        .where((c) => c.lastActivityAt != null && now.difference(c.lastActivityAt!).inDays >= 30)
        .length;
    final notes = <String>[
      if (overLimit > 0) '$overLimit ${overLimit == 1 ? 'is' : 'are'} over their limit',
      if (quiet > 0) '$quiet ${quiet == 1 ? 'has' : 'have'} had no payment or purchase in 30 days',
    ];
    if (notes.isEmpty) return first;
    final joined = notes.join(', ');
    return '$first ${joined[0].toUpperCase()}${joined.substring(1)}.';
  }

  // ── Connection ────────────────────────────────────────────────

  void _onSyncChanged() {
    final sync = LiveSyncService.instance;
    // Nothing is known until the first sync finishes.
    if (sync.lastSyncAt == null && sync.lastError == null) return;

    if (sync.blockedMessage != null && sync.blockedMessage != _lastBlocked) {
      if (AppSettings.instance.syncAlerts) {
        show('The server stopped syncing: ${sync.blockedMessage}. Sales stay on this device.', kind: AlertKind.sync);
      }
    }
    _lastBlocked = sync.blockedMessage;

    final message = connectionMessage(
      wasOnline: _wasOnline,
      online: sync.online,
      hadPending: _hadPending,
      pending: sync.pending,
      // The web version only works online and covers the screen when offline.
      web: kIsWeb,
    );
    _wasOnline = sync.online;
    _hadPending = sync.pending > 0;
    if (message != null && AppSettings.instance.syncAlerts) show(message, kind: AlertKind.sync);
  }

  @visibleForTesting
  static String? connectionMessage({
    required bool? wasOnline,
    required bool online,
    required bool hadPending,
    required int pending,
    bool web = false,
  }) {
    if (web || wasOnline == null || wasOnline == online) return null;
    if (!online) return "You're offline. Sales are saved on this device and will send when the internet is back.";
    if (hadPending && pending == 0) return 'Back online. Sales made offline have been sent.';
    if (pending > 0) return 'Back online. Sending $pending waiting change${pending == 1 ? '' : 's'}.';
    return 'Back online.';
  }

  // ── Showing ───────────────────────────────────────────────────

  /// Shows an alert on the open screen.
  void show(String message, {AlertKind kind = AlertKind.info, String? actionLabel, String? route}) {
    final messenger = messengerKey.currentState;
    if (messenger == null) return;
    final navigator = navigatorKey;
    final action = actionLabel == null || route == null
        ? null
        : SnackBarAction(
            label: actionLabel,
            textColor: const Color(0xFF93C5FD),
            onPressed: () {
              final target = route;
              if (target != null) navigator?.currentState?.pushNamed(target);
            },
          );
    if (AppSettings.instance.vibrate && !kIsWeb) {
      unawaited(HapticFeedback.vibrate());
    }
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 6),
        backgroundColor: const Color(0xFF1E293B),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        content: Row(
          children: [
            Icon(iconFor(kind), color: colorFor(kind), size: 20),
            const SizedBox(width: 10),
            Expanded(child: Text(message, style: const TextStyle(color: Colors.white))),
          ],
        ),
        action: action,
      ));
  }

  static IconData iconFor(AlertKind kind) {
    switch (kind) {
      case AlertKind.lowStock:
        return Icons.inventory_2_outlined;
      case AlertKind.utang:
        return Icons.menu_book_outlined;
      case AlertKind.sync:
        return Icons.cloud_outlined;
      case AlertKind.info:
        return Icons.notifications_outlined;
    }
  }

  static Color colorFor(AlertKind kind) {
    switch (kind) {
      case AlertKind.lowStock:
        return const Color(0xFFFBBF24);
      case AlertKind.utang:
        return const Color(0xFFFB923C);
      case AlertKind.sync:
        return const Color(0xFF38BDF8);
      case AlertKind.info:
        return const Color(0xFFA5B4FC);
    }
  }

  static String _day(DateTime d) =>
      '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  @visibleForTesting
  void resetForTesting() {
    if (_started) LiveSyncService.instance.removeListener(_onSyncChanged);
    _started = false;
    _wasOnline = null;
    _hadPending = false;
    _lastBlocked = null;
  }
}

class LowStockItem {
  const LowStockItem(this.name, this.stock);
  final String name;
  final int stock;
}
