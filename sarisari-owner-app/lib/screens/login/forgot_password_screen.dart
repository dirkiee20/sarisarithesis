import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/api_client.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';

/// How the owner wants to get back into their account.
enum ResetMethod { email, phone }

/// Sends a forgot-password request and returns the server's JSON reply.
typedef ForgotPasswordSender = Future<Map<String, dynamic>> Function(Map<String, dynamic> body);

Future<Map<String, dynamic>> _sendToServer(Map<String, dynamic> body) async {
  final res = await apiClient.post('/auth/forgot-password', data: body);
  final data = res.data;
  return data is Map<String, dynamic> ? data : <String, dynamic>{};
}

/// The body the server expects. Email is the default; a phone number goes
/// along only when the owner chose to be called or texted.
Map<String, dynamic> forgotPasswordBody({
  required ResetMethod method,
  required String email,
  String phone = '',
  String storeName = '',
}) =>
    {
      'email': email.trim(),
      'method': method.name,
      if (method == ResetMethod.phone) 'phone': phone.trim(),
      if (method == ResetMethod.phone) 'storeName': storeName.trim(),
    };

/// What the owner reads after sending. [delivery] is the server's reply:
/// 'email' (link emailed), 'phone' (team will call or text) or 'support'
/// (email isn't set up yet, so the team sends the link).
String forgotPasswordDoneText(String? delivery, {required String email, String phone = ''}) {
  switch (delivery) {
    case 'phone':
      return 'The RetailPro team will call or text $phone to check it\'s you, then send a link to choose '
          'a new password. The link works once.';
    case 'support':
      return 'We couldn\'t email you right away, so the RetailPro team will send a link to $email to choose '
          'a new password. The link works once.';
    default:
      return 'If $email has a RetailPro account, a link to choose a new password is on its way there. '
          'It works once, for 30 minutes. Check your spam folder if you don\'t see it in a few minutes.';
  }
}

/// Forgot password for owners. By default the reset link is emailed to the
/// account's own address. Owners who can't open that email can choose to
/// have the RetailPro team call or text them instead.
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key, this.email = '', this.send});

  final String email;

  /// For tests; defaults to the server.
  final ForgotPasswordSender? send;

  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _form = GlobalKey<FormState>();
  late final _email = TextEditingController(text: widget.email);
  final _store = TextEditingController();
  final _phone = TextEditingController();
  ResetMethod _method = ResetMethod.email;
  bool _sending = false;
  String? _delivery;
  String? _error;

  static final _phonePattern = RegExp(r'^\+?[0-9][0-9 ()-]{5,22}[0-9]$');

  bool get _byPhone => _method == ResetMethod.phone;

  @override
  void dispose() {
    _email.dispose();
    _store.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final reply = await (widget.send ?? _sendToServer)(forgotPasswordBody(
        method: _method,
        email: _email.text,
        phone: _phone.text,
        storeName: _store.text,
      ));
      final delivery = reply['delivery']?.toString();
      if (mounted) setState(() => _delivery = delivery ?? (_byPhone ? 'phone' : 'email'));
    } catch (e) {
      if (mounted) {
        setState(() => _error = OwnerDataService.errorMessage(e, fallback: 'Could not send the request. Try again.'));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(title: const Text('Forgot password'), backgroundColor: Colors.white, surfaceTintColor: Colors.transparent),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: _delivery != null ? _done() : _ask(),
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _done() => [
        Icon(_delivery == 'email' ? Icons.mark_email_read_outlined : Icons.mark_chat_read_outlined,
            size: 48, color: OwnerTheme.primary),
        const SizedBox(height: 14),
        Text(_delivery == 'email' ? 'Check your email' : 'Request sent',
            key: const Key('forgot-password-sent'),
            textAlign: TextAlign.center,
            style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
        const SizedBox(height: 8),
        Text(
          forgotPasswordDoneText(_delivery, email: _email.text.trim(), phone: _phone.text.trim()),
          key: const Key('forgot-password-done-text'),
          textAlign: TextAlign.center,
          style: GoogleFonts.inter(fontSize: 14, color: OwnerTheme.textSecondary, height: 1.45),
        ),
        const SizedBox(height: 20),
        FilledButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Back to sign in')),
      ];

  List<Widget> _ask() => [
        Text(
          _byPhone
              ? 'Tell us how to reach you. The RetailPro team will call or text to check it\'s you, then send a link '
                  'to choose a new password.'
              : 'Enter the email you sign in with. We\'ll email you a link to choose a new password.',
          key: const Key('forgot-password-intro'),
          style: GoogleFonts.inter(fontSize: 14, color: OwnerTheme.textSecondary, height: 1.45),
        ),
        const SizedBox(height: 18),
        Form(
          key: _form,
          child: Column(children: [
            TextFormField(
              key: const Key('forgot-password-email'),
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(labelText: 'Email you sign in with'),
              validator: (v) => (v == null || !v.contains('@')) ? 'Enter the email you sign in with' : null,
            ),
            if (_byPhone) ...[
              const SizedBox(height: 12),
              TextFormField(
                key: const Key('forgot-password-store'),
                controller: _store,
                maxLength: 120,
                decoration: const InputDecoration(labelText: 'Store name'),
                validator: (v) => (v == null || v.trim().isEmpty) ? 'Enter your store name' : null,
              ),
              const SizedBox(height: 4),
              TextFormField(
                key: const Key('forgot-password-phone'),
                controller: _phone,
                keyboardType: TextInputType.phone,
                decoration:
                    const InputDecoration(labelText: 'Phone number to reach you', hintText: 'e.g. 0917 123 4567'),
                validator: (v) =>
                    _phonePattern.hasMatch((v ?? '').trim()) ? null : 'Enter a phone number we can call or text',
              ),
            ],
          ]),
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(_error!, style: GoogleFonts.inter(color: OwnerTheme.error, fontSize: 13)),
        ],
        const SizedBox(height: 20),
        SizedBox(
          height: 50,
          child: ElevatedButton(
            key: const Key('forgot-password-send'),
            onPressed: _sending ? null : _send,
            child: Text(_sending
                ? 'Sending...'
                : _byPhone
                    ? 'Ask the team to call me'
                    : 'Email me a reset link'),
          ),
        ),
        const SizedBox(height: 8),
        TextButton(
          key: const Key('forgot-password-switch'),
          onPressed: _sending
              ? null
              : () => setState(() {
                    _method = _byPhone ? ResetMethod.email : ResetMethod.phone;
                    _error = null;
                  }),
          child: Text(_byPhone ? 'Email me a link instead' : 'Can\'t open your email? Get a call or text instead'),
        ),
        const SizedBox(height: 4),
        Text(
          'Cashiers and managers: ask your store owner to reset your password in the owner app.',
          textAlign: TextAlign.center,
          style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textMuted, height: 1.4),
        ),
      ];
}
