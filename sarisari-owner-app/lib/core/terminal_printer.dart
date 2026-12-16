import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

class TerminalPrinter {
  static const channel = MethodChannel('retailpro/terminal');

  static Future<bool> available() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return false;
    try {
      return await channel.invokeMethod<bool>('available') == true;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  // Keep this printable offline with the built-in PDF font.
  static Future<Uint8List> document(List<String> lines, int paper) {
    final pdf = pw.Document();
    pdf.addPage(pw.Page(
      pageFormat: PdfPageFormat(paper * PdfPageFormat.mm, double.infinity),
      margin: const pw.EdgeInsets.all(3 * PdfPageFormat.mm),
      build: (_) => pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.stretch,
        children: [
          for (final line in lines)
            if (line.isEmpty)
              pw.Divider()
            else
              pw.Text(
                  line
                      .replaceAll('₱', 'PHP ')
                      .replaceAll('–', '-')
                      .replaceAll(RegExp(r'[^\x20-\xff]'), '?'),
                  style: const pw.TextStyle(fontSize: 9)),
        ],
      ),
    ));
    return pdf.save();
  }

  static Future<void> show(BuildContext context,
      {List<String>? report, int paper = 58}) async {
    final detected = await available();
    if (!context.mounted) return;
    var busy = false;
    String? message;
    final test = report == null;
    await showDialog<void>(
        context: context,
        builder: (ctx) => StatefulBuilder(builder: (ctx, refresh) {
              Future<void> submit(bool direct) async {
                refresh(() {
                  busy = true;
                  message = null;
                });
                try {
                  final bytes = await document(
                      report ?? ['RetailPro printer test', '0123456789'],
                      paper);
                  if (direct) {
                    await channel.invokeMethod<void>('print', bytes);
                  } else {
                    await Printing.layoutPdf(
                        name: test ? 'Printer test' : 'Sales report',
                        format: PdfPageFormat(
                            paper * PdfPageFormat.mm, double.infinity),
                        onLayout: (_) async => bytes);
                  }
                  if (ctx.mounted) Navigator.pop(ctx);
                } on PlatformException catch (e) {
                  message = e.message ?? 'Check the printer and paper.';
                } catch (_) {
                  message = 'Could not print. Check your printer settings.';
                } finally {
                  if (ctx.mounted) refresh(() => busy = false);
                }
              }

              return AlertDialog(
                scrollable: true,
                title: Text(test ? 'Test printer' : 'Print sales report'),
                content: Column(mainAxisSize: MainAxisSize.min, children: [
                  if (!test) ...[
                    Text(report.first),
                    Text(report[1]),
                    const SizedBox(height: 12),
                    DropdownButton<int>(
                        value: paper,
                        isExpanded: true,
                        items: [
                          for (final n in [58, 80])
                            DropdownMenuItem(
                                value: n, child: Text('$n mm roll')),
                        ],
                        onChanged:
                            busy ? null : (n) => refresh(() => paper = n!)),
                  ],
                  if (detected)
                    FilledButton.icon(
                        onPressed: busy ? null : () => submit(true),
                        icon: const Icon(Icons.print),
                        label: const Text('Built-in SUNMI'))
                  else if (!kIsWeb &&
                      defaultTargetPlatform == TargetPlatform.android)
                    const Text(
                        'No SUNMI service detected. Choose an installed Android printer.'),
                  OutlinedButton(
                      onPressed: busy ? null : () => submit(false),
                      child: const Text('System dialog')),
                  if (busy) const LinearProgressIndicator(),
                  if (message != null) Text(message!),
                ]),
                actions: [
                  TextButton(
                      onPressed: busy ? null : () => Navigator.pop(ctx),
                      child: const Text('Cancel'))
                ],
              );
            }));
  }
}
