import 'package:flutter/material.dart';
import 'package:dio/dio.dart';
import '../core/api_client.dart';

class StaffTasks extends StatefulWidget {
  const StaffTasks({super.key, this.staff});
  final Map<String, dynamic>? staff;
  @override
  State<StaffTasks> createState() => _StaffTasksState();
}

class _StaffTasksState extends State<StaffTasks> {
  final input = TextEditingController();
  List<Map> tasks = [];
  bool busy = true;
  bool get owner => widget.staff != null;
  String? error;
  String? position;

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  Future<void> load() async {
    try {
      final result = await apiClient.get('/users/tasks',
          queryParameters: {if (owner) 'userId': widget.staff!['id']});
      if (!mounted) return;
      setState(() {
        tasks = (result.data['tasks'] as List).cast<Map>();
        position = result.data['position'];
        error = null;
      });
    } catch (_) {
      if (mounted) {
        setState(() => error = 'Connect to the store to refresh tasks.');
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> update([Map? task, String? status]) async {
    if (busy) return;
    final title = input.text.trim();
    if (task == null && title.isEmpty) return;
    setState(() => busy = true);
    try {
      if (task == null) {
        await apiClient.post('/users/tasks',
            data: {'userId': widget.staff!['id'], 'title': title});
        if (mounted) input.clear();
      } else {
        await apiClient
            .put('/users/tasks/${task['id']}', data: {'status': status});
      }
    } catch (e) {
      if (!mounted) return;
      final data = e is DioException ? e.response?.data : null;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(data is Map && data['error'] is String
              ? data['error']
              : 'Could not confirm the update. Check the refreshed list.')));
    }
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) {
    final pending = tasks.where((t) => t['status'] == 'open').length;
    return Scaffold(
        appBar: AppBar(
            title: Text(owner ? 'Assigned tasks' : 'My tasks'),
            actions: [
              IconButton(
                  tooltip: 'Refresh',
                  icon: const Icon(Icons.refresh),
                  onPressed: busy
                      ? null
                      : () {
                          setState(() => busy = true);
                          load();
                        })
            ]),
        body: SafeArea(
            child: ListView(padding: const EdgeInsets.all(16), children: [
          if (busy) const LinearProgressIndicator(),
          if (owner || position != null)
            Text(owner ? widget.staff!['name'] : position!,
                style: Theme.of(context).textTheme.titleLarge),
          if (owner) ...[
            const SizedBox(height: 16),
            TextField(
                controller: input,
                enabled: !busy,
                maxLength: 240,
                minLines: 1,
                maxLines: 3,
                decoration: const InputDecoration(
                    labelText: 'New task',
                    hintText: 'Count USB cables before closing',
                    border: OutlineInputBorder()),
                onChanged: (_) => setState(() {})),
            FilledButton.icon(
                onPressed:
                    busy || input.text.trim().isEmpty ? null : () => update(),
                icon: const Icon(Icons.add_task),
                label: const Text('Assign task')),
            const SizedBox(height: 6),
            const Text(
                'Use Feature access separately if this task needs additional permissions.'),
          ],
          const SizedBox(height: 18),
          if (error != null)
            Text(error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error))
          else if (!busy && tasks.isEmpty)
            const Text('No tasks assigned yet.')
          else
            Text('$pending open',
                style: Theme.of(context).textTheme.titleMedium),
          for (final t in tasks)
            Card(
                child: ListTile(
              title: Text(t['title']),
              subtitle: Text('${const {
                'open': 'Open',
                'cancelled': 'Cancelled',
                'done': 'Completed'
              }[t['status']]} · ${MaterialLocalizations.of(context).formatShortDate(DateTime.parse(t['updated_at']).toLocal())}'),
              leading: Icon(
                  t['status'] == 'done'
                      ? Icons.check_circle
                      : t['status'] == 'open'
                          ? Icons.radio_button_unchecked
                          : Icons.cancel_outlined,
                  color: t['status'] == 'done' ? Colors.green : null),
              trailing: owner
                  ? PopupMenuButton<String>(
                      enabled: !busy,
                      onSelected: (status) => update(t, status),
                      itemBuilder: (_) => [
                            if (t['status'] == 'open') ...[
                              const PopupMenuItem(
                                  value: 'done', child: Text('Mark done')),
                              const PopupMenuItem(
                                  value: 'cancelled',
                                  child: Text('Cancel task')),
                            ] else
                              const PopupMenuItem(
                                  value: 'open', child: Text('Reopen task')),
                          ])
                  : t['status'] == 'open'
                      ? TextButton(
                          onPressed: busy ? null : () => update(t, 'done'),
                          child: const Text('Done'))
                      : null,
            )),
        ])));
  }
}
