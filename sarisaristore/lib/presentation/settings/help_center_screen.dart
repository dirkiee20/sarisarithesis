import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/api_client.dart';
import '../../core/app_export.dart';
import 'help_content.dart';
import 'settings_widgets.dart';

/// Account > Help Center: how-to answers and a way to message support.
class HelpCenterScreen extends StatefulWidget {
  const HelpCenterScreen({super.key});

  @override
  State<HelpCenterScreen> createState() => _HelpCenterScreenState();
}

class _HelpCenterScreenState extends State<HelpCenterScreen> {
  final _search = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final topics = [
      for (final topic in helpTopics)
        HelpTopic(topic.title, topic.icon, topic.articles.where((a) => a.matches(_query)).toList()),
    ].where((t) => t.articles.isNotEmpty).toList();

    return SettingsPage(
      title: 'Help Center',
      children: [
        TextField(
          key: const Key('help-search'),
          controller: _search,
          onChanged: (v) => setState(() => _query = v),
          decoration: InputDecoration(
            hintText: 'Search help, like "utang" or "receipt"',
            prefixIcon: const Icon(Icons.search_rounded),
            suffixIcon: _query.isEmpty
                ? null
                : IconButton(
                    tooltip: 'Clear',
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () {
                      _search.clear();
                      setState(() => _query = '');
                    },
                  ),
            filled: true,
            fillColor: Colors.white,
            contentPadding: const EdgeInsets.symmetric(vertical: 12),
            border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: settingsBorder)),
            enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: settingsBorder)),
          ),
        ),
        const SizedBox(height: 18),
        if (topics.isEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 18),
            child: Text('No answers match "${_query.trim()}". Try another word, or message support below.',
                style: GoogleFonts.inter(fontSize: 13.5, color: settingsMuted)),
          ),
        for (final topic in topics)
          SettingsSection(
            title: topic.title,
            children: [
              for (final article in topic.articles)
                _ArticleTile(
                  icon: topic.icon,
                  article: article,
                  // Searching opens the answers that match.
                  initiallyExpanded: _query.trim().isNotEmpty,
                ),
            ],
          ),
        const _ContactCard(),
      ],
    );
  }
}

class _ArticleTile extends StatelessWidget {
  const _ArticleTile({required this.icon, required this.article, required this.initiallyExpanded});

  final IconData icon;
  final HelpArticle article;
  final bool initiallyExpanded;

  @override
  Widget build(BuildContext context) {
    return Theme(
      data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
      child: Material(type:MaterialType.transparency,child: ExpansionTile(
        // A new key when searching starts or stops, so the open state follows.
        key: PageStorageKey('${article.question}-$initiallyExpanded'),
        initiallyExpanded: initiallyExpanded,
        tilePadding: const EdgeInsets.symmetric(horizontal: 14),
        childrenPadding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
        expandedCrossAxisAlignment: CrossAxisAlignment.start,
        leading: Icon(icon, size: 19, color: const Color(0xFF94A3B8)),
        title: Text(article.question,
            style: GoogleFonts.inter(fontSize: 13.5, fontWeight: FontWeight.w600, color: settingsText)),
        children: [
          Text(article.answer, style: GoogleFonts.inter(fontSize: 13, color: const Color(0xFF475569), height: 1.45)),
        ],
      )),
    );
  }
}

class _ContactCard extends StatelessWidget {
  const _ContactCard();

  @override
  Widget build(BuildContext context) {
    return SettingsSection(
      title: 'Still need help?',
      children: [
        Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Message the RetailPro team',
                  style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700, color: settingsText)),
              const SizedBox(height: 4),
              Text('Your message goes to the support team, and they reply by email. It needs internet.',
                  style: GoogleFonts.inter(fontSize: 12.5, color: settingsMuted, height: 1.35)),
              const SizedBox(height: 12),
              ElevatedButton.icon(
                key: const Key('contact-support'),
                onPressed: () => showContactSupport(context),
                icon: const Icon(Icons.mail_outline_rounded, size: 19),
                label: Text('Message support', style: GoogleFonts.inter(fontWeight: FontWeight.w600)),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF4F46E5),
                  foregroundColor: Colors.white,
                  elevation: 0,
                  padding: const EdgeInsets.symmetric(vertical: 13),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// Opens the support form: a sheet on a phone, a dialog on a wide screen.
Future<void> showContactSupport(BuildContext context) async {
  final wide = MediaQuery.sizeOf(context).width >= 600;
  final sent = wide
      ? await showDialog<String>(
          context: context,
          builder: (_) => Dialog(
            insetPadding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 520),
              child: const ContactSupportForm(),
            ),
          ),
        )
      : await showModalBottomSheet<String>(
          context: context,
          isScrollControlled: true,
          showDragHandle: true,
          backgroundColor: Colors.white,
          builder: (_) => const ContactSupportForm(),
        );
  if (sent != null && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(sent)));
  }
}

