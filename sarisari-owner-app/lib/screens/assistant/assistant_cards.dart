import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/smart_assistant_service.dart';
import '../../theme/owner_theme.dart';

/// Shows a card the server sent with an answer. Every number here comes
/// from the database, not from the assistant's wording.
class AssistantCard extends StatelessWidget {
  const AssistantCard({super.key, required this.card});

  final Map<String, dynamic> card;

  @override
  Widget build(BuildContext context) {
    switch (card['type']) {
      case 'customer_utang':
        return _CustomerUtang(card: card);
      case 'sales':
        return _Box(children: [
          _title('Sales, ${card['period'] ?? ''}'),
          _row('Revenue', pesoText(card['revenue']), bold: true),
          _row('Sales', '${card['transactions'] ?? 0}'),
          if (card['grossProfit'] != null) _row('Gross profit', pesoText(card['grossProfit'])),
          if (card['changePercent'] != null)
            _row('Before', '${pesoText(card['previousRevenue'])} (${numOf(card['changePercent']) >= 0 ? '+' : ''}${card['changePercent']}%)'),
        ]);
      case 'customer_list':
        return _Box(children: [
          _title('${card['title'] ?? 'Customers'} · ${pesoText(card['total'])}'),
          for (final r in _rows(card))
            _row(
              '${r['name']}${r['overLimit'] == true ? ' (over limit)' : ''}',
              pesoText(r['balance']),
            ),
        ]);
      case 'product_list':
      case 'restock_list':
        return _Box(children: [
          _title((card['title'] ?? 'Products').toString()),
          for (final r in _rows(card)) _row(r['name'].toString(), _productDetail(card['type'], r)),
        ]);
      default:
        return const SizedBox.shrink();
    }
  }

  static String _productDetail(dynamic type, Map<String, dynamic> r) {
    if (type == 'restock_list') {
      final days = r['daysLeft'];
      return '${r['stock']} left${days == null ? '' : ' · $days days'} · order ${r['suggested']}';
    }
    if (r['stock'] != null) return '${r['stock']} in stock · ${pesoText(r['price'])}';
    return '${r['units']} sold · ${pesoText(r['revenue'])}';
  }
}

List<Map<String, dynamic>> _rows(Map<String, dynamic> card) =>
    (card['rows'] is List ? card['rows'] as List : const []).whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList();

class _CustomerUtang extends StatelessWidget {
  const _CustomerUtang({required this.card});
  final Map<String, dynamic> card;

  @override
  Widget build(BuildContext context) {
    final unpaid = (card['unpaid'] is List ? card['unpaid'] as List : const [])
        .whereType<Map>()
        .map((m) => Map<String, dynamic>.from(m))
        .toList();
    final limit = card['creditLimit'];
    final last = card['lastPayment'] is Map ? Map<String, dynamic>.from(card['lastPayment'] as Map) : null;
    final estimated = unpaid.any((u) =>
        (u['items'] as List? ?? const []).whereType<Map>().any((i) => i['priceEstimated'] == true));
    return _Box(children: [
      _title('${card['name']} · ${pesoText(card['balance'])}'),
      if (limit != null) _row('Limit', pesoText(limit)),
      _row('Last payment', last == null ? 'none yet' : '${pesoText(last['amount'])} on ${last['date']}'),
      for (final u in unpaid) ...[
        const SizedBox(height: 8),
        Text(
          '${u['date']}${u['reference'] != null ? ' · ${u['reference']}' : ''} · ${pesoText(u['stillOwed'])} unpaid'
          '${numOf(u['stillOwed']) < numOf(u['amount']) ? ' of ${pesoText(u['amount'])}' : ''}',
          style: GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary),
        ),
        if ((u['items'] as List? ?? const []).isEmpty)
          Text('Products not recorded for this one.',
              style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
        for (final item in (u['items'] as List? ?? const []).whereType<Map>())
          _row(
            '${item['quantity']} × ${item['name']}${item['priceEstimated'] == true ? ' *' : ''}',
            pesoText(item['subtotal']),
          ),
      ],
      Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(
          'Payments count against the oldest utang first.${estimated ? ' * Price estimated from today\'s price.' : ''}',
          style: GoogleFonts.inter(fontSize: 11, color: OwnerTheme.textMuted),
        ),
      ),
    ]);
  }
}

/// Buttons for the actions the server prepared. The owner app only offers
/// copying text; payments and new customers are recorded in the cashier app.
class AssistantActions extends StatelessWidget {
  const AssistantActions({super.key, required this.actions});
  final List<Map<String, dynamic>> actions;

  @override
  Widget build(BuildContext context) {
    final copyable = actions.where((a) => a['type'] == 'copy_text').toList();
    if (copyable.isEmpty) return const SizedBox.shrink();
    return Wrap(spacing: 8, runSpacing: 8, children: [
      for (final a in copyable)
        OutlinedButton.icon(
          icon: const Icon(Icons.copy_rounded, size: 16),
          label: Text((a['label'] ?? 'Copy').toString()),
          onPressed: () async {
            await Clipboard.setData(ClipboardData(text: (a['text'] ?? '').toString()));
            if (context.mounted) {
              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Copied')));
            }
          },
        ),
    ]);
  }
}

class _Box extends StatelessWidget {
  const _Box({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 8),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: OwnerTheme.surfaceVariant,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: OwnerTheme.border),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
      );
}

Widget _title(String text) => Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(text, style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
    );

Widget _row(String label, String value, {bool bold = false}) => Padding(
      padding: const EdgeInsets.only(top: 3),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(child: Text(label, style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary))),
        const SizedBox(width: 8),
        Text(value,
            style: GoogleFonts.inter(
                fontSize: 12, fontWeight: bold ? FontWeight.w800 : FontWeight.w600, color: OwnerTheme.textPrimary)),
      ]),
    );
