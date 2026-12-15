// Forgot password: email is the default; a call or text only when chosen.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:sarisari_owner/screens/login/forgot_password_screen.dart';

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  test('the email request carries no phone number', () {
    expect(
      forgotPasswordBody(method: ResetMethod.email, email: ' a@b.com ', phone: '0917 123 4567', storeName: 'S'),
      {'email': 'a@b.com', 'method': 'email'},
    );
    expect(
      forgotPasswordBody(method: ResetMethod.phone, email: 'a@b.com', phone: ' 0917 123 4567 ', storeName: ' S '),
      {'email': 'a@b.com', 'method': 'phone', 'phone': '0917 123 4567', 'storeName': 'S'},
    );
  });

  test('the done message follows what the server did', () {
    expect(forgotPasswordDoneText('email', email: 'a@b.com'), contains('on its way'));
    expect(forgotPasswordDoneText('phone', email: 'a@b.com', phone: '0917'), contains('call or text 0917'));
    expect(forgotPasswordDoneText('support', email: 'a@b.com'), contains('RetailPro team will send a link to a@b.com'));
  });

  Future<List<Map<String, dynamic>>> pumpScreen(WidgetTester tester, String delivery) async {
    final sent = <Map<String, dynamic>>[];
    await tester.pumpWidget(MaterialApp(
      home: ForgotPasswordScreen(
        email: 'owner@store.test',
        send: (body) async {
          sent.add(body);
          return {'delivery': delivery};
        },
      ),
    ));
    return sent;
  }

  testWidgets('by default it asks only for the email and emails a link', (tester) async {
    final sent = await pumpScreen(tester, 'email');
    expect(find.byKey(const Key('forgot-password-phone')), findsNothing);
    expect(find.text('Email me a reset link'), findsOneWidget);

    await tester.tap(find.byKey(const Key('forgot-password-send')));
    await tester.pump();
    expect(sent.single, {'email': 'owner@store.test', 'method': 'email'});
    expect(find.text('Check your email'), findsOneWidget);
  });

  testWidgets('a call or text happens only when the owner chooses it', (tester) async {
    final sent = await pumpScreen(tester, 'phone');
    await tester.tap(find.byKey(const Key('forgot-password-switch')));
    await tester.pump();
    expect(find.byKey(const Key('forgot-password-phone')), findsOneWidget);

    // The phone number is needed once they choose phone.
    await tester.tap(find.byKey(const Key('forgot-password-send')));
    await tester.pump();
    expect(sent, isEmpty);

    await tester.enterText(find.byKey(const Key('forgot-password-store')), 'Goldilocks');
    await tester.enterText(find.byKey(const Key('forgot-password-phone')), '0917 555 0100');
    await tester.tap(find.byKey(const Key('forgot-password-send')));
    await tester.pump();
    expect(sent.single['method'], 'phone');
    expect(sent.single['phone'], '0917 555 0100');
    expect(find.text('Request sent'), findsOneWidget);
  });
}
