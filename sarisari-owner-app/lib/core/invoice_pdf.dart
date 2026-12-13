import 'dart:typed_data';

import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import 'billing_service.dart';

/// Builds a one-page PDF of a plan payment's invoice and hands it to the
/// device: the share sheet on a phone, a download on the web.
class InvoicePdf {
  const InvoicePdf(this.invoice);
  final Invoice invoice;

  static final _money = NumberFormat('#,##0.00', 'en_US');
  static const _ink = PdfColor.fromInt(0xFF1E293B);
  static const _muted = PdfColor.fromInt(0xFF64748B);
  static const _line = PdfColor.fromInt(0xFFE2E8F0);
  static const _brand = PdfColor.fromInt(0xFF4F46E5);

  String get fileName =>
      'invoice-${invoice.number.isEmpty ? 'payment' : invoice.number}.pdf';

  /// The built-in PDF font covers Latin-1 only, so amounts use "PHP" and
  /// any other character (an emoji in a store name, say) becomes "?".
  static String _t(String s) => s
      .replaceAll('₱', 'PHP ')
      .replaceAll('·', '-')
      .replaceAll(RegExp(r'[‘’]'), "'")
      .replaceAll(RegExp(r'[“”]'), '"')
      .replaceAll(RegExp(r'[–—]'), '-')
      .replaceAll(RegExp(r'[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]'), '?');

  static String _php(double v) => 'PHP ${_money.format(v)}';

  Future<Uint8List> build() async {
    final i = invoice;
    final doc = pw.Document(
      title: 'Invoice ${i.number}',
      author: i.issuerName,
      creator: 'SariSari Pro',
    );

    pw.Widget label(String text) => pw.Padding(
          padding: const pw.EdgeInsets.only(bottom: 3),
          child: pw.Text(text.toUpperCase(),
              style: pw.TextStyle(
                  fontSize: 8, fontWeight: pw.FontWeight.bold, color: _muted)),
        );
    pw.Widget small(String text) => pw.Text(_t(text),
        style: const pw.TextStyle(fontSize: 9.5, color: _muted));
    pw.Widget amount(String name, double value, {bool total = false}) =>
        pw.Padding(
          padding: const pw.EdgeInsets.symmetric(vertical: 3),
          child: pw.Row(children: [
            pw.Expanded(
                child: pw.Text(name,
                    style: pw.TextStyle(
                        fontSize: total ? 12 : 10,
                        fontWeight: total ? pw.FontWeight.bold : null))),
            pw.Text(_php(value),
                style: pw.TextStyle(
                    fontSize: total ? 13 : 10,
                    fontWeight: pw.FontWeight.bold,
                    color: total ? _brand : _ink)),
          ]),
        );

    doc.addPage(pw.Page(
      pageFormat: PdfPageFormat.a4,
      margin: const pw.EdgeInsets.all(40),
      build: (context) => pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.start,
        children: [
          pw.Row(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Expanded(
                child: pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    pw.Text(_t(i.issuerName),
                        style: pw.TextStyle(
                            fontSize: 16, fontWeight: pw.FontWeight.bold)),
                    if (i.issuerAddress.isNotEmpty) small(i.issuerAddress),
                    small('TIN ${i.issuerTin}'),
                    if (i.issuerTaxType.isNotEmpty) small(i.issuerTaxType),
                  ],
                ),
              ),
              pw.Column(
                crossAxisAlignment: pw.CrossAxisAlignment.end,
                children: [
                  pw.Text('INVOICE',
                      style: pw.TextStyle(
                          fontSize: 18,
                          fontWeight: pw.FontWeight.bold,
                          color: _brand)),
                  pw.Text(_t(i.number),
                      style: pw.TextStyle(
                          fontSize: 11, fontWeight: pw.FontWeight.bold)),
                  small(i.issuedOn),
                ],
              ),
            ],
          ),
          pw.Divider(color: _line, height: 28),
          label('Billed to'),
          pw.Text(_t(i.storeName),
              style: pw.TextStyle(fontSize: 11, fontWeight: pw.FontWeight.bold)),
          if (i.storeAddress.isNotEmpty) small(i.storeAddress),
          small('TIN ${i.storeTin}'),
          pw.SizedBox(height: 14),
          label('For'),
          pw.Text(_t(i.purpose),
              style: pw.TextStyle(fontSize: 11, fontWeight: pw.FontWeight.bold)),
          pw.SizedBox(height: 10),
          pw.Table(
            border: const pw.TableBorder(
                horizontalInside: pw.BorderSide(color: _line, width: 0.5),
                bottom: pw.BorderSide(color: _line, width: 0.5)),
            columnWidths: const {
              0: pw.FlexColumnWidth(),
              1: pw.IntrinsicColumnWidth(),
            },
            children: [
              pw.TableRow(children: [
                pw.Padding(
                    padding: const pw.EdgeInsets.symmetric(vertical: 5),
                    child: label('Description')),
                pw.Padding(
                    padding: const pw.EdgeInsets.symmetric(vertical: 5),
                    child: label('Amount')),
              ]),
              ...i.lines.map((l) => pw.TableRow(children: [
                    pw.Padding(
                        padding: const pw.EdgeInsets.symmetric(vertical: 6),
                        child: pw.Text(_t(l.description),
                            style: const pw.TextStyle(fontSize: 10))),
                    pw.Padding(
                        padding: const pw.EdgeInsets.symmetric(vertical: 6),
                        child: pw.Text(_php(l.amount),
                            style: const pw.TextStyle(fontSize: 10))),
                  ])),
            ],
          ),
          pw.SizedBox(height: 12),
          pw.Align(
            alignment: pw.Alignment.centerRight,
            child: pw.SizedBox(
              width: 240,
              child: pw.Column(children: [
                if (i.vat > 0) ...[
                  amount('VATable sales', i.vatableSales),
                  amount('VAT (${i.vatRate.toStringAsFixed(0)}%)', i.vat),
                ] else
                  amount('Sales (no VAT)', i.nonVatSales),
                pw.Divider(color: _line, height: 10),
                amount('Total paid', i.total, total: true),
              ]),
            ),
          ),
          pw.SizedBox(height: 16),
          small('Paid by ${i.method}'
              '${i.reference.isEmpty ? '' : ' - reference ${i.reference}'}'),
          ...i.notes.map((n) => pw.Padding(
                padding: const pw.EdgeInsets.only(top: 8),
                child: pw.Text(_t(n).toUpperCase(),
                    style: pw.TextStyle(
                        fontSize: 9, fontWeight: pw.FontWeight.bold)),
              )),
          pw.Spacer(),
          pw.Text('Issued through SariSari Pro.',
              style: const pw.TextStyle(fontSize: 8, color: _muted)),
        ],
      ),
    ));
    return doc.save();
  }

  /// Opens the share sheet (phone), a download (web) or the save dialog.
  /// Falls back to the print dialog, where "Save as PDF" is always offered.
  Future<void> share() async {
    final bytes = await build();
    try {
      final shared = await Printing.sharePdf(bytes: bytes, filename: fileName);
      if (shared) return;
    } catch (_) {
      // Not supported here; use the print dialog below.
    }
    await Printing.layoutPdf(onLayout: (_) async => bytes, name: fileName);
  }
}
