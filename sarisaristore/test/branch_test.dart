import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/presentation/account_screen/account_screen.dart';
import 'package:sarisari_pro/services/device_branch_service.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sizer/sizer.dart';

const poblacion = BranchAssignment(from: '2026-12-01', id: 'b1', name: 'Poblacion');
const market = BranchAssignment(from: '2026-12-05', id: 'b2', name: 'Public Market');

void main() {
  group('phone branch history', () {
    test('each day uses the branch the phone was in that day', () {
      final history = [poblacion, market];
      expect(branchForDate(history, '2026-11-30'), isNull); // before any choice: main branch
      expect(branchForDate(history, '2026-12-01')?.name, 'Poblacion');
      expect(branchForDate(history, '2026-12-04')?.name, 'Poblacion');
      expect(branchForDate(history, '2026-12-05')?.name, 'Public Market');
      expect(branchForDate(history, '2026-12-09')?.name, 'Public Market');
    });

    test('changing branch keeps earlier days and replaces a same-day choice', () {
      const sameDay = BranchAssignment(from: '2026-12-05', id: 'b3', name: 'Highway');
      final history = withBranchFrom([poblacion, market], sameDay);
      expect(history.map((e) => e.name), ['Poblacion', 'Highway']);
      expect(branchForDate(history, '2026-12-03')?.name, 'Poblacion');
    });

    test('history is saved on the phone', () async {
      SharedPreferences.setMockInitialValues({});
      final service = DeviceBranchService();
      await service.setCurrent(const BranchOption(id: 'b2', name: 'Public Market', isMain: false));
      expect((await service.current())?.name, 'Public Market');
      expect(await service.branchIdFor(DateTime.now()), 'b2');
      expect(await service.branchIdFor(DateTime.now().subtract(const Duration(days: 1))), isNull);
    });
  });

  group('account screen', () {
    Future<void> pump(WidgetTester tester) async {
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(Sizer(
        builder: (context, orientation, deviceType) => const MaterialApp(home: AccountScreen()),
      ));
      await tester.pump(const Duration(milliseconds: 500));
    }

    testWidgets('staff see the branch they were assigned', (tester) async {
      SharedPreferences.setMockInitialValues({
        'auth_user_name': 'Ben Dela Cruz',
        'auth_user_role': 'cashier',
        'auth_tenant_name': "Aling Nena's Sari-Sari Store",
        'auth_branch_name': 'Public Market',
      });
      await pump(tester);
      expect(find.text('Your Branch'), findsOneWidget);
      expect(find.text('Public Market'), findsOneWidget);
      expect(find.text("This phone's branch"), findsNothing);
    });

    testWidgets("owners choose this phone's branch", (tester) async {
      SharedPreferences.setMockInitialValues({
        'auth_user_name': 'Nena Cruz',
        'auth_user_role': 'owner',
        'auth_tenant_name': "Aling Nena's Sari-Sari Store",
        'device_branch_history':
            '[{"from":"2026-12-01","id":"b3","name":"Highway Junction"}]',
      });
      await pump(tester);
      expect(find.text("This phone's branch"), findsOneWidget);
      expect(find.text('Highway Junction'), findsOneWidget);
      expect(find.text('Your Branch'), findsNothing);
    });
  });
}
