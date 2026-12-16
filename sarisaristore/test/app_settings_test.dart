import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_pro/core/app_info.dart';
import 'package:sarisari_pro/presentation/settings/help_center_screen.dart';
import 'package:sarisari_pro/presentation/settings/help_content.dart';
import 'package:sarisari_pro/services/app_alerts.dart';
import 'package:sarisari_pro/services/app_settings.dart';
import 'package:sarisari_pro/services/utang_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/test_fonts.dart';

void main() {
  setUpAll(serveInterFontForTests);

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AppSettings.instance.resetForTesting();
  });

  test('About shows the version in pubspec.yaml', () {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    final line = RegExp(r'^version:\s*(\S+)', multiLine: true).firstMatch(pubspec)!.group(1)!;
    expect(line, '${AppInfo.version}+${AppInfo.buildNumber}');
  });

  group('AppSettings', () {
    test('defaults: alerts on, vibrate off, default text', () async {
      await AppSettings.instance.load();
      expect(AppSettings.instance.lowStockAlerts, isTrue);
      expect(AppSettings.instance.utangReminders, isTrue);
      expect(AppSettings.instance.syncAlerts, isTrue);
      expect(AppSettings.instance.vibrate, isFalse);
      expect(AppSettings.instance.textScale, 1.0);
      expect(AppSettings.instance.boldText, isFalse);
    });

    test('choices are saved and read back', () async {
      await AppSettings.instance.setLowStockAlerts(false);
      await AppSettings.instance.setTextScale(1.2);
      await AppSettings.instance.setBoldText(true);
      AppSettings.instance.resetForTesting();
      await AppSettings.instance.load();
      expect(AppSettings.instance.lowStockAlerts, isFalse);
      expect(AppSettings.instance.textScale, 1.2);
      expect(AppSettings.instance.textSizeLabel, 'Extra large');
      expect(AppSettings.instance.boldText, isTrue);
    });

    test('an unknown saved text size falls back to the default', () async {
      SharedPreferences.setMockInitialValues({'settings_text_scale': 3.0});
      await AppSettings.instance.load();
      expect(AppSettings.instance.textScale, 1.0);
    });

    test('signing out keeps the settings and forgets the session', () async {
      SharedPreferences.setMockInitialValues({
        'auth_token': 'abc',
        'auth_user_name': 'Ana',
        'settings_bold_text': true,
      });
      final prefs = await SharedPreferences.getInstance();
      await AppSettings.clearSessionKeepSettings(prefs);
      expect(prefs.getKeys(), {'settings_bold_text'});
    });
  });

  group('alert wording', () {
    test('low stock names the product and what is left', () {
      expect(AppAlerts.lowStockMessage([]), isNull);
      expect(AppAlerts.lowStockMessage([const LowStockItem('Coke 1L', 3)]), 'Low stock: Coke 1L has 3 left.');
      expect(
        AppAlerts.lowStockMessage([const LowStockItem('Rice', 0), const LowStockItem('Eggs', 4)]),
        'Low stock: Rice is out of stock, and Eggs has 4 left.',
      );
      expect(
        AppAlerts.lowStockMessage(
            [const LowStockItem('A', 1), const LowStockItem('B', 2), const LowStockItem('C', 5)]),
        'Low stock: A has 1 left, and 2 more sold products are low.',
      );
    });

    test('utang reminder counts who owes, who is over the limit, who went quiet', () {
      final now = DateTime(2026, 12, 13);
      final owing = [
        Customer(id: '1', name: 'Ana', balance: 500, creditLimit: 300, lastActivityAt: DateTime(2026, 12, 12)),
        Customer(id: '2', name: 'Ben', balance: 750, lastActivityAt: DateTime(2026, 11, 1)),
        const Customer(id: '3', name: 'Cora', balance: 0),
      ];
      expect(
        AppAlerts.utangMessage(owing, now),
        '2 customers owe ₱1,250.00 in utang. 1 is over their limit, 1 has had no payment or purchase in 30 days.',
      );
      expect(AppAlerts.utangMessage([const Customer(id: '3', name: 'Cora', balance: 0)], now), isNull);
      expect(AppAlerts.utangMessage([Customer(id: '1', name: 'Ana', balance: 20, lastActivityAt: now)], now),
          '1 customer owes ₱20.00 in utang.');
    });

    test('connection alerts only when the connection changes', () {
      expect(AppAlerts.connectionMessage(wasOnline: null, online: false, hadPending: false, pending: 0), isNull);
      expect(AppAlerts.connectionMessage(wasOnline: true, online: true, hadPending: false, pending: 0), isNull);
      expect(AppAlerts.connectionMessage(wasOnline: true, online: false, hadPending: false, pending: 0),
          startsWith("You're offline."));
      expect(AppAlerts.connectionMessage(wasOnline: false, online: true, hadPending: true, pending: 0),
          'Back online. Sales made offline have been sent.');
      expect(AppAlerts.connectionMessage(wasOnline: false, online: true, hadPending: true, pending: 3),
          'Back online. Sending 3 waiting changes.');
      expect(AppAlerts.connectionMessage(wasOnline: true, online: false, hadPending: false, pending: 0, web: true),
          isNull);
    });
  });

  group('Help Center', () {
    test('search matches every word in the question or answer', () {
      const article = HelpArticle('How do I record an utang payment?', 'Open the customer and tap Record payment.');
      expect(article.matches(''), isTrue);
      expect(article.matches('utang payment'), isTrue);
      expect(article.matches('RECORD'), isTrue);
      expect(article.matches('receipt'), isFalse);
    });

    test('every topic has answers', () {
      expect(helpTopics, isNotEmpty);
      for (final topic in helpTopics) {
        expect(topic.articles, isNotEmpty, reason: topic.title);
      }
    });

    testWidgets('searching shows only matching answers', (tester) async {
      await tester.pumpWidget(const MaterialApp(home: HelpCenterScreen()));
      expect(find.text('How do I sell something?'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('help-search')), 'credit limit');
      await tester.pumpAndSettle();
      expect(find.text('What is a credit limit?'), findsOneWidget);
      expect(find.text('How do I sell something?'), findsNothing);
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await tester.pump();
    });
  });
}
