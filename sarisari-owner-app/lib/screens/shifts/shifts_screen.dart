import 'dart:async';

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/branch_scope.dart';
import '../../core/live_service.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/branch_switcher.dart';

/// Who is on shift now, and every handover in the last two weeks with the
/// cash count. One cashier per branch at a time; the owner can close a shift
/// a cashier forgot to end so the next one can start.
class ShiftsScreen extends StatefulWidget {
  const ShiftsScreen({super.key});

  @override
  State<ShiftsScreen> createState() => _ShiftsScreenState();
}

class _ShiftsScreenState extends State<ShiftsScreen> {
  final _service = const LiveService();
  ShiftHistory? _data;
  String? _error;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 20), (_) => _load(quiet: true));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    try {
      final data = await _service.shifts();
      if (!mounted) return;
      setState(() {
        _data = data;
        _error = null;
      });
    } catch (_) {
      if (!mounted) return;
      if (!quiet || _data == null) setState(() => _error = 'Could not load shifts. Check your connection.');
    }
  }

  Future<void> _forceClose(ShiftRecord s) async {
    final reason = TextEditingController();
    // While the cashier's phone holds checkout, closing means going ahead
    // without that phone: only for a phone that is lost or not working.
    final phoneLost = s.selling;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          phoneLost ? 'Close ${s.cashierName}\'s shift without their phone?' : 'Close ${s.cashierName}\'s shift?',
          style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 17),
        ),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (phoneLost) ...[
              Container(
                key: const Key('lost-phone-warning'),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: OwnerTheme.error.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: OwnerTheme.error.withValues(alpha: 0.3)),
                ),
                child: Text(
                  '${s.cashierName}\'s phone still has checkout. Do this only if that phone is lost or not working. '
                  'Sales it made offline and hasn\'t sent yet are missing from totals and stock until the phone '
                  'goes online again, and then they are still added. If the phone never comes back, those sales are lost.',
                  style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textPrimary, height: 1.4),
                ),
              ),
              const SizedBox(height: 10),
              Text(
                'The shift is recorded as closed by you without the selling phone, the cash won\'t be counted, '
                'and the next cashier at ${s.branchName} can take checkout.',
                style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary, height: 1.4),
              ),
            ] else
              Text(
                'Do this only if the cashier can\'t end it themselves, like they went home. '
                'The cash won\'t be counted, and the next cashier at ${s.branchName} can start their shift.',
                style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary, height: 1.4),
              ),
            const SizedBox(height: 14),
            TextField(
              controller: reason,
              maxLength: 120,
              decoration: InputDecoration(
                labelText: 'Reason (optional)',
                hintText: phoneLost ? 'e.g. Phone was stolen' : 'e.g. Forgot to end the shift',
              ),
            ),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            key: const Key('force-close-confirm'),
            style: FilledButton.styleFrom(backgroundColor: OwnerTheme.error),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(phoneLost ? 'Close without phone' : 'Close shift'),
          ),
        ],
      ),
    );
    final text = reason.text.trim();
    reason.dispose();
    if (ok != true || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await _service.forceClose(
        s.id,
        text.isEmpty && !phoneLost ? 'Closed by the owner' : text,
        phoneLost: phoneLost,
      );
      messenger.showSnackBar(SnackBar(content: Text('${s.cashierName}\'s shift is closed.')));
    } catch (e) {
      messenger.showSnackBar(SnackBar(
        content: Text(OwnerDataService.errorMessage(e, fallback: 'Could not close the shift. Try again.')),
      ));
    }
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final open = data?.shifts.where((s) => s.isOpen).toList() ?? const <ShiftRecord>[];
    final closed = data?.shifts.where((s) => !s.isOpen).toList() ?? const <ShiftRecord>[];
    final allBranches = BranchScope.instance.selectedId == null;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Shifts'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        actions: [
          BranchSwitcher(onChanged: _load),
          const SizedBox(width: 12),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: data == null
          ? (_error != null ? _Message(message: _error!, onRetry: _load) : const Center(child: CircularProgressIndicator()))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                children: [
                  _heading('On shift now'),
                  if (open.isEmpty)
                    _emptyCard('No one is on shift. A cashier starts a shift from the cashier app before selling.')
                  else
                    ...open.map((s) => _OpenShiftCard(shift: s, showBranch: allBranches, onForceClose: () => _forceClose(s))),
                  const SizedBox(height: 18),
                  Row(children: [
                    Expanded(child: _heading('Last 14 days')),
                    if (data.short < 0) _pill('Short ${peso(-data.short)}', OwnerTheme.error),
                    if (data.over > 0) ...[const SizedBox(width: 6), _pill('Over ${peso(data.over)}', OwnerTheme.warning)],
                  ]),
                  if (closed.isEmpty)
                    _emptyCard('Finished shifts and their cash counts show up here.')
                  else
                    ...closed.map((s) => _ClosedShiftTile(shift: s, showBranch: allBranches)),
                ],
              ),
            ),
    );
  }

  Widget _heading(String t) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(t, style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
      );

  Widget _pill(String t, Color c) => Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: c.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(99)),
        child: Text(t, style: GoogleFonts.inter(fontSize: 11, fontWeight: FontWeight.w700, color: c)),
      );

  Widget _emptyCard(String t) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Text(t, style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary, height: 1.4)),
      );
}

class _OpenShiftCard extends StatelessWidget {
  const _OpenShiftCard({required this.shift, required this.showBranch, required this.onForceClose});
  final ShiftRecord shift;
  final bool showBranch;
  final VoidCallback onForceClose;

