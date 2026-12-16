import '../../core/terminal_printer.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:sizer/sizer.dart';

import '../../core/branch_scope.dart';
import '../../core/owner_data_service.dart';
import '../../core/report_service.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/branch_switcher.dart';
import '../../widgets/owner_assistant_bubble.dart';
import '../../widgets/owner_bottom_bar.dart';

final _pesoFormat = NumberFormat('#,##0');
final _pesoCents = NumberFormat('#,##0.00');
String _peso(num v) => '${v < 0 ? '-' : ''}₱${_pesoFormat.format(v.abs())}';
String _pesoExact(num v) => '${v < 0 ? '-' : ''}₱${_pesoCents.format(v.abs())}';

const _paymentLabels = {'cash': 'Cash', 'gcash': 'GCash', 'credit': 'Utang (credit)', 'other': 'Other'};
const _paymentColors = {
  'cash': Color(0xFF10B981),
  'gcash': Color(0xFF0EA5E9),
  'credit': Color(0xFFF59E0B),
  'other': Color(0xFF94A3B8),
};

/// Sales, profit and expense report for a period, by branch.
class ReportsScreen extends StatefulWidget {
  const ReportsScreen({super.key});

  @override
  State<ReportsScreen> createState() => _ReportsScreenState();
}

class _ReportsScreenState extends State<ReportsScreen> {
  ReportRange _range = ReportRange.thisWeek();
  OwnerReport? _report;
  bool _loading = true;
  int _request = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final report = await const ReportService().load(_range);
      if (!mounted || request != _request) return;
      setState(() {
        _report = report;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || request != _request) return;
      setState(() {
        _error = OwnerDataService.errorMessage(e, fallback: 'Unable to load the report.');
        _loading = false;
      });
    }
  }

  void _pick(ReportRange range) {
    setState(() => _range = range);
    _load();
  }

  Future<void> _pickCustom() async {
    final now = DateTime.now();
    final picked = await showDateRangePicker(
      context: context,
      firstDate: DateTime(now.year - 3),
      lastDate: now,
      initialDateRange: DateTimeRange(start: _range.start, end: _range.end),
    );
    if (picked == null) return;
    _pick(ReportRange('Custom', picked.start, picked.end));
  }

  List<String> _lines(OwnerReport r) {
    final t = r.totals;
    final lines = <String>[
      'Sales report · ${BranchScope.instance.selectedLabel}',
      _range.description,
      if (r.limitedByPlan) 'Available history starts ${r.startDate}',
      '',
      'Sales: ${_pesoExact(t.revenue)} (${t.transactions} sales, ${t.itemsSold} items)',
      'Cost of goods: ${_pesoExact(t.cost)}',
      'Gross profit: ${_pesoExact(t.grossProfit)}',
      'Expenses: ${_pesoExact(t.expenses)}',
      'Net profit: ${_pesoExact(t.netProfit)}',
      '',
      'Payments:',
      ...r.payments.where((p) => (p['amount'] as num) > 0).map(
          (p) => '  ${_paymentLabels[p['method']] ?? p['method']}: ${_pesoExact(p['amount'] as num)}'),
      if (r.topProducts.isNotEmpty) ...[
        '',
        'Top products:',
        ...r.topProducts.take(5).map((p) => '  ${p['product_name']}: ${p['units_sold']} sold, ${_pesoExact(p['revenue'] as num)}'),
      ],
      if (r.expensesByCategory.isNotEmpty) ...[
        '',
        'Expenses by category:',
        ...r.expensesByCategory.map((e) => '  ${e['category']}: ${_pesoExact(e['amount'] as num)}'),
      ],
    ];
    return lines;
  }

  void _copy() {
    final lines = _lines(_report!);
    Clipboard.setData(ClipboardData(text: lines.join('\n')));
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Report copied. Paste it in Messenger, Viber or Notes.')),
    );
  }

  @override
  Widget build(BuildContext context) {
    final report = _report;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Reports'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        actions: [
          IconButton(
            tooltip: 'Print report',
            icon: const Icon(Icons.print_outlined),
            onPressed: report == null || _loading || _error != null ? null
                : () => TerminalPrinter.show(context, report: _lines(report)),
          ),
          IconButton(
            tooltip: 'Copy report',
            icon: const Icon(Icons.copy_all_rounded),
            onPressed: report == null || _loading || _error != null ? null : _copy,
          ),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 14.h),
          children: [
            _PeriodBar(range: _range, onPick: _pick, onCustom: _pickCustom),
            SizedBox(height: 1.h),
            Row(
              children: [
                Expanded(
                  child: Text(_range.description,
                      style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary)),
                ),
                BranchSwitcher(onChanged: _load),
              ],
            ),
            SizedBox(height: 1.5.h),
            if (_loading && report == null)
              const Padding(padding: EdgeInsets.all(48), child: Center(child: CircularProgressIndicator()))
            else if (_error != null)
              _Message(text: _error!, action: 'Retry', onAction: _load)
            else if (report != null) ...[
              if (_loading) const LinearProgressIndicator(minHeight: 2),
              if (report.limitedByPlan)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _Note(
                    'Your plan shows sales from ${DateFormat('MMM d').format(DateTime.parse(report.startDate))} onward. Upgrade to see older history.',
                  ),
                ),
              _ProfitCard(report: report),
              SizedBox(height: 1.5.h),
              _KpiRow(report: report),
              if (report.isEmpty) ...[
                SizedBox(height: 2.h),
                const _Message(text: 'No sales recorded in this period yet. Sales appear here after the cashier app syncs.'),
              ] else ...[
                if (report.daily.length > 1) ...[
                  SizedBox(height: 2.5.h),
                  const _Title('Daily sales'),
                  SizedBox(height: 1.h),
                  _DailyChart(report: report),
                ],
                if (report.branches.length > 1) ...[
                  SizedBox(height: 2.5.h),
                  const _Title('Branches'),
                  SizedBox(height: 1.h),
                  _BranchTable(report: report),
                ],
                SizedBox(height: 2.5.h),
                const _Title('How customers paid'),
                SizedBox(height: 1.h),
                _PaymentMix(report: report),
                SizedBox(height: 2.5.h),
                const _Title('Top products'),
                SizedBox(height: 1.h),
                _TopProducts(report: report),
                SizedBox(height: 2.5.h),
                const _Title('Expenses by category'),
                SizedBox(height: 1.h),
                _Expenses(report: report),
                SizedBox(height: 2.5.h),
                const _Title('Cashiers'),
                SizedBox(height: 1.h),
                _Cashiers(report: report),
              ],
            ],
          ],
        ),
      ),
      floatingActionButton: const OwnerAssistantBubble(),
      floatingActionButtonLocation: FloatingActionButtonLocation.endFloat,
      bottomNavigationBar: const OwnerBottomBar(currentIndex: 3),
    );
  }
}

