import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/cart_handoff.dart';
import '../../core/money_format.dart';
import '../../routes/app_routes.dart';
import '../../services/customer_service.dart';
import '../../services/product_service.dart';
import '../../services/receipt_service.dart';
import '../../theme/app_theme.dart';
import 'customers_screen.dart';

/// One customer: their usual items and past purchases, each of which can go
/// in the cart again at today's prices.
class CustomerDetailScreen extends StatefulWidget {
  const CustomerDetailScreen({super.key, required this.customer});

  final CustomerSummary customer;

  @override
  State<CustomerDetailScreen> createState() => _CustomerDetailScreenState();
}

class _CustomerDetailScreenState extends State<CustomerDetailScreen> {
  List<CustomerPurchase> _purchases = const [];
  List<UsualItem> _usual = const [];
  bool _loading = true;
  bool _busy = false;

  CustomerSummary get _customer => widget.customer;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final purchases = await CustomerService().purchases(_customer);
    if (!mounted) return;
    setState(() {
      _purchases = purchases;
      _usual = usualItems(purchases);
      _loading = false;
    });
  }

  Future<void> _rebuy(List<RebuyLine> lines) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final products = await ProductService().getAllProducts();
      final plan = planRebuy(lines, products);
      if (!mounted) return;
      if (plan.cartItems.isEmpty) {
        await showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Nothing to add'),
            content: _NoteList(notes: plan.notes),
            actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
          ),
        );
        return;
      }
      if (plan.notes.isNotEmpty) {
        final go = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: Text('Add ${plan.itemCount} item${plan.itemCount == 1 ? '' : 's'} to the cart?'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _NoteList(notes: plan.notes),
                const SizedBox(height: 12),
                Text('Total today: ${formatPeso(plan.total)}',
                    style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
              ],
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
              FilledButton(
                key: const Key('rebuy-confirm'),
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Add to cart'),
              ),
            ],
          ),
        );
        if (go != true || !mounted) return;
      }
      CartHandoff.put(PendingCart(
        items: plan.cartItems,
        customer: CheckoutCustomer(name: _customer.name, contact: _customer.contact, utang: _customer.utang),
      ));
      // The Products tab picks the cart up and opens checkout with it.
      Navigator.of(context).pushNamedAndRemoveUntil(AppRoutes.productsTab, (route) => false);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _rebuySale(CustomerPurchase purchase) => _rebuy([
        for (final item in purchase.items)
          RebuyLine(
            productId: item.productId,
            name: item.productName,
            quantity: item.quantity,
            lastPrice: item.unitPrice,
          ),
      ]);

  void _rebuyUsual() => _rebuy([
        for (final item in _usual)
          RebuyLine(
            productId: item.productId,
            name: item.name,
            quantity: item.quantity,
            lastPrice: item.lastPrice,
          ),
      ]);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(title: Text(_customer.name)),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            _Header(customer: _customer),
            const SizedBox(height: 12),
            if (_loading)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
            else ...[
              if (_usual.isNotEmpty) ...[
                _UsualCard(items: _usual, busy: _busy, onAdd: _rebuyUsual),
                const SizedBox(height: 16),
              ],
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
                child: Text('Past purchases',
                    style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700)),
              ),
              if (_purchases.isEmpty)
                Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text(
                    'No purchases on this phone yet.',
                    textAlign: TextAlign.center,
                    style: GoogleFonts.inter(color: AppTheme.textSecondaryLight),
                  ),
                )
              else
                ..._purchases.map((p) => _PurchaseCard(
                      purchase: p,
                      busy: _busy,
                      onBuyAgain: () => _rebuySale(p),
                      onReceipt: () => Navigator.pushNamed(context, AppRoutes.receipt,
                          arguments: {'transactionId': p.sale.id}),
                    )),
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 8, 4, 0),
                child: Text(
                  'Shows the sales made on this phone. Buy again uses today\'s prices and stock.',
                  style: GoogleFonts.inter(fontSize: 12, color: AppTheme.textSecondaryLight),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.customer});

  final CustomerSummary customer;

  @override
  Widget build(BuildContext context) {
    final c = customer;
    final muted = GoogleFonts.inter(fontSize: 12.5, color: AppTheme.textSecondaryLight);
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(
          children: [
            CircleAvatar(
              radius: 24,
              backgroundColor: AppTheme.primaryLight.withValues(alpha: 0.12),
              foregroundColor: AppTheme.primaryLight,
              child: Text(customerInitials(c.name),
                  style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(c.name, style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 2),
                  Text(c.contact ?? 'No phone number', style: muted),
                  const SizedBox(height: 2),
                  Text(
                    '${c.visits} purchase${c.visits == 1 ? '' : 's'} · ${formatPeso(c.totalSpent)} in all',
                    style: muted,
                  ),
                ],
              ),
            ),
            if (c.utang != null)
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text('Utang', style: muted),
                  Text(
                    formatPeso(c.balance),
                    style: GoogleFonts.inter(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: c.owes ? const Color(0xFFDC2626) : const Color(0xFF16A34A),
                    ),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

class _UsualCard extends StatelessWidget {
  const _UsualCard({required this.items, required this.busy, required this.onAdd});

  final List<UsualItem> items;
  final bool busy;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.repeat_rounded, size: 18, color: AppTheme.primaryLight),
                const SizedBox(width: 6),
                Text('Usual items', style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700)),
              ],
            ),
            const SizedBox(height: 2),
            Text('Bought in 2 or more of their purchases',
                style: GoogleFonts.inter(fontSize: 12, color: AppTheme.textSecondaryLight)),
            const SizedBox(height: 8),
            for (final item in items)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 3),
                child: Row(
                  children: [
                    Expanded(
                      child: Text('${item.quantity} × ${item.name}',
                          style: GoogleFonts.inter(fontSize: 13.5)),
                    ),
                    Text('${item.times} times',
                        style: GoogleFonts.inter(fontSize: 12, color: AppTheme.textSecondaryLight)),
                  ],
                ),
              ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                key: const Key('rebuy-usual'),
                onPressed: busy ? null : onAdd,
                icon: const Icon(Icons.add_shopping_cart_rounded, size: 18),
                label: const Text('Add usual items to cart'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PurchaseCard extends StatelessWidget {
  const _PurchaseCard({
    required this.purchase,
    required this.busy,
    required this.onBuyAgain,
    required this.onReceipt,
  });

  final CustomerPurchase purchase;
  final bool busy;
  final VoidCallback onBuyAgain;
  final VoidCallback onReceipt;

  @override
  Widget build(BuildContext context) {
    final sale = purchase.sale;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 8, 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${formatDayTime(sale.transactionDate)} · ${paymentMethodLabel(sale.paymentMethod)}',
                      style: GoogleFonts.inter(fontSize: 12.5, color: AppTheme.textSecondaryLight),
                    ),
                  ),
                  Text(formatPeso(sale.totalAmount),
                      style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700)),
                ],
              ),
            ),
            const SizedBox(height: 6),
            for (final item in purchase.items)
              Padding(
                padding: const EdgeInsets.only(right: 6, bottom: 2),
                child: Row(
                  children: [
                    Expanded(
                      child: Text('${item.quantity} × ${item.productName}',
                          style: GoogleFonts.inter(fontSize: 13.5)),
                    ),
                    Text(formatPeso(item.subtotal),
                        style: GoogleFonts.inter(fontSize: 12.5, color: AppTheme.textSecondaryLight)),
                  ],
                ),
              ),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(onPressed: onReceipt, child: const Text('Receipt')),
                const SizedBox(width: 4),
                FilledButton.tonalIcon(
                  onPressed: busy || purchase.items.isEmpty ? null : onBuyAgain,
                  icon: const Icon(Icons.replay_rounded, size: 18),
                  label: const Text('Buy again'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _NoteList extends StatelessWidget {
  const _NoteList({required this.notes});

  final List<RebuyNote> notes;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final note in notes)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(note.skipped ? Icons.remove_circle_outline_rounded : Icons.info_outline_rounded,
                    size: 16, color: note.skipped ? const Color(0xFFDC2626) : const Color(0xFFF59E0B)),
                const SizedBox(width: 6),
                Expanded(
                  child: Text.rich(TextSpan(children: [
                    TextSpan(text: note.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                    TextSpan(text: ': ${note.text}'),
                  ])),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
