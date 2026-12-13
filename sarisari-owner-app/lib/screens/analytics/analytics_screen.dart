import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:fl_chart/fl_chart.dart';
import '../../core/analytics_export.dart';
import '../../core/branch_scope.dart';
import '../../core/owner_data_service.dart';
import '../../core/report_file.dart';
import '../../widgets/report_preview.dart';
import '../../core/report_service.dart' show ReportRange;
import '../../theme/owner_theme.dart';
import '../../widgets/branch_switcher.dart';
import '../../widgets/owner_assistant_bubble.dart';
import '../../widgets/owner_bottom_bar.dart';

class AnalyticsScreen extends StatefulWidget {
  const AnalyticsScreen({super.key});
  @override
  State<AnalyticsScreen> createState() => _AnalyticsScreenState();
}

class _AnalyticsScreenState extends State<AnalyticsScreen> {
  final _dataService = const OwnerDataService();
  String _period = 'Today';
  final _periods = ['Today', 'Week', 'Month', 'Year', 'Custom'];

  /// The days picked for "Custom" (one day or a range).
  ReportRange? _custom;
  OwnerAnalyticsData? _data;
  bool _loading = true;
  String? _error;
  bool _exporting = false;

  bool get _isCustom => _period == 'Custom' && _custom != null;

  /// The days the figures cover.
  ReportRange get _range => _isCustom ? _custom! : OwnerDataService.presetRange(_period);

  @override
  void initState() {
    super.initState();
    _loadAnalytics();
  }

