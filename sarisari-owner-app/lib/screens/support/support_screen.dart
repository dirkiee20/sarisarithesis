import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:sizer/sizer.dart';

import '../../core/owner_data_service.dart';
import '../../core/support_service.dart';
import '../../theme/owner_theme.dart';
import 'ticket_screen.dart';

final _when = DateFormat('MMM d, h:mm a');

Color ticketStatusColor(SupportTicket t) => switch (t.status) {
      'awaiting_customer' => OwnerTheme.warning,
      'resolved' => OwnerTheme.success,
      'closed' => OwnerTheme.textMuted,
      _ => OwnerTheme.primary,
    };

/// Help & support: the owner's tickets with the SariSari Pro team.
class SupportScreen extends StatefulWidget {
  const SupportScreen({super.key});

  @override
  State<SupportScreen> createState() => _SupportScreenState();
}

class _SupportScreenState extends State<SupportScreen> {
  final _service = const SupportService();
  List<SupportTicket> _tickets = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await _service.list();
      if (!mounted) return;
      setState(() {
        _tickets = list;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = OwnerDataService.errorMessage(e, fallback: 'Unable to load your tickets.');
        _loading = false;
      });
    }
  }

  Future<void> _open(SupportTicket t) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => TicketScreen(ticketId: t.id)));
    _load();
  }

  Future<void> _newTicket() async {
    final created = await Navigator.push<TicketThread>(
        context, MaterialPageRoute(builder: (_) => const NewTicketScreen()));
    if (created != null && mounted) {
      await Navigator.push(
          context, MaterialPageRoute(builder: (_) => TicketScreen(ticketId: created.ticket.id)));
    }
    _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Help & support'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
      ),
      floatingActionButton: FloatingActionButton.extended(
        key: const ValueKey('new-ticket'),
        onPressed: _newTicket,
        icon: const Icon(Icons.add_comment_outlined),
        label: const Text('New ticket'),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading && _tickets.isEmpty
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? ListView(padding: const EdgeInsets.all(32), children: [
                    const Icon(Icons.cloud_off_rounded, size: 44, color: OwnerTheme.textMuted),
                    const SizedBox(height: 12),
                    Text(_error!, textAlign: TextAlign.center),
                    const SizedBox(height: 12),
                    Center(child: OutlinedButton(onPressed: _load, child: const Text('Try again'))),
                  ])
                : _tickets.isEmpty
                    ? ListView(padding: const EdgeInsets.fromLTRB(32, 80, 32, 32), children: [
                        const Icon(Icons.support_agent_rounded, size: 48, color: OwnerTheme.textMuted),
                        const SizedBox(height: 12),
                        Text('No tickets yet',
                            textAlign: TextAlign.center,
                            style: GoogleFonts.inter(fontSize: 15, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 6),
                        Text(
                          'Ask the SariSari Pro team about billing, your account, your plan or a problem with the app. You can attach screenshots.',
                          textAlign: TextAlign.center,
                          style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary, height: 1.45),
                        ),
                      ])
                    : ListView.separated(
                        padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 12.h),
                        itemCount: _tickets.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 10),
                        itemBuilder: (_, i) => _TicketCard(ticket: _tickets[i], onTap: () => _open(_tickets[i])),
                      ),
      ),
    );
  }
}

class _TicketCard extends StatelessWidget {
  const _TicketCard({required this.ticket, required this.onTap});
  final SupportTicket ticket;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = ticketStatusColor(ticket);
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: ticket.waitingForMe ? OwnerTheme.warning : OwnerTheme.border),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Text('#${ticket.ticketNo}',
                  style: GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w700, color: OwnerTheme.textMuted)),
              const SizedBox(width: 8),
              Text(ticketCategories[ticket.category] ?? ticket.category,
                  style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
                decoration: BoxDecoration(
                    color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(99)),
                child: Text(ticket.statusLabel,
                    style: GoogleFonts.inter(fontSize: 11, fontWeight: FontWeight.w700, color: color)),
              ),
            ]),
            const SizedBox(height: 6),
            Text(ticket.subject,
                style: GoogleFonts.inter(fontSize: 14.5, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
            if (ticket.lastActivityAt != null) ...[
              const SizedBox(height: 4),
              Text('Last update ${_when.format(ticket.lastActivityAt!)}',
                  style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
            ],
          ]),
        ),
      ),
    );
  }
}

