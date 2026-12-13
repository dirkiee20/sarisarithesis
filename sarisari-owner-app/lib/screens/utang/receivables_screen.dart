import 'dart:async';

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/branch_scope.dart';
import '../../core/live_service.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/branch_switcher.dart';
import '../../widgets/product_photo.dart';

/// Who owes the store, across branches or for one branch. Cashiers record
/// utang and payments at the counter; this list refreshes on its own.
class ReceivablesScreen extends StatefulWidget {
  const ReceivablesScreen({super.key});

  @override
  State<ReceivablesScreen> createState() => _ReceivablesScreenState();
}

enum _Filter { owing, overdue, overLimit, all }

class _ReceivablesScreenState extends State<ReceivablesScreen> {
  final _service = const LiveService();
  Receivables? _data;
  String? _error;
  bool _loading = true;
  String _search = '';
  _Filter _filter = _Filter.owing;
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
    if (!quiet) setState(() => _loading = true);
    try {
      final data = await _service.receivables();
      if (!mounted) return;
      setState(() {
        _data = data;
        _error = null;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        if (!quiet || _data == null) _error = 'Could not load utang. Check your connection.';
        _loading = false;
      });
    }
  }

  List<UtangCustomer> get _visible {
    final all = _data?.customers ?? const <UtangCustomer>[];
    final q = _search.trim().toLowerCase();
    return all.where((c) {
      if (q.isNotEmpty && !c.name.toLowerCase().contains(q) && !c.contact.contains(q)) return false;
      switch (_filter) {
        case _Filter.owing:
          return c.owes;
        case _Filter.overdue:
          return c.overdue;
        case _Filter.overLimit:
          return c.overLimit;
        case _Filter.all:
          return true;
      }
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Utang'),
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
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading && data == null
            ? const Center(child: CircularProgressIndicator())
            : _error != null && data == null
                ? _Message(message: _error!, onRetry: _load)
                : ListView(
                    padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                    children: [
                      _SummaryCard(data: data!),
                      const SizedBox(height: 14),
                      TextField(
                        onChanged: (v) => setState(() => _search = v),
                        style: GoogleFonts.inter(fontSize: 14),
                        decoration: InputDecoration(
                          hintText: 'Search customer',
                          prefixIcon: const Icon(Icons.search_rounded, size: 20),
                          filled: true,
                          fillColor: Colors.white,
                          contentPadding: const EdgeInsets.symmetric(vertical: 10),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(color: OwnerTheme.border),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(color: OwnerTheme.border),
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(children: [
                          _chip('Owing', _Filter.owing, data.customersOwing),
                          _chip('No payment 30+ days', _Filter.overdue,
                              data.customers.where((c) => c.overdue).length),
                          _chip('Over limit', _Filter.overLimit, data.overLimit),
                          _chip('Everyone', _Filter.all, data.customers.length),
                        ]),
                      ),
                      const SizedBox(height: 12),
                      if (_visible.isEmpty)
                        _Message(
                          message: data.customers.isEmpty
                              ? 'No utang yet. When a cashier sells on credit, the customer shows up here.'
                              : 'Nobody matches this filter.',
                        )
                      else
                        ..._visible.map((c) => _CustomerTile(
                              customer: c,
                              showBranch: BranchScope.instance.selectedId == null,
                              onTap: () async {
                                await Navigator.push(
                                  context,
                                  MaterialPageRoute(builder: (_) => UtangCustomerScreen(customerId: c.id, name: c.name)),
                                );
                                _load(quiet: true);
                              },
                            )),
                    ],
                  ),
      ),
    );
  }

  Widget _chip(String label, _Filter f, int count) {
    final sel = _filter == f;
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: ChoiceChip(
        selected: sel,
        onSelected: (_) => setState(() => _filter = f),
        label: Text('$label · $count'),
        labelStyle: GoogleFonts.inter(
          fontSize: 12,
          fontWeight: FontWeight.w600,
          color: sel ? Colors.white : OwnerTheme.textSecondary,
        ),
        selectedColor: OwnerTheme.primary,
        backgroundColor: OwnerTheme.surfaceVariant,
        side: BorderSide.none,
        showCheckmark: false,
      ),
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({required this.data});
  final Receivables data;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        gradient: OwnerTheme.headerGradient,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Total owed to the store',
              style: GoogleFonts.inter(fontSize: 12.5, color: Colors.white70, fontWeight: FontWeight.w500)),
          const SizedBox(height: 4),
          Text(peso(data.outstanding),
              style: GoogleFonts.inter(fontSize: 28, color: Colors.white, fontWeight: FontWeight.w800)),
          const SizedBox(height: 2),
          Text(
            '${data.customersOwing} ${data.customersOwing == 1 ? 'customer' : 'customers'} owing'
            '${data.overLimit > 0 ? ' · ${data.overLimit} over their limit' : ''}',
            style: GoogleFonts.inter(fontSize: 12.5, color: Colors.white70),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(child: _stat('Given this month', data.givenThisMonth, const Color(0xFFFCD34D))),
            Container(width: 1, height: 34, color: Colors.white24),
            const SizedBox(width: 14),
            Expanded(child: _stat('Collected this month', data.collectedThisMonth, const Color(0xFF6EE7B7))),
          ]),
        ],
      ),
    );
  }

  Widget _stat(String label, double value, Color color) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: GoogleFonts.inter(fontSize: 11.5, color: Colors.white60)),
          const SizedBox(height: 2),
          Text(peso(value), style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700, color: color)),
        ],
      );
}