class _PeriodBar extends StatelessWidget {
  const _PeriodBar({required this.range, required this.onPick, required this.onCustom});
  final ReportRange range;
  final ValueChanged<ReportRange> onPick;
  final VoidCallback onCustom;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          ...ReportRange.presets().map((r) => Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: Text(r.label),
                  selected: range.label == r.label,
                  onSelected: (_) => onPick(r),
                ),
              )),
          ChoiceChip(
            avatar: const Icon(Icons.date_range_rounded, size: 16),
            label: const Text('Pick dates'),
            selected: range.label == 'Custom',
            onSelected: (_) => onCustom(),
          ),
        ],
      ),
    );
  }
}

class _ProfitCard extends StatelessWidget {
  const _ProfitCard({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final t = report.totals;
    final positive = t.netProfit >= 0;
    Widget row(String label, double value, {bool bold = false, Color? color}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(
            children: [
              Expanded(
                child: Text(label,
                    style: GoogleFonts.inter(
                        color: Colors.white.withValues(alpha: bold ? 1 : 0.7),
                        fontSize: 13,
                        fontWeight: bold ? FontWeight.w700 : FontWeight.w500)),
              ),
              Text(_pesoExact(value),
                  style: GoogleFonts.inter(
                      color: color ?? Colors.white, fontSize: 13.5, fontWeight: bold ? FontWeight.w800 : FontWeight.w600)),
            ],
          ),
        );
    return Container(
      padding: EdgeInsets.all(4.w),
      decoration: BoxDecoration(gradient: OwnerTheme.headerGradient, borderRadius: BorderRadius.circular(16)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Net profit', style: GoogleFonts.inter(color: Colors.white.withValues(alpha: 0.7), fontSize: 12.5)),
          const SizedBox(height: 2),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(_peso(t.netProfit),
                  style: GoogleFonts.inter(
                      color: positive ? Colors.white : const Color(0xFFFCA5A5),
                      fontSize: 28,
                      fontWeight: FontWeight.w800)),
              const SizedBox(width: 10),
              Padding(
                padding: const EdgeInsets.only(bottom: 5),
                child: _Change(current: t.netProfit, previous: report.previous.netProfit, onDark: true),
              ),
            ],
          ),
          const SizedBox(height: 12),
          row('Sales', t.revenue),
          row('Cost of goods sold', -t.cost),
          row('Gross profit', t.grossProfit, bold: true),
          row('Expenses', -t.expenses),
          Divider(color: Colors.white.withValues(alpha: 0.2), height: 14),
          row('Net profit', t.netProfit, bold: true, color: positive ? const Color(0xFF6EE7B7) : const Color(0xFFFCA5A5)),
        ],
      ),
    );
  }
}

