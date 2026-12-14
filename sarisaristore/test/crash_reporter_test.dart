import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/services/crash_reporter.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('a crash report carries the app, version, phone and stack', () async {
    final sent = <Map<String, dynamic>>[];
    final r = CrashReporter(enabled: true, send: (report, token) async => sent.add(report));
    await r.report(StateError('Bad state: no element'), StackTrace.current, uncaught: true);
    expect(sent, hasLength(1));
    expect(sent.single['app'], 'cashier');
    expect(sent.single['appVersion'], CrashReporter.appVersion);
    expect(sent.single['fatal'], true);
    expect(sent.single['message'], contains('no element'));
    expect(sent.single['stack'], isNotEmpty);
  });

  test('sends the sign-in token when there is one', () async {
    SharedPreferences.setMockInitialValues({'auth_token': 'abc'});
    String? seen;
    final r = CrashReporter(enabled: true, send: (_, token) async => seen = token);
    await r.report(Exception('x'), null, uncaught: false);
    expect(seen, 'abc');
  });

  test('the same crash is sent once, and at most a few per run', () async {
    var count = 0;
    final r = CrashReporter(enabled: true, maxPerRun: 3, send: (_, __) async => count++);
    final stack = StackTrace.current;
    await r.report(Exception('same'), stack, uncaught: false);
    await r.report(Exception('same'), stack, uncaught: false);
    expect(count, 1);
    for (var i = 0; i < 5; i++) {
      await r.report(Exception('crash $i'), stack, uncaught: false);
    }
    expect(count, 3);
  });

  test('a failed send never throws, and nothing is sent when switched off', () async {
    final failing = CrashReporter(enabled: true, send: (_, __) async => throw Exception('offline'));
    await failing.report(Exception('x'), null, uncaught: true);
    var count = 0;
    final off = CrashReporter(enabled: false, send: (_, __) async => count++);
    await off.report(Exception('x'), null, uncaught: true);
    expect(count, 0);
  });

  test('the built-in version matches pubspec.yaml', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    final version = RegExp(r'^version:\s*(\S+)', multiLine: true).firstMatch(pubspec)!.group(1);
    expect(CrashReporter.appVersion, version,
        reason: 'Update the default APP_VERSION in the crash reporter when the app version changes.');
  });
}
