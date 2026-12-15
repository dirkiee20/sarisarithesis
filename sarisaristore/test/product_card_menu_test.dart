// The three-dot button on a Products card opens Edit, Update Stock and
// Delete. Cashiers can't change products, so they get no button at all
// (before, they got a button that opened an empty sheet).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sarisari_pro/presentation/products_tab/widgets/product_card_widget.dart';
import 'package:sizer/sizer.dart';

import 'support/test_fonts.dart';

const product = {
  'id': 7,
  'name': 'Lucky Me Pancit Canton',
  'sellingPrice': '₱18.00',
  'stock': 40,
  'profitMargin': 25.0,
  'image': '',
};

Future<void> showCard(WidgetTester tester,
    {required bool canManage, bool deleteEverywhere = true, bool branchOnly = false}) async {
  await tester.pumpWidget(Sizer(
    builder: (context, orientation, deviceType) => MaterialApp(
      home: Scaffold(
        body: ProductCardWidget(
          product: product,
          onTap: () {},
          onEdit: canManage ? () {} : null,
          onStockUpdate: canManage ? () {} : null,
          onDelete: canManage && deleteEverywhere ? () {} : null,
          onRemoveFromBranch: canManage && branchOnly ? () {} : null,
          showMargin: canManage,
          onAddToCart: () {},
        ),
      ),
    ),
  ));
  // Let the fonts finish loading so no frame is left after the test.
  await tester.runAsync(() => GoogleFonts.pendingFonts());
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(serveInterFontForTests);

  testWidgets('a cashier sees no three-dot button', (tester) async {
    await showCard(tester, canManage: false);
    expect(find.byKey(const Key('product-menu-7')), findsNothing);
    expect(find.byIcon(Icons.more_vert), findsNothing);

    // A long press opens nothing either.
    await tester.longPress(find.text('Lucky Me Pancit Canton'));
    await tester.pumpAndSettle();
    expect(find.byType(BottomSheet), findsNothing);
  });

  testWidgets('a manager or owner gets Edit, Update Stock and Delete', (tester) async {
    await showCard(tester, canManage: true);
    await tester.tap(find.byKey(const Key('product-menu-7')));
    await tester.pumpAndSettle();
    expect(find.text('Edit Product'), findsOneWidget);
    expect(find.text('Update Stock'), findsOneWidget);
    expect(find.text('Delete Product'), findsOneWidget);
  });

  testWidgets('with synced branches the owner chooses this branch or every branch', (tester) async {
    await showCard(tester, canManage: true, branchOnly: true);
    await tester.tap(find.byKey(const Key('product-menu-7')));
    await tester.pumpAndSettle();
    expect(find.text('Remove from this branch'), findsOneWidget);
    expect(find.text('Delete from every branch'), findsOneWidget);
    expect(find.text('Delete Product'), findsNothing);
  });

  testWidgets('a manager of a synced branch can only remove it from their branch', (tester) async {
    await showCard(tester, canManage: true, deleteEverywhere: false, branchOnly: true);
    await tester.tap(find.byKey(const Key('product-menu-7')));
    await tester.pumpAndSettle();
    expect(find.text('Remove from this branch'), findsOneWidget);
    expect(find.text('Delete from every branch'), findsNothing);

    await tester.tap(find.byKey(const Key('product-remove-branch')));
    await tester.pumpAndSettle();
    expect(find.text('Remove from this branch?'), findsOneWidget);
  });
}
