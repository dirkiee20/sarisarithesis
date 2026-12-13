import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sizer/sizer.dart';

import '../../core/billing_service.dart';
import '../../core/invoice_pdf.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';

/// The invoice for one confirmed plan payment: who issued it, the store,
/// what it was for and the VAT in it.
class InvoiceScreen extends StatefulWidget {
  const InvoiceScreen({super.key, required this.payment});

  final SubscriptionPayment payment;

  @override
  State<InvoiceScreen> createState() => _InvoiceScreenState();
}

class _InvoiceScreenState extends State<InvoiceScreen> {
  late Future<Invoice> _invoice =
      const BillingService().invoice(widget.payment.id);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text(widget.payment.invoiceNumber.isEmpty
            ? 'Invoice'
            : 'Invoice ${widget.payment.invoiceNumber}'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: FutureBuilder<Invoice>(
        future: _invoice,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snap.hasError) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(
                      OwnerDataService.errorMessage(snap.error!,
                          fallback: 'Unable to open the invoice.'),
                      textAlign: TextAlign.center,
                      style: GoogleFonts.inter(color: OwnerTheme.error)),
                  const SizedBox(height: 12),
                  OutlinedButton(
                    onPressed: () => setState(() => _invoice =
                        const BillingService().invoice(widget.payment.id)),
                    child: const Text('Try again'),
                  ),
                ]),
              ),
            );
          }
          return _InvoiceBody(invoice: snap.data!);
        },
      ),
    );
  }
}

class _InvoiceBody extends StatefulWidget {
  const _InvoiceBody({required this.invoice});
  final Invoice invoice;

  @override
  State<_InvoiceBody> createState() => _InvoiceBodyState();
}

class _InvoiceBodyState extends State<_InvoiceBody> {
  bool _makingPdf = false;

  Future<void> _sharePdf() async {
    setState(() => _makingPdf = true);
    try {
      await InvoicePdf(widget.invoice).share();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text("Couldn't make the PDF. Try again.")));
      }
    } finally {
      if (mounted) setState(() => _makingPdf = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final i = widget.invoice;
    final small = GoogleFonts.inter(
        fontSize: 12.5, color: OwnerTheme.textSecondary, height: 1.4);
    Widget amount(String label, double value, {bool bold = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(children: [
            Expanded(
                child: Text(label,
                    style: GoogleFonts.inter(
                        fontSize: bold ? 14.5 : 13,
                        fontWeight: bold ? FontWeight.w800 : FontWeight.w500))),
            Text(peso(value),
                style: GoogleFonts.inter(
                    fontSize: bold ? 15 : 13,
                    fontWeight: bold ? FontWeight.w800 : FontWeight.w600)),
          ]),
        );

    return ListView(
      padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 4.h),
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: OwnerTheme.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(i.issuerName,
                  style: GoogleFonts.inter(
                      fontSize: 16, fontWeight: FontWeight.w800)),
              if (i.issuerAddress.isNotEmpty) Text(i.issuerAddress, style: small),
              Text('${i.issuerTaxType} · TIN ${i.issuerTin}', style: small),
              const SizedBox(height: 4),
              Text('Invoice ${i.number} · ${i.issuedOn}', style: small),
              const Divider(height: 24),
              Text('BILLED TO',
                  style: GoogleFonts.inter(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: OwnerTheme.textMuted)),
              const SizedBox(height: 4),
              Text(i.storeName,
                  style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
              if (i.storeAddress.isNotEmpty) Text(i.storeAddress, style: small),
              Text('TIN ${i.storeTin}', style: small),
              const SizedBox(height: 12),
              Text('FOR',
                  style: GoogleFonts.inter(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: OwnerTheme.textMuted)),
              const SizedBox(height: 4),
              Text(i.purpose,
                  style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
              ...i.lines.map((l) => Text(l.description, style: small)),
              Text(
                  'Paid by ${i.method}${i.reference.isEmpty ? '' : ' · ref ${i.reference}'}',
                  style: small),
              const Divider(height: 24),
              if (i.vat > 0) ...[
                amount('VATable sales', i.vatableSales),
                amount('VAT (${i.vatRate.toStringAsFixed(0)}%)', i.vat),
              ] else
                amount('Sales (no VAT)', i.nonVatSales),
              const Divider(height: 16),
              amount('Total paid', i.total, bold: true),
              ...i.notes.map((n) => Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(n.toUpperCase(),
                        style: GoogleFonts.inter(
                            fontSize: 11, fontWeight: FontWeight.w700)),
                  )),
            ],
          ),
        ),
        SizedBox(height: 2.h),
        ElevatedButton.icon(
          onPressed: _makingPdf ? null : _sharePdf,
          icon: _makingPdf
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.picture_as_pdf_outlined, size: 18),
          label: Text(_makingPdf ? 'Making PDF…' : 'Download PDF'),
          style: ElevatedButton.styleFrom(
            backgroundColor: OwnerTheme.primary,
            foregroundColor: Colors.white,
          ),
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () {
            Clipboard.setData(ClipboardData(text: i.asText));
            ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('Invoice copied')));
          },
          icon: const Icon(Icons.copy_rounded, size: 18),
          label: const Text('Copy invoice details'),
        ),
      ],
    );
  }
}
