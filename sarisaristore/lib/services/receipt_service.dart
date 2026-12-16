import 'thermal_printer.dart';
import '../core/pos_rules.dart';
import 'dart:convert';
import 'dart:io' show Directory, File, Platform;

import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/money_format.dart';
import '../data/models/transaction_item_model.dart';
import '../data/models/transaction_model.dart';
import 'transaction_service.dart';

/// The store details printed at the top of a receipt. They come from the
/// store's subscription details, which the app keeps on the phone, so a
/// receipt can be made offline.
class ReceiptStore {
  const ReceiptStore({
    required this.name,
    this.branchName,
    this.address,
    this.phone,
    this.tin,
    this.taxType,
    this.taxTypeLabel,
  });

  final String name;
  final String? branchName;
  final String? address;
  final String? phone;
  final String? tin;

  /// `non_vat`, `eight_percent` or `vat`, as the owner set it in Tax settings.
  final String? taxType;
  final String? taxTypeLabel;

  bool get vatRegistered => taxType == 'vat';

  /// The label BIR uses in front of the TIN on sales documents.
  String get tinLabel => vatRegistered ? 'VAT Reg. TIN' : 'Non-VAT Reg. TIN';

  /// Reads what the phone already knows: the cached `/subscription` reply
  /// (store name, address, phone and tax details) and the signed-in branch.
  static Future<ReceiptStore> load() async {
    final prefs = await SharedPreferences.getInstance();
    Map<String, dynamic> subscription = {};
    final raw = prefs.getString('store_subscription_json');
    if (raw != null && raw.isNotEmpty) {
      try {
        subscription = Map<String, dynamic>.from(jsonDecode(raw) as Map);
      } catch (_) {}
    }
    final store = Map<String, dynamic>.from(subscription['store'] as Map? ?? {});
    final tax = Map<String, dynamic>.from(subscription['tax'] as Map? ?? {});
    String? text(Object? value) {
      final s = value?.toString().trim();
      return s == null || s.isEmpty ? null : s;
    }

    return ReceiptStore(
      name: text(store['name']) ?? text(prefs.getString('auth_tenant_name')) ?? 'Sari-sari store',
      branchName: text(prefs.getString('auth_branch_name')),
      address: text(store['address']),
      phone: text(store['phone']),
      tin: text(tax['tin']),
      taxType: text(tax['taxType']),
      taxTypeLabel: text(tax['taxTypeLabel']),
    );
  }
}

/// Everything on one sale's receipt.
class ReceiptData {
  const ReceiptData({required this.sale, required this.items, required this.store});

  final TransactionModel sale;
  final List<TransactionItemModel> items;
  final ReceiptStore store;

  bool get isUtang => sale.paymentMethod == 'credit';

  String get paymentLabel => paymentMethodLabel(sale.paymentMethod);

  double get paid => sale.paymentAmount ?? sale.totalAmount;

  /// What the customer got back (cash and GCash only).
  double get change => isUtang ? 0 : (sale.changeAmount ?? (paid - sale.totalAmount)).clamp(0, double.infinity).toDouble();

  /// What a customer buying on utang still owes for this sale.
  double get onUtang => isUtang ? (sale.totalAmount - paid).clamp(0, double.infinity).toDouble() : 0;

  int get itemCount => items.fold(0, (sum, item) => sum + item.quantity);

  /// e.g. receipt-TXN-20261212-123456.pdf
  String get fileName => 'receipt-${sale.transactionNumber.replaceAll(RegExp(r'[^A-Za-z0-9-]'), '')}.pdf';
}

String paymentMethodLabel(String? method) {
  switch (method) {
    case 'gcash':
      return 'GCash';
    case 'credit':
      return 'Utang';
    case 'cash':
    case null:
      return 'Cash';
    default:
      return method[0].toUpperCase() + method.substring(1);
  }
}

/// The app makes these receipts itself, so they are not BIR-registered
/// invoices. Every receipt says so.
const receiptNotOfficialLine = 'THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE';
const receiptNoInputTaxLine = 'This document is not valid for claim of input tax.';

