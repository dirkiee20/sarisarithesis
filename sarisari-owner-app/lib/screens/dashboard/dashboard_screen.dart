import 'dart:async';

import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../core/billing_service.dart';
import '../../core/notification_service.dart';
import '../../core/tax_service.dart';
import '../../core/branch_scope.dart';
import '../../core/owner_data_service.dart';
import '../../routes/app_routes.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/owner_assistant_bubble.dart';
import '../../widgets/owner_bottom_bar.dart';
import '../../widgets/branch_switcher.dart';
import '../../widgets/notification_bell.dart';
import '../../widgets/platform_notices.dart';
import '../../widgets/notice_style.dart';

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key});
  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> with WidgetsBindingObserver {
  final _dataService = const OwnerDataService();
  OwnerDashboardData? _data;
  bool _loading = true;
  String? _error;
  BillingInfo? _billing;
  bool _suspended = false;
  // Changes on every reload so the announcements and transfer card reload too.
  int _noticesVersion = 0;
  Timer? _noticeTimer;
  bool _showingNotice = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _loadDashboard();
    // No push service in the app yet: look for new notices while it is open.
    _noticeTimer = Timer.periodic(const Duration(minutes: 2), (_) => _checkNotices());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _noticeTimer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _checkNotices();
  }

  /// Pops up a notice the team just sent (a violation recorded, or one
  /// resolved) once per phone. After that the bell shows the unread count.
  Future<void> _checkNotices() async {
    if (_showingNotice || !mounted) return;
    // Only while the dashboard is the page on top.
    if (ModalRoute.of(context)?.isCurrent == false) {
      const NotificationService().refreshUnreadCount().catchError((_) => 0);
      return;
    }
    List<OwnerNotice> fresh;
    try {
      fresh = await const NotificationService().takeNewAlerts();
    } catch (_) {
      return; // Offline: try again later.
    }
    if (fresh.isEmpty || !mounted) return;
    _showingNotice = true;
    final open = await showDialog<bool>(
      context: context,
      builder: (_) => _NoticeAlert(notice: fresh.first, more: fresh.length - 1),
    );
    _showingNotice = false;
    if (open == true && mounted) await _openNotifications();
  }

  Future<void> _openNotifications() async {
    await Navigator.pushNamed(context, AppRoutes.notifications);
    const NotificationService().refreshUnreadCount().catchError((_) => 0);
  }

  Future<void> _loadDashboard() async {
    setState(() {
      _loading = true;
      _error = null;
      _noticesVersion++;
    });

    // Billing status is reachable even when the store is suspended.
    final billing = await const BillingService().load().then<BillingInfo?>((b) => b).catchError((_) => null);
    if (mounted) setState(() => _billing = billing);
    if (billing != null) {
      // The plan can change while signed in (paid, upgraded, or moved to Free).
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('owner_tier', billing.tier);
    }

    try {
      // Fresh per-branch numbers for the "Branches today" card.
      await BranchScope.instance.refresh().catchError((_) => BranchList(
            branches: BranchScope.instance.branches, maxBranches: null, canAddMore: false));
      final data = await _dataService.loadDashboard();
      if (!mounted) return;
      setState(() {
        _data = data;
        _suspended = false;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _suspended = BillingService.isSuspendedError(e);
        _error = 'Unable to load dashboard data.';
        _loading = false;
      });
    }
    _checkNotices();
  }

  String get _storeName => _data?.storeName ?? 'My Store';
  String get _ownerName => _data?.ownerName ?? 'Owner';
  String get _tier => _billing?.tier ?? _data?.tier ?? 'free';
  TaxProfile? get _tax => TaxProfile.fromJson(_billing?.raw['tax']);

  List<Map<String, dynamic>> get _kpis {
    final source = _data?.kpis ?? const [];
    final icons = [
      Icons.payments_outlined,
      Icons.trending_up_rounded,
      Icons.receipt_long_outlined,
      Icons.shopping_bag_outlined,
    ];
    final colors = [
      const Color(0xFF4F46E5),
      const Color(0xFF10B981),
      const Color(0xFFF59E0B),
      const Color(0xFF0EA5E9),
    ];

    return List.generate(source.length, (index) {
      return {
        ...source[index],
        'icon': icons[index],
        'color': colors[index],
      };
    });
  }

  List<FlSpot> get _weeklyRevenueSpots {
    final daily = _data?.weeklyTrend ?? const [];
    if (daily.isEmpty) return const [FlSpot(0, 0)];
    return daily.asMap().entries.map((entry) {
      final revenue = entry.value['revenue'];
      final value = revenue is num
          ? revenue.toDouble()
          : double.tryParse(revenue?.toString() ?? '') ?? 0;
      return FlSpot(entry.key.toDouble(), value);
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

    if (_suspended) {
      return _SuspendedView(
        billing: _billing,
        onPay: () async {
          await Navigator.pushNamed(context, AppRoutes.billing);
          await _loadDashboard();
        },
        onRetry: _loadDashboard,
        onNotices: _openNotifications,
      );
    }

    if (_error != null) {
      return Scaffold(
        backgroundColor: OwnerTheme.background,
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
                  onPressed: _loadDashboard,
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
      body: CustomScrollView(
        slivers: [
          // ── Header ──────────────────────────────────
          SliverToBoxAdapter(
            child: Container(
              decoration:
                  const BoxDecoration(gradient: OwnerTheme.headerGradient),
              padding: EdgeInsets.fromLTRB(
                  5.w, MediaQuery.of(context).padding.top + 16, 5.w, 3.h),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Good morning 👋',
                                style: GoogleFonts.inter(
                                    color: Colors.white.withValues(alpha: 0.6),
                                    fontSize: 13)),
                            Text(_ownerName,
                                style: GoogleFonts.inter(
                                    color: Colors.white,
                                    fontSize: 20,
                                    fontWeight: FontWeight.w700)),
                          ],
                        ),
                      ),
                      NotificationBell(onTap: _openNotifications, onDark: true),
                      const SizedBox(width: 10),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(
                          color: OwnerTheme.primary.withValues(alpha: 0.25),
                          borderRadius: BorderRadius.circular(20),
                          border: Border.all(
                              color: OwnerTheme.primary.withValues(alpha: 0.4)),
                        ),
                        child: Text(_tier.toUpperCase(),
                            style: GoogleFonts.inter(
                                color: OwnerTheme.primaryLight,
                                fontSize: 11,
                                fontWeight: FontWeight.w700)),
                      ),
                    ],
                  ),
                  SizedBox(height: 0.5.h),
                  Row(
                    children: [
                      Expanded(
                        child: Text(_storeName,
                            overflow: TextOverflow.ellipsis,
                            style: GoogleFonts.inter(
                                color: Colors.white.withValues(alpha: 0.45),
                                fontSize: 12)),
                      ),
                      BranchSwitcher(onChanged: _loadDashboard, onDark: true),
                    ],
                  ),
                  SizedBox(height: 2.h),

                  // Today's summary card
                  Container(
                    padding: EdgeInsets.all(4.w),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.08),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(
                          color: Colors.white.withValues(alpha: 0.12)),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceAround,
                      children: [
                        _MiniStat(
                            label: 'Revenue',
                            value: _money(_data?.todayRevenue ?? 0)),
                        _Divider(),
                        _MiniStat(
                            label: 'Profit',
                            value: _money(_data?.todayProfit ?? 0)),
                        _Divider(),
                        _MiniStat(
                            label: 'Orders',
                            value: '${_data?.todayTransactions ?? 0}'),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),

          // ── Announcements and ownership transfer ─────
          SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 0),
              child: PlatformNotices(key: ValueKey('platform-notices-$_noticesVersion')),
            ),
          ),

          // ── Billing reminder ─────────────────────────
          if (_billing != null && (_billing!.needsAttention || _billing!.hasPendingPayment))
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 0),
                child: _BillingReminder(
                  billing: _billing!,
                  onTap: () async {
                    await Navigator.pushNamed(context, AppRoutes.billing);
                    await _loadDashboard();
                  },
                ),
              ),
            ),

          if (_billing?.endedPlanName != null && _billing!.tier == 'free')
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 0),
                child: _PlanEndedNotice(
                  billing: _billing!,
                  onTap: () async {
                    await Navigator.pushNamed(context, AppRoutes.billing);
                    await _loadDashboard();
                  },
                ),
              ),
            ),

          // ── Tax details reminder ─────────────────────
          // Shown until the owner has every BIR detail on file.
          if (_tax != null && !_tax!.complete)
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 0),
                child: _TaxReminder(
                  tax: _tax!,
                  onTap: () async {
                    await Navigator.pushNamed(context, AppRoutes.tax);
                    await _loadDashboard();
                  },
                ),
              ),
            ),

          // ── KPI Cards ────────────────────────────────
          SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(4.w, 2.5.h, 4.w, 0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _SectionTitle("Today's Performance"),
                  SizedBox(height: 1.h),
                  GridView.builder(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: _kpis.length,
                    gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                      // One row of four on wide screens (web), two by two on phones.
                      crossAxisCount: MediaQuery.sizeOf(context).width >= 720 ? 4 : 2,
                      childAspectRatio: MediaQuery.sizeOf(context).width >= 720 ? 1.9 : 1.55,
                      crossAxisSpacing: 3.w,
                      mainAxisSpacing: 3.w,
                    ),
                    itemBuilder: (_, i) => _KpiCard(data: _kpis[i]),
                  ),
                ],
              ),
            ),
          ),

          // ── Branches today (all-branches view only) ───
          if (BranchScope.instance.hasMultipleBranches &&
              BranchScope.instance.selectedId == null)
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(4.w, 2.5.h, 4.w, 0),
                child: _BranchesTodayCard(
                  branches: BranchScope.instance.activeBranches,
                  money: _money,
                  onSelect: (branch) async {
                    await BranchScope.instance.select(branch);
                    await _loadDashboard();
                  },
                  onManage: () => Navigator.pushNamed(context, AppRoutes.branches),
                ),
              ),
            ),

          // ── Revenue Chart ─────────────────────────────
          SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(4.w, 2.5.h, 4.w, 0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _SectionTitle('Revenue This Week'),
                  SizedBox(height: 1.5.h),
                  Container(
                    height: 22.h,
                    padding: EdgeInsets.all(3.w),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: OwnerTheme.border),
                    ),
                    child: LineChart(
                      LineChartData(
                        gridData: FlGridData(
                          show: true,
                          drawVerticalLine: false,
                          horizontalInterval: 1000,
                          getDrawingHorizontalLine: (_) => FlLine(
                            color: const Color(0xFFE2E8F0),
                            strokeWidth: 1,
                          ),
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
                              interval: 1,
                              getTitlesWidget: (v, _) {
                                const days = [
                                  'Mon',
                                  'Tue',
                                  'Wed',
                                  'Thu',
                                  'Fri',
                                  'Sat',
                                  'Sun'
                                ];
                                // One label per data point, named after the
                                // day that point is for.
                                final daily = _data?.weeklyTrend ?? const [];
                                final idx = v.toInt();
                                if (v != idx.toDouble() || idx < 0 || idx >= daily.length) {
                                  return const SizedBox.shrink();
                                }
                                final date = DateTime.tryParse('${daily[idx]['date']}');
                                if (date == null) return const SizedBox.shrink();
                                return Text(days[date.weekday - 1],
                                    style: GoogleFonts.inter(
                                        fontSize: 10,
                                        color: OwnerTheme.textMuted));
                              },
                              reservedSize: 24,
                            ),
                          ),
                        ),
                        borderData: FlBorderData(show: false),
                        lineBarsData: [
                          LineChartBarData(
                            spots: _weeklyRevenueSpots,
                            isCurved: true,
                            color: OwnerTheme.primary,
                            barWidth: 2.5,
                            dotData: const FlDotData(show: false),
                            belowBarData: BarAreaData(
                              show: true,
                              color: OwnerTheme.primary.withValues(alpha: 0.08),
                            ),
                          ),
                        ],
                        minY: 0,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),

          // ── AI Insights ──────────────────────────────
          if (_data?.aiInsights != null)
            SliverToBoxAdapter(
              child: Padding(
                padding: EdgeInsets.fromLTRB(4.w, 2.5.h, 4.w, 0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.auto_awesome, color: Color(0xFF8B5CF6), size: 20),
                        const SizedBox(width: 8),
                        const _SectionTitle('AI Forecast & Restock'),
                      ],
                    ),
                    SizedBox(height: 1.5.h),
                    _AiInsightsCard(insights: _data!.aiInsights!),
                  ],
                ),
              ),
            ),

          // ── Quick Actions ────────────────────────────
          SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(4.w, 2.5.h, 4.w, 0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _SectionTitle('Quick Actions'),
                  SizedBox(height: 1.h),
                  Row(
                    children: [
                      Expanded(
                          child: _QuickAction(
                              icon: Icons.analytics_rounded,
                              label: 'View Reports',
                              color: OwnerTheme.primary,
                              onTap: () => Navigator.pushReplacementNamed(
                                  context, AppRoutes.analytics))),
                      SizedBox(width: 3.w),
                      Expanded(
                          child: _QuickAction(
                              icon: Icons.people_rounded,
                              label: 'Manage Staff',
                              color: const Color(0xFF10B981),
                              onTap: () => Navigator.pushReplacementNamed(
                                  context, AppRoutes.staff))),
                      SizedBox(width: 3.w),
                      Expanded(
                          child: _QuickAction(
                              icon: Icons.receipt_long_rounded,
                              label: 'Expenses',
                              color: const Color(0xFFF59E0B),
                              onTap: () => Navigator.pushReplacementNamed(
                                  context, AppRoutes.expenses))),
                    ],
                  ),
                  SizedBox(height: 1.2.h),
                  Row(
                    children: [
                      Expanded(
                          child: _QuickAction(
                              icon: Icons.schedule_rounded,
                              label: 'Shifts',
                              color: const Color(0xFF0EA5E9),
                              onTap: () => Navigator.pushNamed(
                                  context, AppRoutes.shifts))),
                      SizedBox(width: 3.w),
                      Expanded(
                          child: _QuickAction(
                              icon: Icons.menu_book_rounded,
                              label: 'Utang',
                              color: const Color(0xFFE11D48),
                              onTap: () => Navigator.pushNamed(
                                  context, AppRoutes.utang))),
                      SizedBox(width: 3.w),
                      Expanded(
                          child: _QuickAction(
                              icon: Icons.inventory_2_rounded,
                              label: 'Live Stock',
                              color: const Color(0xFF7C3AED),
                              onTap: () => Navigator.pushReplacementNamed(
                                  context, AppRoutes.products))),
                    ],
                  ),
                ],
              ),
            ),
          ),

          // ── Top Products ─────────────────────────────
          SliverToBoxAdapter(
            child: Padding(
              padding: EdgeInsets.fromLTRB(4.w, 2.5.h, 4.w, 0),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _SectionTitle('Top Products Today'),
                  SizedBox(height: 1.h),
                  if ((_data?.topProducts ?? const []).isEmpty)
                    _EmptyCard(
                      message:
                          'No cashier product summaries have been synced yet.',
                    )
                  else
                    ...(_data?.topProducts ?? const [])
                        .asMap()
                        .entries
                        .map((entry) {
                      final product = entry.value;
                      return _TopProductItem(
                        rank: entry.key + 1,
                        name: product['name'] as String,
                        revenue: product['revenue'] as String,
                        qty: product['qty'] as int,
                      );
                    }),
                ],
              ),
            ),
          ),

          SliverToBoxAdapter(child: SizedBox(height: 12.h)),
        ],
      ),
      floatingActionButton: const OwnerAssistantBubble(),
      floatingActionButtonLocation: FloatingActionButtonLocation.endFloat,
      bottomNavigationBar: const OwnerBottomBar(currentIndex: 0),
    );
  }
}

