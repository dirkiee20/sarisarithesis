import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/analytics_export.dart';
import 'package:sarisari_owner/core/report_service.dart';

void main() {
  final day = ReportRange('Custom', DateTime(2026, 12, 13), DateTime(2026, 12, 13));
  final span = ReportRange('Custom', DateTime(2026, 12, 1), DateTime(2026, 12, 13));

  test('file names carry the report and its days', () {
    expect(AnalyticsExport.fileName(AnalyticsReportType.sales, day), 'sales_report_2026-12-13.csv');
    expect(AnalyticsExport.fileName(AnalyticsReportType.profitLoss, span, branch: 'Main Branch'),
        'profit_loss_report_main-branch_2026-12-01_to_2026-12-13.csv');
  });

  test('sales report follows the cashier layout with store figures', () {
    final data = AnalyticsExportData(
      range: span,
      branchLabel: 'All branches',
      generatedAt: DateTime(2026, 12, 13, 18),
      overview: const {
        'kpis': {'revenue': 1250.5, 'grossProfit': 300, 'transactionCount': 14},
        'range': {'startDate': '2026-12-01', 'endDate': '2026-12-13', 'limitedByPlan': false},
      },
      topProducts: const [
        {'product_name': 'Coke "Mismo"', 'total_quantity': 12, 'total_revenue': 240},
      ],
      trend: const [
        {'label': '01 Dec', 'revenue': 600, 'profit': 150},
      ],
    );
    final csv = AnalyticsExport.sales(data);
    expect(csv, startsWith('SALES REPORT\n'));
    expect(csv, contains('Period: Custom (Dec 1 – Dec 13, 2026)'));
    expect(csv, contains('Total Revenue: ₱1250.50'));
    expect(csv, contains('Total Transactions: 14'));
    expect(csv, contains('"Coke ""Mismo""","12","₱240.00"'));
    expect(csv, contains('"01 Dec","₱600.00","₱150.00"'));
    expect(csv, isNot(contains('Note: your plan')));
  });

  test('a cut-off range says so in the report', () {
    final data = AnalyticsExportData(
      range: span,
      branchLabel: 'All branches',
      generatedAt: DateTime(2026, 12, 13),
      overview: const {
        'kpis': {'revenue': 0, 'businessExpenses': 50, 'grossProfit': 0, 'netProfit': -50},
        'range': {'startDate': '2026-12-05', 'limitedByPlan': true},
      },
      expenses: const [
        {'category': 'Rent', 'total': 50},
      ],
    );
    final csv = AnalyticsExport.profitLoss(data);
    expect(csv, contains('Note: your plan keeps sales history from 2026-12-05'));
    expect(csv, contains('Net Income: ₱-50.00'));
    expect(csv, contains('"Rent","₱50.00"'));
  });

  test('inventory report values stock at the selling price', () {
    final data = AnalyticsExportData(
      range: day,
      branchLabel: 'All branches',
      generatedAt: DateTime(2026, 12, 13),
      stock: const [
        {'name': 'Rice 1kg', 'category': 'Grains', 'stock': 20, 'cost_price': 45, 'selling_price': 52},
        {'name': 'Sardines', 'category': 'Canned', 'stock': 3, 'cost_price': 18, 'selling_price': 22},
      ],
    );
    final csv = AnalyticsExport.inventory(data);
    expect(csv, contains('"Rice 1kg","Grains","20","₱45.00","₱52.00","₱1040.00"'));
    expect(csv, contains('Total Inventory Value: ₱1106.00'));
    expect(csv, contains('LOW STOCK ITEMS'));
    expect(csv, contains('"Sardines","3"'));
    expect(csv, isNot(contains('Period:')));
  });
}