class _CustomerTile extends StatelessWidget {
  const _CustomerTile({required this.customer, required this.onTap, required this.showBranch});
  final UtangCustomer customer;
  final VoidCallback onTap;
  final bool showBranch;

  @override
  Widget build(BuildContext context) {
    final c = customer;
    final sub = <String>[
      if (showBranch && c.branchName.isNotEmpty) c.branchName,
      if (c.lastPaymentAt != null) 'Paid ${whenLabel(c.lastPaymentAt)}' else if (c.owes) 'No payment yet',
    ].join(' · ');
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.overLimit ? OwnerTheme.error.withValues(alpha: 0.4) : OwnerTheme.border),
            ),
            child: Row(children: [
              CircleAvatar(
                radius: 20,
                backgroundColor: OwnerTheme.primary.withValues(alpha: 0.1),
                child: Text(
                  c.name.trim().isEmpty ? '?' : c.name.trim()[0].toUpperCase(),
                  style: GoogleFonts.inter(fontWeight: FontWeight.w700, color: OwnerTheme.primary),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(c.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
                  if (sub.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(sub,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
                  ],
                  if (c.overLimit || c.overdue) ...[
                    const SizedBox(height: 6),
                    Wrap(spacing: 6, children: [
                      if (c.overLimit) _Tag('Over ${peso(c.creditLimit!)} limit', OwnerTheme.error),
                      if (c.overdue) const _Tag('No payment 30+ days', OwnerTheme.warning),
                    ]),
                  ],
                ]),
              ),
              const SizedBox(width: 8),
              Text(
                peso(c.balance),
                style: GoogleFonts.inter(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w700,
                  color: c.owes ? OwnerTheme.textPrimary : OwnerTheme.success,
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag(this.label, this.color);
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(99)),
        child: Text(label, style: GoogleFonts.inter(fontSize: 11, fontWeight: FontWeight.w600, color: color)),
      );
}

/// One customer's utang and payments, newest first.
class UtangCustomerScreen extends StatefulWidget {
  const UtangCustomerScreen({super.key, required this.customerId, required this.name});
  final String customerId;
  final String name;

  @override
  State<UtangCustomerScreen> createState() => _UtangCustomerScreenState();
}

class _UtangCustomerScreenState extends State<UtangCustomerScreen> {
  final _service = const LiveService();
  UtangCustomer? _customer;
  List<UtangEntry> _entries = const [];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final (customer, entries) = await _service.customer(widget.customerId);
      if (!mounted) return;
      setState(() {
        _customer = customer;
        _entries = entries;
        _error = null;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = 'Could not load this customer.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = _customer;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text(widget.name),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
      ),
      body: c == null
          ? (_error != null ? _Message(message: _error!, onRetry: _load) : const Center(child: CircularProgressIndicator()))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                children: [
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: OwnerTheme.border),
                    ),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('Balance', style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
                      const SizedBox(height: 2),
                      Text(peso(c.balance),
                          style: GoogleFonts.inter(
                              fontSize: 26,
                              fontWeight: FontWeight.w800,
                              color: c.overLimit ? OwnerTheme.error : OwnerTheme.textPrimary)),
                      const SizedBox(height: 10),
                      _detail(Icons.storefront_outlined, c.branchName.isEmpty ? 'Branch' : c.branchName),
                      if (c.contact.isNotEmpty) _detail(Icons.phone_outlined, c.contact),
                      if (c.creditLimit != null && c.creditLimit! > 0)
                        _detail(Icons.speed_outlined, 'Limit ${peso(c.creditLimit!)}'),
                      if (c.note.isNotEmpty) _detail(Icons.notes_outlined, c.note),
                      _detail(Icons.payments_outlined,
                          c.lastPaymentAt == null ? 'No payment yet' : 'Last paid ${whenLabel(c.lastPaymentAt)}'),
                    ]),
                  ),
                  const SizedBox(height: 18),
                  Text('History',
                      style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
                  const SizedBox(height: 8),
                  if (_entries.isEmpty) const _Message(message: 'No utang or payments yet.'),
                  ..._entries.map(_entryTile),
                ],
              ),
            ),
    );
  }

  Widget _detail(IconData icon, String text) => Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Row(children: [
          Icon(icon, size: 16, color: OwnerTheme.textMuted),
          const SizedBox(width: 8),
          Expanded(child: Text(text, style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary))),
        ]),
      );

  Widget _entryTile(UtangEntry e) {
    final color = e.isPayment ? OwnerTheme.success : OwnerTheme.warning;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
          child: Icon(e.isPayment ? Icons.south_west_rounded : Icons.north_east_rounded, size: 18, color: color),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(e.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
            const SizedBox(height: 2),
            Text(
              [whenLabel(e.occurredAt), if (e.cashierName.isNotEmpty) e.cashierName, if (e.reference.isNotEmpty) 'Ref ${e.reference}']
                  .join(' · '),
              style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textSecondary),
            ),
            if (!e.isPayment && e.items.isNotEmpty) ...[
              const SizedBox(height: 8),
              for (final item in e.items) _UtangItemRow(item: item),
            ],
            if (!e.isPayment && e.items.isEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text('The products for this utang were not recorded.',
                    style: GoogleFonts.inter(fontSize: 11.5, fontStyle: FontStyle.italic, color: OwnerTheme.textMuted)),
              ),
            if (!e.isPayment && e.unpaid > 0 && e.unpaid < e.amount)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text('${peso(e.unpaid)} still unpaid',
                    style: GoogleFonts.inter(fontSize: 11.5, fontWeight: FontWeight.w600, color: OwnerTheme.warning)),
              ),
          ]),
        ),
        Text(
          '${e.isPayment ? '−' : '+'}${peso(e.amount)}',
          style: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w700, color: color),
        ),
      ]),
    );
  }
}

/// One product taken on utang: its picture (or a box icon), name,
/// quantity × price and line total.
class _UtangItemRow extends StatelessWidget {
  const _UtangItemRow({required this.item});
  final UtangItem item;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Row(children: [
          ProductPhoto(
            productId: item.productId.isEmpty ? null : item.productId,
            version: item.imageVersion,
            size: 36,
            radius: 8,
            iconSize: 18,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(item.name,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.inter(fontSize: 12.5, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
              Text(
                '${item.quantity} × ${peso(item.unitPrice)}${item.priceEstimated ? ' (today\'s price)' : ''}',
                style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textSecondary),
              ),
            ]),
          ),
          const SizedBox(width: 8),
          Text(peso(item.subtotal),
              style: GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w600, color: OwnerTheme.textPrimary)),
        ]),
      );
}

class _Message extends StatelessWidget {
  const _Message({required this.message, this.onRetry});
  final String message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 40, horizontal: 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(message, textAlign: TextAlign.center, style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted)),
          if (onRetry != null) ...[
            const SizedBox(height: 12),
            ElevatedButton(onPressed: onRetry, child: const Text('Retry')),
          ],
        ]),
      );
}
