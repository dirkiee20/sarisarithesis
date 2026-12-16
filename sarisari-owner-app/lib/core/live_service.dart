import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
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
        occurredAt = _date(j['occurred_at']),
        unpaid = _num(j['unpaid']),
        items = _list(j['items']).map(UtangItem.new).toList();

  final String id;
  final bool isPayment;
  /// What is still owed on this utang (payments go to the oldest first).
  final double unpaid;
  /// The products taken on credit; empty when the server has none.
  final List<UtangItem> items;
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

/// One product of a credit sale.
class UtangItem {
  UtangItem(Map<String, dynamic> j)
      : productId = _str(j['product_id']),
        name = _str(j['product_name'], 'Item'),
        imageVersion = _str(j['image_updated_at']),
        quantity = _num(j['quantity']).round(),
        unitPrice = _num(j['unit_price']),
        subtotal = _num(j['subtotal']),
        priceEstimated = j['price_estimated'] == true;

  /// The live product id; empty when the product was not linked.
  final String productId;
  final String name;
  /// The product's picture version; empty when it has no picture.
  final String imageVersion;
  final int quantity;
  final double unitPrice;
  final double subtotal;
  /// The price is today's selling price, not the price at the sale.
  final bool priceEstimated;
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
        isManagerShift = j['shift_kind'] == 'manager',
        totalsUpdatedAt = _date(j['totals_updated_at']),
        isOpen = j['status'] == 'open',
        selling = j['selling'] == true,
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

  /// A manager's shift (or the owner selling at the counter). One manager
  /// and one cashier can be on shift in a branch at the same time.
  final bool isManagerShift;

  /// When the phone on an open shift last sent its running totals.
  final DateTime? totalsUpdatedAt;
  final bool isOpen;

  /// The cashier's phone on this open shift holds checkout for the branch.
  final bool selling;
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
        costPrice = _num(j['cost_price']),
        stock = _int(j['stock']),
        updatedAt = _date(j['stock_updated_at']),
        branches = _list(j['branches'])
            .map((b) => MapEntry(_str(b['branchName'], 'Branch'), _int(b['stock'])))
            .toList();

  final String id;
  final String name;
  final String category;
  final double sellingPrice;
  final double costPrice;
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

// ── Product management ──────────────────────────────────────────────────────

class BranchStockLine {
  BranchStockLine(Map<String, dynamic> j)
      : branchId = _str(j['branchId']),
        branchName = _str(j['branchName'], 'Branch'),
        stock = _int(j['stock']),
        ownPrice = _numOrNull(j['sellingPrice']),
        removed = j['removed'] == true;

  final String branchId;
  final String branchName;
  final int stock;

  /// This branch's own selling price; null when it sells at the store price.
  final double? ownPrice;

  /// The branch no longer sells the product (removed from this branch only).
  final bool removed;

  bool get hasOwnPrice => ownPrice != null;

  /// What this branch's cashiers charge.
  double priceFor(LiveProduct p) => ownPrice ?? p.sellingPrice;
}

/// A price change or removal that applied to one branch only.
class BranchChange {
  BranchChange(Map<String, dynamic> j)
      : action = _str(j['action']),
        branchName = _str(j['branch_name'], 'A branch'),
        userName = _str(j['user_name']),
        priceBefore = _numOrNull(j['price_before']),
        priceAfter = _numOrNull(j['price_after']),
        at = _date(j['created_at']);

  final String action;
  final String branchName;
  final String userName;
  final double? priceBefore;
  final double? priceAfter;
  final DateTime? at;

  String get title {
    final before = priceBefore == null ? '' : peso(priceBefore!);
    final after = priceAfter == null ? '' : peso(priceAfter!);
    switch (action) {
      case 'price_set':
        return '$branchName price $before → $after';
      case 'price_cleared':
        return '$branchName back to the store price ($after)';
      case 'price_reset':
        return '$branchName set to the new store price ($after)';
      case 'removed':
        return 'Removed from $branchName only';
      case 'restored':
        return 'Added back to $branchName';
      default:
        return '$branchName changed';
    }
  }
}

/// A product in the shared catalog that every branch's cashier phones use.
class LiveProduct {
  final String taxMode;
  final bool benefitEligible;
  LiveProduct(Map<String, dynamic> j)
      : taxMode = _str(j['tax_mode'], 'standard'),
        benefitEligible = j['benefit_eligible'] == true,
        id = _str(j['id']),
        name = _str(j['name'], 'Product'),
        category = _str(j['category'], 'General'),
        barcode = _str(j['barcode']),
        description = _str(j['description']),
        costPrice = _num(j['cost_price']),
        sellingPrice = _num(j['selling_price']),
        stock = _int(j['stock']),
        imageUpdatedAt = _str(j['image_updated_at']),
        branches = _list(j['branches']).map(BranchStockLine.new).toList(),
        removedBranches = _list(j['removed_branches'])
            .map((b) => BranchStockLine({...b, 'stock': 0, 'removed': true}))
            .toList(),
        branchChanges = _list(j['branchChanges']).map(BranchChange.new).toList();

