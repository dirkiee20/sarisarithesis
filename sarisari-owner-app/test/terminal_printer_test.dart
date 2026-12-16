import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/terminal_printer.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  tearDown(
      () => messenger.setMockMethodCallHandler(TerminalPrinter.channel, null));
  for (final width in [58, 80]) {
    test('builds a $width mm sales report offline', () async {
      final pdf = await TerminalPrinter.document([
        'Sales report · Main',
        'Jun 1 – Jun 5',
        '',
        'Sales: ₱1,200.00',
        ...List.filled(40, 'Product sold')
      ], width);
      expect(String.fromCharCodes(pdf.take(4)), '%PDF');
    });
  }

  testWidgets('report goes to built-in printer only when selected',
      (tester) async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(TerminalPrinter.channel, (call) async {
      calls.add(call);
      return true;
    });
    await tester.pumpWidget(MaterialApp(
        home: Builder(
            builder: (context) => TextButton(
                onPressed: () => TerminalPrinter.show(context,
                    report: ['Sales report', 'Today', 'Sales: ₱300']),
                child: const Text('Open')))));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
    expect(calls.single.method, 'available');
    await tester.tap(find.text('Built-in SUNMI'));
    await tester.pumpAndSettle();
    expect(calls.last.method, 'print');
    expect(calls.last.arguments, isA<Uint8List>());
    expect(calls.length, 2);
  });
}
