import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/api_client.dart';
import '../../core/money_format.dart';
import '../../core/staff_role.dart';
import '../../services/live/live_sync_service.dart';
import '../../theme/app_theme.dart';

double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}') ?? 0;
double? _numOrNull(Object? v) => v == null ? null : _num(v);
DateTime? _date(Object? v) => v == null ? null : DateTime.tryParse('$v')?.toLocal();

/// One shift in the branch, as the server lists it for a manager or the owner.
class BranchShift {
  const BranchShift({
    required this.id,
    required this.userId,
    required this.name,
    required this.isManagerShift,
    required this.open,
    required this.startedAt,
    this.endedAt,
    required this.openingCash,
    required this.transactionCount,
    required this.salesTotal,
    required this.cashSales,
    required this.gcashSales,
    required this.creditSales,
    required this.creditCollectedCash,
    required this.cashExpenses,
    this.expectedCash,
    this.countedCash,
    this.cashDifference,
    this.totalsUpdatedAt,
    this.notes,
    this.closeReason,
    this.closedByName,
  });

  final String id;
  final String? userId;
  final String name;
  final bool isManagerShift;
  final bool open;
  final DateTime startedAt;
  final DateTime? endedAt;
  final double openingCash;
  final int transactionCount;
  final double salesTotal;
  final double cashSales;
  final double gcashSales;
  final double creditSales;
  final double creditCollectedCash;
  final double cashExpenses;
  final double? expectedCash;
  final double? countedCash;
  final double? cashDifference;

  /// When the phone on shift last sent its running totals (open shifts).
  final DateTime? totalsUpdatedAt;
  final String? notes;
  final String? closeReason;
  final String? closedByName;

  /// Closed without a cash count (the owner or a manager closed it).
  bool get forceClosed => !open && countedCash == null;

  /// What the drawer should hold now: opening cash plus cash in, less payouts.
  double get drawerNow => expectedCash ?? (openingCash + cashSales + creditCollectedCash - cashExpenses);

  factory BranchShift.fromJson(Map<String, dynamic> j) => BranchShift(
        id: '${j['id']}',
        userId: j['user_id']?.toString(),
        name: '${j['cashier_name'] ?? 'Cashier'}',
        isManagerShift: j['shift_kind'] == 'manager',
        open: j['status'] == 'open',
        startedAt: _date(j['started_at']) ?? DateTime.now(),
        endedAt: _date(j['ended_at']),
        openingCash: _num(j['opening_cash']),
        transactionCount: (j['transaction_count'] as num?)?.toInt() ?? 0,
        salesTotal: _num(j['sales_total']),
        cashSales: _num(j['cash_sales']),
        gcashSales: _num(j['gcash_sales']),
        creditSales: _num(j['credit_sales']),
        creditCollectedCash: _num(j['credit_collected_cash']),
        cashExpenses: _num(j['cash_expenses']),
        expectedCash: _numOrNull(j['expected_cash']),
        countedCash: _numOrNull(j['counted_cash']),
        cashDifference: _numOrNull(j['cash_difference']),
        totalsUpdatedAt: _date(j['totals_updated_at']),
        notes: j['notes']?.toString(),
        closeReason: j['close_reason']?.toString(),
        closedByName: j['closed_by_name']?.toString(),
      );

  /// Whether [role] (signed in as [myUserId]) may end this shift from here.
  /// A manager ends a cashier's open shift; only the owner ends another
  /// manager's. Your own shift ends from My shift.
  bool canBeEndedBy(String role, String? myUserId) {
    if (!open || userId == myUserId) return false;
    if (role == StaffRole.owner) return true;
    if (role == StaffRole.manager) return !isManagerShift;
    return false;
  }
}

/// Every shift in the branch for a day: who was on, their sales, and their
/// cash count. For managers and the owner. A manager can end a cashier's
/// open shift here by counting that cashier's drawer.
class BranchShiftsScreen extends StatefulWidget {
  const BranchShiftsScreen({super.key});

  @override
  State<BranchShiftsScreen> createState() => _BranchShiftsScreenState();
}

