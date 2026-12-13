import 'package:sqflite/sqflite.dart' as sqflite;

import '../core/money_format.dart';
import '../data/database/database_helper.dart';
import '../data/models/product_model.dart';
import '../data/models/transaction_item_model.dart';
import '../data/models/transaction_model.dart';
import 'utang_service.dart';

/// Customers of the store: everyone with an utang account, and everyone whose
/// name was typed at checkout on this phone. The same person can appear in
/// both (an utang customer who sometimes pays cash), so they are put together
/// by their utang account, or by name and phone number.

String _normalName(String? s) =>
    (s ?? '').trim().toLowerCase().replaceAll(RegExp(r'\s+'), ' ');

/// The last 10 digits of a phone number, so 0917 123 4567 and +63 917 123 4567 match.
String phoneKey(String? s) {
  final digits = (s ?? '').replaceAll(RegExp(r'\D'), '');
  return digits.length > 10 ? digits.substring(digits.length - 10) : digits;
}

/// One past sale, as needed to group customers.
class CustomerSaleRef {
  const CustomerSaleRef({
    required this.id,
    required this.total,
    required this.at,
    this.name,
    this.contact,
    this.customerId,
  });

  final int id;
  final double total;
  final DateTime at;
  final String? name;
  final String? contact;

  /// The utang customer of a credit sale.
  final String? customerId;
}

class CustomerSummary {
  CustomerSummary({
    required this.key,
    required this.name,
    this.contact,
    this.utang,
    List<CustomerSaleRef>? sales,
  }) : sales = sales ?? [];

  final String key;
  String name;
  String? contact;

  /// Their utang account, if they have one.
  final Customer? utang;

  /// Their sales on this phone, newest first.
  final List<CustomerSaleRef> sales;

  int get visits => sales.length;
  double get totalSpent => sales.fold<double>(0, (sum, s) => sum + s.total);
  DateTime? get lastVisit {
    DateTime? last = utang?.lastActivityAt;
    for (final s in sales) {
      if (last == null || s.at.isAfter(last)) last = s.at;
    }
    return last;
  }

  double get balance => utang?.balance ?? 0;
  bool get owes => balance > 0.004;
}

/// Puts [utang] customers and the named [sales] together, one entry per
/// person, most recent first.
List<CustomerSummary> groupCustomers(List<Customer> utang, List<CustomerSaleRef> sales) {
  final groups = <CustomerSummary>[];
  final byUtangId = <String, CustomerSummary>{};
  for (final c in utang) {
    final g = CustomerSummary(key: 'u:${c.id}', name: c.name, contact: c.contact, utang: c);
    groups.add(g);
    byUtangId[c.id] = g;
  }

  // Same name, and the same phone number unless one of them has none.
  // Utang accounts come first, so a cash sale joins the account when it can.
  CustomerSummary? findByName(String name, String phone) {
    final sameName = groups.where((g) => _normalName(g.name) == name).toList();
    if (sameName.isEmpty) return null;
    if (phone.isNotEmpty) {
      for (final g in sameName) {
        if (phoneKey(g.contact) == phone) return g;
      }
    }
    final open = sameName.where((g) => phone.isEmpty || phoneKey(g.contact).isEmpty).toList();
    final inUtang = open.where((g) => g.utang != null).toList();
    if (inUtang.length == 1) return inUtang.first;
    if (inUtang.length > 1) return null;
    return open.length == 1 ? open.first : null;
  }

  final ordered = [...sales]..sort((a, b) => b.at.compareTo(a.at));
  for (final sale in ordered) {
    var group = sale.customerId == null ? null : byUtangId[sale.customerId];
    final name = _normalName(sale.name);
    final phone = phoneKey(sale.contact);
    if (group == null) {
      if (name.isEmpty) continue;
      group = findByName(name, phone);
    }
    if (group == null) {
      group = CustomerSummary(
        key: 'n:$name|$phone',
        name: sale.name!.trim(),
        contact: (sale.contact ?? '').trim().isEmpty ? null : sale.contact!.trim(),
      );
      groups.add(group);
    } else if ((group.contact ?? '').trim().isEmpty && phone.isNotEmpty) {
      group.contact = sale.contact!.trim();
    }
    group.sales.add(sale);
  }

  groups.sort((a, b) {
    final la = a.lastVisit, lb = b.lastVisit;
    if (la != null && lb != null && la != lb) return lb.compareTo(la);
    if (la == null && lb != null) return 1;
    if (la != null && lb == null) return -1;
    return a.name.toLowerCase().compareTo(b.name.toLowerCase());
  });
  return groups;
}