class _KpiRow extends StatelessWidget {
  const _KpiRow({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final t = report.totals;
    final p = report.previous;
    final items = [
      ('Sales', _peso(t.revenue), t.revenue, p.revenue, Icons.payments_outlined, OwnerTheme.primary),
      ('Transactions', '${t.transactions}', t.transactions.toDouble(), p.transactions.toDouble(),
          Icons.receipt_long_outlined, const Color(0xFFF59E0B)),
      ('Average sale', _pesoExact(t.averageSale), t.averageSale, p.averageSale, Icons.shopping_basket_outlined,
          const Color(0xFF0EA5E9)),
      ('Items sold', '${t.itemsSold}', t.itemsSold.toDouble(), p.itemsSold.toDouble(), Icons.inventory_2_outlined,
          OwnerTheme.accent),
    ];
    // One row of four on wide screens (web), two by two on phones.
    final wide = MediaQuery.sizeOf(context).width >= 720;
    return GridView.count(
      crossAxisCount: wide ? 4 : 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      crossAxisSpacing: 3.w,
      mainAxisSpacing: 3.w,
      childAspectRatio: wide ? 2.1 : 1.75,
      children: items
          .map((k) => Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: OwnerTheme.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Row(children: [
                      Icon(k.$5, size: 16, color: k.$6),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(k.$1,
                            style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
                      ),
                    ]),
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Text(k.$2, style: GoogleFonts.inter(fontSize: 19, fontWeight: FontWeight.w800)),
                    ),
                    _Change(current: k.$3, previous: k.$4),
                  ],
                ),
              ))
          .toList(),
    );
  }
}

/// "▲ 12% vs previous" against the same-length period before.
class _Change extends StatelessWidget {
  const _Change({required this.current, required this.previous, this.onDark = false});
  final double current;
  final double previous;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final muted = onDark ? Colors.white.withValues(alpha: 0.6) : OwnerTheme.textMuted;
    if (previous == 0) {
      return Text(current == 0 ? 'No change' : 'New this period', style: GoogleFonts.inter(fontSize: 11, color: muted));
    }
    final pct = (current - previous) / previous.abs() * 100;
    final up = pct >= 0;
    final color = onDark
        ? (up ? const Color(0xFF6EE7B7) : const Color(0xFFFCA5A5))
        : (up ? OwnerTheme.accent : OwnerTheme.error);
    return Text('${up ? '▲' : '▼'} ${pct.abs().toStringAsFixed(pct.abs() >= 10 ? 0 : 1)}% vs previous',
        style: GoogleFonts.inter(fontSize: 11, fontWeight: FontWeight.w700, color: color));
  }
}

