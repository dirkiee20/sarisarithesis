import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../core/api_client.dart';
import '../../core/owner_data_service.dart';
import '../../theme/owner_theme.dart';

/// Forgot password for owners who can't use email: the request goes to the
/// RetailPro team with a phone number. They call or text to check it's the
/// owner, then send a one-time link to choose a new password.
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key, this.email = ''});

  final String email;

  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  final _form = GlobalKey<FormState>();
  late final _email = TextEditingController(text: widget.email);
  final _store = TextEditingController();
  final _phone = TextEditingController();
  bool _sending = false;
  bool _sent = false;
  String? _error;

  static final _phonePattern = RegExp(r'^\+?[0-9][0-9 ()-]{5,22}[0-9]$');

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
      await apiClient.post('/auth/forgot-password', data: {
        'email': _email.text.trim(),
        'phone': _phone.text.trim(),
        'storeName': _store.text.trim(),
      });
      if (mounted) setState(() => _sent = true);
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
              children: _sent ? _done() : _ask(),
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _done() => [
        const Icon(Icons.mark_chat_read_outlined, size: 48, color: OwnerTheme.primary),
        const SizedBox(height: 14),
        Text('Request sent',
            key: const Key('forgot-password-sent'),
            textAlign: TextAlign.center,
            style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
        const SizedBox(height: 8),
        Text(
          'The RetailPro team will call or text ${_phone.text.trim()} to check it\'s you, then send a link to choose '
          'a new password. The link works once.',
          textAlign: TextAlign.center,
          style: GoogleFonts.inter(fontSize: 14, color: OwnerTheme.textSecondary, height: 1.45),
        ),
        const SizedBox(height: 20),
        FilledButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Back to sign in')),
      ];

  List<Widget> _ask() => [
        Text(
          'Tell us how to reach you. The RetailPro team will call or text to check it\'s you, then send a link to '
          'choose a new password.',
          style: GoogleFonts.inter(fontSize: 14, color: OwnerTheme.textSecondary, height: 1.45),
        ),
        const SizedBox(height: 18),
        Form(
          key: _form,
          child: Column(children: [
            TextFormField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(labelText: 'Email you sign in with'),
              validator: (v) => (v == null || !v.contains('@')) ? 'Enter the email you sign in with' : null,
            ),
            const SizedBox(height: 12),
            TextFormField(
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
              decoration: const InputDecoration(labelText: 'Phone number to reach you', hintText: 'e.g. 0917 123 4567'),
              validator: (v) =>
                  _phonePattern.hasMatch((v ?? '').trim()) ? null : 'Enter a phone number we can call or text',
            ),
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
            onPressed: _sending ? null : _send,
            child: Text(_sending ? 'Sending...' : 'Send request'),
          ),
        ),
        const SizedBox(height: 12),
        Text(
          'Cashiers and managers: ask your store owner to reset your password in the owner app.',
          textAlign: TextAlign.center,
          style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textMuted, height: 1.4),
        ),
      ];
}