// ── Helper widgets ───────────────────────────────────

class _BranchesTodayCard extends StatelessWidget {
  const _BranchesTodayCard({
    required this.branches,
    required this.money,
    required this.onSelect,
    required this.onManage,
  });

  final List<OwnerBranch> branches;
  final String Function(num) money;
  final ValueChanged<OwnerBranch> onSelect;
  final VoidCallback onManage;

  @override
  Widget build(BuildContext context) {
    final sorted = [...branches]..sort((a, b) => b.todaySales.compareTo(a.todaySales));
    final top = sorted.isEmpty ? 0.0 : sorted.first.todaySales;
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
            children: [
              Expanded(child: _SectionTitle('Branches Today')),
              TextButton(onPressed: onManage, child: const Text('Manage')),
            ],
          ),
          ...sorted.map((b) {
            final share = top <= 0 ? 0.0 : b.todaySales / top;
            return InkWell(
              onTap: () => onSelect(b),
              borderRadius: BorderRadius.circular(8),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 7),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(b.name,
                              style: GoogleFonts.inter(
                                  fontSize: 13, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
                        ),
                        Text(money(b.todaySales),
                            style: GoogleFonts.inter(
                                fontSize: 13, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
                        const Icon(Icons.chevron_right_rounded, size: 18, color: OwnerTheme.textMuted),
                      ],
                    ),
                    const SizedBox(height: 5),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(
                        value: share.clamp(0.0, 1.0),
                        minHeight: 6,
                        backgroundColor: OwnerTheme.surfaceVariant,
                        color: OwnerTheme.primary,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text('${b.todayTransactions} sales · ${b.activeStaff} staff · ${b.lastSyncLabel}',
                        style: GoogleFonts.inter(fontSize: 11, color: OwnerTheme.textMuted)),
                  ],
                ),
              ),
            );
          }),
        ],
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  final String text;
  const _SectionTitle(this.text);
  @override
  Widget build(BuildContext context) => Text(text,
      style: GoogleFonts.inter(
          fontSize: 15,
          fontWeight: FontWeight.w700,
          color: OwnerTheme.textPrimary));
}