class _BranchShiftsScreenState extends State<BranchShiftsScreen> {
  DateTime _day = _dateOnly(DateTime.now());
  List<BranchShift> _shifts = const [];
  Map<String, dynamic> _totals = const {};
  bool _loading = true;
  String? _error;
  String? _myUserId;

  static DateTime _dateOnly(DateTime t) => DateTime(t.year, t.month, t.day);
  static String _iso(DateTime d) =>
      '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  bool get _isToday => _day == _dateOnly(DateTime.now());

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
      final context = await LiveContext.load();
      _myUserId = context?.userId;
      final response = await apiClient.get('/live/shifts', queryParameters: {
        'startDate': _iso(_day),
        'endDate': _iso(_day),
        if (StaffRole.isOwner && context?.branchId != null) 'branchId': context!.branchId,
      });
      final data = Map<String, dynamic>.from(response.data as Map);
      final shifts = (data['shifts'] as List? ?? const [])
          .map((s) => BranchShift.fromJson(Map<String, dynamic>.from(s as Map)))
          .toList();
      if (!mounted) return;
      setState(() {
        _shifts = shifts;
        _totals = Map<String, dynamic>.from(data['totals'] as Map? ?? const {});
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = _message(e);
      });
    }
  }

  String _message(Object e) {
    if (e is DioException) {
      final data = e.response?.data;
      if (data is Map && data['error'] != null) return '${data['error']}';
      return 'No connection. Branch shifts need internet.';
    }
    return '$e';
  }

  Future<void> _pickDay() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _day,
      firstDate: DateTime(2020),
      lastDate: DateTime.now(),
    );
    if (picked == null) return;
    _day = _dateOnly(picked);
    _load();
  }

  Future<void> _end(BranchShift shift) async {
    final ended = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => _EndForDialog(shift: shift),
    );
    if (ended == null || !mounted) return;
    final diff = _num(ended['cash_difference']);
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(diff == 0
          ? '${shift.name}\'s shift ended. The cash matches.'
          : '${shift.name}\'s shift ended. The drawer is ${diff < 0 ? 'short' : 'over'} by ${formatPeso(diff.abs())}.'),
    ));
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final open = _shifts.where((s) => s.open).toList();
    final ended = _shifts.where((s) => !s.open).toList();
    final sales = _shifts.fold<double>(0, (sum, s) => sum + s.salesTotal);
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(
        title: const Text('Branch shifts'),
        actions: [
          IconButton(tooltip: 'Refresh', onPressed: _load, icon: const Icon(Icons.refresh_rounded)),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
          children: [
            Row(children: [
              IconButton(
                tooltip: 'Previous day',
                onPressed: () {
                  _day = _dateOnly(_day.subtract(const Duration(days: 1)));
                  _load();
                },
                icon: const Icon(Icons.chevron_left_rounded),
              ),
              Expanded(
                child: TextButton.icon(
                  key: const Key('branch-shifts-day'),
                  onPressed: _pickDay,
                  icon: const Icon(Icons.calendar_today_rounded, size: 18),
                  label: Text(_isToday ? 'Today, ${formatDay(_day)}' : formatDay(_day)),
                ),
              ),
              IconButton(
                tooltip: 'Next day',
                onPressed: _isToday
                    ? null
                    : () {
                        _day = _dateOnly(_day.add(const Duration(days: 1)));
                        _load();
                      },
                icon: const Icon(Icons.chevron_right_rounded),
              ),
            ]),
            if (_loading)
              const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()))
            else if (_error != null)
              Padding(
                padding: const EdgeInsets.all(24),
                child: Text(_error!, textAlign: TextAlign.center, style: GoogleFonts.inter(color: AppTheme.errorLight)),
              )
            else ...[
              _Summary(
                shifts: _shifts.length,
                open: open.length,
                sales: sales,
                short: _num(_totals['short']),
                over: _num(_totals['over']),
              ),
              const SizedBox(height: 14),
              if (_shifts.isEmpty)
                Padding(
                  padding: const EdgeInsets.all(28),
                  child: Text('No shifts in this branch on this day.',
                      textAlign: TextAlign.center, style: GoogleFonts.inter(color: AppTheme.textSecondaryLight)),
                ),
              if (open.isNotEmpty) _heading('On shift now'),
              ...open.map((s) => _ShiftCard(
                    shift: s,
                    isMe: s.userId == _myUserId,
                    onEnd: s.canBeEndedBy(StaffRole.role, _myUserId) ? () => _end(s) : null,
                  )),
              if (ended.isNotEmpty) _heading('Ended'),
              ...ended.map((s) => _ShiftCard(shift: s, isMe: s.userId == _myUserId)),
            ],
          ],
        ),
      ),
    );
  }

  Widget _heading(String text) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 10, 4, 8),
        child: Text(text, style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w700, color: AppTheme.textSecondaryLight)),
      );
}

