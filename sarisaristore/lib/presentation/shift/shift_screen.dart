import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import 'package:share_plus/share_plus.dart';

import '../../core/money_format.dart';
import '../../core/staff_role.dart';
import '../../routes/app_routes.dart';
import '../../services/live/live_sync_service.dart';
import '../expenses_screen/widgets/add_expense_dialog.dart';
import '../../services/shift_service.dart';
import '../../theme/app_theme.dart';

String peso(num v) => formatPeso(v);
String _time(DateTime t) => formatTime(t);
String _since(DateTime t) {
  final now = DateTime.now();
  final sameDay = now.year == t.year && now.month == t.month && now.day == t.day;
  return sameDay ? 'since ${_time(t)}' : 'since ${formatDayTime(t)}';
}

/// The shift summary report: what this person sold on their shift and what
/// their drawer should hold. The one report a cashier can share.
String shiftSummaryText(ShiftInfo shift, ShiftTotals t, {DateTime? now}) {
  final at = now ?? DateTime.now();
  return [
    'SHIFT SUMMARY',
    '${shift.cashierName} (${shift.isManagerShift ? 'manager' : 'cashier'})',
    'Started: ${formatDayTime(shift.startedAt)}',
    'As of: ${formatDayTime(at)}',
    '',
    'Sales: ${t.transactionCount} · ${peso(t.salesTotal)}',
    'Cash sales: ${peso(t.cashSales)}',
    'GCash sales: ${peso(t.gcashSales)}',
    'Sold on utang: ${peso(t.creditSales)}',
    'Utang paid in cash: ${peso(t.creditCollectedCash)}',
    if (t.creditCollectedGcash > 0) 'Utang paid by GCash: ${peso(t.creditCollectedGcash)}',
    '',
    'Starting cash: ${peso(t.openingCash)}',
    'Paid out from drawer: ${peso(t.cashExpenses)}',
    'Cash that should be in the drawer: ${peso(t.expectedCash)}',
  ].join('\n');
}

String _error(Object e) {
  if (e is DioException) {
    final data = e.response?.data;
    if (data is Map && data['error'] != null) return '${data['error']}';
    return 'No connection. Starting and ending a shift needs internet.';
  }
  return '$e'.replaceFirst('Exception: ', '');
}

/// Opens the shift screen. Returns true when the user is on shift afterwards.
Future<bool> ensureOnShift(BuildContext context) async {
  if (ShiftService.instance.onShift) return true;
  final ok = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const ShiftScreen()));
  return ok == true && ShiftService.instance.onShift;
}

/// Start, resume or end the cashier's shift. Only one cashier per branch can
/// be on shift; the next one takes over after the previous shift ends.
class ShiftScreen extends StatefulWidget {
  const ShiftScreen({super.key});

  @override
  State<ShiftScreen> createState() => _ShiftScreenState();
}

class _ShiftScreenState extends State<ShiftScreen> {
  final _opening = TextEditingController();
  bool _checking = true;
  bool _starting = false;
  ShiftInfo? _taken;
  String? _error_;
  int _products = 0;

  @override
  void initState() {
    super.initState();
    _check();
  }

  @override
  void dispose() {
    _opening.dispose();
    super.dispose();
  }

  Future<void> _check() async {
    setState(() {
      _checking = true;
      _error_ = null;
    });
    await ShiftService.instance.loadLocal();
    final synced = await LiveSyncService.instance.syncNow();
    final context = await LiveContext.load();
    ShiftInfo? branch;
    try {
      branch = await ShiftService.instance.branchShift();
    } catch (e) {
      _error_ = _error(e);
    }
    final db = await LiveSyncService.instance.productCount();
    if (!mounted) return;
    setState(() {
      _checking = false;
      _products = db;
      _taken = branch != null && branch.userId != context?.userId ? branch : null;
      if (!synced && _error_ == null) _error_ = LiveSyncService.instance.lastError;
    });
  }

