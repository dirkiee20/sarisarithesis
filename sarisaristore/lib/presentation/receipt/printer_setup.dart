import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import '../../services/thermal_printer.dart';
import '../../core/pos_rules.dart';

Future<void> setupPrinter(BuildContext context) async {
  var ip = await ThermalPrinter.address();
  if (!context.mounted) return;
  String? error;
  bool busy = false;
  await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, refresh) {
            Future<void> save(bool test) async {
              if ((test || ip.isNotEmpty) && !ThermalPrinter.local(ip)) {
                refresh(
                    () => error = 'Enter the printer’s local IPv4 address.');
                return;
              }
              refresh(() {
                busy = true;
                error = null;
              });
              try {
                if (test) {
                  await ThermalPrinter.write(
                      ip,
                      Uint8List.fromList([
                        27,
                        64,
                        ...'RetailPro printer test\n\n\n\n'.codeUnits
                      ]));
                  if (ctx.mounted)
                    refresh(() =>
                        error = 'Test sent. Check the printer before saving.');
                } else {
                  await ThermalPrinter.configure(ip);
                  if (ctx.mounted) Navigator.pop(ctx);
                }
              } catch (e) {
                if (ctx.mounted)
                  refresh(() => error =
                      'Could not reach the printer. Check the address and Wi-Fi.');
              } finally {
                if (ctx.mounted) refresh(() => busy = false);
              }
            }

            return AlertDialog(
                title: const Text('Receipt printer'),
                content: SingleChildScrollView(
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(
                      '${PosRules.width} mm roll · ${PosRules.autoPrint ? "Print after checkout" : "Print on request"}. The owner can change these under Products → Discounts & receipts.'),
                  const SizedBox(height: 14),
                  if (kIsWeb)
                    const Text(
                        'Choose the installed thermal printer in the browser print dialog. Match the paper size and turn off headers and footers.')
                  else ...[
                    const Text(
                        'For direct ESC/POS printing, connect to the same network as the printer (TCP 9100). Leave blank for the system print dialog.'),
                    TextFormField(
                        initialValue: ip,
                        enabled: !busy,
                        decoration: const InputDecoration(
                            labelText: 'Printer IP', hintText: '192.168.1.100'),
                        onChanged: (v) => ip = v.trim()),
                    if (error != null) Text(error!),
                  ],
                ])),
                actions: [
                  TextButton(
                      onPressed: busy ? null : () => Navigator.pop(ctx),
                      child: Text(kIsWeb ? 'Done' : 'Cancel')),
                  if (!kIsWeb) ...[
                    TextButton(
                        onPressed: busy ? null : () => save(true),
                        child: const Text('Test print')),
                    FilledButton(
                        onPressed: busy ? null : () => save(false),
                        child: const Text('Save')),
                  ]
                ]);
          }));
}