class _Summary extends StatelessWidget {
  const _Summary({required this.shifts, required this.open, required this.sales, required this.short, required this.over});
  final int shifts;
  final int open;
  final double sales;
  final double short;
  final double over;

  @override
  Widget build(BuildContext context) {
    Widget cell(String label, String value, {Color? color}) => Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(value, style: GoogleFonts.inter(fontSize: 17, fontWeight: FontWeight.w800, color: color ?? Colors.white)),
            Text(label, style: GoogleFonts.inter(fontSize: 12, color: Colors.white70)),
          ]),
        );
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: AppTheme.primaryLight, borderRadius: BorderRadius.circular(16)),
      child: Row(children: [
        cell('Sales', formatPeso(sales)),
        cell('Shifts', '$shifts${open > 0 ? ' · $open open' : ''}'),
        cell('Short / over', short == 0 && over == 0 ? 'None' : '${formatPeso(short)} / ${formatPeso(over)}',
            color: short < 0 ? const Color(0xFFFECACA) : null),
      ]),
    );
  }
}

class _ShiftCard extends StatelessWidget {
  const _ShiftCard({required this.shift, required this.isMe, this.onEnd});
  final BranchShift shift;
  final bool isMe;
  final VoidCallback? onEnd;

  @override
  Widget build(BuildContext context) {
    final s = shift;
    final diff = s.cashDifference;
    Widget row(String label, String value, {Color? color, bool bold = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 2.5),
          child: Row(children: [
            Expanded(child: Text(label, style: GoogleFonts.inter(fontSize: 13, color: AppTheme.textSecondaryLight))),
            Text(value,
                style: GoogleFonts.inter(fontSize: 13, fontWeight: bold ? FontWeight.w800 : FontWeight.w600, color: color)),
          ]),
        );
    final when = s.open
        ? 'On shift since ${formatTime(s.startedAt)}'
        : '${formatTime(s.startedAt)} to ${s.endedAt == null ? '?' : formatTime(s.endedAt!)}';
    return Container(
      key: Key('branch-shift-${s.id}'),
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: s.open ? AppTheme.successLight : AppTheme.dividerLight, width: s.open ? 1.5 : 1),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Text('${s.name}${isMe ? ' (you)' : ''}',
                style: GoogleFonts.inter(fontSize: 15.5, fontWeight: FontWeight.w800)),
          ),
          _Chip(s.isManagerShift ? 'Manager' : 'Cashier', manager: s.isManagerShift),
        ]),
        const SizedBox(height: 2),
        Text(when, style: GoogleFonts.inter(fontSize: 12.5, color: AppTheme.textSecondaryLight)),
        const SizedBox(height: 10),
        row('Sales', '${s.transactionCount} · ${formatPeso(s.salesTotal)}', bold: true),
        row('Cash', formatPeso(s.cashSales)),
        row('GCash', formatPeso(s.gcashSales)),
        if (s.creditSales > 0) row('Sold on utang', formatPeso(s.creditSales)),
        if (s.creditCollectedCash > 0) row('Utang paid in cash', formatPeso(s.creditCollectedCash)),
        if (s.cashExpenses > 0) row('Paid from drawer', '− ${formatPeso(s.cashExpenses)}'),
        const Divider(height: 16),
        if (s.open) ...[
          row('Drawer should hold', formatPeso(s.drawerNow), bold: true),
          Text(
            s.totalsUpdatedAt == null
                ? 'No sales reported from their phone yet.'
                : 'As of ${formatTime(s.totalsUpdatedAt!)}, from their phone.',
            style: GoogleFonts.inter(fontSize: 11.5, color: AppTheme.textSecondaryLight),
          ),
        ] else if (s.forceClosed)
          Text('Closed without a cash count${s.closeReason == null ? '' : ': ${s.closeReason}'}',
              style: GoogleFonts.inter(fontSize: 12.5, color: AppTheme.warningLight))
        else ...[
          row('Drawer should hold', formatPeso(s.expectedCash ?? 0)),
          row('Counted', formatPeso(s.countedCash ?? 0)),
          row(
            'Difference',
            diff == null || diff == 0 ? 'Matches' : '${diff < 0 ? 'Short' : 'Over'} ${formatPeso(diff.abs())}',
            color: diff == null || diff == 0 ? AppTheme.successLight : (diff < 0 ? AppTheme.errorLight : AppTheme.warningLight),
            bold: true,
          ),
        ],
        if (onEnd != null) ...[
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              key: Key('end-shift-${s.id}'),
              onPressed: onEnd,
              icon: const Icon(Icons.logout_rounded),
              label: Text('End ${s.name}\'s shift'),
            ),
          ),
        ],
      ]),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip(this.text, {required this.manager});
  final String text;
  final bool manager;

  @override
  Widget build(BuildContext context) {
    final color = manager ? const Color(0xFF4F46E5) : const Color(0xFF0F766E);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(20)),
      child: Text(text, style: GoogleFonts.inter(fontSize: 11.5, fontWeight: FontWeight.w700, color: color)),
    );
  }
}