/// Customers whose name or phone number contains [query].
List<CustomerSummary> filterCustomers(List<CustomerSummary> all, String query) {
  final q = _normalName(query);
  if (q.isEmpty) return all;
  var digits = query.replaceAll(RegExp(r'\D'), '');
  if (digits.startsWith('0')) digits = digits.substring(1);
  return all.where((c) {
    if (_normalName(c.name).contains(q)) return true;
    if (digits.length >= 3 && phoneKey(c.contact).contains(digits)) return true;
    return false;
  }).toList();
}

/// One past sale with what was in it.
class CustomerPurchase {
  const CustomerPurchase({required this.sale, required this.items});

  final TransactionModel sale;
  final List<TransactionItemModel> items;
}

/// A product the customer buys again and again.
class UsualItem {
  const UsualItem({
    required this.productId,
    required this.name,
    required this.times,
    required this.quantity,
    required this.lastPrice,
  });

  final int productId;
  final String name;

  /// In how many of their purchases it was.
  final int times;

  /// How many they usually take.
  final int quantity;
  final double lastPrice;
}

/// Products in at least [minTimes] of the [purchases] (newest first), the most
/// frequent first. The quantity is the one they took most often.
List<UsualItem> usualItems(List<CustomerPurchase> purchases, {int minTimes = 2}) {
  final times = <int, int>{};
  final quantities = <int, Map<int, int>>{};
  final latest = <int, TransactionItemModel>{};
  final order = <int>[];
  for (final p in purchases) {
    final seen = <int>{};
    for (final item in p.items) {
      final id = item.productId;
      latest.putIfAbsent(id, () => item);
      if (!order.contains(id)) order.add(id);
      if (seen.add(id)) times[id] = (times[id] ?? 0) + 1;
    }
    // Quantity per sale (a product may be on two lines of one sale).
    final perSale = <int, int>{};
    for (final item in p.items) {
      perSale[item.productId] = (perSale[item.productId] ?? 0) + item.quantity;
    }
    perSale.forEach((id, qty) {
      final counts = quantities.putIfAbsent(id, () => {});
      counts[qty] = (counts[qty] ?? 0) + 1;
    });
  }

  final result = <UsualItem>[];
  for (final id in order) {
    if ((times[id] ?? 0) < minTimes) continue;
    // Most frequent quantity; on a tie, the one from their latest purchase.
    final counts = quantities[id]!;
    final best = counts.values.reduce((a, b) => a > b ? a : b);
    var quantity = latest[id]!.quantity;
    if ((counts[quantity] ?? 0) != best) {
      quantity = counts.entries.firstWhere((e) => e.value == best).key;
    }
    result.add(UsualItem(
      productId: id,
      name: latest[id]!.productName,
      times: times[id]!,
      quantity: quantity,
      lastPrice: latest[id]!.unitPrice,
    ));
  }
  // Most frequent first; on a tie, the one bought most recently first.
  final rank = {for (var i = 0; i < order.length; i++) order[i]: i};
  result.sort((a, b) {
    final byTimes = b.times.compareTo(a.times);
    return byTimes != 0 ? byTimes : rank[a.productId]!.compareTo(rank[b.productId]!);
  });
  return result;
}

/// A product to put in the cart again.
class RebuyLine {
  const RebuyLine({required this.productId, required this.name, required this.quantity, this.lastPrice});

  final int productId;
  final String name;
  final int quantity;

  /// What it cost them last time, to point out a price change.
  final double? lastPrice;
}

/// Something the cashier should know before checking out a rebuy.
class RebuyNote {
  const RebuyNote(this.name, this.text, {this.skipped = false});

  final String name;
  final String text;

  /// Not added to the cart.
  final bool skipped;

  @override
  String toString() => '$name: $text';
}

class RebuyPlan {
  const RebuyPlan({required this.cartItems, required this.notes});

  /// In the cart's shape: {productId, productModel, quantity}.
  final List<Map<String, dynamic>> cartItems;
  final List<RebuyNote> notes;

  int get itemCount => cartItems.fold<int>(0, (n, item) => n + (item['quantity'] as int));
  double get total => cartItems.fold<double>(
      0, (sum, item) => sum + (item['productModel'] as ProductModel).sellingPrice * (item['quantity'] as int));
}

