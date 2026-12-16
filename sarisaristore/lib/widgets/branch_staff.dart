import 'package:flutter/material.dart';
import 'package:dio/dio.dart';
import '../core/api_client.dart';
import '../core/staff_role.dart';
import 'staff_tasks.dart';

class BranchStaff extends StatefulWidget {
  const BranchStaff({super.key});
  @override
  State<BranchStaff> createState() => _BranchStaffState();
}

class _BranchStaffState extends State<BranchStaff> {
  List<Map> team = [];
  bool busy = false;
  String? error;
  @override
  void initState() {
    super.initState();
    refresh();
  }

  Future<void> refresh([Future<void> Function()? change]) async {
    if (busy || !StaffRole.canManage) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await change?.call();
      final result = await apiClient.get('/users');
      team = (result.data['users'] as List)
          .cast<Map>()
          .where((u) =>
              ['cashier', 'inventory'].contains(u['role']) &&
              u['is_active'] == true)
          .toList();
    } on DioException catch (e) {
      final body = e.response?.data;
      error = body is Map && body['error'] is String
          ? body['error']
          : 'Could not update staff. Check the details and connection.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> add() async {
    final key = GlobalKey<FormState>();
    String name = '', email = '', password = '', role = 'inventory';
    final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
                title: const Text('Add branch staff'),
                content: SingleChildScrollView(
                    child: Form(
                        key: key,
                        child:
                            Column(mainAxisSize: MainAxisSize.min, children: [
                          if (StaffRole.isOwner)
                            const Text(
                                'New accounts here join the main branch. Use the Owner app for other branches.'),
                          TextFormField(
                              decoration:
                                  const InputDecoration(labelText: 'Full name'),
                              onChanged: (v) => name = v.trim(),
                              validator: (_) =>
                                  name.isEmpty ? 'Enter a name' : null),
                          TextFormField(
                              decoration:
                                  const InputDecoration(labelText: 'Email'),
                              keyboardType: TextInputType.emailAddress,
                              onChanged: (v) => email = v.trim(),
                              validator: (_) => !email.contains('@')
                                  ? 'Enter a valid email'
                                  : null),
                          TextFormField(
                              decoration: const InputDecoration(
                                  labelText: 'Temporary password'),
                              obscureText: true,
                              onChanged: (v) => password = v,
                              validator: (_) => password.length < 6
                                  ? 'Use at least 6 characters'
                                  : null),
                          DropdownButtonFormField<String>(
                              initialValue: role,
                              items: const [
                                DropdownMenuItem(
                                    value: 'inventory',
                                    child: Text('Inventory Staff')),
                                DropdownMenuItem(
                                    value: 'cashier', child: Text('Cashier'))
                              ],
                              onChanged: (v) => role = v!),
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
                      child: const Text('Create account'))
                ]));
    if (ok == true && mounted)
      await refresh(() async {
        await apiClient.post('/users/invite', data: {
          'fullName': name,
          'email': email,
          'password': password,
          'role': role
        });
      });
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<String>(
      valueListenable: StaffRole.current,
      builder: (context, _, child) => Scaffold(
          appBar: AppBar(title: const Text('Staff and assignments')),
          body: !StaffRole.canManage
              ? const Center(child: Text('Manager access required'))
              : RefreshIndicator(
                  onRefresh: () => refresh(),
                  child: ListView(
                      physics: const AlwaysScrollableScrollPhysics(),
                      padding: const EdgeInsets.all(16),
                      children: [
                        FilledButton.icon(
                            onPressed: busy ? null : add,
                            icon: const Icon(Icons.person_add),
                            label: const Text('Add staff')),
                        if (busy) const LinearProgressIndicator(),
                        if (error != null)
                          Text(error!,
                              style: TextStyle(
                                  color: Theme.of(context).colorScheme.error)),
                        for (final u in team)
                          Card(
                              child: Column(children: [
                            ListTile(
                                title: Text(u['full_name']),
                                subtitle: Text([
                                  u['branch_name'],
                                  u['role'] == 'inventory'
                                      ? 'Inventory Staff'
                                      : 'Cashier'
                                ].whereType<String>().join(' · ')),
                                trailing: TextButton(
                                    onPressed: busy
                                        ? null
                                        : () => Navigator.push(
                                            context,
                                            MaterialPageRoute(
                                                builder: (_) => StaffTasks(
                                                        staff: {
                                                          'id': u['id'],
                                                          'name': u['full_name']
                                                        }))),
                                    child: const Text('Tasks'))),
                            if (u['role'] == 'inventory')
                              for (final k in ['products', 'stock'])
                                SwitchListTile(
                                    title: Text(k == 'products'
                                        ? 'Products and prices'
                                        : 'Stock adjustments'),
                                    value: u['access'][k] == true,
                                    onChanged: busy
                                        ? null
                                        : (value) => refresh(() async {
                                              await apiClient.put(
                                                  '/users/${u["id"]}/access',
                                                  data: {
                                                    'access': {k: value}
                                                  });
                                            })),
                          ]))
                      ]))));
}