  Future<void> _start() async {
    final opening = double.tryParse(_opening.text.replaceAll(',', '').trim()) ?? 0;
    setState(() {
      _starting = true;
      _error_ = null;
    });
    try {
      await ShiftService.instance.start(opening);
      if (!mounted) return;
      Navigator.of(context).pop(true);
    } on ShiftTakenException catch (e) {
      setState(() => _taken = e.shift);
    } catch (e) {
      setState(() => _error_ = _error(e));
    } finally {
      if (mounted) setState(() => _starting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final mine = ShiftService.instance.current;
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(title: Text(mine != null ? 'My shift' : 'Start your shift')),
      body: _checking
          ? const _Busy('Getting the latest stock...')
          : mine != null
              ? _OnShift(shift: mine)
              : _taken != null
                  ? _Taken(shift: _taken!, onRefresh: _check)
                  : ListView(
                      padding: const EdgeInsets.all(20),
                      children: [
                        _StockReady(products: _products, synced: LiveSyncService.instance.lastSyncAt),
                        const SizedBox(height: 20),
                        Text('Cash in the drawer now',
                            style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 15)),
                        const SizedBox(height: 4),
                        Text('Count the coins and bills you are starting with (your change fund).',
                            style: GoogleFonts.inter(color: AppTheme.textSecondaryLight, fontSize: 13)),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _opening,
                          autofocus: true,
                          keyboardType: const TextInputType.numberWithOptions(decimal: true),
                          style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w700),
                          decoration: const InputDecoration(prefixText: '₱ ', hintText: '0.00'),
                        ),
                        if (_error_ != null) ...[
                          const SizedBox(height: 12),
                          Text(_error_!, style: GoogleFonts.inter(color: AppTheme.errorLight)),
                        ],
                        const SizedBox(height: 24),
                        SizedBox(
                          height: 44,
                          child: ElevatedButton.icon(
                            onPressed: _starting ? null : _start,
                            icon: const Icon(Icons.play_arrow_rounded),
                            label: Text(_starting ? 'Starting...' : 'Start shift'),
                          ),
                        ),
                      ],
                    ),
    );
  }
}

class _Busy extends StatelessWidget {
  const _Busy(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const CircularProgressIndicator(),
          const SizedBox(height: 14),
          Text(text, style: GoogleFonts.inter(color: AppTheme.textSecondaryLight)),
        ]),
      );
}

class _StockReady extends StatelessWidget {
  const _StockReady({required this.products, required this.synced});
  final int products;
  final DateTime? synced;

  @override
  Widget build(BuildContext context) {
    final fresh = synced != null && DateTime.now().difference(synced!).inMinutes < 2;
    final color = fresh ? AppTheme.successLight : AppTheme.warningLight;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Row(children: [
        Icon(fresh ? Icons.cloud_done_rounded : Icons.cloud_off_rounded, color: color),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            fresh
                ? 'Stock is up to date: $products products, as the last cashier left them.'
                : 'Could not reach the server. Stock shown may be old.',
            style: GoogleFonts.inter(fontSize: 13),
          ),
        ),
      ]),
    );
  }
}

class _Taken extends StatelessWidget {
  const _Taken({required this.shift, required this.onRefresh});
  final ShiftInfo shift;
  final VoidCallback onRefresh;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            CircleAvatar(
              radius: 34,
              backgroundColor: AppTheme.warningLight.withValues(alpha: 0.15),
              child: const Icon(Icons.person_pin_circle_rounded, size: 36, color: AppTheme.warningLight),
            ),
            const SizedBox(height: 16),
            Text('${shift.cashierName} is on shift',
                textAlign: TextAlign.center, style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            Text(_since(shift.startedAt), style: GoogleFonts.inter(color: AppTheme.textSecondaryLight)),
            const SizedBox(height: 16),
            Text(
              shift.isManagerShift
                  ? 'One manager at a time, alongside one cashier, and only one of you takes sales at a time. Ask ${shift.cashierName} to end their shift '
                      'so you can take over, or ask the owner to close it.'
                  : 'One cashier at a time, alongside one manager, and only one of you takes sales at a time. Ask ${shift.cashierName} to end their shift '
                      'so you can take over, or ask a manager or the owner to close it.',
              textAlign: TextAlign.center,
              style: GoogleFonts.inter(height: 1.45),
            ),
            const SizedBox(height: 24),
            OutlinedButton.icon(onPressed: onRefresh, icon: const Icon(Icons.refresh_rounded), label: const Text('Check again')),
            if (StaffRole.canManage) ...[
              const SizedBox(height: 8),
              TextButton.icon(
                key: const Key('taken-branch-shifts'),
                onPressed: () => Navigator.pushNamed(context, AppRoutes.branchShifts),
                icon: const Icon(Icons.groups_outlined),
                label: const Text('See branch shifts'),
              ),
            ],
          ],
        ),
      );
}

class _OnShift extends StatefulWidget {
  const _OnShift({required this.shift});
  final ShiftInfo shift;

  @override
  State<_OnShift> createState() => _OnShiftState();
}

class _OnShiftState extends State<_OnShift> {
  ShiftTotals? _totals;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  void _refresh() {
    ShiftService.instance.totals().then((t) {
      if (mounted) setState(() => _totals = t);
    });
  }