  @override
  Widget build(BuildContext context) {
    final s = shift;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: OwnerTheme.success.withValues(alpha: 0.45)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(
            width: 10,
            height: 10,
            decoration: const BoxDecoration(color: OwnerTheme.success, shape: BoxShape.circle),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(s.cashierName,
                style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
          ),
          if (s.isManagerShift) ...[const _ManagerTag(), const SizedBox(width: 8)],
          Text(durationLabel(s.length), style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary)),
        ]),
        const SizedBox(height: 4),
        Text(
          [if (showBranch) s.branchName, 'Started ${whenLabel(s.startedAt)}', 'Opening cash ${peso(s.openingCash)}'].join(' · '),
          style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
        ),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(
            child: Text(
              s.totalsUpdatedAt == null
                  ? 'No sales reported yet. The cash count happens when ${s.cashierName.split(' ').first} ends the shift.'
                  : '${s.transactionCount} sales · ${peso(s.salesTotal)} so far (cash ${peso(s.cashSales)}, GCash ${peso(s.gcashSales)}). '
                      'The cash count happens when ${s.cashierName.split(' ').first} ends the shift.',
              style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted, height: 1.35),
            ),
          ),
          const SizedBox(width: 8),
          OutlinedButton(
            onPressed: onForceClose,
            style: OutlinedButton.styleFrom(
              foregroundColor: OwnerTheme.error,
              side: BorderSide(color: OwnerTheme.error.withValues(alpha: 0.5)),
              visualDensity: VisualDensity.compact,
            ),
            child: const Text('Close shift'),
          ),
        ]),
      ]),
    );
  }
}

class _ClosedShiftTile extends StatelessWidget {
  const _ClosedShiftTile({required this.shift, required this.showBranch});
  final ShiftRecord shift;
  final bool showBranch;

  @override
  Widget build(BuildContext context) {
    final s = shift;
    final diff = s.cashDifference ?? 0;
    final Color diffColor = s.forceClosed
        ? OwnerTheme.textMuted
        : diff.abs() < 0.005
            ? OwnerTheme.success
            : diff < 0
                ? OwnerTheme.error
                : OwnerTheme.warning;
    final diffLabel = s.forceClosed
        ? 'Not counted'
        : diff.abs() < 0.005
            ? 'Cash matched'
            : diff < 0
                ? 'Short ${peso(-diff)}'
                : 'Over ${peso(diff)}';

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          tilePadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
          childrenPadding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
          title: Row(children: [
            Flexible(
              child: Text(s.cashierName,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
            ),
            if (s.isManagerShift) ...[const SizedBox(width: 6), const _ManagerTag()],
          ]),
          subtitle: Text(
            [if (showBranch) s.branchName, whenLabel(s.startedAt), durationLabel(s.length)].join(' · '),
            style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textSecondary),
          ),
          trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
            Text(peso(s.salesTotal),
                style: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
            const SizedBox(height: 2),
            Text(diffLabel, style: GoogleFonts.inter(fontSize: 11.5, fontWeight: FontWeight.w600, color: diffColor)),
          ]),
          children: [
            _row('Sales', '${s.transactionCount} · ${peso(s.salesTotal)}'),
            _row('Cash sales', peso(s.cashSales)),
            if (s.gcashSales > 0) _row('GCash', peso(s.gcashSales)),
            if (s.creditSales > 0) _row('Utang given', peso(s.creditSales)),
            if (s.creditCollectedCash > 0) _row('Utang collected (cash)', peso(s.creditCollectedCash)),
            const Divider(height: 18),
            _row('Opening cash', peso(s.openingCash)),
            if (s.cashExpenses > 0) _row('Paid from drawer', '−${peso(s.cashExpenses)}'),
            if (s.expectedCash != null) _row('Expected in drawer', peso(s.expectedCash!), bold: true),
            if (s.countedCash != null) _row('Counted', peso(s.countedCash!), bold: true),
            if (!s.forceClosed) _row('Difference', diffLabel, color: diffColor, bold: true),
            if (s.forceClosed)
              _note('Closed by ${s.closedByName.isEmpty ? 'the owner' : s.closedByName}'
                  '${s.closeReason.isNotEmpty ? ': ${s.closeReason}' : ''}'),
            if (s.notes.isNotEmpty) _note('Cashier\'s note: ${s.notes}'),
            _note('Ended ${whenLabel(s.endedAt)}'),
          ],
        ),
      ),
    );
  }

  Widget _row(String label, String value, {Color? color, bool bold = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(children: [
          Expanded(child: Text(label, style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary))),
          Text(value,
              style: GoogleFonts.inter(
                  fontSize: 12.5,
                  fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
                  color: color ?? OwnerTheme.textPrimary)),
        ]),
      );

  Widget _note(String t) => Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Align(
          alignment: Alignment.centerLeft,
          child: Text(t, style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
        ),
      );
}

class _Message extends StatelessWidget {
  const _Message({required this.message, this.onRetry});
  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(message, textAlign: TextAlign.center, style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted)),
            if (onRetry != null) ...[
              const SizedBox(height: 12),
              ElevatedButton(onPressed: onRetry, child: const Text('Retry')),
            ],
          ]),
        ),
      );
}

/// Marks a manager's shift (a manager and a cashier can be on shift together).
class _ManagerTag extends StatelessWidget {
  const _ManagerTag();

  @override
  Widget build(BuildContext context) {
    const color = Color(0xFF4F46E5);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(20)),
      child: Text('Manager', style: GoogleFonts.inter(fontSize: 10.5, fontWeight: FontWeight.w700, color: color)),
    );
  }
}