  Future<void> _loadAnalytics() async {
    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final data = await _dataService.loadAnalytics(_period, custom: _isCustom ? _custom : null);
      if (!mounted) return;
      setState(() {
        _data = data;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Unable to load analytics.';
        _loading = false;
      });
    }
  }

  void _selectPeriod(String period) {
    if (period == 'Custom') {
      _pickCustom();
      return;
    }
    setState(() => _period = period);
    _loadAnalytics();
  }

  /// Asks for one day or a date range. Cancelling keeps the current period.
  Future<void> _pickCustom() async {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final firstDate = DateTime(now.year - 3);
    final current = _custom;

    final mode = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Text('Show analytics for',
                  style: GoogleFonts.inter(
                      fontSize: 16, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
            ),
            ListTile(
              key: const Key('custom-range-day'),
              leading: const Icon(Icons.today_outlined),
              title: const Text('One day'),
              subtitle: const Text('Pick a single date'),
              onTap: () => Navigator.pop(context, 'day'),
            ),
            ListTile(
              key: const Key('custom-range-range'),
              leading: const Icon(Icons.date_range_outlined),
              title: const Text('Date range'),
              subtitle: const Text('Pick a first and last date'),
              onTap: () => Navigator.pop(context, 'range'),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (mode == null || !mounted) return;

    ReportRange? picked;
    if (mode == 'day') {
      final day = await showDatePicker(
        context: context,
        initialDate: current?.start ?? today,
        firstDate: firstDate,
        lastDate: today,
        helpText: 'Pick a day',
      );
      if (day != null) {
        final d = DateTime(day.year, day.month, day.day);
        picked = ReportRange('Custom', d, d);
      }
    } else {
      final range = await showDateRangePicker(
        context: context,
        firstDate: firstDate,
        lastDate: today,
        initialDateRange: current == null
            ? DateTimeRange(start: today.subtract(const Duration(days: 6)), end: today)
            : DateTimeRange(start: current.start, end: current.end),
        helpText: 'Pick a date range',
      );
      if (range != null) {
        picked = ReportRange(
          'Custom',
          DateTime(range.start.year, range.start.month, range.start.day),
          DateTime(range.end.year, range.end.month, range.end.day),
        );
      }
    }
    if (picked == null || !mounted) return;
    setState(() {
      _custom = picked;
      _period = 'Custom';
    });
    _loadAnalytics();
  }

  Future<void> _showExport() async {
    final range = _range;
    final type = await showModalBottomSheet<AnalyticsReportType>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 4),
              child: Text('Export analytics',
                  style: GoogleFonts.inter(
                      fontSize: 16, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Text(
                '${range.description} · ${BranchScope.instance.selectedLabel} · CSV file',
                style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary),
              ),
            ),
            for (final t in AnalyticsReportType.values)
              ListTile(
                key: Key('export-${t.name}'),
                leading: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: OwnerTheme.primary.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Icon(_exportIcons[t], color: OwnerTheme.primary, size: 22),
                ),
                title: Text(t.title,
                    style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w600)),
                subtitle: Text(
                  t == AnalyticsReportType.inventory ? '${t.description} (as of now)' : t.description,
                  style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
                ),
                trailing: const Icon(Icons.download_rounded, color: OwnerTheme.primary),
                onTap: () => Navigator.pop(context, t),
              ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (type == null || !mounted) return;
    await _export(type, range);
  }

  static const _exportIcons = {
    AnalyticsReportType.sales: Icons.bar_chart_rounded,
    AnalyticsReportType.profitLoss: Icons.account_balance_outlined,
    AnalyticsReportType.inventory: Icons.inventory_2_outlined,
    AnalyticsReportType.customer: Icons.people_outline,
  };

  /// Builds the report and shows it on screen first; the file is saved only
  /// when the owner taps Download in the preview.
  Future<void> _export(AnalyticsReportType type, ReportRange range) async {
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _exporting = true);
    String content;
    String fileName;
    try {
      final data = await const AnalyticsExport().load(type, range);
      content = AnalyticsExport.build(type, data);
      final branch = BranchScope.instance.selectedId == null ? null : BranchScope.instance.selectedLabel;
      fileName = AnalyticsExport.fileName(type, range, branch: branch);
    } catch (e) {
      messenger.showSnackBar(SnackBar(
        content: Text(OwnerDataService.errorMessage(e, fallback: 'Could not build the report.')),
        backgroundColor: OwnerTheme.error,
      ));
      return;
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
    if (!mounted) return;
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => ReportPreviewScreen(
        content: content,
        fileName: fileName,
        accent: OwnerTheme.accent,
        onDownload: () async {
          final saved = await saveReportFile(content, fileName);
          return '${type.title} ready. ${saved.where}';
        },
        onShare: shareSupported
            ? () async {
                final shared = await shareReportText(content, '${type.title}, ${range.description}');
                if (!shared) {
                  messenger.showSnackBar(const SnackBar(content: Text('Sharing is not available here. Use Download.')));
                }
              }
            : null,
      ),
    ));
  }

  List<FlSpot> get _revenueData => _spots('revenue');
  List<FlSpot> get _profitData => _spots('profit');

  List<FlSpot> _spots(String key) {
    final trend = _data?.trend ?? const [];
    if (trend.isEmpty) return const [FlSpot(0, 0)];
    return trend.asMap().entries.map((entry) {
      final value = entry.value[key];
      final number = value is num
          ? value.toDouble()
          : double.tryParse(value?.toString() ?? '') ?? 0;
      return FlSpot(entry.key.toDouble(), number);
    }).toList();
  }

  List<Map<String, dynamic>> get _topProducts => _data?.topProducts ?? const [];

  String _trendLabel(int index) {
    final trend = _data?.trend ?? const [];
    if (index < 0 || index >= trend.length) return '';
    return trend[index]['label']?.toString() ?? '';
  }

  double get _topProductMax {
    final values = _topProducts
        .map((item) => (item['value'] as num?)?.toDouble() ?? 0)
        .toList();
    if (values.isEmpty) return 1;
    return values
        .reduce((a, b) => a > b ? a : b)
        .clamp(1, double.infinity)
        .toDouble();
  }

  List<Map<String, dynamic>> get _expenseCategories {
    final colors = [
      OwnerTheme.primary,
      const Color(0xFFF59E0B),
      const Color(0xFF10B981),
      const Color(0xFF94A3B8),
    ];
    final categories = _data?.expenseCategories ?? const [];
    final total = categories.fold<double>(
      0,
      (sum, item) => sum + ((item['value'] as num?)?.toDouble() ?? 0),
    );

    return categories.asMap().entries.map((entry) {
      final value = (entry.value['value'] as num?)?.toDouble() ?? 0;
      return {
        'name': entry.value['name'],
        'pct': total <= 0 ? 0.0 : value / total,
        'color': colors[entry.key % colors.length],
      };
    }).toList();
  }

  String _money(num value) {
    final text = value.round().toString();
    final chars = text.split('').reversed.toList();
    final groups = <String>[];
    for (var i = 0; i < chars.length; i += 3) {
      groups.add(chars.skip(i).take(3).toList().reversed.join());
    }
    return '₱${groups.reversed.join(',')}';
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Scaffold(
        backgroundColor: OwnerTheme.background,
        body: Center(child: CircularProgressIndicator()),
      );
    }

    if (_error != null) {
      return Scaffold(
        backgroundColor: OwnerTheme.background,
        appBar: AppBar(
          title: const Text('Analytics'),
          backgroundColor: Colors.white,
          surfaceTintColor: Colors.transparent,
        ),
        body: Center(
          child: Padding(
            padding: EdgeInsets.all(6.w),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(_error!,
                    textAlign: TextAlign.center,
                    style: GoogleFonts.inter(color: OwnerTheme.textSecondary)),
                const SizedBox(height: 12),
                ElevatedButton(
                  onPressed: _loadAnalytics,
                  child: const Text('Retry'),
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Analytics'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        actions: [
          IconButton(
            key: const Key('analytics-export'),
            tooltip: 'Export',
            onPressed: _exporting ? null : _showExport,
            icon: _exporting
                ? const SizedBox(
                    width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.file_download_outlined),
          ),
          BranchSwitcher(onChanged: _loadAnalytics),
          const SizedBox(width: 12),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: SingleChildScrollView(
        padding: EdgeInsets.symmetric(horizontal: 4.w),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(height: 2.h),

            // Period selector
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: _periods.map((p) {
                  final sel = p == _period;
                  return GestureDetector(
                    onTap: () => _selectPeriod(p),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 200),
                      margin: const EdgeInsets.only(right: 8),
                      padding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 8),
                      decoration: BoxDecoration(
                        color: sel ? OwnerTheme.primary : Colors.white,
                        borderRadius: BorderRadius.circular(99),
                        border: Border.all(
                            color:
                                sel ? OwnerTheme.primary : OwnerTheme.border),
                      ),
                      child: Text(p,
                          style: GoogleFonts.inter(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: sel
                                  ? Colors.white
                                  : OwnerTheme.textSecondary)),
                    ),
                  );
                }).toList(),
              ),
            ),

            if (_isCustom) ...[
              SizedBox(height: 1.h),
              Row(
                children: [
                  const Icon(Icons.event_outlined, size: 18, color: OwnerTheme.textSecondary),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(_custom!.description,
                        key: const Key('custom-range-label'),
                        style: GoogleFonts.inter(
                            fontSize: 13, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
                  ),
                  TextButton(
                    key: const Key('custom-range-change'),
                    onPressed: _pickCustom,
                    child: const Text('Change'),
                  ),
                ],
              ),
            ],

            if (_data?.limitedByPlan == true)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Your plan keeps sales history from ${_data!.startDate}, so earlier days are not counted.',
                  style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.error),
                ),
              ),

            SizedBox(height: 2.5.h),

            // Summary Row
            Row(
              children: [
                _StatCard(
                    label: 'Revenue',
                    value: _money(_data?.revenue ?? 0),
                    change: 'Live',
                    up: true),
                SizedBox(width: 3.w),
                _StatCard(
                    label: 'Profit',
                    value: _money(_data?.profit ?? 0),
                    change: 'Live',
                    up: true),
                SizedBox(width: 3.w),
                _StatCard(
                    label: 'Expenses',
                    value: _money(_data?.expenses ?? 0),
                    change: 'Live',
                    up: false),
              ],
            ),

            SizedBox(height: 2.5.h),

            // Revenue vs Profit chart
            _ChartCard(
              title: 'Revenue vs Profit',
              subtitle: _isCustom ? _custom!.description : 'This $_period',
              child: SizedBox(
                height: 20.h,
                child: LineChart(LineChartData(
                  gridData: FlGridData(
                    show: true,
                    drawVerticalLine: false,
                    getDrawingHorizontalLine: (_) =>
                        FlLine(color: const Color(0xFFE2E8F0), strokeWidth: 1),
                  ),
                  titlesData: FlTitlesData(
                    leftTitles: const AxisTitles(
                        sideTitles: SideTitles(showTitles: false)),
                    rightTitles: const AxisTitles(
                        sideTitles: SideTitles(showTitles: false)),
                    topTitles: const AxisTitles(
                        sideTitles: SideTitles(showTitles: false)),
                    bottomTitles: AxisTitles(
                      sideTitles: SideTitles(
                        showTitles: true,
                        getTitlesWidget: (v, _) {
                          final i = v.toInt();
                          final label = _trendLabel(i);
                          if (label.isEmpty) {
                            return const SizedBox.shrink();
                          }
                          return Text(label,
                              style: GoogleFonts.inter(
                                  fontSize: 10, color: OwnerTheme.textMuted));
                        },
                        reservedSize: 20,
                      ),
                    ),
                  ),
                  borderData: FlBorderData(show: false),
                  lineBarsData: [
                    LineChartBarData(
                      spots: _revenueData,
                      isCurved: true,
                      color: OwnerTheme.primary,
                      barWidth: 2.5,
                      dotData: const FlDotData(show: false),
                      belowBarData: BarAreaData(
                          show: true,
                          color: OwnerTheme.primary.withValues(alpha: 0.07)),
                    ),
                    LineChartBarData(
                      spots: _profitData,
                      isCurved: true,
                      color: OwnerTheme.accent,
                      barWidth: 2.5,
                      dotData: const FlDotData(show: false),
                      belowBarData: BarAreaData(
                          show: true,
                          color: OwnerTheme.accent.withValues(alpha: 0.07)),
                    ),
                  ],
                  minY: 0,
                )),
              ),
            ),

            SizedBox(height: 1.5.h),

            // Top products bar chart
            _ChartCard(
              title: 'Top Products',
              subtitle: 'By revenue',
              child: Column(
                children: _topProducts.isEmpty
                    ? [
                        _InlineEmpty(
                            message:
                                'No product sales summaries have been synced.')
                      ]
                    : _topProducts.asMap().entries.map((e) {
                        final value =
                            (e.value['value'] as num?)?.toDouble() ?? 0;
                        final pct = value / _topProductMax;
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Row(
                            children: [
                              SizedBox(
                                width: 24.w,
                                child: Text(e.value['name'] as String,
                                    style: GoogleFonts.inter(
                                        fontSize: 12,
                                        color: OwnerTheme.textSecondary),
                                    overflow: TextOverflow.ellipsis),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: ClipRRect(
                                  borderRadius: BorderRadius.circular(99),
                                  child: LinearProgressIndicator(
                                    value: pct,
                                    minHeight: 8,
                                    backgroundColor: OwnerTheme.surfaceVariant,
                                    valueColor: AlwaysStoppedAnimation(
                                        OwnerTheme.primary),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(_money(value),
                                  style: GoogleFonts.inter(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: OwnerTheme.textPrimary)),
                            ],
                          ),
                        );
                      }).toList(),
              ),
            ),

            SizedBox(height: 1.5.h),

            // Expense breakdown
            _ChartCard(
              title: 'Expense Breakdown',
              subtitle: 'By category',
              child: Column(
                children: _expenseCategories.isEmpty
                    ? [
                        _InlineEmpty(
                            message:
                                'No expense summaries have been synced yet.')
                      ]
                    : _expenseCategories
                        .map((cat) => Padding(
                              padding: const EdgeInsets.only(bottom: 10),
                              child: Row(
                                children: [
                                  Container(
                                    width: 10,
                                    height: 10,
                                    decoration: BoxDecoration(
                                      color: cat['color'] as Color,
                                      shape: BoxShape.circle,
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                      child: Text(cat['name'] as String,
                                          style: GoogleFonts.inter(
                                              fontSize: 13,
                                              color: OwnerTheme.textPrimary))),
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(99),
                                    child: SizedBox(
                                      width: 20.w,
                                      child: LinearProgressIndicator(
                                        value: cat['pct'] as double,
                                        minHeight: 6,
                                        backgroundColor:
                                            OwnerTheme.surfaceVariant,
                                        valueColor: AlwaysStoppedAnimation(
                                            cat['color'] as Color),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Text(
                                      '${((cat['pct'] as double) * 100).toStringAsFixed(0)}%',
                                      style: GoogleFonts.inter(
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                          color: OwnerTheme.textSecondary)),
                                ],
                              ),
                            ))
                        .toList(),
              ),
            ),

            SizedBox(height: 12.h),
          ],
        ),
      ),
      floatingActionButton: const OwnerAssistantBubble(),
      floatingActionButtonLocation: FloatingActionButtonLocation.endFloat,
      bottomNavigationBar: const OwnerBottomBar(currentIndex: 1),
    );
  }
}

