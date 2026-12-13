import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/core/analytics_range.dart';

void main() {
  test('one day covers midnight to midnight', () {
    final r = AnalyticsRange.day(DateTime(2026, 12, 13, 15, 30));
    expect(r.start, DateTime(2026, 12, 13));
    expect(r.end, DateTime(2026, 12, 14));
    expect(r.days, 1);
    expect(r.isSingleDay, isTrue);
    expect(r.label, 'Dec 13, 2026');
    expect(r.fileTag, '2026-12-13');
    expect(r.trendKey(DateTime(2026, 12, 13, 9, 5)), '09');
    expect(r.trendLabel('09'), '9 AM');
    expect(r.trendLabel('00'), '12 AM');
    expect(r.trendLabel('13'), '1 PM');
  });

  test('a range includes its last day', () {
    final r = AnalyticsRange(DateTime(2026, 12, 1), DateTime(2026, 12, 13));
    expect(r.days, 13);
    expect(r.last, DateTime(2026, 12, 13));
    expect(r.end, DateTime(2026, 12, 14));
    expect(r.label, 'Dec 1 – Dec 13, 2026');
    expect(r.fileTag, '2026-12-01_to_2026-12-13');
    expect(r.trendKey(DateTime(2026, 12, 5, 20)), '2026-12-05');
    expect(r.trendLabel('2026-12-05'), 'Dec 5');
  });

  test('long ranges group by month and name both years', () {
    final r = AnalyticsRange(DateTime(2025, 11, 20), DateTime(2026, 3, 2));
    expect(r.label, 'Nov 20, 2025 – Mar 2, 2026');
    expect(r.trendKey(DateTime(2026, 1, 15)), '2026-01');
    expect(r.trendLabel('2026-01'), 'Jan 2026');
    final keys = [r.trendKey(DateTime(2026, 1, 3)), r.trendKey(DateTime(2025, 12, 3))]..sort();
    expect(keys, ['2025-12', '2026-01']);
  });

  test('the last day may not come before the first', () {
    expect(() => AnalyticsRange(DateTime(2026, 12, 5), DateTime(2026, 12, 4)),
        throwsArgumentError);
  });
}