  /// Frees checkout on this phone so it can be taken on another phone. Every
  /// waiting sale is sent first; this phone stops selling until it takes
  /// checkout again.
  Future<void> _handOver(BuildContext context, ShiftService service) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Hand over checkout?'),
        content: const Text(
          'This phone sends all its sales, then stops selling. Your shift stays open, and checkout can be '
          'taken on another phone with Take checkout. You need internet for this.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            key: const Key('hand-over-confirm'),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Hand over'),
          ),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await service.handOverCheckout();
      messenger.showSnackBar(const SnackBar(
        content: Text('Checkout is free. Take checkout on the other phone to keep selling.'),
      ));
    } catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(_error(e))));
    }
  }

  /// Money taken from this drawer to pay for something (ice, delivery).
  Future<void> _payOut() async {
    final saved = await showDialog(context: context, builder: (_) => const AddExpenseDialog());
    if (saved != null) _refresh();
  }

  Future<void> _share() async {
    final t = _totals;
    if (t == null) return;
    await Share.share(shiftSummaryText(widget.shift, t), subject: 'Shift summary');
  }

  @override
  Widget build(BuildContext context) {
    final t = _totals;
    return ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: AppTheme.primaryLight, borderRadius: BorderRadius.circular(16)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(widget.shift.cashierName,
                style: GoogleFonts.inter(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800)),
            Text('On shift ${_since(widget.shift.startedAt)}',
                style: GoogleFonts.inter(color: Colors.white70, fontSize: 13)),
            const SizedBox(height: 14),
            Text(t == null ? '...' : peso(t.salesTotal),
                style: GoogleFonts.inter(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800)),
            Text(t == null ? '' : '${t.transactionCount} sales this shift',
                style: GoogleFonts.inter(color: Colors.white70, fontSize: 13)),
          ]),
        ),
        const SizedBox(height: 16),
        ListenableBuilder(
          listenable: ShiftService.instance,
          builder: (context, _) {
            final service = ShiftService.instance;
            return Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(service.canSell ? 'Checkout active' : 'Checkout on hold',
                      style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  Text(service.checkoutStatus),
                  if (service.canSell) ...[
                    const SizedBox(height: 4),
                    TextButton.icon(
                      key: const Key('hand-over-checkout'),
                      icon: const Icon(Icons.swap_horiz_rounded),
                      label: const Text('Hand over checkout'),
                      onPressed: () => _handOver(context, service),
                    ),
                  ] else
                    TextButton.icon(
                      icon: const Icon(Icons.point_of_sale),
                      label: const Text('Take checkout'),
                      onPressed: () async {
                        try {
                          await service.takeCheckout();
                        } catch (e) {
                          if (context.mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(_error(e))));
                          }
                        }
                      },
                    ),
                ]),
              ),
            );
          },
        ),
        const SizedBox(height: 12),
        if (t != null) _TotalsCard(totals: t),
        const SizedBox(height: 12),
        Row(children: [
          // Recording expenses is for a manager or the owner.
          if (StaffRole.canManage) ...[
            Expanded(
              child: OutlinedButton.icon(
                key: const Key('shift-pay-out'),
                onPressed: _payOut,
                icon: const Icon(Icons.payments_outlined),
                label: const Text('Paid from drawer'),
              ),
            ),
            const SizedBox(width: 10),
          ],
          Expanded(
            child: OutlinedButton.icon(
              key: const Key('shift-share-summary'),
              onPressed: t == null ? null : _share,
              icon: const Icon(Icons.ios_share_rounded),
              label: const Text('Shift summary'),
            ),
          ),
        ]),
        const SizedBox(height: 20),
        SizedBox(
          height: 44,
          child: ElevatedButton.icon(
            style: ElevatedButton.styleFrom(backgroundColor: AppTheme.errorLight),
            onPressed: () async {
              final ended = await Navigator.of(context)
                  .push<bool>(MaterialPageRoute(builder: (_) => const EndShiftScreen()));
              if (ended == true && context.mounted) Navigator.of(context).pop(false);
            },
            icon: const Icon(Icons.logout_rounded),
            label: const Text('End shift and count cash'),
          ),
        ),
      ],
    );
  }
}

class _TotalsCard extends StatelessWidget {
  const _TotalsCard({required this.totals});
  final ShiftTotals totals;