  final String id;
  final String name;
  final String category;
  final String barcode;
  final String description;
  final double costPrice;
  final double sellingPrice;
  final int stock;
  final List<BranchStockLine> branches;

  /// Branches that stopped selling it (removed there only).
  final List<BranchStockLine> removedBranches;

  /// Branch-only price changes and removals, newest first.
  final List<BranchChange> branchChanges;

  /// Branches selling it at their own price instead of [sellingPrice].
  List<BranchStockLine> get ownPriceBranches => branches.where((b) => b.hasOwnPrice).toList();

  /// When the picture last changed; empty when the product has none.
  final String imageUpdatedAt;
  bool get hasImage => imageUpdatedAt.isNotEmpty;

  double get margin => sellingPrice <= 0 ? 0 : (sellingPrice - costPrice) / sellingPrice * 100;
}

/// What the owner typed in the product form.
class ProductDraft {
  final String? taxMode;
  final bool? benefitEligible;
  const ProductDraft({
    required this.name,
    required this.category,
    required this.barcode,
    required this.description,
    required this.costPrice,
    required this.sellingPrice,
    this.startingStock = const {},
    this.taxMode, this.benefitEligible,
  });

  final String name;
  final String category;
  final String barcode;
  final String description;
  final double costPrice;
  final double sellingPrice;

  /// Branch id → units on hand when the product is added.
  final Map<String, int> startingStock;

  Map<String, dynamic> toJson() => {
        'name': name,
        'category': category,
        'barcode': barcode.isEmpty ? null : barcode,
        'description': description.isEmpty ? null : description,
        'costPrice': costPrice,
        'sellingPrice': sellingPrice,
        if(taxMode!=null) 'taxMode':taxMode,
        if(benefitEligible!=null) 'benefitEligible':benefitEligible,
      };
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

  Future<LiveProduct> product(String id) async {
    final r = await apiClient.get('/live/products/$id');
    final data = _map(r.data);
    return LiveProduct({..._map(data['product']), 'branchChanges': data['branchChanges']});
  }

  /// Sets the price in one branch only; null puts it back on the store price.
  Future<void> setBranchPrice(String id, String branchId, double? price) async {
    await apiClient.put('/live/products/$id/branches/$branchId/price', data: {'sellingPrice': price});
  }

  /// Stops selling the product in one branch only. The other branches, the
  /// store's catalog and past sales stay.
  Future<void> removeFromBranch(String id, String branchId) async {
    await apiClient.delete('/live/products/$id/branches/$branchId');
  }

  Future<LiveProduct> createProduct(ProductDraft draft) async {
    final r = await apiClient.post('/live/products', data: {
      ...draft.toJson(),
      'stock': draft.startingStock.entries
          .map((e) => {'branchId': e.key, 'quantity': e.value})
          .toList(),
    });
    return LiveProduct(_map(_map(r.data)['product']));
  }

  Future<LiveProduct> updateProduct(String id, ProductDraft draft) async {
    final r = await apiClient.put('/live/products/$id', data: draft.toJson());
    return LiveProduct(_map(_map(r.data)['product']));
  }

  Future<void> deleteProduct(String id) async {
    await apiClient.delete('/live/products/$id');
  }

  /// Sets the product's picture (JPG, PNG or WebP, under 2 MB).
  Future<LiveProduct> setImage(String id, Uint8List bytes, String mediaType) async {
    final r = await apiClient.put('/live/products/$id/image', data: {
      'image': 'data:$mediaType;base64,${base64Encode(bytes)}',
    });
    return LiveProduct(_map(_map(r.data)['product']));
  }

  Future<LiveProduct> removeImage(String id) async {
    final r = await apiClient.delete('/live/products/$id/image');
    return LiveProduct(_map(_map(r.data)['product']));
  }

  /// The picture's bytes, or null when the product has none.
  Future<Uint8List?> imageBytes(String id) async {
    try {
      final r = await apiClient.get<List<int>>(
        '/live/products/$id/image',
        options: Options(responseType: ResponseType.bytes),
      );
      final data = r.data;
      return data == null ? null : Uint8List.fromList(data);
    } on DioException catch (e) {
      if (e.response?.statusCode == 404) return null;
      rethrow;
    }
  }

  /// Add or remove units ([delta]) or set the counted stock ([count]).
  Future<int> changeStock(String id, String branchId,
      {int? delta, int? count, String? reason, String? note}) async {
    final r = await apiClient.post('/live/products/$id/stock', data: {
      'branchId': branchId,
      if (count != null) 'count': count,
      if (delta != null) 'delta': delta,
      if (reason != null) 'reason': reason,
      if (note != null) 'note': note,
    });
    return _int(_map(r.data)['stock']);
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

  /// Closes a shift without the cash count. [phoneLost] closes it even while
  /// the cashier's phone holds checkout (owner only); sales that phone made
  /// offline are still taken when it comes back online.
  Future<void> forceClose(String shiftId, String reason, {bool phoneLost = false}) async {
    await apiClient.post('/live/shifts/$shiftId/force-close', data: {
      'reason': reason,
      if (phoneLost) 'phoneLost': true,
    });
  }
}
