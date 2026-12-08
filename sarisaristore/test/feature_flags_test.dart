import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/core/feature_flags.dart';
import 'package:sarisari_pro/presentation/stock_management_tab/stock_management_tab.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sizer/sizer.dart';

void main() {
  test('restock by photo is switched off by default', () {
    expect(FeatureFlags.photoRestock, isFalse);
  });

  testWidgets('stock screen has no photo restock button while the feature is off', (tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      Sizer(
        builder: (context, orientation, deviceType) =>
            const MaterialApp(home: StockManagementTab()),
      ),
    );
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('Stock Management'), findsOneWidget);
    expect(find.text('Add Product'), findsWidgets);
    expect(find.byTooltip('Restock by photo'), findsNothing);
    expect(find.byIcon(Icons.photo_camera), findsNothing);
  });
}
