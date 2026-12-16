import 'package:flutter/material.dart';
import '../../core/api_client.dart';
import '../../core/owner_data_service.dart';

const _features = {
  'checkout': (
    'Checkout',
    'Start a shift and sell. End the current shift before switching this off.'
  ),
  'products': (
    'Products and prices',
    'Create and edit shared products, prices, images and initial stock. Remove products from this branch.'
  ),
  'stock': ('Stock adjustments', 'Restock products and correct stock levels.'),
  'expenses': ('Expenses', 'Record, edit and remove expenses.'),
  'reports': (
    'Full analytics',
    'View historical sales, profits, costs and reports. Otherwise only today’s personal sales are available.'
  ),
  'discounts': (
    'Apply discounts',
    'Choose an enabled offer at checkout, including verified senior and PWD purchases.'
  ),
};

class StaffAccessScreen extends StatefulWidget {
  const StaffAccessScreen(this.staff, {super.key});
  final Map<String, dynamic> staff;
  @override
  State<StaffAccessScreen> createState() => _AccessState();
}

class _AccessState extends State<StaffAccessScreen> {
  late final role =
      widget.staff['roleCode'] ?? widget.staff['role'].toString().toLowerCase();
  late final keys = role == 'manager'
      ? ['checkout', 'products', 'stock', 'expenses', 'discounts']
      : role == 'inventory'
          ? ['products', 'stock']
          : ['checkout', 'discounts'];
  late final values = <String, bool>{
    for (final key in keys) key: widget.staff['access'][key] == true
  };
  Future<void> changeRole() async {
    final next = role == 'inventory' ? 'cashier' : 'inventory';
    final confirm = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: Text(
                    'Change to ${next == "inventory" ? "Inventory Staff" : "Cashier"}?'),
                content: const Text(
                    'This replaces the position and custom permissions with the new role defaults. Sync pending work first.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(ctx, true),
                      child: const Text('Change role'))
                ]));
    if (confirm != true || !mounted) return;
    await save(false, next);
  }

  bool saving = false;
  Future<void> save(bool reset, [String? next]) async {
    setState(() => saving = true);
    try {
      if (next != null) {
        await apiClient
            .put('/users/${widget.staff['id']}', data: {'role': next});
      } else
        await apiClient.put('/users/${widget.staff['id']}/access',
            data: {'access': values, 'reset': reset});
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(OwnerDataService.errorMessage(e))));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Feature access')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(widget.staff['name'],
            style: Theme.of(context).textTheme.titleLarge),
        Text("${widget.staff['role']} · ${widget.staff['branchName']}"),
        const Padding(
            padding: EdgeInsets.symmetric(vertical: 12),
            child: Text('Offline devices receive changes on their next sync.')),
        if (role == 'manager')
          const Text('Managers always have branch analytics and reports.')
        else
          TextButton(
              onPressed: saving ? null : changeRole,
              child: const Text('Change role')),
        for (final e in _features.entries.where((e) => keys.contains(e.key)))
          SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(e.value.$1),
              subtitle: Text(e.value.$2),
              value: values[e.key] ?? false,
              onChanged:
                  saving ? null : (v) => setState(() => values[e.key] = v)),
        FilledButton(
            onPressed: saving ? null : () => save(false),
            child: const Text('Save access')),
        TextButton(
            onPressed: saving ? null : () => save(true),
            child: const Text('Restore role defaults')),
      ]));
}

class ActivityScreen extends StatefulWidget {
  const ActivityScreen({super.key, this.staff});
  final Map<String, dynamic>? staff;
  @override
  State<ActivityScreen> createState() => _ActivityState();
}

class _ActivityState extends State<ActivityScreen> {
  final rows = <Map>[];
  bool busy = false, more = true;
  String? error;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load({bool refresh = false}) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final res = await apiClient.get('/users/activity', queryParameters: {
        if (widget.staff != null) 'userId': widget.staff!['id'],
        if (!refresh && rows.isNotEmpty) 'before': rows.last['id'],
      });
      final items = (res.data['activity'] as List).cast<Map>();
      if (refresh) rows.clear();
      rows.addAll(items);
      more = items.length == 50;
    } catch (e) {
      error = OwnerDataService.errorMessage(e);
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: Text(widget.staff?['name'] ?? 'Activity log'),
          actions: [
            IconButton(
                onPressed: busy ? null : () => load(refresh: true),
                icon: const Icon(Icons.refresh),
                tooltip: 'Refresh')
          ]),
      body: ListView(padding: const EdgeInsets.all(12), children: [
        const Text(
            'Times show when the server recorded each action. Offline actions appear after sync.'),
        for (final r in rows)
          Card(
              child: ListTile(
                  title: Text("${r['actor_name']} · ${r['action']}"),
                  subtitle: Text([
                    r['detail'],
                    [
                      r['actor_role'],
                      r['branch'],
                      DateTime.parse(r['recorded_at'])
                          .toLocal()
                          .toString()
                          .substring(0, 16)
                    ].whereType<String>().join(' · ')
                  ].where((v) => v != '').join('\n')))),
        if (busy)
          const Center(child: CircularProgressIndicator())
        else if (error != null) ...[
          Text(error!),
          TextButton(onPressed: load, child: const Text('Retry'))
        ] else if (more)
          TextButton(onPressed: load, child: const Text('Show older activity'))
        else if (rows.isEmpty)
          const ListTile(title: Text('No activity recorded yet')),
      ]));
}
