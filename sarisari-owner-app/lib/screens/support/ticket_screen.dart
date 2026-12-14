import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../../core/owner_data_service.dart';
import '../../core/support_service.dart';
import '../../theme/owner_theme.dart';
import 'support_screen.dart';

final _when = DateFormat('MMM d, h:mm a');

/// One ticket: the conversation with support, a reply box, and a button to
/// confirm the fix once support marks it resolved.
class TicketScreen extends StatefulWidget {
  const TicketScreen({super.key, required this.ticketId});
  final String ticketId;

  @override
  State<TicketScreen> createState() => _TicketScreenState();
}

class _TicketScreenState extends State<TicketScreen> {
  final _service = const SupportService();
  final _reply = TextEditingController();
  final List<NewAttachment> _files = [];
  TicketThread? _thread;
  String? _error;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _reply.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final t = await _service.get(widget.ticketId);
      if (mounted) setState(() {
        _thread = t;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = OwnerDataService.errorMessage(e, fallback: 'Unable to load this ticket.'));
    }
  }

  Future<void> _send() async {
    final text = _reply.text.trim();
    if (text.length < 2) return;
    setState(() => _sending = true);
    try {
      final t = await _service.reply(widget.ticketId, text, attachments: _files);
      if (!mounted) return;
      setState(() {
        _thread = t;
        _reply.clear();
        _files.clear();
        _sending = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _sending = false);
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(OwnerDataService.errorMessage(e, fallback: 'Unable to send. Try again.'))));
    }
  }

  Future<void> _confirmFixed() async {
    try {
      await _service.close(widget.ticketId);
      await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(OwnerDataService.errorMessage(e, fallback: 'Unable to close the ticket.'))));
    }
  }

  Future<void> _attach() async {
    final file = await pickTicketImage(context);
    if (file != null && mounted) setState(() => _files.add(file));
  }

  Future<void> _openAttachment(TicketAttachment a) async {
    if (!a.isImage) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('${a.filename} can be opened on the web portal.')));
      return;
    }
    try {
      final bytes = await _service.attachment(a.id);
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (_) => Dialog(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Flexible(child: InteractiveViewer(child: Image.memory(bytes))),
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close')),
          ]),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(OwnerDataService.errorMessage(e, fallback: 'Unable to open the picture.'))));
    }
  }

  @override
  Widget build(BuildContext context) {
    final thread = _thread;
    final ticket = thread?.ticket;
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: Text(ticket == null ? 'Ticket' : 'Ticket #${ticket.ticketNo}'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
      ),
      body: thread == null
          ? Center(
              child: _error == null
                  ? const CircularProgressIndicator()
                  : Column(mainAxisSize: MainAxisSize.min, children: [
                      Text(_error!),
                      const SizedBox(height: 10),
                      OutlinedButton(onPressed: _load, child: const Text('Try again')),
                    ]))
          : Column(children: [
              Container(
                width: double.infinity,
                color: Colors.white,
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(ticket!.subject,
                      style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
                  const SizedBox(height: 4),
                  Text(
                    '${ticketCategories[ticket.category] ?? ticket.category} · ${ticket.statusLabel}',
                    style: GoogleFonts.inter(
                        fontSize: 12.5, fontWeight: FontWeight.w600, color: ticketStatusColor(ticket)),
                  ),
                ]),
              ),
              Expanded(
                child: RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(padding: const EdgeInsets.all(16), children: [
                    for (final m in thread.messages) _Bubble(message: m, onAttachment: _openAttachment),
                    if (ticket.resolved) _ResolvedCard(ticket: ticket, onConfirm: _confirmFixed),
                  ]),
                ),
              ),
              if (ticket.closed)
                Container(
                  width: double.infinity,
                  color: OwnerTheme.surfaceVariant,
                  padding: const EdgeInsets.all(16),
                  child: Text(
                    'This ticket is closed. If you need more help, open a new ticket and mention #${ticket.ticketNo}.',
                    style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary),
                  ),
                )
              else
                SafeArea(
                  top: false,
                  child: Container(
                    color: Colors.white,
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
                    child: Column(mainAxisSize: MainAxisSize.min, children: [
                      if (_files.isNotEmpty)
                        Align(
                          alignment: Alignment.centerLeft,
                          child: AttachmentChips(files: _files, onRemove: (i) => setState(() => _files.removeAt(i))),
                        ),
                      Row(children: [
                        IconButton(
                          tooltip: 'Attach a screenshot',
                          onPressed: _sending || _files.length >= NewAttachment.maxCount ? null : _attach,
                          icon: const Icon(Icons.attach_file_rounded),
                        ),
                        Expanded(
                          child: TextField(
                            controller: _reply,
                            minLines: 1,
                            maxLines: 5,
                            decoration: InputDecoration(
                                hintText: ticket.resolved ? 'Still not solved? Reply to reopen' : 'Write a reply'),
                          ),
                        ),
                        IconButton(
                          tooltip: 'Send',
                          onPressed: _sending ? null : _send,
                          icon: _sending
                              ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                              : const Icon(Icons.send_rounded, color: OwnerTheme.primary),
                        ),
                      ]),
                    ]),
                  ),
                ),
            ]),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.message, required this.onAttachment});
  final TicketMessage message;
  final void Function(TicketAttachment) onAttachment;

  @override
  Widget build(BuildContext context) {
    if (message.fromSystem) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Text(message.body,
            textAlign: TextAlign.center,
            style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted, fontStyle: FontStyle.italic)),
      );
    }
    final mine = message.fromMe;
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.8),
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: mine ? OwnerTheme.primary.withValues(alpha: 0.1) : Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: mine ? Colors.transparent : OwnerTheme.border),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(mine ? 'You' : message.authorName,
              style: GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w700, color: OwnerTheme.textSecondary)),
          const SizedBox(height: 4),
          Text(message.body, style: GoogleFonts.inter(fontSize: 14, color: OwnerTheme.textPrimary, height: 1.4)),
          for (final a in message.attachments)
            TextButton.icon(
              style: TextButton.styleFrom(padding: EdgeInsets.zero, visualDensity: VisualDensity.compact),
              onPressed: () => onAttachment(a),
              icon: Icon(a.isImage ? Icons.image_outlined : Icons.picture_as_pdf_outlined, size: 16),
              label: Text(a.filename, overflow: TextOverflow.ellipsis),
            ),
          if (message.createdAt != null) ...[
            const SizedBox(height: 4),
            Text(_when.format(message.createdAt!),
                style: GoogleFonts.inter(fontSize: 11, color: OwnerTheme.textMuted)),
          ],
        ]),
      ),
    );
  }
}

class _ResolvedCard extends StatelessWidget {
  const _ResolvedCard({required this.ticket, required this.onConfirm});
  final SupportTicket ticket;
  final VoidCallback onConfirm;

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(top: 6),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: OwnerTheme.success.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: OwnerTheme.success.withValues(alpha: 0.4)),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Support marked this resolved',
              style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
          if (ticket.resolutionRemarks != null) ...[
            const SizedBox(height: 4),
            Text(ticket.resolutionRemarks!,
                style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary, height: 1.4)),
          ],
          const SizedBox(height: 10),
          Text('Is it fixed? Confirm to close the ticket, or reply below to reopen it.',
              style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary)),
          const SizedBox(height: 8),
          ElevatedButton(onPressed: onConfirm, child: const Text('Yes, it\'s fixed')),
        ]),
      );
}
