import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:sizer/sizer.dart';

import '../../core/branch_scope.dart';
import '../../core/owner_data_service.dart';
import '../../routes/app_routes.dart';
import '../../theme/owner_theme.dart';
import 'branch_form_screen.dart';

final _money = NumberFormat('#,##0');

/// All of the owner's branches with today's numbers. Add, edit or close a
/// branch, or jump to one branch's dashboard.
class BranchesScreen extends StatefulWidget {
  const BranchesScreen({super.key});

  @override
  State<BranchesScreen> createState() => _BranchesScreenState();
}

class _BranchesScreenState extends State<BranchesScreen> {
  BranchList? _list;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await BranchScope.instance.refresh();
      if (!mounted) return;
      setState(() {
        _list = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = OwnerDataService.errorMessage(e, fallback: 'Unable to load branches.');
        _loading = false;
      });
    }
  }

  Future<void> _openForm([OwnerBranch? branch]) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => BranchFormScreen(branch: branch)),
    );
    if (saved == true) {
      await _load();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(branch == null ? 'Branch added' : 'Branch updated')),
      );
    }
  }

  Future<void> _viewDashboard(OwnerBranch branch) async {
    await BranchScope.instance.select(branch);
    if (!mounted) return;
    Navigator.of(context).pushNamedAndRemoveUntil(AppRoutes.dashboard, (_) => false);
  }

  void _showLimit() {
    final max = _list?.maxBranches;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text('Your plan allows $max branch${max == 1 ? '' : 'es'}. Upgrade your plan to open more.'),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final list = _list;
    final active = list?.active ?? const <OwnerBranch>[];
    final closed = list?.branches.where((b) => !b.isActive).toList() ?? const <OwnerBranch>[];

    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Branches'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      floatingActionButton: list == null
          ? null
          : FloatingActionButton.extended(
              onPressed: list.canAddMore ? () => _openForm() : _showLimit,
              backgroundColor: list.canAddMore ? OwnerTheme.primary : OwnerTheme.textMuted,
              foregroundColor: Colors.white,
              icon: const Icon(Icons.add_business_rounded),
              label: Text('Add branch', style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
            ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? _Message(message: _error!, onRetry: _load)
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 12.h),
                    children: [
                      _Overview(list: list!),
                      SizedBox(height: 2.h),
                      ...active.map((b) => _BranchCard(
                            branch: b,
                            onEdit: () => _openForm(b),
                            onView: () => _viewDashboard(b),
                          )),
                      if (closed.isNotEmpty) ...[
                        SizedBox(height: 1.h),
                        Text('Closed branches',
                            style: GoogleFonts.inter(
                                fontSize: 13, fontWeight: FontWeight.w700, color: OwnerTheme.textSecondary)),
                        SizedBox(height: 1.h),
                        ...closed.map((b) => _BranchCard(branch: b, onEdit: () => _openForm(b))),
                      ],
                    ],
                  ),
                ),
    );
  }
}

class _Overview extends StatelessWidget {
  const _Overview({required this.list});
  final BranchList list;

  @override
  Widget build(BuildContext context) {
    final active = list.active;
    final today = active.fold<double>(0, (s, b) => s + b.todaySales);
    final week = active.fold<double>(0, (s, b) => s + b.weekSales);
    final staff = active.fold<int>(0, (s, b) => s + b.activeStaff);
    final max = list.maxBranches;
    return Container(
      padding: EdgeInsets.all(4.w),
      decoration: BoxDecoration(
        gradient: OwnerTheme.headerGradient,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            max == null
                ? '${active.length} branches open'
                : '${active.length} of $max branches open',
            style: GoogleFonts.inter(color: Colors.white.withValues(alpha: 0.7), fontSize: 12),
          ),
          const SizedBox(height: 4),
          Text('₱${_money.format(today)} today',
              style: GoogleFonts.inter(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w800)),
          const SizedBox(height: 12),
          Row(
            children: [
              _OverviewStat(label: 'This week', value: '₱${_money.format(week)}'),
              _OverviewStat(label: 'Active staff', value: '$staff'),
              _OverviewStat(label: 'Branches', value: '${active.length}'),
            ],
          ),
        ],
      ),
    );
  }
}

