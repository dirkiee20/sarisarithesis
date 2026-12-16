import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/services/analytics_snapshot.dart';

void main() {
  test('web cashier reads the limited report without financial fields', () {
    final data = AnalyticsSnapshot.fromReport({
      'totals': {'transactions': 2, 'revenue': 25},
      'daily': [
        {'date': '2026-12-16', 'revenue': 25}
      ],
      'payments': [
        {'method': 'gcash', 'amount': 25}
      ],
      'topProducts': [
        {'product_name': 'Coffee', 'units_sold': 3}
      ],
    }, cashier: true);
    expect(data.revenue, 25);
    expect(data.transactionCount, 2);
    expect(data.payments['gcash'], 25);
    expect(data.topProducts.single['name'], 'Coffee');
    expect(data.topProducts.single['quantity'], isA<double>());
    expect(data.trends.single['value'], 25);
    expect(data.categories, isEmpty);
  });

  test('web branch report uses gross profit, expenses and plan limits', () {
    final data = AnalyticsSnapshot.fromReport({
      'period': {'limitedByPlan': true},
      'totals': {
        'transactions': 4,
        'revenue': 100,
        'grossProfit': 30,
        'expenses': 8.5
      },
      'daily': [
        {'date': '2026-12-15', 'grossProfit': 10},
        {'date': '2026-12-16', 'grossProfit': 20},
      ],
      'payments': [],
      'topProducts': [],
      'expensesByCategory': [
        {'category': 'Rent', 'amount': 8.5}
      ],
    }, cashier: false);
    expect(data.netIncome, 21.5);
    expect(data.profitMargin, 30);
    expect(data.trends.last['value'], 20);
    expect(data.categories['Rent'], 8.5);
    expect(data.limitedByPlan, isTrue);
  });
}
