import '../lib/widgets/product_barcode.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../lib/core/product_defaults.dart';

void main() {
  testWidgets('a generated barcode renders with its number', (tester) async {
    final code = internalBarcode();
    await tester
        .pumpWidget(MaterialApp(home: Scaffold(body: ProductBarcode(code))));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('product-qr')), findsOneWidget);
    expect(find.byType(SelectableText), findsOneWidget);
    expect(
        tester.widget<SelectableText>(find.byType(SelectableText)).data, code);
  });
  test('internal labels have valid EAN-13 check digits', () {
    for (var i = 0; i < 100; i++) {
      final code = internalBarcode();
      expect(code, matches(RegExp(r'^2[0-9]{12}$')));
      var sum = 0;
      for (var j = 0; j < 13; j++)
        sum += int.parse(code[j]) * (j.isEven ? 1 : 3);
      expect(sum % 10, 0);
    }
  });
  test('uses catalog labels and matches whole words', () {
    expect(
        suggestCategory('Mega Sardines in Tomato Sauce', ['Food & Beverages']),
        'Canned Goods');
    expect(categoryOptions(['Snacks', ' drinks ', 'Custom', 'custom']),
        [...defaultCategories, 'Custom']);
    expect(suggestCategory('USB-C cable', []), 'Electronics');
    expect(suggestCategory('program', []), 'Others');
  });
}