/// Topics the support team sorts messages by (the website's form uses the
/// same values).
const Map<String, String> supportTopics = {
  'general': 'Using the app',
  'account': 'Account and branch setup',
  'billing': 'Billing and payment',
};

class ContactSupportForm extends StatefulWidget {
  const ContactSupportForm({super.key, this.dio});

  /// Tests pass their own; the app uses the server client.
  final Dio? dio;

  @override
  State<ContactSupportForm> createState() => _ContactSupportFormState();
}

class _ContactSupportFormState extends State<ContactSupportForm> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _subject = TextEditingController();
  final _message = TextEditingController();
  String _topic = 'general';
  bool _sending = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    SharedPreferences.getInstance().then((prefs) {
      if (!mounted) return;
      if (_name.text.isEmpty) _name.text = prefs.getString('auth_user_name') ?? '';
      if (_email.text.isEmpty) _email.text = prefs.getString('auth_user_email') ?? '';
    });
  }

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _subject.dispose();
    _message.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final prefs = await SharedPreferences.getInstance();
      final store = prefs.getString('auth_tenant_name');
      final body = _message.text.trim();
      final response = await (widget.dio ?? apiClient).post('/public/support', data: {
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'topic': _topic,
        'subject': _subject.text.trim(),
        // The support team sees which store and app it came from.
        'message': store == null || store.isEmpty ? '$body\n\n(Sent from the cashier app)' : '$body\n\n(Sent from the cashier app, store: $store)',
      });
      if (!mounted) return;
      final data = response.data;
      Navigator.of(context).pop(data is Map && data['message'] is String
          ? data['message'] as String
          : 'Message sent. The support team will reply by email.');
    } on DioException catch (e) {
      final data = e.response?.data;
      String message;
      if (data is Map && data['errors'] is List && (data['errors'] as List).isNotEmpty) {
        final first = (data['errors'] as List).first;
        message = first is Map && first['msg'] != null ? '${first['msg']}' : 'Check the form and try again.';
      } else if (e.response == null) {
        message = 'No internet connection. Connect and try again.';
      } else {
        message = 'The message could not be sent. Try again in a moment.';
      }
      if (mounted) setState(() => _error = message);
    } catch (_) {
      if (mounted) setState(() => _error = 'The message could not be sent. Try again in a moment.');
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  InputDecoration _field(String label, {String? hint}) => InputDecoration(
        labelText: label,
        hintText: hint,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
        isDense: true,
      );

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.viewInsetsOf(context).bottom;
    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(20, 8, 20, 20 + bottom),
        child: Form(
          key: _form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Message support', style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              Text('The team replies to the email address below.',
                  style: GoogleFonts.inter(fontSize: 12.5, color: settingsMuted)),
              const SizedBox(height: 16),
              TextFormField(
                key: const Key('support-name'),
                controller: _name,
                decoration: _field('Your name'),
                textInputAction: TextInputAction.next,
                validator: (v) => (v ?? '').trim().length < 2 ? 'Enter your name' : null,
              ),
              const SizedBox(height: 12),
              TextFormField(
                key: const Key('support-email'),
                controller: _email,
                decoration: _field('Email for the reply'),
                keyboardType: TextInputType.emailAddress,
                textInputAction: TextInputAction.next,
                validator: (v) =>
                    RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch((v ?? '').trim()) ? null : 'Enter a valid email',
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                key: const Key('support-topic'),
                initialValue: _topic,
                decoration: _field('Topic'),
                items: [
                  for (final entry in supportTopics.entries)
                    DropdownMenuItem(value: entry.key, child: Text(entry.value)),
                ],
                onChanged: (v) => setState(() => _topic = v ?? 'general'),
              ),
              const SizedBox(height: 12),
              TextFormField(
                key: const Key('support-subject'),
                controller: _subject,
                decoration: _field('Subject', hint: 'For example: Receipt will not print'),
                maxLength: 140,
                textInputAction: TextInputAction.next,
                validator: (v) => (v ?? '').trim().length < 3 ? 'Write a short subject' : null,
              ),
              const SizedBox(height: 4),
              TextFormField(
                key: const Key('support-message'),
                controller: _message,
                decoration: _field('Message', hint: 'What happened, and what did you expect?'),
                minLines: 4,
                maxLines: 8,
                maxLength: 1800,
                validator: (v) => (v ?? '').trim().length < 10 ? 'Write at least 10 characters' : null,
              ),
              if (_error != null) ...[
                const SizedBox(height: 4),
                Text(_error!, style: GoogleFonts.inter(fontSize: 13, color: const Color(0xFFDC2626))),
              ],
              const SizedBox(height: 12),
              SizedBox(
                height: 48,
                child: ElevatedButton(
                  key: const Key('support-send'),
                  onPressed: _sending ? null : _send,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFF4F46E5),
                    foregroundColor: Colors.white,
                    elevation: 0,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  child: _sending
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : Text('Send message', style: GoogleFonts.inter(fontWeight: FontWeight.w700)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
