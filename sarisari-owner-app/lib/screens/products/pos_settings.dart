import '../../core/terminal_printer.dart';
import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/owner_data_service.dart';

class PosSettingsScreen extends StatefulWidget {
  const PosSettingsScreen({super.key});
  @override
  State<PosSettingsScreen> createState() => _PosState();
}

class _PosState extends State<PosSettingsScreen> {
  bool busy = true, auto = false;
  int paper = 80;
  String? error;
  final rules = <Map<String, dynamic>>[];
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final data = (await apiClient.get('/users/pos-settings')).data;
      paper = data['paper'] ?? 80;
      auto = data['autoPrint'] == true;
      rules.addAll(((data['discounts'] ??
              [
                {
                  'name': 'Senior citizen',
                  'type': 'senior',
                  'value': 20,
                  'enabled': false
                },
                {'name': 'PWD', 'type': 'pwd', 'value': 20, 'enabled': false},
              ]) as List)
          .map((r) => Map<String, dynamic>.from(r)));
      error = null;
    } catch (e) {
      error = OwnerDataService.errorMessage(e);
    }
    if (mounted) setState(() => busy = false);
  }

  Future<void> save() async {
    setState(() => busy = true);
    try {
      await apiClient.put('/users/pos-settings',
          data: {'paper': paper, 'autoPrint': auto, 'discounts': rules});
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() => busy = false);
        ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(OwnerDataService.errorMessage(e))));
      }
    }
  }

  Future<void> edit([Map<String, dynamic>? old]) async {
    final key = GlobalKey<FormState>();
    String barcode = old?['barcode'] ?? '';
    String name = old?['name'] ?? '',
        type = old?['type'] ?? 'percent',
        value = old?['value']?.toString() ?? '';
    final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => StatefulBuilder(
            builder: (ctx, update) => AlertDialog(
                  title: Text(old == null ? 'New discount' : 'Edit discount'),
                  content: SingleChildScrollView(
                      child: Form(
                          key: key,
                          child:
                              Column(mainAxisSize: MainAxisSize.min, children: [
                            TextFormField(
                                initialValue: name,
                                maxLength: 50,
                                decoration: const InputDecoration(
                                    labelText: 'Offer name'),
                                onChanged: (s) => name = s.trim(),
                                validator: (_) => name.isEmpty ||
                                        rules.any((r) =>
                                            r != old &&
                                            r['name']
                                                    .toString()
                                                    .toLowerCase() ==
                                                name.toLowerCase())
                                    ? 'Enter a unique name'
                                    : null),
                            DropdownButtonFormField<String>(
                                value: type,
                                isExpanded: true,
                                items: const [
                                  DropdownMenuItem(
                                      value: 'percent',
                                      child: Text('Percent off')),
                                  DropdownMenuItem(
                                      value: 'fixed',
                                      child: Text('Pesos off the sale')),
                                  DropdownMenuItem(
                                      value: 'bogo',
                                      child: Text('Buy 1 Take 1')),
                                  DropdownMenuItem(
                                      value: 'senior',
                                      child: Text('Senior citizen')),
                                  DropdownMenuItem(
                                      value: 'pwd', child: Text('PWD')),
                                ],
                                onChanged: (v) => update(() => type = v!)),
                            if (type == 'senior' || type == 'pwd')
                              const Text(
                                  '20% off eligible items after VAT removal. Verify customer ID at checkout.')
                            else ...[
                              TextFormField(
                                  key: const ValueKey('target'),
                                  initialValue: barcode,
                                  maxLength: 64,
                                  decoration: const InputDecoration(
                                      labelText: 'Product barcode (optional)',
                                      helperText:
                                          'Leave blank for all products.'),
                                  onChanged: (v) => barcode = v.trim()),
                              if (type == 'bogo')
                                const Text(
                                    'One free unit for every two of the same product.')
                              else
                                TextFormField(
                                    key: const ValueKey('amount'),
                                    initialValue: value,
                                    decoration: InputDecoration(
                                        labelText: type == 'fixed'
                                            ? 'Amount (₱)'
                                            : 'Percent (%)'),
                                    keyboardType:
                                        const TextInputType.numberWithOptions(
                                            decimal: true),
                                    onChanged: (s) => value = s,
                                    validator: (_) {
                                      final n = double.tryParse(value);
                                      return n == null ||
                                              !n.isFinite ||
                                              n < 0.01 ||
                                              n >
                                                  (type == 'fixed'
                                                      ? 999999
                                                      : 100) ||
                                              !RegExp(r'^\d+(\.\d{1,2})?$')
                                                  .hasMatch(value)
                                          ? 'Check amount (up to 2 decimals)'
                                          : null;
                                    }),
                            ],
                          ]))),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(ctx),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: () {
                          if (key.currentState!.validate())
                            Navigator.pop(ctx, true);
                        },
                        child: const Text('Done'))
                  ],
                )));
    if (ok != true || !mounted) return;
    setState(() {
      final r = old ?? <String, dynamic>{'enabled': true};
      final benefit = type == 'senior' || type == 'pwd';
      r.remove('barcode');
      r.addAll({
        'name': name,
        'type': type,
        'value': benefit
            ? 20
            : type == 'bogo'
                ? 1
                : double.parse(value),
        if (!benefit && barcode.isNotEmpty) 'barcode': barcode
      });
      if (old == null) rules.add(r);
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Discounts & receipts')),
      body: busy
          ? const Center(child: CircularProgressIndicator())
          : error != null
              ? Center(
                  child:
                      TextButton(onPressed: load, child: Text('$error Retry')))
              : ListView(padding: const EdgeInsets.all(18), children: [
                  Text('Store offers',
                      style: Theme.of(context).textTheme.titleLarge),
                  const Text(
                      'Enable offers for all branches. Staff with discount access can apply one offer per sale. Tap an offer to edit it.'),
                  for (final r in rules)
                    Card(
                        child: ListTile(
                            title: Text(r['name']),
                            subtitle: Text([
                              if (r['type'] == 'bogo')
                                'Buy 1 Take 1'
                              else
                                r['type'] == 'fixed'
                                    ? '₱${r['value']} off'
                                    : '${r['value']}% off',
                              if (r['barcode'] != null) r['barcode']
                            ].join(' · ')),
                            onTap: () => edit(r),
                            leading: Switch(
                                value: r['enabled'],
                                onChanged: (v) =>
                                    setState(() => r['enabled'] = v)),
                            trailing: IconButton(
                                tooltip: 'Remove offer',
                                onPressed: () =>
                                    setState(() => rules.remove(r)),
                                icon: const Icon(Icons.delete_outline)))),
                  OutlinedButton.icon(
                      onPressed: rules.length < 40 ? () => edit() : null,
                      icon: const Icon(Icons.add),
                      label: const Text('Add discount')),
                  const Text(
                      'Senior and PWD offers remove included VAT before applying the discount to eligible products only. Verify legal coverage, rates and ID requirements. Mark qualifying items in Edit product.'),
                  const Divider(height: 36),
                  Text('Thermal receipts',
                      style: Theme.of(context).textTheme.titleLarge),
                  DropdownButtonFormField<int>(
                      value: paper,
                      decoration:
                          const InputDecoration(labelText: 'Roll width'),
                      items: [
                        for (final n in [58, 80])
                          DropdownMenuItem(value: n, child: Text('$n mm'))
                      ],
                      onChanged: (v) => setState(() => paper = v!)),
                  SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text('Print after checkout'),
                      value: auto,
                      onChanged: (v) => setState(() => auto = v)),
                  const Text(
                      'In Cashier, open Sales → Receipt printer to select the built-in SUNMI printer, a network printer or the system dialog. Roll width and automatic printing apply after sync.'),
                  OutlinedButton.icon(
                      onPressed: () => TerminalPrinter.show(context, paper: paper),
                      icon: const Icon(Icons.print_outlined),
                      label: const Text('Test printer on this device')),
                  const SizedBox(height: 18),
                  FilledButton(
                      onPressed: save, child: const Text('Save settings')),
                ]));
}
