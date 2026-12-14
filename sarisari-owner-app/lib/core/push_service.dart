import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../routes/app_routes.dart';
import '../screens/support/ticket_screen.dart';
import 'api_client.dart';
import 'crash_reporter.dart';
import 'notification_service.dart';

/// The Firebase project the server sends pushes through. Set these with
/// --dart-define when building the Android app, from the Firebase console
/// (Project settings > Your apps > the Android app).
class PushConfig {
  static const apiKey = String.fromEnvironment('FIREBASE_API_KEY');
  static const appId = String.fromEnvironment('FIREBASE_APP_ID');
  static const senderId = String.fromEnvironment('FIREBASE_SENDER_ID');
  static const projectId = String.fromEnvironment('FIREBASE_PROJECT_ID');

  static bool get isSet => apiKey.isNotEmpty && appId.isNotEmpty && senderId.isNotEmpty && projectId.isNotEmpty;

  /// Pushes are for the Android phone app. The web and Windows apps show
  /// the same notices in the bell instead.
  static bool get supported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
}

/// Where a tapped push opens: the ticket for support replies, otherwise
/// the notifications screen (transfers, warnings, announcements).
String? ticketToOpen(Map<String, dynamic> data) {
  final id = '${data['ticketId'] ?? ''}'.trim();
  return id.isEmpty ? null : id;
}

/// Puts SariSari Pro notices on the owner's phone: support replies,
/// ownership transfers, account warnings and announcements. Does nothing
/// until the Firebase settings are built in.
class PushService {
  PushService._();
  static final PushService instance = PushService._();

  bool _started = false;
  bool _ready = false;
  String? _deviceToken;
  GlobalKey<NavigatorState>? _navigatorKey;

  Future<void> start(GlobalKey<NavigatorState> navigatorKey) async {
    if (_started || !PushConfig.supported || !PushConfig.isSet) return;
    _started = true;
    _navigatorKey = navigatorKey;
    try {
      await Firebase.initializeApp(
        options: const FirebaseOptions(
          apiKey: PushConfig.apiKey,
          appId: PushConfig.appId,
          messagingSenderId: PushConfig.senderId,
          projectId: PushConfig.projectId,
        ),
      );
      _ready = true;
      final messaging = FirebaseMessaging.instance;
      messaging.onTokenRefresh.listen((token) => _register(token));
      // While the app is open, the bell updates instead of a banner.
      FirebaseMessaging.onMessage.listen((_) => const NotificationService().refreshUnreadCount().catchError((_) => 0));
      FirebaseMessaging.onMessageOpenedApp.listen(_open);
      final first = await messaging.getInitialMessage();
      if (first != null) {
        // Let the opening screen finish before showing the notice.
        Future.delayed(const Duration(seconds: 3), () => _open(first));
      }
      await signedIn();
    } catch (e, s) {
      CrashReporter.reportCaught(e, s);
    }
  }

  /// After signing in (and on start when already signed in): ask to show
  /// notifications and tell the server where to send them.
  Future<void> signedIn() async {
    if (!_ready) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      if ((prefs.getString('owner_token') ?? '').isEmpty) return;
      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) return;
      final token = await messaging.getToken();
      if (token != null) await _register(token);
    } catch (e, s) {
      CrashReporter.reportCaught(e, s);
    }
  }

  /// Before signing out, while the sign-in still works: stop pushes to
  /// this phone.
  Future<void> signingOut() async {
    final token = _deviceToken;
    if (!_ready || token == null) return;
    try {
      await apiClient
          .delete('/push/devices', data: {'token': token})
          .timeout(const Duration(seconds: 5));
    } catch (_) {
      // The server also turns off phones that stop answering.
    }
    _deviceToken = null;
  }

  Future<void> _register(String token) async {
    final prefs = await SharedPreferences.getInstance();
    if ((prefs.getString('owner_token') ?? '').isEmpty) return;
    try {
      await apiClient.post('/push/devices', data: {'token': token, 'platform': 'android'});
      _deviceToken = token;
    } catch (_) {
      // Tried again on the next start or sign-in.
    }
  }

  void _open(RemoteMessage message) {
    final nav = _navigatorKey?.currentState;
    if (nav == null) return;
    final ticketId = ticketToOpen(message.data);
    if (ticketId != null) {
      nav.push(MaterialPageRoute(builder: (_) => TicketScreen(ticketId: ticketId)));
    } else {
      nav.pushNamed(AppRoutes.notifications);
    }
  }
}
