import '../receipt/printer_setup.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/money_format.dart';
import '../../core/staff_role.dart';
import '../../services/live/live_sync_service.dart';
import '../../data/models/transaction_model.dart';
import '../../routes/app_routes.dart';
import '../../services/receipt_service.dart';
import '../../services/transaction_service.dart';
import '../../theme/app_theme.dart';

/// The sales made on this device, one day at a time. Tap a sale for its receipt.
/// A cashier sees only their own sales; a manager or the owner sees everyone's.
class SalesHistoryScreen extends StatefulWidget {
  const SalesHistoryScreen({super.key, this.initialDay});

  final DateTime? initialDay;

  @override
  State<SalesHistoryScreen> createState() => _SalesHistoryScreenState();
}

class _SalesHistoryScreenState extends State<SalesHistoryScreen> {
  final _service = TransactionService();
  late DateTime _day = _dateOnly(widget.initialDay ?? DateTime.now());
  List<TransactionModel> _sales = const [];
  bool _loading = true;

  static DateTime _dateOnly(DateTime t) => DateTime(t.year, t.month, t.day);

  bool get _isToday => _day == _dateOnly(DateTime.now());

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    var sales = await _service.getTransactionsByDateRange(_day, _day.add(const Duration(days: 1)));
    if (!StaffRole.allows('reports')) {
      final me = (await LiveContext.load())?.userId;
      sales = sales.where((s) => s.cashierId != null && s.cashierId == me).toList();
    }
    if (!mounted) return;
    setState(() {
      _sales = sales;
      _loading = false;
    });
  }

  void _moveDay(int days) {
    final next = _dateOnly(_day.add(Duration(days: days)));
    if (next.isAfter(_dateOnly(DateTime.now()))) return;
    _day = next;
    _load();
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

  @override
  Widget build(BuildContext context) {
    final total = _sales.fold<double>(0, (sum, s) => sum + s.totalAmount);
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(title: Text(!StaffRole.allows('reports') ? 'My sales' : 'Sales'), actions: [
        IconButton(tooltip: 'Receipt printer', icon: const Icon(Icons.print_outlined),
            onPressed: () => setupPrinter(context)),
      ]),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            Row(
              children: [
                IconButton(
                  key: const Key('sales-previous-day'),
                  tooltip: 'Previous day',
                  onPressed: () => _moveDay(-1),
                  icon: const Icon(Icons.chevron_left_rounded),
                ),
                Expanded(
                  child: TextButton.icon(
                    onPressed: _pickDay,
                    icon: const Icon(Icons.calendar_today_rounded, size: 18),
                    label: Text(_isToday ? 'Today, ${formatDay(_day)}' : formatDay(_day)),
                  ),
                ),
                IconButton(
                  key: const Key('sales-next-day'),
                  tooltip: 'Next day',
                  onPressed: _isToday ? null : () => _moveDay(1),
                  icon: const Icon(Icons.chevron_right_rounded),
                ),
              ],
            ),
            if (!_loading && _sales.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 4, 4, 8),
                child: Text(
                  '${_sales.length} sale${_sales.length == 1 ? '' : 's'} · ${formatPeso(total)}',
                  style: GoogleFonts.inter(fontSize: 13, color: AppTheme.textSecondaryLight),
                ),
              ),
            if (_loading)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
            else if (_sales.isEmpty)
              Padding(
                padding: const EdgeInsets.all(32),
                child: Text(
                  !StaffRole.allows('reports')
                      ? 'You have no sales on this device for this day.'
                      : 'No sales on this device for this day.',
                  textAlign: TextAlign.center,
                  style: GoogleFonts.inter(color: AppTheme.textSecondaryLight),
                ),
              )
            else
              ..._sales.map((sale) => _SaleTile(
                    sale: sale,
                    onTap: () => Navigator.pushNamed(context, AppRoutes.receipt,
                        arguments: {'transactionId': sale.id}),
                  )),
          ],
        ),
      ),
    );
  }
}

class _SaleTile extends StatelessWidget {
  const _SaleTile({required this.sale, required this.onTap});

  final TransactionModel sale;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final method = paymentMethodLabel(sale.paymentMethod);
    final who = sale.customerName != null && sale.customerName!.trim().isNotEmpty ? ' · ${sale.customerName}' : '';
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        onTap: onTap,
        leading: const CircleAvatar(child: Icon(Icons.receipt_long_rounded)),
        title: Text(formatPeso(sale.totalAmount), style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
        subtitle: Text('${formatTime(sale.transactionDate)} · $method$who\n${sale.transactionNumber}',
            style: GoogleFonts.inter(fontSize: 12, color: AppTheme.textSecondaryLight)),
        isThreeLine: true,
        trailing: const Icon(Icons.chevron_right_rounded),
      ),
    );
  }
}
