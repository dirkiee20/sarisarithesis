import 'package:intl/intl.dart';

import 'api_client.dart';
import 'branch_scope.dart';

double _num(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
double? _numOrNull(dynamic v) => v == null ? null : _num(v);
int _int(dynamic v) => v is num ? v.round() : int.tryParse('$v') ?? 0;
String _str(dynamic v, [String fallback = '']) {
  final s = v == null ? '' : '$v';
  return s.isEmpty ? fallback : s;
}

DateTime? _date(dynamic v) => v == null ? null : DateTime.tryParse('$v')?.toLocal();
Map<String, dynamic> _map(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _list(dynamic v) => (v as List? ?? const []).map(_map).toList();

final _peso = NumberFormat.currency(locale: 'en_PH', symbol: '₱', decimalDigits: 2);
String peso(num v) => _peso.format(v);

String whenLabel(DateTime? at) {
  if (at == null) return '—';
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  final day = DateTime(at.year, at.month, at.day);
  final time = DateFormat('h:mm a').format(at);
  if (day == today) return 'Today, $time';
  if (day == today.subtract(const Duration(days: 1))) return 'Yesterday, $time';
  if (at.year == now.year) return '${DateFormat('MMM d').format(at)}, $time';
  return '${DateFormat('MMM d, y').format(at)}, $time';
}

String durationLabel(Duration d) {
  final h = d.inHours;
  final m = d.inMinutes % 60;
  if (h == 0) return '${m}m';
  return '${h}h ${m.toString().padLeft(2, '0')}m';
}

// ── Utang ───────────────────────────────────────────────────────────────────

class UtangCustomer {
  UtangCustomer(Map<String, dynamic> j)
      : id = _str(j['id']),
        name = _str(j['name'], 'Customer'),
        contact = _str(j['contact']),
        note = _str(j['note']),
        branchName = _str(j['branch_name']),
        balance = _num(j['balance']),
        creditLimit = _numOrNull(j['credit_limit']),
        lastActivityAt = _date(j['last_activity_at']),
        lastPaymentAt = _date(j['last_payment_at']),
        createdAt = _date(j['created_at']),
        daysSincePayment = j['days_since_payment'] == null ? null : _int(j['days_since_payment']);

  final String id;
  final String name;
  final String contact;
  final String note;
  final String branchName;
  final double balance;
  final double? creditLimit;
  final DateTime? lastActivityAt;
  final DateTime? lastPaymentAt;
  final DateTime? createdAt;
  final int? daysSincePayment;

  bool get owes => balance > 0.004;
  bool get overLimit => creditLimit != null && creditLimit! > 0 && balance > creditLimit!;

  /// Still owing, and nothing paid in the last 30 days (counting from when
  /// the customer was added if they have never paid).
  bool get overdue {
    if (!owes) return false;
    if (daysSincePayment != null) return daysSincePayment! >= 30;
    final since = createdAt;
    return since != null && DateTime.now().difference(since).inDays >= 30;
  }
}

class UtangEntry {
  UtangEntry(Map<String, dynamic> j)
      : id = _str(j['id']),
        isPayment = j['entry_type'] == 'payment',
        amount = _num(j['amount']),
        method = _str(j['payment_method']),
        reference = _str(j['reference']),
        note = _str(j['note']),
        cashierName = _str(j['cashier_name']),
        occurredAt = _date(j['occurred_at']);

  final String id;
  final bool isPayment;
  final double amount;
  final String method;
  final String reference;
  final String note;
  final String cashierName;
  final DateTime? occurredAt;

  bool get isVoid => method == 'void';

  String get title {
    if (isVoid) return 'Sale voided';
    if (isPayment) return method.isEmpty ? 'Payment' : 'Payment · ${method[0].toUpperCase()}${method.substring(1)}';
    return note.isNotEmpty ? note : 'Utang';
  }
}

class Receivables {
  Receivables(Map<String, dynamic> j)
      : customers = _list(j['customers']).map(UtangCustomer.new).toList(),
        outstanding = _num(_map(j['totals'])['outstanding']),
        customersOwing = _int(_map(j['totals'])['customersOwing']),
        overLimit = _int(_map(j['totals'])['overLimit']),
        givenThisMonth = _num(_map(j['totals'])['givenThisMonth']),
        collectedThisMonth = _num(_map(j['totals'])['collectedThisMonth']);

  final List<UtangCustomer> customers;
  final double outstanding;
  final int customersOwing;
  final int overLimit;
  final double givenThisMonth;
  final double collectedThisMonth;
}

// ── Shifts ──────────────────────────────────────────────────────────────────

class ShiftRecord {
  ShiftRecord(Map<String, dynamic> j)
      : id = _str(j['id']),
        branchName = _str(j['branch_name']),
        cashierName = _str(j['cashier_name'], 'Cashier'),
        isOpen = j['status'] == 'open',
        openingCash = _num(j['opening_cash']),
        startedAt = _date(j['started_at']),
        endedAt = _date(j['ended_at']),
        transactionCount = _int(j['transaction_count']),
        salesTotal = _num(j['sales_total']),
        cashSales = _num(j['cash_sales']),
        gcashSales = _num(j['gcash_sales']),
        creditSales = _num(j['credit_sales']),
        creditCollectedCash = _num(j['credit_collected_cash']),
        cashExpenses = _num(j['cash_expenses']),
        expectedCash = _numOrNull(j['expected_cash']),
        countedCash = _numOrNull(j['counted_cash']),
        cashDifference = _numOrNull(j['cash_difference']),
        notes = _str(j['notes']),
        closeReason = _str(j['close_reason']),
        closedByName = _str(j['closed_by_name']);

  final String id;
  final String branchName;
  final String cashierName;
  final bool isOpen;
  final double openingCash;
  final DateTime? startedAt;
  final DateTime? endedAt;
  final int transactionCount;
  final double salesTotal;
  final double cashSales;
  final double gcashSales;
  final double creditSales;
  final double creditCollectedCash;
  final double cashExpenses;
  final double? expectedCash;
  final double? countedCash;
  final double? cashDifference;
  final String notes;
  final String closeReason;
  final String closedByName;

  /// Closed by the owner instead of counted by the cashier.
  bool get forceClosed => !isOpen && countedCash == null;

  Duration get length => (endedAt ?? DateTime.now()).difference(startedAt ?? DateTime.now());
}

class ShiftHistory {
  ShiftHistory(Map<String, dynamic> j)
      : shifts = _list(j['shifts']).map(ShiftRecord.new).toList(),
        open = _int(_map(j['totals'])['open']),
        short = _num(_map(j['totals'])['short']),
        over = _num(_map(j['totals'])['over']);

  final List<ShiftRecord> shifts;
  final int open;
  final double short;
  final double over;
}

// ── Stock ───────────────────────────────────────────────────────────────────

class LiveStockItem {
  LiveStockItem(Map<String, dynamic> j)
      : id = _str(j['id']),
        name = _str(j['name'], 'Product'),
        category = _str(j['category']),
        sellingPrice = _num(j['selling_price']),
        stock = _int(j['stock']),
        updatedAt = _date(j['stock_updated_at']),
        branches = _list(j['branches'])
            .map((b) => MapEntry(_str(b['branchName'], 'Branch'), _int(b['stock'])))
            .toList();

  final String id;
  final String name;
  final String category;
  final double sellingPrice;
  final int stock;
  final DateTime? updatedAt;
  final List<MapEntry<String, int>> branches;
}

class StockMovement {
  StockMovement(Map<String, dynamic> j)
      : delta = _int(j['delta']),
        reason = _str(j['reason']),
        reference = _str(j['reference']),
        branchName = _str(j['branch_name']),
        userName = _str(j['user_name']),
        occurredAt = _date(j['occurred_at']);

  final int delta;
  final String reason;
  final String reference;
  final String branchName;
  final String userName;
  final DateTime? occurredAt;

  String get reasonLabel {
    switch (reason) {
      case 'sale':
        return 'Sold';
      case 'return':
        return 'Returned / sale voided';
      case 'restock':
        return 'Restocked';
      case 'initial':
        return 'Opening count';
      case 'adjustment':
        return 'Count adjusted';
      case 'damaged':
        return 'Damaged';
      case 'expired':
        return 'Expired';
      case 'transfer':
        return 'Transferred';
      default:
        return reason.isEmpty ? 'Stock change' : '${reason[0].toUpperCase()}${reason.substring(1)}';
    }
  }
}

/// The owner's window onto what cashiers do right now: shared stock, shifts
/// and utang. Every call follows the branch picked in [BranchScope].
class LiveService {
  const LiveService();

  Map<String, String> get _scope => BranchScope.instance.queryParams;

  Future<List<LiveStockItem>> stock() async {
    await BranchScope.instance.ensureLoaded();
    final r = await apiClient.get('/live/stock', queryParameters: _scope);
    return _list(_map(r.data)['products']).map(LiveStockItem.new).toList();
  }

  Future<List<StockMovement>> movements(String productId) async {
    final r = await apiClient.get('/live/stock/$productId/movements', queryParameters: _scope);
    return _list(_map(r.data)['movements']).map(StockMovement.new).toList();
  }

  Future<Receivables> receivables() async {
    await BranchScope.instance.ensureLoaded();
    final r = await apiClient.get('/live/receivables', queryParameters: _scope);
    return Receivables(_map(r.data));
  }

  Future<(UtangCustomer, List<UtangEntry>)> customer(String id) async {
    final r = await apiClient.get('/live/customers/$id/entries');
    final data = _map(r.data);
    return (UtangCustomer(_map(data['customer'])), _list(data['entries']).map(UtangEntry.new).toList());
  }

  Future<ShiftHistory> shifts({DateTime? start, DateTime? end}) async {
    await BranchScope.instance.ensureLoaded();
    final f = DateFormat('yyyy-MM-dd');
    final r = await apiClient.get('/live/shifts', queryParameters: {
      ..._scope,
      if (start != null) 'startDate': f.format(start),
      if (end != null) 'endDate': f.format(end),
    });
    return ShiftHistory(_map(r.data));
  }

  Future<void> forceClose(String shiftId, String reason) async {
    await apiClient.post('/live/shifts/$shiftId/force-close', data: {'reason': reason});
  }
}
