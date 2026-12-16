import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import '../lib/core/category_fill.dart';

void main() {
  test('save flushes the latest typed name and uses the custom category',
      () async {
    final values = <String>[];
    final fill = CategoryFill(values.add, lookup: (name, labels) async {
      expect(name, 'SSD');
      expect(labels, contains('Computer parts'));
      return 'Computer parts';
    });
    fill.change('SS', () => []);
    fill.change('SSD', () => ['Computer parts']);
    await fill.finish();
    expect(values, ['Computer parts']);
    fill.dispose();
  });
  test('manual selection wins over late responses and invalid results',
      () async {
    final values = <String>[];
    final pending = Completer<String>();
    final fill =
        CategoryFill(values.add, lookup: (name, labels) => pending.future);
    fill.change('Soap', () => []);
    final request = fill.finish();
    await Future<void>.delayed(Duration.zero);
    fill.cancel();
    pending.complete('Soap & Shampoo');
    await request;
    expect(values, isEmpty);
    fill.dispose();
    final offline =
        CategoryFill(values.add, lookup: (_, __) async => 'Bad label');
    offline.change('Soap', () => []);
    await offline.finish();
    expect(values, isEmpty);
    offline.dispose();
  });
}