/// Picks up to [NewAttachment.maxCount] screenshots under 2 MB.
Future<NewAttachment?> pickTicketImage(BuildContext context) async {
  try {
    final file = await ImagePicker()
        .pickImage(source: ImageSource.gallery, maxWidth: 1600, maxHeight: 1600, imageQuality: 80);
    if (file == null) return null;
    final bytes = await file.readAsBytes();
    if (bytes.length > NewAttachment.maxBytes) {
      if (context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('That picture is larger than 2 MB. Choose a smaller one.')));
      }
      return null;
    }
    final name = file.name.isEmpty ? 'screenshot.jpg' : file.name;
    return NewAttachment(filename: name, mime: file.mimeType ?? NewAttachment.mimeFor(name), bytes: bytes);
  } catch (_) {
    if (context.mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('Could not open your photos. Allow photo access and try again.')));
    }
    return null;
  }
}

class AttachmentChips extends StatelessWidget {
  const AttachmentChips({super.key, required this.files, required this.onRemove});
  final List<NewAttachment> files;
  final void Function(int) onRemove;

  @override
  Widget build(BuildContext context) => Wrap(spacing: 6, runSpacing: 6, children: [
        for (var i = 0; i < files.length; i++)
          InputChip(
            avatar: const Icon(Icons.image_outlined, size: 16),
            label: Text(files[i].filename, overflow: TextOverflow.ellipsis),
            onDeleted: () => onRemove(i),
          ),
      ]);
}

class NewTicketScreen extends StatefulWidget {
  const NewTicketScreen({super.key, this.category});
  final String? category;

  @override
  State<NewTicketScreen> createState() => _NewTicketScreenState();
}

class _NewTicketScreenState extends State<NewTicketScreen> {
  final _form = GlobalKey<FormState>();
  final _subject = TextEditingController();
  final _message = TextEditingController();
  late String _category = widget.category ?? 'technical';
  String _priority = 'medium';
  final List<NewAttachment> _files = [];
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _subject.dispose();
    _message.dispose();
    super.dispose();
  }

  Future<void> _attach() async {
    final file = await pickTicketImage(context);
    if (file != null && mounted) setState(() => _files.add(file));
  }

  Future<void> _send() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final thread = await const SupportService().create(
        subject: _subject.text.trim(),
        message: _message.text.trim(),
        category: _category,
        priority: _priority,
        attachments: _files,
      );
      if (mounted) Navigator.pop(context, thread);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = OwnerDataService.errorMessage(e, fallback: 'Unable to send your ticket. Try again.');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
          title: const Text('New ticket'), backgroundColor: Colors.white, surfaceTintColor: Colors.transparent),
      body: Form(
        key: _form,
        child: ListView(padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 4.h), children: [
          DropdownButtonFormField<String>(
            value: _category,
            decoration: const InputDecoration(labelText: 'What is it about?'),
            items: [
              for (final e in ticketCategories.entries) DropdownMenuItem(value: e.key, child: Text(e.value)),
            ],
            onChanged: (v) => setState(() => _category = v ?? 'general'),
          ),
          const SizedBox(height: 14),
          TextFormField(
            controller: _subject,
            maxLength: 140,
            decoration: const InputDecoration(labelText: 'Subject'),
            validator: (v) => (v ?? '').trim().length < 3 ? 'Enter a subject of at least 3 characters.' : null,
          ),
          const SizedBox(height: 6),
          TextFormField(
            controller: _message,
            minLines: 5,
            maxLines: 10,
            maxLength: 4000,
            decoration: const InputDecoration(
                labelText: 'Describe the concern',
                alignLabelWithHint: true,
                hintText: 'What happened, on which screen, and what you expected.'),
            validator: (v) => (v ?? '').trim().length < 10 ? 'Describe the concern in at least 10 characters.' : null,
          ),
          const SizedBox(height: 6),
          DropdownButtonFormField<String>(
            value: _priority,
            decoration: const InputDecoration(labelText: 'How urgent is it?'),
            items: [
              for (final e in ticketPriorities.entries) DropdownMenuItem(value: e.key, child: Text(e.value)),
            ],
            onChanged: (v) => setState(() => _priority = v ?? 'medium'),
          ),
          const SizedBox(height: 14),
          AttachmentChips(files: _files, onRemove: (i) => setState(() => _files.removeAt(i))),
          if (_files.length < NewAttachment.maxCount)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                  onPressed: _saving ? null : _attach,
                  icon: const Icon(Icons.attach_file_rounded),
                  label: const Text('Attach a screenshot')),
            ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(_error!, style: GoogleFonts.inter(color: OwnerTheme.error, fontSize: 13)),
          ],
          const SizedBox(height: 16),
          SizedBox(
            height: 50,
            child: ElevatedButton(
              onPressed: _saving ? null : _send,
              child: Text(_saving ? 'Sending…' : 'Send to support'),
            ),
          ),
          const SizedBox(height: 10),
          Text(
            'Never send your password. The SariSari Pro team will never ask for it.',
            textAlign: TextAlign.center,
            style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
          ),
        ]),
      ),
    );
  }
}