class _DailyChart extends StatelessWidget {
  const _DailyChart({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final days = report.daily;
    final maxY = days.fold<double>(0, (m, d) => (d['revenue'] as num).toDouble() > m ? (d['revenue'] as num).toDouble() : m);
    final step = days.length <= 8 ? 1 : (days.length / 6).ceil();
    final best = report.bestDay;
    return _Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            height: 170,
            child: BarChart(
              BarChartData(
                maxY: maxY == 0 ? 100 : maxY * 1.15,
                gridData: const FlGridData(show: false),
                borderData: FlBorderData(show: false),
                barTouchData: BarTouchData(
                  touchTooltipData: BarTouchTooltipData(
                    getTooltipItem: (group, _, rod, __) => BarTooltipItem(
                      '${DateFormat('MMM d').format(DateTime.parse(days[group.x]['date'] as String))}\n${_peso(rod.toY)}',
                      GoogleFonts.inter(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
                titlesData: FlTitlesData(
                  leftTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
                  rightTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
                  topTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
                  bottomTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: true,
                      reservedSize: 22,
                      interval: 1,
                      getTitlesWidget: (value, _) {
                        final i = value.toInt();
                        if (i < 0 || i >= days.length || i % step != 0) return const SizedBox.shrink();
                        final d = DateTime.parse(days[i]['date'] as String);
                        return Padding(
                          padding: const EdgeInsets.only(top: 6),
                          child: Text(days.length <= 8 ? DateFormat('E').format(d) : DateFormat('d').format(d),
                              style: GoogleFonts.inter(fontSize: 10.5, color: OwnerTheme.textMuted)),
                        );
                      },
                    ),
                  ),
                ),
                barGroups: [
                  for (var i = 0; i < days.length; i++)
                    BarChartGroupData(x: i, barRods: [
                      BarChartRodData(
                        toY: (days[i]['revenue'] as num).toDouble(),
                        width: days.length <= 8 ? 18 : days.length <= 16 ? 10 : 6,
                        borderRadius: const BorderRadius.vertical(top: Radius.circular(4)),
                        color: days[i]['date'] == best?['date'] ? OwnerTheme.accent : OwnerTheme.primary,
                      ),
                    ]),
                ],
              ),
            ),
          ),
          if (best != null) ...[
            const SizedBox(height: 8),
            Text(
              'Best day: ${DateFormat('EEEE, MMM d').format(DateTime.parse(best['date'] as String))} · ${_peso(best['revenue'] as num)}',
              style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
            ),
          ],
        ],
      ),
    );
  }
}

class _BranchTable extends StatelessWidget {
  const _BranchTable({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final branches = report.branches;
    final top = branches.fold<double>(0, (m, b) => (b['revenue'] as num) > m ? (b['revenue'] as num).toDouble() : m);
    return _Card(
      child: Column(
        children: [
          ...branches.map((b) {
            final revenue = (b['revenue'] as num).toDouble();
            final net = (b['gross_profit'] as num) - (b['expenses'] as num);
            return Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text('${b['name']}${b['is_main'] == true ? ' (main)' : ''}',
                            style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 13.5)),
                      ),
                      Text(_peso(revenue), style: GoogleFonts.inter(fontWeight: FontWeight.w800)),
                    ],
                  ),
                  const SizedBox(height: 5),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(
                      value: top == 0 ? 0 : revenue / top,
                      minHeight: 6,
                      backgroundColor: OwnerTheme.surfaceVariant,
                      color: OwnerTheme.primary,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${b['transactions']} sales · expenses ${_peso(b['expenses'] as num)} · net ${_peso(net)}',
                    style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textSecondary),
                  ),
                ],
              ),
            );
          }),
          if (report.sharedExpenses > 0)
            Align(
              alignment: Alignment.centerLeft,
              child: Text('Shared expenses not tied to a branch: ${_peso(report.sharedExpenses)}',
                  style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
            ),
        ],
      ),
    );
  }
}

class _PaymentMix extends StatelessWidget {
  const _PaymentMix({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final payments = report.payments.where((p) => (p['amount'] as num) > 0).toList();
    final total = payments.fold<double>(0, (s, p) => s + (p['amount'] as num));
    if (payments.isEmpty) return const _Message(text: 'No payment details for this period.');
    return _Card(
      child: Column(
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: SizedBox(
              height: 12,
              child: Row(
                children: payments
                    .map((p) => Expanded(
                          flex: ((p['amount'] as num) / total * 1000).round().clamp(1, 1000),
                          child: Container(color: _paymentColors[p['method']] ?? OwnerTheme.textMuted),
                        ))
                    .toList(),
              ),
            ),
          ),
          const SizedBox(height: 12),
          ...payments.map((p) {
            final amount = (p['amount'] as num).toDouble();
            return Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                children: [
                  Container(
                    width: 10,
                    height: 10,
                    decoration: BoxDecoration(
                      color: _paymentColors[p['method']] ?? OwnerTheme.textMuted,
                      borderRadius: BorderRadius.circular(3),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(child: Text(_paymentLabels[p['method']] ?? '${p['method']}', style: GoogleFonts.inter(fontSize: 13))),
                  Text('${(amount / total * 100).toStringAsFixed(0)}%',
                      style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted)),
                  const SizedBox(width: 12),
                  SizedBox(
                    width: 90,
                    child: Text(_peso(amount),
                        textAlign: TextAlign.right, style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 13)),
                  ),
                ],
              ),
            );
          }),
        ],
      ),
    );
  }
}

