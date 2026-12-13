import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'package:sarisari_owner/core/app_version.dart';

void main() {
  test('the version on screen matches pubspec.yaml', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    final match = RegExp(r'^version:\s*([^+\s]+)', multiLine: true)
        .firstMatch(pubspec);
    expect(match, isNotNull);
    expect(kAppVersion, match!.group(1));
  });
}
