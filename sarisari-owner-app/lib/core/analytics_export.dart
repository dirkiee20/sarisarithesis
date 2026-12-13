import 'package:dio/dio.dart';
import 'package:intl/intl.dart';

import 'api_client.dart';
import 'branch_scope.dart';
import 'report_service.dart' show ReportRange;

/// The reports an owner can export from Analytics. They use the same CSV
/// layout as the cashier app's Generate Reports, with store-wide figures.
enum AnalyticsReportType { sales, profitLoss, inventory, customer }

extension AnalyticsReportTypeText on AnalyticsReportType {
  String get title => switch (this) {
        AnalyticsReportType.sales => 'Sales Report',
        AnalyticsReportType.profitLoss => 'Profit & Loss Report',
        AnalyticsReportType.inventory => 'Inventory Report',
        AnalyticsReportType.customer => 'Customer Analysis',
      };

  String get description => switch (this) {
        AnalyticsReportType.sales => 'Sales, top products and daily trend',
        AnalyticsReportType.profitLoss => 'Revenue, expenses and net income',
        AnalyticsReportType.inventory => 'Stock on hand, prices and stock value',
        AnalyticsReportType.customer => 'Number of sales and average sale',
      };

  String get filePrefix => switch (this) {
        AnalyticsReportType.sales => 'sales_report',
        AnalyticsReportType.profitLoss => 'profit_loss_report',
        AnalyticsReportType.inventory => 'inventory_report',
        AnalyticsReportType.customer => 'customer_report',
      };
}

