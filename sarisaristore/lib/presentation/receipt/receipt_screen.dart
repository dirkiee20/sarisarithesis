import 'printer_setup.dart';
import 'package:flutter/services.dart' show PlatformException;
import '../../core/pos_rules.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/money_format.dart';
import '../../services/receipt_service.dart';
import '../../theme/app_theme.dart';

/// One sale's receipt, shown right after checkout and from Sales.
/// The cashier can print it, share it or save it as a PDF.
class ReceiptScreen extends StatefulWidget {
  const ReceiptScreen({super.key, required this.transactionId, this.justSold = false, this.service});

  final int transactionId;

  /// Opened by checkout: the top button says Done and goes back to selling.
  final bool justSold;

  final ReceiptService? service;

  @override
  State<ReceiptScreen> createState() => _ReceiptScreenState();
}

class _ReceiptScreenState extends State<ReceiptScreen> {
  late final ReceiptService _service = widget.service ?? ReceiptService();
  ReceiptData? _data;
  bool _loading = true;
  String? _busy; // which button is working

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final data = await _service.load(widget.transactionId);
    if (!mounted) return;
    setState(() {
      _data = data;
      _loading = false;
    });
    if(widget.justSold && data!=null && PosRules.autoPrint){
      WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)_print();});
    }
  }

  Future<void> _run(String action, Future<void> Function(ReceiptData data) work) async {
    final data = _data;
    if (data == null || _busy != null) return;
    setState(() => _busy = action);
    try {
      await work(data);
    } on PlatformException catch (e) {
      _snack(e.message ?? 'Unable to complete the receipt action.', error: true);
    } catch (e) {
      _snack('Could not ${action.toLowerCase()} the receipt: $e', error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  void _snack(String text, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(text),
      backgroundColor: error ? Colors.red : null,
      behavior: SnackBarBehavior.floating,
    ));
  }

  Future<void> _print() => _run('Print', (data) async {
        await _service.print(data);
      });

  Future<void> _sharePdf() => _run(ReceiptService.savesToFile ? 'Save' : 'Share', (data) async {
        if (ReceiptService.savesToFile) {
          final path = await _service.saveToDownloads(data);
          _snack('Saved $path');
        } else {
          await _service.share(data);
          if (kIsWeb) _snack('Downloaded ${data.fileName}');
        }
      });

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final shareLabel = ReceiptService.savesToFile || kIsWeb ? 'Save PDF' : 'Share PDF';
    final shareIcon = ReceiptService.savesToFile || kIsWeb ? Icons.download_rounded : Icons.share_rounded;
    return Scaffold(
      backgroundColor: AppTheme.backgroundLight,
      appBar: AppBar(
        title: Text(widget.justSold ? 'Sale complete' : 'Receipt'),
        automaticallyImplyLeading: !widget.justSold,
        actions: [
          IconButton(tooltip:'Receipt printer',icon:const Icon(Icons.settings_outlined),onPressed:_busy==null?()=>setupPrinter(context):null),
          if (widget.justSold)
            TextButton(
              key: const Key('receipt-done'),
              onPressed: () => Navigator.of(context).pop(),
              child: const Text('Done'),
            ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : data == null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(32),
                    child: Text('This sale is not on this device.',
                        textAlign: TextAlign.center, style: GoogleFonts.inter(color: AppTheme.textSecondaryLight)),
                  ),
                )
              : ListView(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
                  children: [
                    Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 420),
                        child: ReceiptCard(data: data),
                      ),
                    ),
                    const SizedBox(height: 16),
                    Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 420),
                        child: Row(
                          children: [
                            Expanded(
                              child: OutlinedButton.icon(
                                key: const Key('receipt-print'),
                                onPressed: _busy == null ? _print : null,
                                icon: _busy == 'Print'
                                    ? const SizedBox.square(dimension: 16, child: CircularProgressIndicator(strokeWidth: 2))
                                    : const Icon(Icons.print_rounded),
                                label: const Text('Print'),
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: ElevatedButton.icon(
                                key: const Key('receipt-share'),
                                onPressed: _busy == null ? _sharePdf : null,
                                icon: _busy != null && _busy != 'Print'
                                    ? const SizedBox.square(dimension: 16, child: CircularProgressIndicator(strokeWidth: 2))
                                    : Icon(shareIcon),
                                label: Text(shareLabel),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
    );
  }
}

/// The receipt as it prints, on screen.
class ReceiptCard extends StatelessWidget {
  const ReceiptCard({super.key, required this.data});

  final ReceiptData data;

  @override
  Widget build(BuildContext context) {
    final sale = data.sale;
    final store = data.store;
    final base = GoogleFonts.inter(fontSize: 13, color: AppTheme.textPrimaryLight);
    final muted = GoogleFonts.inter(fontSize: 12, color: AppTheme.textSecondaryLight);
    final bold = base.copyWith(fontWeight: FontWeight.w700);

    Widget row(String left, String right, {TextStyle? style, Key? key}) => Padding(
          key: key,
          padding: const EdgeInsets.symmetric(vertical: 2),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(left, style: style ?? base)),
              const SizedBox(width: 12),
              Text(right, style: style ?? base),
            ],
          ),
        );
    Widget centered(String text, TextStyle style) => Text(text, style: style, textAlign: TextAlign.center);
    const divider = Padding(
      padding: EdgeInsets.symmetric(vertical: 10),
      child: Divider(height: 1),
    );

    return Container(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          centered(store.name, bold.copyWith(fontSize: 17)),
          if (store.branchName != null) centered(store.branchName!, muted),
          if (store.address != null) centered(store.address!, muted),
          if (store.phone != null) centered(store.phone!, muted),
          if (store.tin != null) centered('${store.tinLabel}: ${store.tin}', muted),
          divider,
          row('Sale no.', sale.transactionNumber, style: muted),
          row('Date', formatDayTime(sale.transactionDate), style: muted),
          if (sale.cashierName != null) row('Cashier', sale.cashierName!, style: muted),
          if (sale.customerName != null && sale.customerName!.trim().isNotEmpty)
            row('Customer', sale.customerName!, style: muted),
          divider,
          for (final item in data.items)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(item.productName, style: base),
                        Text('${item.quantity} x ${formatPeso(item.unitPrice)}', style: muted),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  Text(formatPeso(item.unitPrice*item.quantity), style: base),
                ],
              ),
            ),
          divider,
          row('Subtotal',formatPeso(sale.totalAmount+sale.discount+sale.vatRelief)),
          if(sale.discount>0)row(sale.offerName??'Discount','-${formatPeso(sale.discount)}'),
          if(sale.vatRelief>0)row('VAT removed','-${formatPeso(sale.vatRelief)}'),
          if(store.vatRegistered || sale.vat>0)row('Included VAT',formatPeso(sale.vat)),
          row('Total', formatPeso(sale.totalAmount), style: bold.copyWith(fontSize: 16), key: const Key('receipt-total')),
          row('${data.itemCount} item${data.itemCount == 1 ? '' : 's'}', '', style: muted),
          const SizedBox(height: 6),
          if (data.isUtang) ...[
            row('Paid now', formatPeso(data.paid)),
            row('On utang', formatPeso(data.onUtang), style: bold),
          ] else ...[
            row(data.paymentLabel, formatPeso(data.paid)),
            row('Change', formatPeso(data.change), key: const Key('receipt-change')),
          ],
          if (store.taxTypeLabel != null) ...[
            const SizedBox(height: 6),
            row('Tax type', store.taxTypeLabel!, style: muted),
          ],
          divider,
          centered('Salamat po!', bold),
          const SizedBox(height: 8),
          centered(receiptNotOfficialLine, muted.copyWith(fontWeight: FontWeight.w700, fontSize: 11)),
          centered(receiptNoInputTaxLine, muted.copyWith(fontSize: 11)),
        ],
      ),
    );
  }
}