class _MiniStat extends StatelessWidget {
  final String label, value;
  const _MiniStat({required this.label, required this.value});
  @override
  Widget build(BuildContext context) => Column(children: [
        Text(value,
            style: GoogleFonts.inter(
                color: Colors.white,
                fontSize: 16,
                fontWeight: FontWeight.w700)),
        Text(label,
            style: GoogleFonts.inter(
                color: Colors.white.withValues(alpha: 0.5), fontSize: 11)),
      ]);
}

class _Divider extends StatelessWidget {
  @override
  Widget build(BuildContext context) => Container(
      width: 1, height: 30, color: Colors.white.withValues(alpha: 0.15));
}

class _KpiCard extends StatelessWidget {
  final Map<String, dynamic> data;
  const _KpiCard({required this.data});
  @override
  Widget build(BuildContext context) {
    final color = data['color'] as Color;
    final up = data['up'] as bool;
    return Container(
      padding: EdgeInsets.all(3.5.w),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Container(
                padding: const EdgeInsets.all(7),
                decoration: BoxDecoration(
                  color: color.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Icon(data['icon'] as IconData, color: color, size: 16),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                decoration: BoxDecoration(
                  color: up ? const Color(0xFFECFDF5) : const Color(0xFFFEF2F2),
                  borderRadius: BorderRadius.circular(99),
                ),
                child: Text(
                  data['change'] as String,
                  style: GoogleFonts.inter(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color:
                        up ? const Color(0xFF10B981) : const Color(0xFFEF4444),
                  ),
                ),
              ),
            ],
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(data['value'] as String,
                  style: GoogleFonts.inter(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      color: OwnerTheme.textPrimary)),
              Text(data['label'] as String,
                  style: GoogleFonts.inter(
                      fontSize: 11, color: OwnerTheme.textSecondary)),
            ],
          ),
        ],
      ),
    );
  }
}

