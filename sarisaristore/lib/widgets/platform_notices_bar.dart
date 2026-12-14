import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../services/platform_notice_service.dart';
import '../theme/app_theme.dart';

Color counterNoticeColor(CounterNotice n) {
  if (n.critical || n.type == 'interruption') return AppTheme.errorLight;
  if (n.type == 'maintenance' || n.priority == 'important') return AppTheme.warningLight;
  return AppTheme.secondaryLight;
}

IconData counterNoticeIcon(CounterNotice n) => switch (n.type) {
      'maintenance' => Icons.build_circle_outlined,
      'interruption' => Icons.cloud_off_outlined,
      'update' => Icons.system_update_alt_rounded,
      'policy' => Icons.policy_outlined,
      _ => Icons.campaign_outlined,
    };

/// Notices from the SariSari Pro team for the counter, and a request to
/// make this staff member the owner. Shows nothing when there is nothing,
/// or when the phone is offline.
class PlatformNoticesBar extends StatefulWidget {
  const PlatformNoticesBar({super.key, this.service});
  final PlatformNoticeService? service;

  @override
  State<PlatformNoticesBar> createState() => _PlatformNoticesBarState();
}

class _PlatformNoticesBarState extends State<PlatformNoticesBar> {
  late final PlatformNoticeService _service = widget.service ?? PlatformNoticeService();
  PlatformNotices _data = const PlatformNotices();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final data = await _service.load();
    if (mounted) setState(() => _data = data);
  }

  Future<void> _dismiss(CounterNotice n) async {
    setState(() => _data = PlatformNotices(
          notices: _data.notices.where((x) => x.id != n.id).toList(),
          transfer: _data.transfer,
        ));
    await _service.dismiss(n.id);
  }

  Future<void> _review(StaffTransfer t) async {
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (_) => StaffTransferSheet(transfer: t, service: _service),
    );
    if (changed == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    final t = _data.transfer;
    if (_data.notices.isEmpty && t == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (t != null && !t.acceptedByMe)
            _Banner(
              color: AppTheme.primaryLight,
              icon: Icons.key_rounded,
              label: 'Ownership transfer',
              title: 'You have been asked to become the owner',
              message: '${t.fromName} and the SariSari Pro team asked to make you the owner of '
                  '${t.businessName ?? 'this store'}. Nothing changes until you accept.',
              action: TextButton(onPressed: () => _review(t), child: const Text('Review')),
            ),
          for (final n in _data.notices)
            _Banner(
              color: counterNoticeColor(n),
              icon: counterNoticeIcon(n),
              label: n.typeLabel,
              title: n.title,
              message: n.message,
              action: n.critical
                  ? null
                  : IconButton(
                      tooltip: 'Hide',
                      icon: const Icon(Icons.close_rounded, size: 18),
                      onPressed: () => _dismiss(n),
                    ),
            ),
        ],
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({
    required this.color,
    required this.icon,
    required this.label,
    required this.title,
    required this.message,
    this.action,
  });

  final Color color;
  final IconData icon;
  final String label;
  final String title;
  final String message;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final onSurface = Theme.of(context).colorScheme.onSurface;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 10, 4, 10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color, size: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label.toUpperCase(),
                    style: GoogleFonts.inter(fontSize: 10, fontWeight: FontWeight.w700, color: color, letterSpacing: 0.5)),
                const SizedBox(height: 2),
                Text(title, style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w700, color: onSurface)),
                if (message.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(message, style: GoogleFonts.inter(fontSize: 13, color: onSurface.withValues(alpha: 0.75))),
                ],
              ],
            ),
          ),
          if (action != null) action!,
        ],
      ),
    );
  }
}

/// Accept or decline becoming the owner. Accepting needs this person's own
/// password, and the change happens only once the current owner approves too.
class StaffTransferSheet extends StatefulWidget {
  const StaffTransferSheet({super.key, required this.transfer, required this.service});
  final StaffTransfer transfer;
  final PlatformNoticeService service;