class _TopProducts extends StatelessWidget {
  const _TopProducts({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final products = report.topProducts;
    if (products.isEmpty) return const _Message(text: 'No product sales in this period.');
    return _Card(
      padding: EdgeInsets.zero,
      child: Column(
        children: [
          for (var i = 0; i < products.length; i++)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                border: i == 0 ? null : const Border(top: BorderSide(color: OwnerTheme.border)),
              ),
              child: Row(
                children: [
                  SizedBox(
                    width: 22,
                    child: Text('${i + 1}',
                        style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: OwnerTheme.textMuted)),
                  ),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${products[i]['product_name']}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 13)),
                        Text('${products[i]['units_sold']} sold · profit ${_peso(products[i]['gross_profit'] as num)}',
                            style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textSecondary)),
                      ],
                    ),
                  ),
                  Text(_peso(products[i]['revenue'] as num), style: GoogleFonts.inter(fontWeight: FontWeight.w800)),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _Expenses extends StatelessWidget {
  const _Expenses({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final rows = report.expensesByCategory;
    if (rows.isEmpty) return const _Message(text: 'No expenses recorded in this period.');
    final top = (rows.first['amount'] as num).toDouble();
    return _Card(
      child: Column(
        children: rows
            .map((e) => Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(children: [
                        Expanded(child: Text('${e['category']}', style: GoogleFonts.inter(fontSize: 13))),
                        Text(_peso(e['amount'] as num), style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 13)),
                      ]),
                      const SizedBox(height: 4),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(4),
                        child: LinearProgressIndicator(
                          value: top == 0 ? 0 : (e['amount'] as num) / top,
                          minHeight: 5,
                          backgroundColor: OwnerTheme.surfaceVariant,
                          color: OwnerTheme.error.withValues(alpha: 0.75),
                        ),
                      ),
                    ],
                  ),
                ))
            .toList(),
      ),
    );
  }
}

class _Cashiers extends StatelessWidget {
  const _Cashiers({required this.report});
  final OwnerReport report;

  @override
  Widget build(BuildContext context) {
    final rows = report.cashiers;
    if (rows.isEmpty) return const _Message(text: 'No cashier activity in this period.');
    return _Card(
      padding: EdgeInsets.zero,
      child: Column(
        children: [
          for (var i = 0; i < rows.length; i++)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                border: i == 0 ? null : const Border(top: BorderSide(color: OwnerTheme.border)),
              ),
              child: Row(
                children: [
                  CircleAvatar(
                    radius: 16,
                    backgroundColor: OwnerTheme.primary.withValues(alpha: 0.1),
                    child: Text('${rows[i]['cashier_name']}'.characters.first.toUpperCase(),
                        style: GoogleFonts.inter(color: OwnerTheme.primary, fontWeight: FontWeight.w800)),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('${rows[i]['cashier_name']}',
                            style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 13)),
                        Text(
                            '${rows[i]['transactions']} sales · ${rows[i]['days_worked']} day${rows[i]['days_worked'] == 1 ? '' : 's'}',
                            style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textSecondary)),
                      ],
                    ),
                  ),
                  Text(_peso(rows[i]['revenue'] as num), style: GoogleFonts.inter(fontWeight: FontWeight.w800)),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _Title extends StatelessWidget {
  const _Title(this.text);
  final String text;

  @override
  Widget build(BuildContext context) =>
      Text(text, style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary));
}

class _Card extends StatelessWidget {
  const _Card({required this.child, this.padding = const EdgeInsets.all(14)});
  final Widget child;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        padding: padding,
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: child,
      );
}

class _Note extends StatelessWidget {
  const _Note(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: OwnerTheme.warning.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: OwnerTheme.warning.withValues(alpha: 0.35)),
        ),
        child: Text(text, style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textPrimary)),
      );
}

class _Message extends StatelessWidget {
  const _Message({required this.text, this.action, this.onAction});
  final String text;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => _Card(
        child: Column(
          children: [
            Text(text, textAlign: TextAlign.center, style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary)),
            if (action != null) TextButton(onPressed: onAction, child: Text(action!)),
          ],
        ),
      );
}