class _QuickAction extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color color;
  final VoidCallback onTap;
  const _QuickAction(
      {required this.icon,
      required this.label,
      required this.color,
      required this.onTap});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: EdgeInsets.symmetric(vertical: 2.h),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.2)),
        ),
        child: Column(
          children: [
            Icon(icon, color: color, size: 24),
            const SizedBox(height: 6),
            Text(label,
                textAlign: TextAlign.center,
                style: GoogleFonts.inter(
                    fontSize: 10.5, fontWeight: FontWeight.w600, color: color)),
          ],
        ),
      ),
    );
  }
}

class _EmptyCard extends StatelessWidget {
  final String message;
  const _EmptyCard({required this.message});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Text(
        message,
        style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted),
      ),
    );
  }
}

class _AiInsightsCard extends StatelessWidget {
  final Map<String, dynamic> insights;
  const _AiInsightsCard({required this.insights});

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
    final forecast = insights['forecast']?['summary'] as Map<String, dynamic>?;
    final restock = insights['restock'] as Map<String, dynamic>?;
    final recommendations = restock?['recommendations'] as List<dynamic>? ?? [];

    final predicted30d = forecast?['predictedRevenue30d'] ?? 0;
    final delta30d = forecast?['deltaPercent30d'] ?? 0;
    final isUp = (delta30d as num) >= 0;
    // Older servers don't send hasHistory; days with sales say the same.
    final hasHistory = forecast?['hasHistory'] as bool? ??
        (((forecast?['populatedDays'] as num?) ?? 1) > 0);
    final branchName = BranchScope.instance.selectedId == null
        ? null
        : BranchScope.instance.selectedLabel;