/// Builds, prints, shares and saves the receipt of one sale.
class ReceiptService {
  ReceiptService({TransactionService? transactions})
      : _transactions = transactions ?? TransactionService();

  final TransactionService _transactions;

  /// The receipt of sale [transactionId], or null if this phone has no such sale.
  Future<ReceiptData?> load(int transactionId) async {
    final sale = await _transactions.getTransactionById(transactionId);
    if (sale == null) return null;
    final items = await _transactions.getTransactionItems(transactionId);
    return ReceiptData(sale: sale, items: items, store: await ReceiptStore.load());
  }

  /// Fonts with the peso sign. They are downloaded once (Google Fonts) and
  /// kept for the session; without internet the receipt falls back to the
  /// PDF's built-in font and writes "PHP" in place of the peso sign.
  static ({pw.Font regular, pw.Font bold, bool peso})? _fonts;

  /// Tests can turn the download off.
  @visibleForTesting
  static bool downloadFonts = true;

  /// Tests can hand in fonts with the peso sign.
  @visibleForTesting
  static void useFontsForTesting(pw.Font regular, pw.Font bold) =>
      _fonts = (regular: regular, bold: bold, peso: true);

  static Future<({pw.Font regular, pw.Font bold, bool peso})> _loadFonts() async {
    final cached = _fonts;
    if (cached != null) return cached;
    if (downloadFonts) {
      try {
        final regular = await PdfGoogleFonts.notoSansRegular().timeout(const Duration(seconds: 6));
        final bold = await PdfGoogleFonts.notoSansBold().timeout(const Duration(seconds: 6));
        if (regular is pw.TtfFont && bold is pw.TtfFont) {
          return _fonts = (regular: regular, bold: bold, peso: true);
        }
      } catch (e) {
        debugPrint('Receipt fonts unavailable, using the built-in font: $e');
      }
    }
    // Not cached, so the next receipt tries the download again.
    return (regular: pw.Font.helvetica(), bold: pw.Font.helveticaBold(), peso: false);
  }

  /// Receipt width follows the store's configured paper size.
  PdfPageFormat get roll=>PdfPageFormat(PosRules.width*PdfPageFormat.mm,double.infinity);
  Future<Uint8List> buildPdf(ReceiptData data, {PdfPageFormat? format}) async {
    final fonts = await _loadFonts();
    String money(num value) {
      final text = formatPeso(value);
      return fonts.peso ? text : text.replaceFirst('₱', 'PHP ');
    }

    final pageFormat = format == null || format.width < 100 * PdfPageFormat.mm
        ? roll
        : format;
    final doc = pw.Document(title: 'Receipt ${data.sale.transactionNumber}', author: data.store.name);
    final base = pw.TextStyle(font: fonts.regular, fontBold: fonts.bold, fontSize: 8.5);
    final bold = base.copyWith(fontWeight: pw.FontWeight.bold);
    final small = base.copyWith(fontSize: 7.5);

    pw.Widget row(String left, String right, {pw.TextStyle? style}) => pw.Padding(
          padding: const pw.EdgeInsets.symmetric(vertical: 1),
          child: pw.Row(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Expanded(child: pw.Text(left, style: style ?? base)),
              pw.SizedBox(width: 6),
              pw.Text(right, style: style ?? base),
            ],
          ),
        );
    pw.Widget divider() => pw.Padding(
          padding: const pw.EdgeInsets.symmetric(vertical: 4),
          child: pw.Divider(height: 1, thickness: 0.6, borderStyle: pw.BorderStyle.dashed),
        );
    pw.Widget center(String text, {pw.TextStyle? style}) =>
        pw.Center(child: pw.Text(text, style: style ?? base, textAlign: pw.TextAlign.center));

