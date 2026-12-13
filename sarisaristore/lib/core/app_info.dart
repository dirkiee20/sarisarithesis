import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'app_version.dart';

/// The app's name and version, for About SariSari Pro.
class AppInfo {
  AppInfo._();

  static const String name = 'SariSari Pro';
  static const String edition = 'Cashier';

  /// The version in pubspec.yaml (test/app_settings_test.dart checks both).
  /// On Android the installed app's own version is read instead.
  static const String version = kAppVersion;
  static const int buildNumber = 2;

  static const MethodChannel _channel = MethodChannel('com.sarisaripro/browser');

  /// The installed version: from Android itself, otherwise the one this
  /// build was made with.
  static Future<String> installedVersion() async {
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      try {
        final info = await _channel.invokeMapMethod<String, Object?>('appVersion');
        final name = info?['versionName'];
        final code = info?['versionCode'];
        if (name is String && name.isNotEmpty) {
          return code == null ? name : '$name (build $code)';
        }
      } catch (_) {
        // Older app builds don't answer; fall back below.
      }
    }
    return '$version (build $buildNumber)';
  }
}
