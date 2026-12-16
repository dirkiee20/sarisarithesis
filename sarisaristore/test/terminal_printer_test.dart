import 'package:flutter/material.dart';
import 'package:sarisari_pro/presentation/receipt/printer_setup.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/services/thermal_printer.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  setUp(() {
    SharedPreferences.setMockInitialValues(
        {'auth_tenant_id': 'store', 'auth_branch_id': 'main'});
  });
  tearDown(
      () => messenger.setMockMethodCallHandler(ThermalPrinter.channel, null));

  test(
      'detects terminal only for unconfigured branches and preserves overrides',
      () async {
    messenger.setMockMethodCallHandler(
        ThermalPrinter.channel, (call) async => true);
    expect(await ThermalPrinter.address(), ThermalPrinter.builtIn);
    await ThermalPrinter.configure('');
    expect(await ThermalPrinter.address(), '');
    await ThermalPrinter.configure('192.168.1.50');
    expect(await ThermalPrinter.address(), '192.168.1.50');
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('auth_branch_id', 'other');
    expect(await ThermalPrinter.address(), ThermalPrinter.builtIn);
    await expectLater(ThermalPrinter.configure('8.8.8.8'), throwsArgumentError);
  });
  test('no service falls back to system dialog', () async {
    expect(await ThermalPrinter.address(), '');
  });
  test('one PDF submission and no retry on paper error', () async {
    final bytes = Uint8List.fromList([37, 80, 68, 70]);
    var calls = 0;
    messenger.setMockMethodCallHandler(ThermalPrinter.channel, (call) async {
      calls++;
      expect(call.method, 'print');
      expect(call.arguments, bytes);
      throw PlatformException(code: 'printer', message: 'Out of paper');
    });
    await expectLater(ThermalPrinter.send(ThermalPrinter.builtIn, bytes, 58),
        throwsA(isA<PlatformException>()));
    expect(calls, 1);
  });

  testWidgets('test button sends a sample PDF with no sale on a small terminal',
      (tester) async {
    tester.view.physicalSize = const Size(320, 480);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final jobs = <MethodCall>[];
    messenger.setMockMethodCallHandler(ThermalPrinter.channel, (call) async {
      if (call.method == 'print') jobs.add(call);
      return true;
    });
    await tester.pumpWidget(MaterialApp(
        home: Builder(
            builder: (context) => Scaffold(
                body: TextButton(
                    onPressed: () => setupPrinter(context),
                    child: const Text('Open'))))));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(find.text('Built-in SUNMI'), findsOneWidget);
    expect(jobs, isEmpty);
    await tester.ensureVisible(find.text('Test print'));
    await tester.tap(find.text('Test print'));
    await tester.pumpAndSettle();
    expect(String.fromCharCodes((jobs.single.arguments as Uint8List).take(4)),
        '%PDF');
    expect(find.textContaining('Test sent'), findsOneWidget);
  });
}