  @override
  State<StaffTransferSheet> createState() => _StaffTransferSheetState();
}

class _StaffTransferSheetState extends State<StaffTransferSheet> {
  final _password = TextEditingController();
  final _reason = TextEditingController();
  bool _understood = false;
  bool _declining = false;
  bool _busy = false;
  String? _error;
  String? _done;

  @override
  void dispose() {
    _password.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _accept() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await widget.service.acceptTransfer(widget.transfer.id, _password.text);
      if (!mounted) return;
      setState(() => _done = result['status'] == 'completed'
          ? 'You are now the owner. Sign out, then sign in to the SariSari Pro Owner app to manage the business.'
          : 'You accepted. You become the owner once ${widget.transfer.fromName} approves in the Owner app.');
    } catch (e) {
      if (mounted) setState(() => _error = platformErrorMessage(e, 'Could not accept. Try again.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _decline() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.service.declineTransfer(widget.transfer.id, _reason.text.trim());
      if (!mounted) return;
      setState(() => _done = 'You declined. Nothing changed, and the owner and the SariSari Pro team will see it.');
    } catch (e) {
      if (mounted) setState(() => _error = platformErrorMessage(e, 'Could not decline. Try again.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.transfer;
    final text = GoogleFonts.inter(fontSize: 14, height: 1.4);
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Become the owner of ${t.businessName ?? 'this store'}?',
                style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 10),
            if (_done != null) ...[
              Text(_done!, style: text),
              const SizedBox(height: 16),
              FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Done')),
            ] else ...[
              Text(
                'As the owner you would manage the business, its subscription and its staff in the Owner app. '
                '${t.fromName} would stay on as a manager. Accept only if you agreed to this with ${t.fromName}.',
                style: text,
              ),
              if (t.reason != null) ...[
                const SizedBox(height: 8),
                Text('Reason given: ${t.reason}', style: text.copyWith(fontStyle: FontStyle.italic)),
              ],
              const SizedBox(height: 8),
              Text(
                'The SariSari Pro team never asks for your password by message or call. Type it only here.',
                style: text.copyWith(fontSize: 12, color: AppTheme.textSecondaryLight),
              ),
              const SizedBox(height: 12),
              if (!_declining) ...[
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: _understood,
                  onChanged: _busy ? null : (v) => setState(() => _understood = v == true),
                  title: Text('I understand I will become the owner.', style: text),
                  controlAffinity: ListTileControlAffinity.leading,
                ),
                TextField(
                  controller: _password,
                  obscureText: true,
                  enabled: !_busy,
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: 'Your password', border: OutlineInputBorder()),
                ),
              ] else
                TextField(
                  controller: _reason,
                  enabled: !_busy,
                  maxLength: 500,
                  maxLines: 2,
                  decoration: const InputDecoration(labelText: 'Reason (optional)', border: OutlineInputBorder()),
                ),
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(_error!, style: text.copyWith(color: AppTheme.errorLight)),
              ],
              const SizedBox(height: 16),
              if (!_declining) ...[
                FilledButton(
                  onPressed: _busy || !_understood || _password.text.isEmpty ? null : _accept,
                  child: Text(_busy ? 'Accepting…' : 'Accept'),
                ),
                TextButton(
                  onPressed: _busy ? null : () => setState(() => _declining = true),
                  child: const Text('Decline'),
                ),
              ] else ...[
                FilledButton(
                  style: FilledButton.styleFrom(backgroundColor: AppTheme.errorLight),
                  onPressed: _busy ? null : _decline,
                  child: Text(_busy ? 'Declining…' : 'Decline the request'),
                ),
                TextButton(
                  onPressed: _busy ? null : () => setState(() => _declining = false),
                  child: const Text('Back'),
                ),
              ],
            ],
          ],
        ),
      ),
    );
  }
}
