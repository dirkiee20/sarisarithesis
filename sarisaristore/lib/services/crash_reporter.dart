import 'dart:async';
import 'dart:ui' show PlatformDispatcher;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';

/// Sends crashes in this app to the SariSari Pro server, where admins see
/// them under System Health > Phone crashes.
///
/// It is best effort: a report that can't be sent is dropped, and nothing
/// here ever stops or slows the app. The server removes sign-in details,
/// emails and long numbers before saving a report.
class CrashReporter {
  CrashReporter({
    this.app = 'cashier',
    this.tokenKey = 'auth_token',
    this.enabled = !kDebugMode,
    this.maxPerRun = 10,
    Future<void> Function(Map<String, dynamic> report, String? token)? send,
  }) : _send = send ?? _post;

  /// Built into the app. Pass --dart-define=APP_VERSION=… to override; keep
  /// the default the same as the version in pubspec.yaml.
  static const String appVersion = String.fromEnvironment('APP_VERSION', defaultValue: '1.0.1+2');

  final String app;
  final String tokenKey;
  final bool enabled;
  final int maxPerRun;
  final Future<void> Function(Map<String, dynamic> report, String? token) _send;

  int _sent = 0;
  final Set<String> _seen = {};

  static CrashReporter? _installed;

  /// Catches errors from Flutter itself and errors nobody caught, and keeps
  /// whatever handled them before.
  static void install([CrashReporter? reporter]) {
    final r = reporter ?? CrashReporter();
    _installed = r;
    final previousFlutter = FlutterError.onError;
    FlutterError.onError = (details) {
      if (previousFlutter != null) {
        previousFlutter(details);
      } else {
        FlutterError.presentError(details);
      }
      if (details.silent) return;
      r.report(details.exception, details.stack, uncaught: false);
    };
    final previousPlatform = PlatformDispatcher.instance.onError;
    PlatformDispatcher.instance.onError = (error, stack) {
      r.report(error, stack, uncaught: true);
      return previousPlatform?.call(error, stack) ?? false;
    };
  }

  /// For errors the app catches but still wants admins to see.
  static Future<void> reportCaught(Object error, StackTrace? stack) =>
      _installed?.report(error, stack, uncaught: false) ?? Future.value();

  /// The report the server takes. [uncaught] errors went all the way up
  /// without being handled; they are marked fatal.
  Map<String, dynamic> build(Object error, StackTrace? stack, {required bool uncaught}) {
    final message = error.toString().trim();
    return {
      'app': app,
      'appVersion': appVersion,
      'platform': platformName,
      'fatal': uncaught,
      'message': message.isEmpty ? error.runtimeType.toString() : _clip(message, 500),
      if (stack != null) 'stack': _clip(stack.toString(), 8000),
    };
  }

  Future<void> report(Object error, StackTrace? stack, {required bool uncaught}) async {
    if (!enabled || _sent >= maxPerRun) return;
    final body = build(error, stack, uncaught: uncaught);
    // The same crash again in this run adds nothing new.
    final key = '${body['message']}|${(body['stack'] as String? ?? '').split('\n').take(3).join('|')}';
    if (!_seen.add(key)) return;
    _sent++;
    try {
      String? token;
      try {
        token = (await SharedPreferences.getInstance()).getString(tokenKey);
      } catch (_) {}
      await _send(body, (token == null || token.isEmpty) ? null : token);
    } catch (_) {
      // Never let reporting a crash cause another one.
    }
  }

  static String get platformName {
    if (kIsWeb) return 'web';
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'android';
      case TargetPlatform.iOS:
        return 'ios';
      case TargetPlatform.windows:
        return 'windows';
      case TargetPlatform.macOS:
        return 'macos';
      case TargetPlatform.linux:
        return 'linux';
      default:
        return 'other';
    }
  }

  static String _clip(String text, int max) => text.length <= max ? text : text.substring(0, max);

  // A separate client with no sign-in refresh, so a crash report can never
  // start a loop of requests.
  static final Dio _dio = Dio(BaseOptions(
    baseUrl: ApiClient.baseUrl,
    connectTimeout: const Duration(seconds: 5),
    receiveTimeout: const Duration(seconds: 5),
    headers: {'Content-Type': 'application/json'},
  ));

  static Future<void> _post(Map<String, dynamic> report, String? token) async {
    await _dio.post(
      '/crash-reports',
      data: report,
      options: Options(headers: {if (token != null) 'Authorization': 'Bearer $token'}),
    );
  }
}
