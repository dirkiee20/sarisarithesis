import 'package:intl/intl.dart';

import 'api_client.dart';
import 'branch_scope.dart';

double _num(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
int _int(dynamic v) => v is num ? v.round() : int.tryParse('$v') ?? 0;
Map<String, dynamic> _map(dynamic v) => v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _list(dynamic v) => (v as List? ?? const []).map(_map).toList();

/// A period the owner can pick on the Reports screen.
class ReportRange {
  const ReportRange(this.label, this.start, this.end);
  final String label;
  final DateTime start;
  final DateTime end;

  static DateTime _day(DateTime d) => DateTime(d.year, d.month, d.day);

  static ReportRange today() {
    final t = _day(DateTime.now());
    return ReportRange('Today', t, t);
  }

  static ReportRange thisWeek() {
    final t = _day(DateTime.now());
    return ReportRange('This week', t.subtract(Duration(days: t.weekday - 1)), t);
  }

  static ReportRange last7() {
    final t = _day(DateTime.now());
    return ReportRange('Last 7 days', t.subtract(const Duration(days: 6)), t);
  }

  static ReportRange thisMonth() {
    final t = _day(DateTime.now());
    return ReportRange('This month', DateTime(t.year, t.month), t);
  }

  static ReportRange lastMonth() {
    final t = DateTime.now();
    final start = DateTime(t.year, t.month - 1);
    return ReportRange('Last month', start, DateTime(t.year, t.month, 0));
  }

  static List<ReportRange> presets() => [today(), thisWeek(), last7(), thisMonth(), lastMonth()];

  String get description {
    final f = DateFormat('MMM d');
    if (start == end) return DateFormat('EEE, MMM d, y').format(start);
    return '${f.format(start)} – ${DateFormat('MMM d, y').format(end)}';
  }
}

class ReportTotals {
  const ReportTotals(this.raw);
  final Map<String, dynamic> raw;
  double get revenue => _num(raw['revenue']);
  double get cost => _num(raw['cost']);
  double get grossProfit => _num(raw['grossProfit']);
  double get expenses => _num(raw['expenses']);
  double get netProfit => _num(raw['netProfit']);
  int get transactions => _int(raw['transactions']);
  int get itemsSold => _int(raw['itemsSold']);
  double get averageSale => _num(raw['averageSale']);
}

class OwnerReport {
  const OwnerReport(this.raw);
  final Map<String, dynamic> raw;

  ReportTotals get totals => ReportTotals(_map(raw['totals']));
  ReportTotals get previous => ReportTotals(_map(raw['previous']));
  bool get limitedByPlan => _map(raw['period'])['limitedByPlan'] == true;
  String get startDate => '${_map(raw['period'])['startDate'] ?? ''}';
  List<Map<String, dynamic>> get daily => _list(raw['daily']);
  Map<String, dynamic>? get bestDay => raw['bestDay'] == null ? null : _map(raw['bestDay']);
  List<Map<String, dynamic>> get payments => _list(raw['payments']);
  List<Map<String, dynamic>> get topProducts => _list(raw['topProducts']);
  List<Map<String, dynamic>> get expensesByCategory => _list(raw['expensesByCategory']);
  List<Map<String, dynamic>> get cashiers => _list(raw['cashiers']);
  List<Map<String, dynamic>> get branches => _list(raw['branches']);
  double get sharedExpenses => _num(raw['sharedExpenses']);
  bool get isEmpty => totals.transactions == 0 && totals.expenses == 0;
}

class ReportService {
  const ReportService();

  Future<OwnerReport> load(ReportRange range) async {
    final f = DateFormat('yyyy-MM-dd');
    final response = await apiClient.get('/summaries/report', queryParameters: {
      ...BranchScope.instance.queryParams,
      'startDate': f.format(range.start),
      'endDate': f.format(range.end),
    });
    return OwnerReport(_map(response.data));
  }
}
