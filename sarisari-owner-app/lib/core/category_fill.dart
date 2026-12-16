import 'dart:async';
import 'package:flutter/material.dart';
import 'api_client.dart';
import 'product_defaults.dart';

typedef Classifier = Future<String?> Function(String, List<String>);

/// One lookup per settled name. Saving flushes the debounce immediately.
class CategoryFill {
  CategoryFill(this.apply, {Classifier? lookup}) : lookup = lookup ?? _remote;
  final void Function(String) apply;
  final Classifier lookup;
  final status = ValueNotifier('');
  Timer? _timer;
  int _revision = 0;
  String _name = '';
  Future<void>? _running;
  FutureOr<Iterable<String>> Function()? _labels;

  static Future<String?> _remote(String name, List<String> labels) async {
    final response = await apiClient
        .post('/live/classify', data: {'name': name, 'categories': labels});
    return response.data['category'] as String?;
  }

  void change(String name, FutureOr<Iterable<String>> Function() labels) {
    name = name.trim();
    if (_name == name) return;
    cancel();
    _name = name;
    if (name.isEmpty) return;
    _labels = labels;
    status.value = 'Checking category…';
    _timer = Timer(const Duration(milliseconds: 850), () {
      finish();
    });
  }

  Future<void> finish() async {
    if (_timer != null) {
      _timer!.cancel();
      _timer = null;
      _running = _resolve(_revision, _name, _labels!);
    }
    await _running;
  }

  Future<void> _resolve(int revision, String name,
      FutureOr<Iterable<String>> Function() labels) async {
    try {
      final existing =
          await Future.sync(labels).timeout(const Duration(milliseconds: 600));
      if (revision != _revision) return;
      final options = categoryOptions(existing)
          .where((c) => c.length <= 60)
          .take(80)
          .toList();
      final result =
          await lookup(name, options).timeout(const Duration(seconds: 6));
      if (revision != _revision) return;
      if (result != null && options.contains(result)) {
        apply(result);
        status.value = 'Filled by OpenAI · You can change it';
        return;
      }
    } catch (_) {
      // Retain the local or photo category when offline or out of quota.
    }
    if (revision == _revision) {
      status.value = 'Using local category · Check before saving';
    }
  }

  void cancel() {
    _revision++;
    _timer?.cancel();
    _timer = null;
    _running = null;
    _name = '';
    status.value = '';
  }

  void dispose() {
    _revision++;
    _timer?.cancel();
    status.dispose();
  }

  Widget get hint => ValueListenableBuilder<String>(
        valueListenable: status,
        builder: (context, text, _) => text.isEmpty
            ? const SizedBox.shrink()
            : Padding(
                padding: const EdgeInsets.only(top: 6),
                child:
                    Text(text, style: Theme.of(context).textTheme.bodySmall)),
      );
}