    final sale = data.sale;
    final store = data.store;
    final receipt = pw.Container(
      width: (PosRules.width-8) * PdfPageFormat.mm,
      child: pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.stretch,
        children: [
          center(store.name, style: bold.copyWith(fontSize: 11)),
          if (store.branchName != null) center(store.branchName!, style: small),
          if (store.address != null) center(store.address!, style: small),
          if (store.phone != null) center(store.phone!, style: small),
          if (store.tin != null) center('${store.tinLabel}: ${store.tin}', style: small),
          divider(),
          center('SALES RECEIPT', style: bold),
          pw.SizedBox(height: 3),
          row('Sale no.', sale.transactionNumber, style: small),
          row('Date', formatDayTime(sale.transactionDate), style: small),
          if (sale.cashierName != null) row('Cashier', sale.cashierName!, style: small),
          if (sale.customerName != null && sale.customerName!.trim().isNotEmpty)
            row('Customer', sale.customerName!, style: small),
          divider(),
          for (final item in data.items) ...[
            pw.Text(item.productName, style: base),
            row('  ${item.quantity} x ${money(item.unitPrice)}', money(item.unitPrice*item.quantity)),
          ],
          divider(),
          row('Subtotal',money(sale.totalAmount+sale.discount+sale.vatRelief)),
          if(sale.discount>0) row(sale.offerName??'Discount','-${money(sale.discount)}'),
          if(sale.vatRelief>0)row('VAT removed','-${money(sale.vatRelief)}'),
          if(store.vatRegistered || sale.vat>0)row('Included VAT',money(sale.vat)),
          row('TOTAL', money(sale.totalAmount), style: bold.copyWith(fontSize: 10)),
          row('${data.itemCount} item${data.itemCount == 1 ? '' : 's'}', '', style: small),
          pw.SizedBox(height: 3),
          if (data.isUtang) ...[
            row('Paid now', money(data.paid)),
            row('On utang', money(data.onUtang), style: bold),
          ] else ...[
            row(data.paymentLabel, money(data.paid)),
            row('Change', money(data.change)),
          ],
          if (store.taxTypeLabel != null) ...[
            pw.SizedBox(height: 3),
            row('Tax type', store.taxTypeLabel!, style: small),
          ],
          divider(),
          center('Salamat po!', style: bold),
          pw.SizedBox(height: 4),
          center(receiptNotOfficialLine, style: bold.copyWith(fontSize: 7)),
          center(receiptNoInputTaxLine, style: small.copyWith(fontSize: 6.5)),
        ],
      ),
    );

    doc.addPage(pw.Page(
      pageFormat: pageFormat,
      margin: const pw.EdgeInsets.all(4 * PdfPageFormat.mm),
      build: (_) => pw.Align(alignment: pw.Alignment.topCenter, child: receipt),
    ));
    return doc.save();
  }

  /// Opens the system's print window: Android's (which can also save a
  /// PDF), the browser's, or the Windows one.
  Future<bool> print(ReceiptData data) async {
    final ip=kIsWeb?'':await ThermalPrinter.address();
    if(ip.isNotEmpty){
      await ThermalPrinter.send(ip,await buildPdf(data),PosRules.width);
      return true;
    }
    return Printing.layoutPdf(
      name: data.fileName,
      format: roll,
      onLayout: (format) => buildPdf(data, format: format),
    );
  }

  /// Phones open the share sheet (Messenger, Gmail, Files, Drive).
  /// Browsers download the PDF.
  Future<bool> share(ReceiptData data) async {
    return Printing.sharePdf(bytes: await buildPdf(data), filename: data.fileName);
  }

  /// Desktop builds save the PDF to the Downloads folder and return its path.
  Future<String> saveToDownloads(ReceiptData data) async {
    final bytes = await buildPdf(data);
    Directory? folder;
    try {
      folder = await getDownloadsDirectory();
    } catch (_) {}
    folder ??= await getApplicationDocumentsDirectory();
    final file = File('${folder.path}${Platform.pathSeparator}${data.fileName}');
    await file.writeAsBytes(bytes, flush: true);
    return file.path;
  }

  /// True for the Windows, macOS and Linux builds, where "Save PDF" writes a file.
  static bool get savesToFile =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.windows ||
          defaultTargetPlatform == TargetPlatform.macOS ||
          defaultTargetPlatform == TargetPlatform.linux);
}
