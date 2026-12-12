import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/utang_lookup.dart';
import '../../services/smart_assistant_service.dart';
import '../../services/utang_service.dart';
import '../../theme/app_theme.dart';

/// Buttons for what the assistant prepared. Nothing is saved until the
/// cashier checks the details in a dialog and taps Confirm.
class AssistantActions extends StatelessWidget {
  const AssistantActions({super.key, required this.actions, required this.onDone});

  final List<Map<String, dynamic>> actions;

  /// Called with a line for the chat after an action is saved.
  final ValueChanged<String> onDone;

  @override
  Widget build(BuildContext context) {
    final known = actions.where((a) => const {'record_payment', 'new_customer', 'copy_text'}.contains(a['type'])).toList();
    if (known.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Wrap(spacing: 8, runSpacing: 8, children: [
        for (final a in known)
          OutlinedButton.icon(
            icon: Icon(_icon(a['type']), size: 16),
            label: Text((a['label'] ?? 'Continue').toString()),
            style: OutlinedButton.styleFrom(foregroundColor: AppTheme.primaryLight),
            onPressed: () => _run(context, a),
          ),
      ]),
    );
  }

  static IconData _icon(dynamic type) => switch (type) {
        'record_payment' => Icons.payments_rounded,
        'new_customer' => Icons.person_add_alt_1_rounded,
        _ => Icons.copy_rounded,
      };

  Future<void> _run(BuildContext context, Map<String, dynamic> a) async {
    switch (a['type']) {
      case 'copy_text':
        await Clipboard.setData(ClipboardData(text: (a['text'] ?? '').toString()));
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Copied')));
        }
      case 'record_payment':
        await _recordPayment(context, a);
      case 'new_customer':
        await _newCustomer(context, a);
    }
  }

  Future<void> _recordPayment(BuildContext context, Map<String, dynamic> a) async {
    final utang = UtangService();
    final id = (a['customerId'] ?? '').toString();
    final amount = numOf(a['amount']);
    final method = (a['method'] ?? 'cash').toString();
    final customer = await utang.customer(id);
    if (!context.mounted) return;
    if (customer == null) {
      _say(context, 'This phone doesn\'t have that customer yet. Wait for it to sync, then try again in Utang.');
      return;
    }
    if (amount <= 0 || amount > customer.balance + 0.004) {
      _say(context, '${customer.name} owes ${peso(customer.balance)} on this phone, so record the payment in Utang.');
      return;
    }
    final ok = await _confirm(
      context,
      title: 'Record payment?',
      lines: [
        'Customer: ${customer.name}',
        'Amount: ${peso(amount)} ($method)',
        'Balance after: ${peso(customer.balance - amount)}',
      ],
    );
    if (ok != true) return;
    try {
      await utang.recordPayment(id, amount, method: method, note: 'Recorded through the assistant');
      onDone('Recorded ${peso(amount)} from ${customer.name}. They now owe ${peso(customer.balance - amount)}.');
    } catch (e) {
      if (context.mounted) _say(context, '$e'.replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _newCustomer(BuildContext context, Map<String, dynamic> a) async {
    final name = (a['name'] ?? '').toString().trim();
    final contact = a['contact']?.toString();
    final limit = a['creditLimit'] == null ? null : numOf(a['creditLimit']);
    final ok = await _confirm(
      context,
      title: 'Add customer?',
      lines: [
        'Name: $name',
        if (contact != null && contact.isNotEmpty) 'Contact: $contact',
        if (limit != null) 'Credit limit: ${peso(limit)}',
      ],
    );
    if (ok != true) return;
    try {
      final c = await UtangService().addCustomer(name: name, contact: contact, creditLimit: limit);
      onDone('Added ${c.name} to the utang list.');
    } catch (e) {
      if (context.mounted) _say(context, '$e'.replaceFirst('Exception: ', ''));
    }
  }

  Future<bool?> _confirm(BuildContext context, {required String title, required List<String> lines}) => showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(title),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [for (final l in lines) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(l))],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Confirm')),
          ],
        ),
      );

  void _say(BuildContext context, String text) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
}