  @override
  Widget build(BuildContext context) {
    final t = totals;
    Widget row(String label, double value, {bool bold = false, bool minus = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(children: [
            Expanded(
              child: Text(label,
                  style: GoogleFonts.inter(fontSize: 13.5, fontWeight: bold ? FontWeight.w800 : FontWeight.w500)),
            ),
            Text('${minus ? '− ' : ''}${peso(value)}',
                style: GoogleFonts.inter(fontSize: 13.5, fontWeight: bold ? FontWeight.w800 : FontWeight.w600)),
          ]),
        );
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppTheme.dividerLight),
      ),
      child: Column(children: [
        row('Starting cash', t.openingCash),
        row('Cash sales', t.cashSales),
        row('Utang paid in cash', t.creditCollectedCash),
        row('Expenses paid from drawer', t.cashExpenses, minus: true),
        const Divider(),
        row('Cash that should be in the drawer', t.expectedCash, bold: true),
        const SizedBox(height: 8),
        row('GCash sales', t.gcashSales),
        if (t.creditCollectedGcash > 0) row('Utang paid by GCash', t.creditCollectedGcash),
        row('Sold on utang', t.creditSales),
      ]),
    );
  }
}

/// Count the drawer, compare with what it should hold, and hand over.
class EndShiftScreen extends StatefulWidget {
  const EndShiftScreen({super.key});

  @override
  State<EndShiftScreen> createState() => _EndShiftScreenState();
}

class _EndShiftScreenState extends State<EndShiftScreen> {
  final _counted = TextEditingController();
  final _notes = TextEditingController();
  ShiftTotals? _totals;
  bool _saving = false;
  String? _error_;

  @override
  void initState() {
    super.initState();
    _counted.addListener(() => setState(() {}));
    ShiftService.instance.totals().then((t) {
      if (mounted) setState(() => _totals = t);
    });
  }

  @override
  void dispose() {
    _counted.dispose();
    _notes.dispose();
    super.dispose();
  }

  double? get _countedValue => double.tryParse(_counted.text.replaceAll(',', '').trim());

  Future<void> _end() async {
    final counted = _countedValue;
    if (counted == null) {
      setState(() => _error_ = 'Count the cash in the drawer and enter the amount.');
      return;
    }
    setState(() {
      _saving = true;
      _error_ = null;
    });
    try {
      final shift = await ShiftService.instance.end(countedCash: counted, notes: _notes.text);
      if (!mounted) return;
      final diff = (shift['cash_difference'] as num?)?.toDouble() ?? 0;
      await showDialog<void>(
        context: context,
        builder: (_) => AlertDialog(
          title: const Text('Shift ended'),
          content: Text(diff.abs() < 0.005
              ? 'The cash matches. The next cashier can start their shift now.'
              : 'The drawer is ${diff < 0 ? 'short' : 'over'} by ${peso(diff.abs())}. '
                  'The owner will see this. The next cashier can start their shift now.'),
          actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
        ),
      );
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      setState(() => _error_ = _error(e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = _totals;
    final counted = _countedValue;
    final diff = t == null || counted == null ? null : counted - t.expectedCash;
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(title: const Text('End shift')),
      body: t == null
          ? const _Busy('Adding up your shift...')
          : ListView(
              padding: const EdgeInsets.all(20),
              children: [
                _TotalsCard(totals: t),
                const SizedBox(height: 20),
                Text('Cash you counted in the drawer',
                    style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 15)),
                const SizedBox(height: 8),
                TextField(
                  controller: _counted,
                  autofocus: true,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w700),
                  decoration: const InputDecoration(prefixText: '₱ ', hintText: '0.00'),
                ),
                if (diff != null) ...[
                  const SizedBox(height: 10),
                  _Difference(diff: diff),
                ],
                const SizedBox(height: 14),
                TextField(
                  controller: _notes,
                  maxLines: 2,
                  decoration: const InputDecoration(
                    labelText: 'Notes for the owner (optional)',
                    hintText: 'e.g. ₱50 used for ice, no receipt',
                  ),
                ),
                if (_error_ != null) ...[
                  const SizedBox(height: 12),
                  Text(_error_!, style: GoogleFonts.inter(color: AppTheme.errorLight)),
                ],
                const SizedBox(height: 20),
                SizedBox(
                  height: 44,
                  child: ElevatedButton(
                    onPressed: _saving ? null : _end,
                    child: Text(_saving ? 'Ending shift...' : 'End shift'),
                  ),
                ),
              ],
            ),
    );
  }
}

class _Difference extends StatelessWidget {
  const _Difference({required this.diff});
  final double diff;

  @override
  Widget build(BuildContext context) {
    final even = diff.abs() < 0.005;
    final color = even ? AppTheme.successLight : (diff < 0 ? AppTheme.errorLight : AppTheme.warningLight);
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(10)),
      child: Row(children: [
        Icon(even ? Icons.check_circle_rounded : Icons.error_outline_rounded, color: color),
        const SizedBox(width: 10),
        Text(
          even ? 'Cash matches' : '${diff < 0 ? 'Short' : 'Over'} by ${peso(diff.abs())}',
          style: GoogleFonts.inter(fontWeight: FontWeight.w800, color: color),
        ),
      ]),
    );
  }
}
