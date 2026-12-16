import '../core/analytics_range.dart';
import '../core/api_client.dart';
import 'analytics_service.dart';
import 'device_branch_service.dart';
import 'live/live_sync_service.dart';

/// The dashboard and its exports use the same figures for the selected period.
class AnalyticsSnapshot {
  final double revenue, profit, expenses;
  final int transactionCount;
  final List<Map<String, dynamic>> trends, topProducts;
  final Map<String, double> categories, payments;
  final bool limitedByPlan;

  const AnalyticsSnapshot({
    required this.revenue,
    required this.transactionCount,
    required this.profit,
    required this.expenses,
    required this.trends,
    required this.topProducts,
    required this.categories,
    required this.payments,
    this.limitedByPlan = false,
  });

  double get netIncome => profit - expenses;
  double get profitMargin => revenue == 0 ? 0 : profit / revenue * 100;

  static Future<AnalyticsSnapshot> local(
      AnalyticsService service, String period, bool cashier) async {
    return AnalyticsSnapshot(
      revenue: await service.getRevenueForPeriod(period),
      transactionCount: await service.getTransactionCountForPeriod(period),
      profit: cashier ? 0 : await service.getProfitForPeriod(period),
      expenses: cashier ? 0 : await service.getExpensesForPeriod(period),
      trends: cashier
          ? await service.getSalesTrendsForPeriod(period)
          : await service.getProfitTrendsForPeriod(period),
      topProducts: await service.getTopProductsForPeriod(period),
      categories: cashier
          ? const {}
          : await service.getExpensesByCategoryForPeriod(period),
      payments: await service.getPaymentMethodAmountsForPeriod(period),
    );
  }

  static Future<AnalyticsSnapshot> web(
      AnalyticsService service, String period, bool cashier) async {
    final context = await LiveContext.load();
    if (context == null) throw StateError('Sign in to load analytics.');
    final range = service.getDateRangeForPeriod(period);
    final response = await apiClient.get<Map<String, dynamic>>(
      cashier ? '/summaries/my-sales-today' : '/summaries/report',
      queryParameters: cashier
          ? null
          : {
              'view': 'pos',
              if (context.branchId != null) 'branchId': context.branchId,
              'startDate': dateKey(range['start']!),
              'endDate': dateKey(
                  range['end']!.subtract(const Duration(microseconds: 1))),
            },
    );
    return AnalyticsSnapshot.fromReport(response.data!, cashier: cashier);
  }

  factory AnalyticsSnapshot.fromReport(Map<String, dynamic> report,
      {required bool cashier}) {
    final totals = report['totals'] as Map;
    final daily = report['daily'] as List;
    final grouped = <String, double>{};
    if (daily.isNotEmpty) {
      final range = AnalyticsRange(DateTime.parse(daily.first['date']),
          DateTime.parse(daily.last['date']));
      for (final day in daily) {
        final date = DateTime.parse(day['date']);
        final label = range.isSingleDay
            ? 'Day total'
            : range.trendLabel(range.trendKey(date));
        final amount = day[cashier ? 'revenue' : 'grossProfit'] as num;
        grouped[label] = (grouped[label] ?? 0) + amount.toDouble();
      }
    }
    return AnalyticsSnapshot(
      revenue: (totals['revenue'] as num).toDouble(),
      transactionCount: (totals['transactions'] as num).toInt(),
      profit: cashier ? 0 : (totals['grossProfit'] as num).toDouble(),
      expenses: cashier ? 0 : (totals['expenses'] as num).toDouble(),
      trends: [
        for (final entry in grouped.entries)
          {'label': entry.key, 'value': entry.value},
      ],
      topProducts: [
        for (final row in (report['topProducts'] as List).take(5))
          {
            'name': row['product_name'],
            'quantity': (row['units_sold'] as num).toDouble()
          },
      ],
      categories: {
        if (!cashier)
          for (final row in report['expensesByCategory'])
            row['category'] as String: (row['amount'] as num).toDouble(),
      },
      payments: {
        for (final row in report['payments'])
          row['method'] as String: (row['amount'] as num).toDouble(),
      },
      limitedByPlan: report['period']?['limitedByPlan'] == true,
    );
  }
}