class _OverviewStat extends StatelessWidget {
  const _OverviewStat({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(value,
                style: GoogleFonts.inter(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w700)),
            Text(label, style: GoogleFonts.inter(color: Colors.white.withValues(alpha: 0.6), fontSize: 11)),
          ],
        ),
      );
}

class _BranchCard extends StatelessWidget {
  const _BranchCard({required this.branch, required this.onEdit, this.onView});

  final OwnerBranch branch;
  final VoidCallback onEdit;
  final VoidCallback? onView;

  @override
  Widget build(BuildContext context) {
    final b = branch;
    final alerts = b.lowStockCount + b.outOfStockCount;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Column(
        children: [
          InkWell(
            borderRadius: const BorderRadius.vertical(top: Radius.circular(14)),
            onTap: onEdit,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 14, 8, 10),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 42,
                    height: 42,
                    decoration: BoxDecoration(
                      color: (b.isActive ? OwnerTheme.primary : OwnerTheme.textMuted).withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(b.isMain ? Icons.store_rounded : Icons.storefront_outlined,
                        color: b.isActive ? OwnerTheme.primary : OwnerTheme.textMuted),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Wrap(
                          spacing: 6,
                          runSpacing: 4,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            Text(b.name,
                                style: GoogleFonts.inter(
                                    fontSize: 15, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
                            if (b.isMain) const _Tag('MAIN', OwnerTheme.primary),
                            if (!b.isActive) const _Tag('CLOSED', OwnerTheme.textMuted),
                          ],
                        ),
                        if (b.address.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(top: 2),
                            child: Text(b.address,
                                style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
                          ),
                        Padding(
                          padding: const EdgeInsets.only(top: 2),
                          child: Text(b.lastSyncLabel,
                              style: GoogleFonts.inter(fontSize: 11, color: OwnerTheme.textMuted)),
                        ),
                      ],
                    ),
                  ),
                  const Icon(Icons.edit_outlined, size: 18, color: OwnerTheme.textMuted),
                ],
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 0, 14, 12),
            child: Row(
              children: [
                _Stat(label: 'Today', value: '₱${_money.format(b.todaySales)}'),
                _Stat(label: 'This week', value: '₱${_money.format(b.weekSales)}'),
                _Stat(label: 'Staff', value: '${b.activeStaff}'),
                _Stat(
                  label: 'Stock alerts',
                  value: '$alerts',
                  color: alerts > 0 ? OwnerTheme.warning : null,
                ),
              ],
            ),
          ),
          if (onView != null && b.isActive)
            InkWell(
              onTap: onView,
              borderRadius: const BorderRadius.vertical(bottom: Radius.circular(14)),
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(vertical: 11),
                decoration: const BoxDecoration(
                  border: Border(top: BorderSide(color: OwnerTheme.border)),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text('View dashboard',
                        style: GoogleFonts.inter(
                            fontSize: 13, fontWeight: FontWeight.w700, color: OwnerTheme.primary)),
                    const Icon(Icons.chevron_right_rounded, color: OwnerTheme.primary, size: 18),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value, this.color});
  final String label;
  final String value;
  final Color? color;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(value,
                style: GoogleFonts.inter(
                    fontSize: 13.5, fontWeight: FontWeight.w800, color: color ?? OwnerTheme.textPrimary)),
            Text(label, style: GoogleFonts.inter(fontSize: 10.5, color: OwnerTheme.textMuted)),
          ],
        ),
      );
}

class _Tag extends StatelessWidget {
  const _Tag(this.text, this.color);
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(text,
            style: GoogleFonts.inter(fontSize: 9.5, fontWeight: FontWeight.w800, color: color, letterSpacing: 0.4)),
      );
}

class _Message extends StatelessWidget {
  const _Message({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: EdgeInsets.all(6.w),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(message,
                  textAlign: TextAlign.center,
                  style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary)),
              const SizedBox(height: 12),
              ElevatedButton(onPressed: onRetry, child: const Text('Retry')),
            ],
          ),
        ),
      );
}