/// The cart for buying [lines] again at today's prices and stock. Products no
/// longer sold or out of stock are left out; too little stock lowers the
/// quantity. Each of these, and each price change, gets a note.
RebuyPlan planRebuy(List<RebuyLine> lines, List<ProductModel> products) {
  // One line per product.
  final merged = <int, RebuyLine>{};
  for (final line in lines) {
    final before = merged[line.productId];
    merged[line.productId] = before == null
        ? line
        : RebuyLine(
            productId: line.productId,
            name: before.name,
            quantity: before.quantity + line.quantity,
            lastPrice: before.lastPrice ?? line.lastPrice,
          );
  }

  final cart = <Map<String, dynamic>>[];
  final notes = <RebuyNote>[];
  for (final line in merged.values) {
    if (line.quantity <= 0) continue;
    final product = _findProduct(line, products);
    if (product == null || product.id == null) {
      notes.add(RebuyNote(line.name, 'no longer sold, left out', skipped: true));
      continue;
    }
    if (product.stock <= 0) {
      notes.add(RebuyNote(product.name, 'out of stock, left out', skipped: true));
      continue;
    }
    var quantity = line.quantity;
    if (product.stock < quantity) {
      quantity = product.stock;
      notes.add(RebuyNote(product.name, 'only $quantity left, adding $quantity instead of ${line.quantity}'));
    }
    final last = line.lastPrice;
    if (last != null && (last - product.sellingPrice).abs() > 0.004) {
      notes.add(RebuyNote(product.name, 'now ${formatPeso(product.sellingPrice)} (was ${formatPeso(last)})'));
    }
    final existing = cart.indexWhere((item) => item['productId'] == product.id);
    if (existing >= 0) {
      final total = (cart[existing]['quantity'] as int) + quantity;
      cart[existing]['quantity'] = total > product.stock ? product.stock : total;
    } else {
      cart.add({'productId': product.id, 'productModel': product, 'quantity': quantity});
    }
  }
  return RebuyPlan(cartItems: cart, notes: notes);
}

ProductModel? _findProduct(RebuyLine line, List<ProductModel> products) {
  for (final p in products) {
    if (p.id == line.productId) return p;
  }
  // Removed and added again under a new id: find it by name.
  final sameName = products.where((p) => _normalName(p.name) == _normalName(line.name)).toList();
  return sameName.length == 1 ? sameName.first : null;
}

/// Reads customers and their purchases from this phone's database.
class CustomerService {
  CustomerService({sqflite.Database? database}) : _override = database;
  final sqflite.Database? _override;

  Future<sqflite.Database> get _db async => _override ?? await DatabaseHelper.instance.database;

  Future<List<CustomerSummary>> customers({String query = ''}) async {
    final db = await _db;
    final utang = await UtangService(database: _override).customers();
    final rows = await db.rawQuery(
      "SELECT id, customer_name, customer_contact, customer_id, total_amount, transaction_date "
      "FROM transactions "
      "WHERE (customer_name IS NOT NULL AND TRIM(customer_name) <> '') OR customer_id IS NOT NULL "
      "ORDER BY transaction_date DESC",
    );
    final sales = <CustomerSaleRef>[];
    for (final row in rows) {
      final id = row['id'];
      final at = DateTime.tryParse('${row['transaction_date']}');
      if (id is! int || at == null) continue;
      sales.add(CustomerSaleRef(
        id: id,
        total: (row['total_amount'] as num?)?.toDouble() ?? 0,
        at: at,
        name: row['customer_name'] as String?,
        contact: row['customer_contact'] as String?,
        customerId: row['customer_id'] as String?,
      ));
    }
    return filterCustomers(groupCustomers(utang, sales), query);
  }

  /// The customer's sales on this phone with their items, newest first.
  Future<List<CustomerPurchase>> purchases(CustomerSummary customer) async {
    if (customer.sales.isEmpty) return const [];
    final db = await _db;
    final ids = customer.sales.map((s) => s.id).toList();
    final sales = <TransactionModel>[];
    final items = <int, List<TransactionItemModel>>{};
    // SQLite takes a limited number of ? in one query.
    for (var i = 0; i < ids.length; i += 400) {
      final chunk = ids.sublist(i, i + 400 > ids.length ? ids.length : i + 400);
      final marks = List.filled(chunk.length, '?').join(',');
      final saleRows = await db.rawQuery('SELECT * FROM transactions WHERE id IN ($marks)', chunk);
      sales.addAll(saleRows.map((r) => TransactionModel.fromMap(Map<String, dynamic>.from(r))));
      final itemRows = await db.rawQuery(
          'SELECT * FROM transaction_items WHERE transaction_id IN ($marks) ORDER BY id ASC', chunk);
      for (final r in itemRows) {
        final item = TransactionItemModel.fromMap(Map<String, dynamic>.from(r));
        items.putIfAbsent(item.transactionId, () => []).add(item);
      }
    }
    sales.sort((a, b) => b.transactionDate.compareTo(a.transactionDate));
    return [
      for (final sale in sales) CustomerPurchase(sale: sale, items: items[sale.id] ?? const []),
    ];
  }
}