    return Container(
      width: double.infinity,
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [
            Color(0xFFF5F3FF),
            Color(0xFFEDE9FE),
          ],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFFDDD6FE)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (!hasHistory)
            Padding(
              key: const Key('ai-forecast-empty'),
              padding: EdgeInsets.all(4.w),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('30-Day Revenue Forecast',
                      style: GoogleFonts.inter(
                          fontSize: 11,
                          color: const Color(0xFF6D28D9),
                          fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Text(
                      branchName == null
                          ? 'No sales yet'
                          : 'No sales yet at $branchName',
                      style: GoogleFonts.inter(
                          fontSize: 16,
                          color: const Color(0xFF4C1D95),
                          fontWeight: FontWeight.w800)),
                  const SizedBox(height: 4),
                  Text(
                      'The forecast and restock tips start once sales come in.',
                      style: GoogleFonts.inter(
                          fontSize: 12, color: const Color(0xFF6D28D9))),
                ],
              ),
            )
          else
          Padding(
            padding: EdgeInsets.all(4.w),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('30-Day Revenue Forecast',
                        style: GoogleFonts.inter(
                            fontSize: 11,
                            color: const Color(0xFF6D28D9),
                            fontWeight: FontWeight.w600)),
                    const SizedBox(height: 2),
                    Text(_money(predicted30d as num),
                        style: GoogleFonts.inter(
                            fontSize: 20,
                            color: const Color(0xFF4C1D95),
                            fontWeight: FontWeight.w800)),
                  ],
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: isUp ? const Color(0xFF10B981) : const Color(0xFFEF4444),
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Row(
                    children: [
                      Icon(isUp ? Icons.arrow_upward : Icons.arrow_downward,
                          color: Colors.white, size: 12),
                      const SizedBox(width: 4),
                      Text('${(delta30d as num).abs().toStringAsFixed(1)}%',
                          style: GoogleFonts.inter(
                              fontSize: 11,
                              color: Colors.white,
                              fontWeight: FontWeight.w700)),
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (recommendations.isNotEmpty) ...[
            Container(height: 1, color: const Color(0xFFDDD6FE)),
            Padding(
              padding: EdgeInsets.all(4.w),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Smart Restock Recommendations',
                      style: GoogleFonts.inter(
                          fontSize: 12,
                          color: const Color(0xFF6D28D9),
                          fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  ...recommendations.take(3).map((item) {
                    final isCritical = item['priority'] == 'critical';
                    final qty = item['suggestedOrderQuantity'] ?? 0;
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(
                            isCritical ? Icons.warning_rounded : Icons.info_outline,
                            color: isCritical ? const Color(0xFFEA580C) : const Color(0xFF8B5CF6),
                            size: 16,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: RichText(
                              text: TextSpan(
                                style: GoogleFonts.inter(
                                    fontSize: 12, color: const Color(0xFF4C1D95)),
                                children: [
                                  TextSpan(
                                      text: '${item['productName']}: ',
                                      style: const TextStyle(fontWeight: FontWeight.w700)),
                                  TextSpan(text: 'Order $qty units '),
                                  if (item['optimalRestockDate'] != null)
                                    TextSpan(text: 'by ${item['optimalRestockDate']}'),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    );
                  }).toList(),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _TopProductItem extends StatelessWidget {
  final int rank;
  final String name, revenue;
  final int qty;
  const _TopProductItem(
      {required this.rank,
      required this.name,
      required this.revenue,
      required this.qty});

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Row(
        children: [
          Container(
            width: 26,
            height: 26,
            decoration: BoxDecoration(
              color: rank == 1
                  ? const Color(0xFFFEF3C7)
                  : OwnerTheme.surfaceVariant,
              shape: BoxShape.circle,
            ),
            child: Center(
                child: Text('$rank',
                    style: GoogleFonts.inter(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: rank == 1
                            ? const Color(0xFFD97706)
                            : OwnerTheme.textSecondary))),
          ),
          const SizedBox(width: 12),
          Expanded(
              child: Text(name,
                  style: GoogleFonts.inter(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: OwnerTheme.textPrimary))),
          Text('$qty sold',
              style:
                  GoogleFonts.inter(fontSize: 11, color: OwnerTheme.textMuted)),
          const SizedBox(width: 12),
          Text(revenue,
              style: GoogleFonts.inter(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: OwnerTheme.primary)),
        ],
      ),
    );
  }
}





/// Dashboard banner: renewal coming up, late, or payment waiting for review.
class _BillingReminder extends StatelessWidget {
  const _BillingReminder({required this.billing, required this.onTap});
  final BillingInfo billing;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final pending = billing.hasPendingPayment;
    final late = const {'grace', 'overdue', 'suspended'}.contains(billing.state);
    final color = pending
        ? OwnerTheme.primary
        : late
            ? OwnerTheme.error
            : OwnerTheme.warning;
    return Material(
      color: color.withValues(alpha: 0.07),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: color.withValues(alpha: 0.35)),
          ),
          child: Row(
            children: [
              Icon(pending ? Icons.hourglass_top_rounded : Icons.event_note_rounded, color: color),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      pending ? 'Payment sent' : late ? 'Payment overdue' : 'Payment reminder',
                      style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: color),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      pending
                          ? 'We received your payment details and will confirm them soon.'
                          : billing.reminderText,
                      style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary),
                    ),
                  ],
                ),
              ),
              if (!pending)
                Text('Pay', style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: color)),
              Icon(Icons.chevron_right_rounded, color: color),
            ],
          ),
        ),
      ),
    );
  }
}

