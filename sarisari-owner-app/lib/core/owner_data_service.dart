import 'package:dio/dio.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';
import 'branch_scope.dart';
import 'owner_assistant.dart';
import 'report_service.dart' show ReportRange;

class OwnerDashboardData {
  const OwnerDashboardData({
    required this.ownerName,
    required this.storeName,
    required this.tier,
    required this.todayRevenue,
    required this.todayProfit,
    required this.todayExpenses,
    required this.todayTransactions,
    required this.kpis,
    required this.weeklyTrend,
    required this.topProducts,
    this.aiInsights,
  });

  final String ownerName;
  final String storeName;
  final String tier;
  final double todayRevenue;
  final double todayProfit;
  final double todayExpenses;
  final int todayTransactions;
  final List<Map<String, dynamic>> kpis;
  final List<Map<String, dynamic>> weeklyTrend;
  final List<Map<String, dynamic>> topProducts;
  final Map<String, dynamic>? aiInsights;
}

class OwnerAnalyticsData {
  const OwnerAnalyticsData({
    required this.revenue,
    required this.profit,
    required this.expenses,
    required this.transactions,
    required this.trend,
    required this.topProducts,
    required this.expenseCategories,
    this.startDate = '',
    this.limitedByPlan = false,
  });

  /// First day the server counted ("yyyy-MM-dd"); later than asked for when
  /// [limitedByPlan] is set.
  final String startDate;

  /// The plan's report history cut off the start of the picked days.
  final bool limitedByPlan;

  final double revenue;
  final double profit;
  final double expenses;
  final int transactions;
  final List<Map<String, dynamic>> trend;
  final List<Map<String, dynamic>> topProducts;
  final List<Map<String, dynamic>> expenseCategories;
}

class OwnerExpensesData {
  const OwnerExpensesData({
    required this.todayTotal,
    required this.weekTotal,
    required this.monthTotal,
    required this.expenses,
  });

  final double todayTotal;
  final double weekTotal;
  final double monthTotal;
  final List<Map<String, String>> expenses;
}

class OwnerStaffData {
  const OwnerStaffData({
    required this.totalStaff,
    required this.activeStaff,
    required this.inactiveStaff,
    required this.staff,
    this.pausedMessage,
  });

  /// Set when some staff accounts are over the plan's user limit.
  final String? pausedMessage;
  final int totalStaff;
  final int activeStaff;
  final int inactiveStaff;
  final List<Map<String, dynamic>> staff;
}

class OwnerDataService {
  const OwnerDataService();

  Future<OwnerDashboardData> loadDashboard() async {
    await BranchScope.instance.ensureLoaded();
    final scope = BranchScope.instance.queryParams;
    final prefs = await SharedPreferences.getInstance();
    final todayParams = _periodDateParams('today');
    final weekParams = _periodDateParams('week');
    final results = await Future.wait<Response<dynamic>>([
      apiClient.get('/summaries/store',
          queryParameters: {...scope, 'period': 'today', ...todayParams}),
      apiClient.get('/summaries/store',
          queryParameters: {...scope, 'period': 'week', ...weekParams}),
      apiClient.get('/summaries/products',
          queryParameters: {...scope, 'period': 'today', ...todayParams, 'limit': 4}),
    ]);

    final today = _asMap(results[0].data);
    final week = _asMap(results[1].data);
    final topProductsPayload = _asMap(results[2].data);
    final todaySummary = _asMap(today['summary']);

    Map<String, dynamic>? aiInsights;
    try {
      // Same branch as the rest of the dashboard.
      final aiRes = await apiClient.get('/analytics/ai-insights', queryParameters: scope);
      aiInsights = _asMap(aiRes.data);
    } catch (_) {}

    final revenue = _num(todaySummary['total_revenue']);
    final grossProfit = _num(todaySummary['gross_profit']);
    final expenses = _num(todaySummary['total_expenses']);
    final transactions = _int(todaySummary['transaction_count']);

    return OwnerDashboardData(
      ownerName: prefs.getString('owner_name') ?? 'Owner',
      storeName: prefs.getString('owner_store') ?? 'My Store',
      tier: prefs.getString('owner_tier') ?? 'free',
      todayRevenue: revenue,
      todayProfit: grossProfit,
      todayExpenses: expenses,
      todayTransactions: transactions,
      kpis: [
        {
          'label': 'Today\'s Revenue',
          'value': _money(revenue),
          'change': 'Live',
          'up': true,
        },
        {
          'label': 'Total Profit',
          'value': _money(grossProfit),
          'change': 'Live',
          'up': grossProfit >= 0,
        },
        {
          'label': 'Expenses',
          'value': _money(expenses),
          'change': 'Today',
          'up': false,
        },
        {
          'label': 'Transactions',
          'value': _whole(transactions),
          'change': 'Today',
          'up': true,
        },
      ],
      weeklyTrend: _mapList(week['daily']),
      topProducts: _list(topProductsPayload['products'])
          .map(_productSummaryToTopProduct)
          .toList(),
      aiInsights: aiInsights,
    );
  }