class _StatCard extends StatelessWidget {
  final String label, value, change;
  final bool up;
  const _StatCard(
      {required this.label,
      required this.value,
      required this.change,
      required this.up});
  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label,
                style: GoogleFonts.inter(
                    fontSize: 10, color: OwnerTheme.textMuted)),
            const SizedBox(height: 4),
            Text(value,
                style: GoogleFonts.inter(
                    fontSize: 14,
                    fontWeight: FontWeight.w800,
                    color: OwnerTheme.textPrimary)),
            const SizedBox(height: 2),
            Text(change,
                style: GoogleFonts.inter(
                    fontSize: 10,
                    fontWeight: FontWeight.w600,
                    color: up ? OwnerTheme.accent : OwnerTheme.error)),
          ],
        ),
      ),
    );
  }
}

class _ChartCard extends StatelessWidget {
  final String title, subtitle;
  final Widget child;
  const _ChartCard(
      {required this.title, required this.subtitle, required this.child});
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.all(4.w),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(title,
                  style: GoogleFonts.inter(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: OwnerTheme.textPrimary)),
              Text(subtitle,
                  style: GoogleFonts.inter(
                      fontSize: 11, color: OwnerTheme.textMuted)),
            ],
          ),
          SizedBox(height: 1.5.h),
          child,
        ],
      ),
    );
  }
}

class _InlineEmpty extends StatelessWidget {
  final String message;
  const _InlineEmpty({required this.message});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Text(
        message,
        style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted),
      ),
    );
  }
}