/// Reminds the owner to finish their BIR details, and says what is left.
class _TaxReminder extends StatelessWidget {
  const _TaxReminder({required this.tax, required this.onTap});
  final TaxProfile tax;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const color = OwnerTheme.warning;
    final left = tax.missing.length;
    return Material(
      color: color.withValues(alpha: 0.07),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: color.withValues(alpha: 0.35)),
          ),
          child: Row(
            children: [
              const Icon(Icons.account_balance_outlined, color: color),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Finish your tax details',
                      style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      left == 1
                          ? 'Add your ${tax.missing.first} so your BIR details are complete.'
                          : '$left BIR details are still missing, like your ${tax.missing.first}.',
                      style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary),
                    ),
                  ],
                ),
              ),
              Text('Add', style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: color)),
              const Icon(Icons.chevron_right_rounded, color: color),
            ],
          ),
        ),
      ),
    );
  }
}

/// After 30+ unpaid days the store is moved to Free; say so plainly.
class _PlanEndedNotice extends StatelessWidget {
  const _PlanEndedNotice({required this.billing, required this.onTap});
  final BillingInfo billing;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const color = OwnerTheme.textSecondary;
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: OwnerTheme.border),
          ),
          child: Row(
            children: [
              const Icon(Icons.info_outline_rounded, color: color),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Your ${billing.endedPlanName} plan ended',
                        style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
                    const SizedBox(height: 2),
                    Text(
                      'It was unpaid for 30 days, so your store is now on the Free plan. Your data is kept. Upgrade any time to get Pro features back.',
                      style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary),
                    ),
                  ],
                ),
              ),
              Text('Upgrade', style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: OwnerTheme.primary)),
              const Icon(Icons.chevron_right_rounded, color: OwnerTheme.primary),
            ],
          ),
        ),
      ),
    );
  }
}