  /// The days a preset period covers, as a [ReportRange] ("Today", "Week",
  /// "Month" or "Year"), for headings and exported reports.
  static ReportRange presetRange(String period) {
    final params = const OwnerDataService()._periodDateParams(period);
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final start = DateTime.tryParse(params['startDate'] ?? '') ?? today;
    const labels = {'today': 'Today', 'week': 'This week', 'month': 'This month', 'year': 'This year'};
    return ReportRange(labels[period.toLowerCase()] ?? period, start, today);
  }

  /// Analytics for a preset [period], or for the [custom] days when given.
  Future<OwnerAnalyticsData> loadAnalytics(String period, {ReportRange? custom}) async {
    await BranchScope.instance.ensureLoaded();
    final scope = BranchScope.instance.queryParams;
    final periodKey = custom != null ? 'custom' : period.toLowerCase();
    final periodParams = custom != null
        ? {'startDate': _dateOnly(custom.start), 'endDate': _dateOnly(custom.end)}
        : _periodDateParams(periodKey);
    final results = await Future.wait<Response<dynamic>>([
      apiClient.get('/analytics/overview',
          queryParameters: {...scope, 'period': periodKey, ...periodParams}),
      apiClient.get('/analytics/sales-trend',
          queryParameters: {...scope, 'period': periodKey, ...periodParams}),
      apiClient.get('/analytics/top-products',
          queryParameters: {...scope, 'period': periodKey, ...periodParams, 'limit': 5}),
      apiClient.get('/analytics/expenses-by-category',
          queryParameters: {...scope, 'period': periodKey, ...periodParams}),
    ]);

    final overview = _asMap(results[0].data);
    final trendPayload = _asMap(results[1].data);
    final topProductsPayload = _asMap(results[2].data);
    final expensesPayload = _asMap(results[3].data);
    final kpis = _asMap(overview['kpis']);
    final range = _asMap(overview['range']);

    final topProducts = _list(topProductsPayload['topProducts'])
        .map((item) => {
              'name': _string(item['product_name'], fallback: 'Product'),
              'value': _num(item['total_revenue']),
            })
        .toList();

    final expenseCategories = _list(expensesPayload['expensesByCategory'])
        .map((item) => {
              'name': _string(item['category'], fallback: 'General'),
              'value': _num(item['total']),
            })
        .toList();

    return OwnerAnalyticsData(
      revenue: _num(kpis['revenue']),
      profit: _num(kpis['grossProfit']),
      expenses: _num(kpis['businessExpenses']),
      transactions: _int(kpis['transactionCount']),
      trend: _mapList(trendPayload['trend']),
      topProducts: topProducts,
      expenseCategories: expenseCategories,
      startDate: _string(range['startDate']),
      limitedByPlan: range['limitedByPlan'] == true,
    );
  }

