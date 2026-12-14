// Counter notices and the ownership transfer request, as the cashier app
// reads them from the server.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/services/platform_notice_service.dart';
import 'package:sarisari_pro/widgets/platform_notices_bar.dart';

class _FakeService extends PlatformNoticeService {
  _FakeService(this.data);
  final PlatformNotices data;
  final dismissed = <String>[];

  @override
  Future<PlatformNotices> load() async => data;

  @override
  Future<void> dismiss(String id) async => dismissed.add(id);
}

void main() {
  test('a counter notice reads from the server', () {
    final n = CounterNotice.fromJson({
      'id': 'a1',
      'title': 'Maintenance tonight',
      'message': 'Sync pauses from 1 to 2 AM.',
      'type': 'maintenance',
      'typeLabel': 'Maintenance',
      'priority': 'critical',
    })!;
    expect(n.critical, isTrue);
    expect(counterNoticeIcon(n), Icons.build_circle_outlined);
    expect(CounterNotice.fromJson({'title': 'no id'}), isNull);
  });

  test('only the new owner side shows a transfer here', () {
    final raw = {
      'id': 't1',
      'status': 'owner_approved',
      'businessName': 'Ana Store',
      'from': {'name': 'Ana'},
      'ownerApprovedAt': '2026-12-13T08:00:00Z',
    };
    final t = StaffTransfer.fromJson(raw, 'new_owner')!;
    expect(t.fromName, 'Ana');
    expect(t.ownerApproved, isTrue);
    expect(t.acceptedByMe, isFalse);
    expect(StaffTransfer.fromJson(raw, 'owner'), isNull);
    expect(StaffTransfer.fromJson(null, null), isNull);
  });

  testWidgets('notices show, and a normal one can be hidden', (tester) async {
    final service = _FakeService(const PlatformNotices(notices: [
      CounterNotice(id: 'a1', title: 'Maintenance tonight', message: 'Sync pauses.', type: 'maintenance', typeLabel: 'Maintenance', priority: 'normal'),
      CounterNotice(id: 'a2', title: 'Service down', message: 'Sales still save.', type: 'interruption', typeLabel: 'Service interruption', priority: 'critical'),
    ]));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: PlatformNoticesBar(service: service))));
    await tester.pumpAndSettle();
    expect(find.text('Maintenance tonight'), findsOneWidget);
    expect(find.text('Service down'), findsOneWidget);
    // Only the normal notice has a hide button.
    expect(find.byTooltip('Hide'), findsOneWidget);
    await tester.tap(find.byTooltip('Hide'));
    await tester.pumpAndSettle();
    expect(find.text('Maintenance tonight'), findsNothing);
    expect(service.dismissed, ['a1']);
  });

  testWidgets('a transfer request asks for review and the password', (tester) async {
    final service = _FakeService(const PlatformNotices(
      transfer: StaffTransfer(id: 't1', status: 'pending', fromName: 'Ana', businessName: 'Ana Store'),
    ));
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: PlatformNoticesBar(service: service))));
    await tester.pumpAndSettle();
    expect(find.text('You have been asked to become the owner'), findsOneWidget);
    await tester.tap(find.text('Review'));
    await tester.pumpAndSettle();
    final accept = find.widgetWithText(FilledButton, 'Accept');
    expect(tester.widget<FilledButton>(accept).onPressed, isNull);
    await tester.tap(find.byType(Checkbox));
    await tester.enterText(find.byType(TextField), 'secret123');
    await tester.pump();
    expect(tester.widget<FilledButton>(accept).onPressed, isNotNull);
  });
}