/// Shown instead of the dashboard while the store is suspended.
class _SuspendedView extends StatelessWidget {
  const _SuspendedView(
      {required this.billing, required this.onPay, required this.onRetry, required this.onNotices});
  final BillingInfo? billing;
  final VoidCallback onPay;
  final VoidCallback onRetry;
  final VoidCallback onNotices;

  @override
  Widget build(BuildContext context) {
    final pending = billing?.hasPendingPayment ?? false;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: EdgeInsets.all(7.w),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 72,
                  height: 72,
                  decoration: BoxDecoration(
                    color: OwnerTheme.error.withValues(alpha: 0.1),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.lock_clock_rounded, color: OwnerTheme.error, size: 36),
                ),
                const SizedBox(height: 18),
                Text(billing?.freeEnded == true ? 'Your free month has ended' : 'Your store is suspended',
                    style: GoogleFonts.inter(fontSize: 20, fontWeight: FontWeight.w800)),
                const SizedBox(height: 8),
                Text(
                  pending
                      ? 'We received your payment and are checking it. Your store reopens as soon as it is confirmed.'
                      : billing?.freeEnded == true
                          ? 'Choose Pro or Enterprise to keep using RetailPro. Your cashiers can keep selling offline and your data is safe.'
                          : billing?.suspensionReason == 'violation'
                          ? billing!.suspensionText!
                          : [
                              if (billing?.suspensionText != null) billing!.suspensionText!,
                              'Pay to reopen your store right away. Your cashiers can keep selling and your data is safe.',
                            ].join(' '),
                  textAlign: TextAlign.center,
                  style: GoogleFonts.inter(color: OwnerTheme.textSecondary, height: 1.45),
                ),
                const SizedBox(height: 22),
                SizedBox(
                  width: double.infinity,
                  height: 50,
                  child: ElevatedButton.icon(
                    onPressed: onPay,
                    icon: const Icon(Icons.payments_outlined),
                    label: Text(pending
                        ? 'View payment status'
                        : billing?.freeEnded == true
                            ? 'Choose a plan'
                            : 'Pay now'),
                  ),
                ),
                if (billing?.suspensionReason == 'violation')
                  TextButton.icon(
                    onPressed: onNotices,
                    icon: const Icon(Icons.notifications_none_rounded, size: 18),
                    label: const Text('Read the notice from the team'),
                  ),
                TextButton.icon(
                  onPressed: () => Navigator.pushNamed(context, AppRoutes.support),
                  icon: const Icon(Icons.support_agent_rounded, size: 18),
                  label: const Text('Contact support'),
                ),
                TextButton(onPressed: onRetry, child: const Text('Check again')),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The pop-up for a notice that just arrived.
class _NoticeAlert extends StatelessWidget {
  const _NoticeAlert({required this.notice, required this.more});
  final OwnerNotice notice;
  final int more;

  @override
  Widget build(BuildContext context) {
    final color = noticeColor(notice);
    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      icon: Icon(noticeIcon(notice), color: color, size: 32),
      title: Text(notice.title,
          textAlign: TextAlign.center,
          style: GoogleFonts.inter(fontWeight: FontWeight.w800, fontSize: 17)),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(notice.message,
              maxLines: 8,
              overflow: TextOverflow.ellipsis,
              style: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textSecondary, height: 1.45)),
          if (more > 0) ...[
            const SizedBox(height: 10),
            Text(more == 1 ? 'You have 1 more new notice.' : 'You have $more more new notices.',
                style: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w700)),
          ],
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Later')),
        ElevatedButton(
            onPressed: () => Navigator.pop(context, true), child: const Text('View notices')),
      ],
    );
  }
}