  Future<List<Map<String, dynamic>>> loadProducts() async {
    await BranchScope.instance.ensureLoaded();
    final scope = BranchScope.instance.queryParams;
    final response = await apiClient.get(
      '/summaries/products',
      queryParameters: {...scope, 'period': 'all', 'limit': 500},
    );
    final payload = _asMap(response.data);
    final products = _list(payload['products']).map(_productSummaryToProduct).toList();

    // Shared branch stock is what the cashiers see right now; summaries only
    // carry the count from each phone's last daily sync.
    List<Map<String, dynamic>> live = const [];
    try {
      final liveResponse = await apiClient.get('/live/stock', queryParameters: scope);
      live = _mapList(_asMap(liveResponse.data)['products']);
    } catch (_) {
      // Older servers or no connection to the live service: keep summaries.
    }
    if (live.isEmpty) return products;

    final byName = <String, Map<String, dynamic>>{
      for (final p in products) (p['name'] as String).trim().toLowerCase(): p,
    };
    for (final item in live) {
      final name = _string(item['name'], fallback: 'Product');
      final stock = _int(item['stock']);
      final liveFields = {
        'liveId': _string(item['id']),
        'stock': stock,
        'status': _stockStatus(stock, 0),
        'stockUpdatedAt': item['stock_updated_at'],
        'imageUpdatedAt': item['image_updated_at'],
        'branchStock': _mapList(item['branches'])
            .map((b) => {
                  'branchId': _string(b['branchId']),
                  'branch': _string(b['branchName'], fallback: 'Branch'),
                  'stock': _int(b['stock']),
                })
            .toList(),
      };
      final match = byName[name.trim().toLowerCase()];
      if (match != null) {
        match.addAll(liveFields);
      } else {
        final product = {
          'id': _string(item['id']),
          'name': name,
          'category': _string(item['category'], fallback: 'Uncategorized'),
          'price': _money(_num(item['selling_price']), decimals: true),
          'unitsSold': 0,
          'revenue': _money(0),
          'profit': _money(0),
          'latestSummaryDate': '',
          ...liveFields,
        };
        products.add(product);
        byName[name.trim().toLowerCase()] = product;
      }
    }
    products.sort((a, b) => (a['name'] as String).toLowerCase().compareTo((b['name'] as String).toLowerCase()));
    return products;
  }

  Future<OwnerExpensesData> loadExpenses() async {
    await BranchScope.instance.ensureLoaded();
    final scope = BranchScope.instance.queryParams;
    final todayParams = _periodDateParams('today');
    final weekParams = _periodDateParams('week');
    final monthParams = _periodDateParams('month');
    final response = await apiClient.get(
      '/summaries/expenses',
      queryParameters: {...scope, 
        'period': 'month',
        ...monthParams,
        'todayDate': todayParams['endDate'],
        'weekStartDate': weekParams['startDate'],
        'monthStartDate': monthParams['startDate'],
        'limit': 50,
      },
    );

    final payload = _asMap(response.data);
    final totals = _asMap(payload['totals']);
    final expenses = _list(payload['expenses']).map((item) {
      final category = _string(item['category'], fallback: 'General');
      final date = _formatDate(item['date']);
      final title = _string(item['title']);
      return {
        'desc': title.isNotEmpty ? title : '$category summary',
        'cat': category,
        'amount': _money(_num(item['amount'])),
        'date': date,
      };
    }).toList();

    return OwnerExpensesData(
      todayTotal: _num(totals['today_total']),
      weekTotal: _num(totals['week_total']),
      monthTotal: _num(totals['month_total']),
      expenses: expenses,
    );
  }

  Future<OwnerStaffData> loadStaff() async {
    final results = await Future.wait<Response<dynamic>>([
      apiClient.get('/users'),
      apiClient.get('/summaries/cashiers',
          queryParameters: {'period': 'week', ..._periodDateParams('week')}),
    ]);

    final usersPayload = _asMap(results[0].data);
    final cashiersPayload = _asMap(results[1].data);
    final cashierSales = <String, double>{};

    for (final cashier in _list(cashiersPayload['cashiers'])) {
      final userId = _string(cashier['cashier_user_id']);
      if (userId.isNotEmpty) {
        cashierSales[userId] = _num(cashier['total_revenue']);
      }
    }

    final staffUsers = _list(usersPayload['users']).where((user) {
      final role = _string(_asMap(user)['role'], fallback: 'cashier');
      return role != 'owner';
    });

    final staff = staffUsers.map((user) {
      final id = _string(user['id']);
      final isActive = user['is_active'] == true;
      final role = _string(user['role'], fallback: 'cashier');
      return {
        'id': id,
        'active': isActive,
        'branchId': _string(user['branch_id']),
        'branchName': _string(user['branch_name'], fallback: 'Main Branch'),
        'name': _string(user['full_name'], fallback: 'Staff member'),
        'email': _string(user['email']),
        'role': _roleLabel(role),
        'paused': user['over_plan_limit'] == true,
        'status': !isActive
            ? 'Inactive'
            : user['over_plan_limit'] == true
                ? 'Paused'
                : 'Active',
        'shift': _lastSeenLabel(user['last_login_at']),
        'sales': _money(cashierSales[id] ?? 0),
      };
    }).toList();

    final active = staff.where((item) => item['status'] == 'Active').length;

    return OwnerStaffData(
      totalStaff: staff.length,
      activeStaff: active,
      inactiveStaff: staff.length - active,
      staff: staff,
      pausedMessage: usersPayload['pausedMessage'] == null
          ? null
          : 'Some staff accounts are paused because your plan allows fewer users. Upgrade your plan, or deactivate staff you no longer need, to free a seat.',
    );
  }

