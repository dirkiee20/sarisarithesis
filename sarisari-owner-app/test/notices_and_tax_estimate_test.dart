// Notices from the SariSari Pro team and the owner's estimated tax.
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/notification_service.dart';
import 'package:sarisari_owner/core/tax_service.dart';

void main() {
  final violation = {
    'id': 'n1',
    'kind': 'violation_recorded',
    'title': 'Violation recorded: Account sharing',
    'message': 'The SariSari Pro team recorded a violation of rule V1.',
    'createdAt': '2026-12-13T08:00:00.000Z',
    'readAt': null,
    'read': false,
    'violation': {
      'ruleCode': 'V1',
      'ruleTitle': 'Account sharing',
      'offenseNumber': 1,
      'penaltyLabel': 'Written warning',
      'penaltyApplied': true,
      'status': 'open',
    },
  };

  test('a violation notice reads from the server', () {
    final notice = OwnerNotice.fromJson(violation)!;
    expect(notice.isNewViolation, isTrue);
    expect(notice.read, isFalse);
    expect(notice.violation!.ruleCode, 'V1');
    expect(notice.violation!.resolved, isFalse);
    expect(notice.markedRead().read, isTrue);
    expect(OwnerNotice.fromJson({'title': 'no id'}), isNull);
  });

  test('a notice pops up once, and only while unread', () {
    final unread = OwnerNotice.fromJson(violation)!;
    final read = OwnerNotice.fromJson({...violation, 'id': 'n2', 'read': true})!;
    expect(noticesToAlert([unread, read], {}).map((n) => n.id), ['n1']);
    expect(noticesToAlert([unread, read], {'n1'}), isEmpty);
  });

  test('tax periods stay inside one calendar year', () {
    final periods = TaxPeriod.presets(DateTime(2026, 1, 15));
    final byKey = {for (final p in periods) p.key: p};
    expect(byKey['month']!.startKey, '2026-01-01');
    expect(byKey['month']!.endKey, '2026-01-15');
    expect(byKey['last_month']!.startKey, '2025-12-01');
    expect(byKey['last_month']!.endKey, '2025-12-31');
    expect(byKey['quarter']!.startKey, '2026-01-01');
    expect(byKey['year']!.startKey, '2026-01-01');
    for (final p in periods) {
      expect(p.start.year, p.end.year, reason: p.key);
    }
    expect(TaxPeriod.presets(DateTime(2026, 12, 13)).firstWhere((p) => p.key == 'quarter').startKey,
        '2026-10-01');
  });

  test('the tax estimate reads from the server', () {
    final estimate = TaxEstimate.fromJson({
      'period': {'startDate': '2026-12-01', 'endDate': '2026-12-13'},
      'taxType': 'non_vat',
      'taxTypeLabel': 'Non-VAT (3% percentage tax)',
      'form': 'BIR Form 2551Q (quarterly)',
      'grossSales': 1500,
      'taxableBase': '1500',
      'estimatedTax': 45,
      'basis': '3% percentage tax on gross sales',
      'yearToDateSales': 1500,
      'warnings': [],
    });
    expect(estimate.estimatedTax, 45);
    expect(estimate.taxableBase, 1500);
    expect(estimate.startDate, '2026-12-01');
    expect(estimate.warnings, isEmpty);
  });
}
