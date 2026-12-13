import 'money_format.dart' show formatDay;

const _monthNames = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

String _two(int n) => n.toString().padLeft(2, '0');

String _isoDay(DateTime t) => '${t.year}-${_two(t.month)}-${_two(t.day)}';

/// The days an owner or cashier picked for analytics (the "Custom" period).
///
/// [start] is midnight of the first day and [end] is midnight after the last
/// day, so a sale belongs to the range when start <= time < end.
class AnalyticsRange {
  AnalyticsRange(DateTime first, DateTime last)
      : start = DateTime(first.year, first.month, first.day),
        end = DateTime(last.year, last.month, last.day + 1) {
    if (!end.isAfter(start)) {
      throw ArgumentError('The last day comes before the first day.');
    }
  }

  /// One calendar day.
  AnalyticsRange.day(DateTime day) : this(day, day);

  final DateTime start;
  final DateTime end;

  /// The last day in the range (midnight).
  DateTime get last => DateTime(end.year, end.month, end.day - 1);

  /// Number of calendar days, counted on dates so clock changes don't matter.
  int get days => DateTime.utc(end.year, end.month, end.day)
      .difference(DateTime.utc(start.year, start.month, start.day))
      .inDays;

  bool get isSingleDay => days == 1;

  /// "Dec 13, 2026", "Dec 1 – Dec 13, 2026" or "Dec 20, 2025 – Jan 5, 2026".
  String get label {
    if (isSingleDay) return '${formatDay(start)}, ${start.year}';
    if (start.year == last.year) {
      return '${formatDay(start)} – ${formatDay(last)}, ${last.year}';
    }
    return '${formatDay(start)}, ${start.year} – ${formatDay(last)}, ${last.year}';
  }

  /// For file names: "2026-12-13" or "2026-12-01_to_2026-12-13".
  String get fileTag =>
      isSingleDay ? _isoDay(start) : '${_isoDay(start)}_to_${_isoDay(last)}';

  /// How the profit trend groups sales: by hour for one day, by day for up
  /// to about two months, and by month beyond that. Keys sort in time order.
  String trendKey(DateTime t) {
    if (isSingleDay) return _two(t.hour);
    if (days <= 62) return _isoDay(t);
    return '${t.year}-${_two(t.month)}';
  }

  /// The chart label for a [trendKey].
  String trendLabel(String key) {
    if (isSingleDay) {
      final h = int.parse(key);
      final h12 = h % 12 == 0 ? 12 : h % 12;
      return '$h12 ${h < 12 ? 'AM' : 'PM'}';
    }
    final parts = key.split('-').map(int.parse).toList();
    if (parts.length == 3) return '${_monthNames[parts[1] - 1]} ${parts[2]}';
    return '${_monthNames[parts[1] - 1]} ${parts[0]}';
  }

  @override
  bool operator ==(Object other) =>
      other is AnalyticsRange && other.start == start && other.end == end;

  @override
  int get hashCode => Object.hash(start, end);
}