  /// Moves a staff member to another branch and/or (de)activates them.
  Future<void> updateStaff(String userId, {String? branchId, bool? isActive}) async {
    await apiClient.put('/users/$userId', data: {
      if (branchId != null) 'branchId': branchId,
      if (isActive != null) 'isActive': isActive,
    });
  }

  /// Sets a new password for a cashier or manager who forgot theirs. It
  /// signs them out on every phone; the owner tells them the new password.
  Future<void> resetStaffPassword(String userId, String password) async {
    await apiClient.post('/users/$userId/password', data: {'password': password});
  }

  Future<void> createBranch({required String name, String? address, String? phone}) async {
    await apiClient.post('/branches', data: {
      'name': name,
      if (address != null && address.isNotEmpty) 'address': address,
      if (phone != null && phone.isNotEmpty) 'phone': phone,
    });
  }

  Future<void> updateBranch(String id,
      {String? name, String? address, String? phone, bool? isActive}) async {
    await apiClient.put('/branches/$id', data: {
      if (name != null) 'name': name,
      if (address != null) 'address': address,
      if (phone != null) 'phone': phone,
      if (isActive != null) 'isActive': isActive,
    });
  }

  /// The server's message for a failed request, for showing to the owner.
  static String errorMessage(Object error, {String fallback = 'Something went wrong. Please try again.'}) {
    if (error is DioException) {
      final data = error.response?.data;
      if (data is Map && data['error'] != null) return data['error'].toString();
      if (data is Map && data['errors'] is List && (data['errors'] as List).isNotEmpty) {
        final first = (data['errors'] as List).first;
        if (first is Map && first['msg'] != null) return first['msg'].toString();
      }
      if (error.response == null) return 'No internet connection. Please try again.';
    }
    return fallback;
  }

  Future<BusinessSnapshot> loadAssistantSnapshot() async {
    await BranchScope.instance.ensureLoaded();
    final scope = BranchScope.instance.queryParams;
    final prefs = await SharedPreferences.getInstance();
    final todayParams = _periodDateParams('today');
    final weekParams = _periodDateParams('week');
    final monthParams = _periodDateParams('month');
    final results = await Future.wait<Response<dynamic>>([
      apiClient.get('/summaries/store',
          queryParameters: {...scope, 'period': 'today', ...todayParams}),
      apiClient.get('/summaries/store',
          queryParameters: {...scope, 'period': 'week', ...weekParams}),
      apiClient.get('/summaries/products',
          queryParameters: {...scope, 'period': 'all', 'limit': 50}),
      apiClient.get('/summaries/expenses',
          queryParameters: {...scope, 'period': 'month', ...monthParams, 'limit': 1}),
    ]);

    final todaySummary = _asMap(_asMap(results[0].data)['summary']);
    final weekSummary = _asMap(_asMap(results[1].data)['summary']);
    final productsPayload = _asMap(results[2].data);
    final expenseTotals = _asMap(_asMap(results[3].data)['totals']);
    final products = _list(productsPayload['products']);

    return BusinessSnapshot(
      ownerName: prefs.getString('owner_name') ?? 'Owner',
      storeName: prefs.getString('owner_store') ?? 'My Store',
      todayRevenue: _num(todaySummary['total_revenue']).round(),
      todayProfit: _num(todaySummary['gross_profit']).round(),
      todayExpenses: _num(expenseTotals['today_total']).round(),
      todayTransactions: _int(todaySummary['transaction_count']),
      weeklyRevenue: _num(weekSummary['total_revenue']).round(),
      weeklyProfit: _num(weekSummary['gross_profit']).round(),
      weeklyExpenses: _num(expenseTotals['week_total']).round(),
      pendingOrders: 0,
      products: products.map((item) {
        final stock = _int(item['stock_on_hand']);
        final threshold = _int(item['low_stock_threshold']);
        return ProductStock(
          name: _string(item['product_name'], fallback: 'Product'),
          category: _string(item['category'], fallback: 'Uncategorized'),
          price: _num(item['selling_price']).round(),
          stock: stock,
          status: _stockStatus(stock, threshold),
        );
      }).toList(),
      topProducts: products.take(5).map((item) {
        return TopProduct(
          name: _string(item['product_name'], fallback: 'Product'),
          revenue: _num(item['sales_revenue']).round(),
          quantitySold: _int(item['units_sold']),
        );
      }).toList(),
    );
  }