double _num(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
int _int(dynamic v) => v is num ? v.round() : int.tryParse('$v') ?? 0;
Map<String, dynamic> _map(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _list(dynamic v) => (v as List? ?? const []).map(_map).toList();

String _peso(num v) => '₱${v.toStringAsFixed(2)}';

/// A CSV cell: quoted, with inner quotes doubled.
String _cell(Object? v) => '"${'${v ?? ''}'.replaceAll('"', '""')}"';

String _row(List<Object?> cells) => cells.map(_cell).join(',');

/// Everything a report needs, read from the server for one range and branch.
class AnalyticsExportData {
  const AnalyticsExportData({
    required this.range,
    required this.branchLabel,
    required this.generatedAt,
    this.overview = const {},
    this.trend = const [],
    this.topProducts = const [],
    this.expenses = const [],
    this.payments = const [],
    this.stock = const [],
  });

  final ReportRange range;
  final String branchLabel;
  final DateTime generatedAt;
  final Map<String, dynamic> overview;
  final List<Map<String, dynamic>> trend;
  final List<Map<String, dynamic>> topProducts;
  final List<Map<String, dynamic>> expenses;
  final List<Map<String, dynamic>> payments;
  final List<Map<String, dynamic>> stock;

  Map<String, dynamic> get kpis => _map(overview['kpis']);
  Map<String, dynamic> get served => _map(overview['range']);
}

class AnalyticsExport {
  const AnalyticsExport();

  static final _fileDate = DateFormat('yyyy-MM-dd');

  /// "sales_report_2026-12-01_to_2026-12-13.csv", one date for a single day.
  static String fileName(AnalyticsReportType type, ReportRange range, {String? branch}) {
    final days = range.start == range.end
        ? _fileDate.format(range.start)
        : '${_fileDate.format(range.start)}_to_${_fileDate.format(range.end)}';
    final where = branch == null || branch.isEmpty
        ? ''
        : '_${branch.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'), '-').replaceAll(RegExp(r'^-|-$'), '')}';
    return '${type.filePrefix}${where}_$days.csv';
  }

  /// Reads what [type] needs from the server for [range] in the selected branch.
  Future<AnalyticsExportData> load(AnalyticsReportType type, ReportRange range) async {
    await BranchScope.instance.ensureLoaded();
    final params = {
      ...BranchScope.instance.queryParams,
      'period': 'custom',
      'startDate': _fileDate.format(range.start),
      'endDate': _fileDate.format(range.end),
    };
    Future<Map<String, dynamic>> get(String path, [Map<String, dynamic> extra = const {}]) async {
      final Response<dynamic> res = await apiClient.get(path, queryParameters: {...params, ...extra});
      return _map(res.data);
    }

    final overview = await get('/analytics/overview');
    final base = AnalyticsExportData(
      range: range,
      branchLabel: BranchScope.instance.selectedLabel,
      generatedAt: DateTime.now(),
      overview: overview,
    );
    switch (type) {
      case AnalyticsReportType.sales:
        final results = await Future.wait([
          get('/analytics/top-products', {'limit': 100}),
          get('/analytics/sales-trend'),
          get('/analytics/payment-methods'),
        ]);
        return AnalyticsExportData(
          range: range,
          branchLabel: base.branchLabel,
          generatedAt: base.generatedAt,
          overview: overview,
          topProducts: _list(results[0]['topProducts']),
          trend: _list(results[1]['trend']),
          payments: _list(results[2]['paymentMethods']),
        );
      case AnalyticsReportType.profitLoss:
        final expenses = await get('/analytics/expenses-by-category');
        return AnalyticsExportData(
          range: range,
          branchLabel: base.branchLabel,
          generatedAt: base.generatedAt,
          overview: overview,
          expenses: _list(expenses['expensesByCategory']),
        );
      case AnalyticsReportType.inventory:
        final stock = await get('/live/stock');
        return AnalyticsExportData(
          range: range,
          branchLabel: base.branchLabel,
          generatedAt: base.generatedAt,
          overview: overview,
          stock: _list(stock['products']),
        );
      case AnalyticsReportType.customer:
        final payments = await get('/analytics/payment-methods');
        return AnalyticsExportData(
          range: range,
          branchLabel: base.branchLabel,
          generatedAt: base.generatedAt,
          overview: overview,
          payments: _list(payments['paymentMethods']),
        );
    }
  }

  /// The CSV text for [type].
  static String build(AnalyticsReportType type, AnalyticsExportData d) => switch (type) {
        AnalyticsReportType.sales => sales(d),
        AnalyticsReportType.profitLoss => profitLoss(d),
        AnalyticsReportType.inventory => inventory(d),
        AnalyticsReportType.customer => customer(d),
      };

  static void _header(StringBuffer b, String title, AnalyticsExportData d, {bool period = true}) {
    b.writeln(title);
    b.writeln('Branch: ${d.branchLabel}');
    if (period) {
      b.writeln('Period: ${d.range.label} (${d.range.description})');
      if (d.served['limitedByPlan'] == true) {
        b.writeln('Note: your plan keeps sales history from ${d.served['startDate']}; earlier days are not counted.');
      }
    }
    b.writeln('Generated: ${d.generatedAt}');
    b.writeln('');
  }

  static String sales(AnalyticsExportData d) {
    final b = StringBuffer();
    _header(b, 'SALES REPORT', d);
    final k = d.kpis;
    b.writeln('SUMMARY:');
    b.writeln('Total Revenue: ${_peso(_num(k['revenue']))}');
    b.writeln('Total Transactions: ${_int(k['transactionCount'])}');
    b.writeln('Total Profit: ${_peso(_num(k['grossProfit']))}');
    b.writeln('');

    b.writeln('TOP PRODUCTS:');
    b.writeln('Product Name,Quantity Sold,Revenue');
    for (final p in d.topProducts) {
      b.writeln(_row([p['product_name'], _int(p['total_quantity']), _peso(_num(p['total_revenue']))]));
    }
    b.writeln('');

    b.writeln('PROFIT TRENDS:');
    b.writeln('Period,Revenue,Profit Amount');
    for (final t in d.trend) {
      b.writeln(_row([t['label'], _peso(_num(t['revenue'])), _peso(_num(t['profit']))]));
    }

    if (d.payments.isNotEmpty) {
      b.writeln('');
      b.writeln('PAYMENT METHODS:');
      b.writeln('Method,Amount');
      for (final p in d.payments) {
        b.writeln(_row([p['payment_method'], _peso(_num(p['total_amount']))]));
      }
    }
    return b.toString();
  }

  static String profitLoss(AnalyticsExportData d) {
    final b = StringBuffer();
    _header(b, 'PROFIT & LOSS REPORT', d);
    final k = d.kpis;
    b.writeln('FINANCIAL SUMMARY:');
    b.writeln('Total Revenue: ${_peso(_num(k['revenue']))}');
    b.writeln('Total Expenses: ${_peso(_num(k['businessExpenses']))}');
    b.writeln('Gross Profit: ${_peso(_num(k['grossProfit']))}');
    b.writeln('Net Income: ${_peso(_num(k['netProfit']))}');
    b.writeln('Profit Margin: ${_num(k['profitMarginPercent']).toStringAsFixed(1)}%');
    b.writeln('');

    b.writeln('EXPENSE BREAKDOWN:');
    b.writeln('Category,Amount');
    for (final e in d.expenses) {
      b.writeln(_row([e['category'], _peso(_num(e['total']))]));
    }
    return b.toString();
  }

  static String inventory(AnalyticsExportData d) {
    final b = StringBuffer();
    _header(b, 'INVENTORY REPORT', d, period: false);
    b.writeln('PRODUCT INVENTORY:');
    b.writeln('Product Name,Category,Current Stock,Cost Price,Selling Price,Total Value');
    var totalValue = 0.0;
    for (final p in d.stock) {
      final stock = _int(p['stock']);
      final price = _num(p['selling_price']);
      final value = price * (stock < 0 ? 0 : stock);
      totalValue += value;
      b.writeln(_row([
        p['name'],
        p['category'] ?? '',
        stock,
        _peso(_num(p['cost_price'])),
        _peso(price),
        _peso(value),
      ]));
    }
    b.writeln('');
    b.writeln('SUMMARY:');
    b.writeln('Total Products: ${d.stock.length}');
    b.writeln('Total Inventory Value: ${_peso(totalValue)}');

    final low = d.stock.where((p) => _int(p['stock']) <= 10).toList();
    if (low.isNotEmpty) {
      b.writeln('');
      b.writeln('LOW STOCK ITEMS (≤10 units):');
      b.writeln('Product Name,Current Stock');
      for (final p in low) {
        b.writeln(_row([p['name'], _int(p['stock'])]));
      }
    }
    return b.toString();
  }

  static String customer(AnalyticsExportData d) {
    final b = StringBuffer();
    _header(b, 'CUSTOMER ANALYSIS REPORT', d);
    final k = d.kpis;
    final count = _int(k['transactionCount']);
    final revenue = _num(k['revenue']);
    b.writeln('TRANSACTION ANALYSIS:');
    b.writeln('Total Transactions: $count');
    b.writeln('Total Revenue: ${_peso(revenue)}');
    if (count > 0) {
      b.writeln('Average Transaction Value: ${_peso(revenue / count)}');
    }
    if (d.payments.isNotEmpty) {
      b.writeln('');
      b.writeln('HOW CUSTOMERS PAID:');
      b.writeln('Method,Amount');
      for (final p in d.payments) {
        b.writeln(_row([p['payment_method'], _peso(_num(p['total_amount']))]));
      }
    }
    b.writeln('');
    b.writeln('NOTE: Figures come from the cashier phones\' daily summaries; a phone that has not synced yet is not counted.');
    return b.toString();
  }
}