/// Count the person's drawer and end their shift for them.
class _EndForDialog extends StatefulWidget {
  const _EndForDialog({required this.shift});
  final BranchShift shift;

  @override
  State<_EndForDialog> createState() => _EndForDialogState();
}

class _EndForDialogState extends State<_EndForDialog> {
  final _counted = TextEditingController();
  final _notes = TextEditingController();
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _counted.dispose();
    _notes.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final counted = double.tryParse(_counted.text.replaceAll(',', '').trim());
    if (counted == null || counted < 0) {
      setState(() => _error = 'Count the cash in the drawer and enter the amount.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final response = await apiClient.post('/live/shifts/${widget.shift.id}/end', data: {
        'countedCash': counted,
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
      });
      if (!mounted) return;
      Navigator.of(context).pop(Map<String, dynamic>.from((response.data as Map)['shift'] as Map));
    } catch (e) {
      if (!mounted) return;
      final data = e is DioException ? e.response?.data : null;
      setState(() {
        _saving = false;
        _error = data is Map && data['error'] != null ? '${data['error']}' : 'Could not end the shift. Check the connection.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.shift;
    return AlertDialog(
      title: Text('End ${s.name}\'s shift'),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
          'Their drawer should hold ${formatPeso(s.drawerNow)}'
          '${s.totalsUpdatedAt == null ? '' : ', going by their phone at ${formatTime(s.totalsUpdatedAt!)}'}. '
          'Count it and enter what is there.',
          style: GoogleFonts.inter(fontSize: 13.5, height: 1.4),
        ),
        const SizedBox(height: 12),
        TextField(
          key: const Key('end-for-counted'),
          controller: _counted,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: const InputDecoration(labelText: 'Cash counted', prefixText: '₱ '),
        ),
        const SizedBox(height: 8),
        TextField(
          controller: _notes,
          decoration: const InputDecoration(labelText: 'Note (optional)', hintText: 'Why you ended it'),
        ),
        if (_error != null) ...[
          const SizedBox(height: 10),
          Text(_error!, style: GoogleFonts.inter(color: AppTheme.errorLight, fontSize: 13)),
        ],
      ]),
      actions: [
        TextButton(onPressed: _saving ? null : () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: Text(_saving ? 'Ending...' : 'End shift'),
        ),
      ],
    );
  }
}