  Map<String, String> _periodDateParams(String period) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    late final DateTime start;

    switch (period.toLowerCase()) {
      case 'week':
        start = today.subtract(Duration(days: today.weekday - 1));
        break;
      case 'month':
        start = DateTime(today.year, today.month);
        break;
      case 'year':
        start = DateTime(today.year);
        break;
      case 'all':
        return const {};
      case 'today':
      default:
        start = today;
        break;
    }

    return {
      'startDate': _dateOnly(start),
      'endDate': _dateOnly(today),
    };
  }

  Map<String, dynamic> _productSummaryToTopProduct(dynamic item) {
    return {
      'name': _string(item['product_name'], fallback: 'Product'),
      'revenue': _money(_num(item['sales_revenue'])),
      'qty': _int(item['units_sold']),
    };
  }

  Map<String, dynamic> _productSummaryToProduct(dynamic item) {
    final stock = _int(item['stock_on_hand']);
    final threshold = _int(item['low_stock_threshold']);
    return {
      'id': _string(item['product_key']),
      'name': _string(item['product_name'], fallback: 'Product'),
      'category': _string(item['category'], fallback: 'Uncategorized'),
      'price': _money(_num(item['selling_price']), decimals: true),
      'stock': stock,
      'status': _stockStatus(stock, threshold),
      'unitsSold': _int(item['units_sold']),
      'revenue': _money(_num(item['sales_revenue'])),
      'profit': _money(_num(item['gross_profit'])),
      'latestSummaryDate': _formatDate(item['latest_summary_date']),
    };
  }

  static Map<String, dynamic> _asMap(dynamic value) {
    if (value is Map<String, dynamic>) return value;
    if (value is Map) return Map<String, dynamic>.from(value);
    return <String, dynamic>{};
  }

  static List<dynamic> _list(dynamic value) {
    if (value is List) return value;
    return const [];
  }

  static List<Map<String, dynamic>> _mapList(dynamic value) {
    return _list(value).map(_asMap).toList();
  }

  static String _string(dynamic value, {String fallback = ''}) {
    if (value == null) return fallback;
    final text = value.toString();
    return text.isEmpty ? fallback : text;
  }

  static double _num(dynamic value) {
    if (value is num) return value.toDouble();
    return double.tryParse(value?.toString() ?? '') ?? 0;
  }

  static int _int(dynamic value) {
    if (value is int) return value;
    if (value is num) return value.round();
    return int.tryParse(value?.toString() ?? '') ?? 0;
  }

  static String _money(num value, {bool decimals = false}) {
    final pattern = decimals ? '#,##0.00' : '#,##0';
    return '₱${NumberFormat(pattern).format(value)}';
  }

  static String _whole(num value) => NumberFormat('#,##0').format(value);

  static String _stockStatus(int stock, int threshold) {
    final lowThreshold = threshold > 0 ? threshold : 10;
    if (stock <= 0) return 'Out of Stock';
    if (stock <= lowThreshold) return 'Low Stock';
    return 'In Stock';
  }

  static String _roleLabel(String role) {
    switch (role) {
      case 'owner':
        return 'Owner';
      case 'manager':
        return 'Manager';
      default:
        return 'Cashier';
    }
  }

  static String _lastSeenLabel(dynamic value) {
    if (value == null) return 'No recent login';
    final parsed = DateTime.tryParse(value.toString());
    if (parsed == null) return 'No recent login';
    return 'Last login ${DateFormat('MMM d').format(parsed.toLocal())}';
  }

  static String _formatDate(dynamic value) {
    final parsed = DateTime.tryParse(value?.toString() ?? '');
    if (parsed == null) return '';
    return DateFormat('MMM d').format(parsed.toLocal());
  }

  static String _dateOnly(DateTime date) {
    return '${date.year.toString().padLeft(4, '0')}-'
        '${date.month.toString().padLeft(2, '0')}-'
        '${date.day.toString().padLeft(2, '0')}';
  }
}
