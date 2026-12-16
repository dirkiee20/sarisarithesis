import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import '../../services/thermal_printer.dart';
import '../../core/pos_rules.dart';

enum _Target { system, terminal, network }

Future<void> setupPrinter(BuildContext context) async {
  final saved = await ThermalPrinter.address();
  final detected = await ThermalPrinter.detected();
  if (!context.mounted) return;
  var ip = ThermalPrinter.local(saved) ? saved : '';
  var target = saved == ThermalPrinter.builtIn
      ? _Target.terminal
      : ip.isEmpty
          ? _Target.system
          : _Target.network;
  String? message;
  bool busy = false;
  await showDialog<void>(
    context: context,
    builder: (ctx) => StatefulBuilder(builder: (ctx, refresh) {
      Future<void> submit(bool test) async {
        if (target == _Target.network && !ThermalPrinter.local(ip)) {
          refresh(() => message = 'Enter the printer’s local IPv4 address.');
          return;
        }
        refresh(() {
          busy = true;
          message = null;
        });
        try {
          if (!test) {
            await ThermalPrinter.configure(switch (target) {
              _Target.terminal => ThermalPrinter.builtIn,
              _Target.network => ip,
              _Target.system => '',
            });
            if (ctx.mounted) Navigator.pop(ctx);
            return;
          }
          final format =
              PdfPageFormat(PosRules.width * PdfPageFormat.mm, double.infinity);
          final sample = pw.Document()
            ..addPage(pw.Page(
              pageFormat: format,
              margin: const pw.EdgeInsets.all(8),
              build: (_) => pw.Text(
                  'RetailPro printer test\n${PosRules.width} mm roll\nPHP 123.45'),
            ));
          final bytes = await sample.save();
          if (target == _Target.system) {
            final sent = await Printing.layoutPdf(
                name: 'Printer test',
                format: format,
                onLayout: (_) async => bytes);
            if (!sent) return;
          } else {
            await ThermalPrinter.send(
                target == _Target.terminal ? ThermalPrinter.builtIn : ip,
                bytes,
                PosRules.width);
          }
          message = 'Test sent. Check the paper before saving.';
        } on PlatformException catch (e) {
          message = e.message ?? 'Check the printer.';
        } catch (_) {
          message = 'Could not reach the printer. Check the connection.';
        } finally {
          if (ctx.mounted) refresh(() => busy = false);
        }
      }

      return AlertDialog(
        title: const Text('Receipt printer'),
        scrollable: true,
        content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                  '${PosRules.width} mm roll · ${PosRules.autoPrint ? "Print after checkout" : "Print on request"}'),
              const Text(
                  'The owner can change these under Products → Discounts & receipts.'),
              const SizedBox(height: 12),
              if (kIsWeb)
                const Text(
                    'Choose your printer in the browser print dialog. Match the paper size and turn off headers and footers.')
              else ...[
                DropdownButton<_Target>(
                  isExpanded: true,
                  value: target,
                  items: [
                    const DropdownMenuItem(
                        value: _Target.system, child: Text('System dialog')),
                    if (detected || target == _Target.terminal)
                      const DropdownMenuItem(
                          value: _Target.terminal,
                          child: Text('Built-in SUNMI')),
                    const DropdownMenuItem(
                        value: _Target.network, child: Text('Network printer')),
                  ],
                  onChanged: busy
                      ? null
                      : (value) => refresh(() {
                            target = value!;
                            message = null;
                          }),
                ),
                if (target == _Target.network) ...[
                  const Text(
                      'Use an ESC/POS printer on the same network (TCP 9100).'),
                  TextFormField(
                      initialValue: ip,
                      enabled: !busy,
                      decoration: const InputDecoration(
                          labelText: 'Printer IP', hintText: '192.168.1.100'),
                      onChanged: (v) => ip = v.trim()),
                ] else if (target == _Target.terminal)
                  Text(detected
                      ? 'Print directly on this terminal without Wi-Fi.'
                      : 'Service unavailable. Choose another printer.')
                else if (defaultTargetPlatform == TargetPlatform.android)
                  Text(
                      '${detected ? "" : "No SUNMI service detected. "}Choose an installed Android printer when printing.'),
                if (message != null) Text(message!),
              ],
            ]),
        actions: [
          TextButton(
              onPressed: busy ? null : () => Navigator.pop(ctx),
              child: Text(kIsWeb ? 'Done' : 'Cancel')),
          if (!kIsWeb) ...[
            TextButton(
                onPressed: busy ? null : () => submit(true),
                child: const Text('Test print')),
            FilledButton(
                onPressed: busy || (target == _Target.terminal && !detected)
                    ? null
                    : () => submit(false),
                child: const Text('Save')),
          ],
        ],
      );
    }),
  );
}
