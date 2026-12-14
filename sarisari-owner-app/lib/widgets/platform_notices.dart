import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../core/owner_data_service.dart';
import '../core/support_service.dart';
import '../theme/owner_theme.dart';

final _day = DateFormat('MMM d, yyyy');

Color announcementColor(String priority) => switch (priority) {
      'critical' => OwnerTheme.error,
      'important' => OwnerTheme.warning,
      _ => OwnerTheme.primary,
    };

IconData announcementIcon(String type) => switch (type) {
      'maintenance' => Icons.build_circle_outlined,
      'interruption' => Icons.cloud_off_rounded,
      'update' => Icons.system_update_alt_rounded,
      'policy' => Icons.policy_outlined,
      _ => Icons.campaign_outlined,
    };

/// On the dashboard: banner announcements from the SariSari Pro team, and
/// an ownership transfer request waiting for the owner. Shows nothing when
/// there is nothing, or when it can't load (offline).
class PlatformNotices extends StatefulWidget {
  const PlatformNotices({super.key});

  @override
  State<PlatformNotices> createState() => _PlatformNoticesState();
}

class _PlatformNoticesState extends State<PlatformNotices> {
  final _service = const PlatformService();
  List<PlatformAnnouncement> _banners = const [];
  OwnershipTransfer? _transfer;
  final Set<String> _hidden = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final results = await Future.wait([
        _service.announcements().catchError((_) => <PlatformAnnouncement>[]),
        _service.openTransfer().catchError((_) => null),
      ]);
      if (!mounted) return;
      setState(() {
        _banners = (results[0] as List<PlatformAnnouncement>).where((a) => a.asBanner).toList();
        _transfer = results[1] as OwnershipTransfer?;
      });
    } catch (_) {}
  }

  Future<void> _dismiss(PlatformAnnouncement a) async {
    setState(() => _hidden.add(a.id));
    _service.markAnnouncementRead(a.id).catchError((_) {});
  }

  Future<void> _openTransfer(OwnershipTransfer t) async {
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (_) => TransferSheet(transfer: t),
    );
    if (changed == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    // A banner the owner closed stays closed until it changes; read ones
    // that are not critical are not shown again.
    final banners = _banners.where((a) => !_hidden.contains(a.id) && (!a.read || a.priority == 'critical')).toList();
    final transfer = _transfer;
    if (banners.isEmpty && transfer == null) return const SizedBox.shrink();
    return Column(children: [
      if (transfer != null && transfer.iAmOwner)
        _Card(
          color: OwnerTheme.warning,
          icon: Icons.swap_horiz_rounded,
          title: transfer.ownerApprovedAt == null
              ? 'Ownership transfer request'
              : 'Waiting for ${transfer.toName} to accept',
          body: transfer.ownerApprovedAt == null
              ? 'The SariSari Pro team asked to make ${transfer.toName} the owner of this store. Nothing changes unless you approve with your password.'
              : 'You approved the transfer. It completes when ${transfer.toName} accepts it.',
          action: TextButton(onPressed: () => _openTransfer(transfer), child: const Text('Review')),
        ),
      for (final a in banners)
        _Card(
          color: announcementColor(a.priority),
          icon: announcementIcon(a.type),
          title: a.title,
          label: a.typeLabel,
          body: a.message,
          action: TextButton(onPressed: () => _dismiss(a), child: const Text('Got it')),
        ),
    ]);
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.color, required this.icon, required this.title, required this.body, this.label, this.action});
  final Color color;
  final IconData icon;
  final String title;
  final String body;
  final String? label;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.fromLTRB(14, 12, 8, 6),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: color.withValues(alpha: 0.4)),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Padding(padding: const EdgeInsets.only(top: 2), child: Icon(icon, color: color, size: 22)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (label != null)
                Text(label!.toUpperCase(),
                    style: GoogleFonts.inter(fontSize: 10.5, fontWeight: FontWeight.w800, color: color, letterSpacing: 0.4)),
              Text(title,
                  style: GoogleFonts.inter(fontSize: 14, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
              const SizedBox(height: 3),
              Text(body,
                  maxLines: 4,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary, height: 1.4)),
              if (action != null) Align(alignment: Alignment.centerRight, child: action!),
            ]),
          ),
        ]),
      );
}

/// Approve (with the owner's password) or decline an ownership transfer.
class TransferSheet extends StatefulWidget {
  const TransferSheet({super.key, required this.transfer});
  final OwnershipTransfer transfer;

  @override
  State<TransferSheet> createState() => _TransferSheetState();
}

class _TransferSheetState extends State<TransferSheet> {
  final _password = TextEditingController();
  final _reason = TextEditingController();
  bool _busy = false;
  bool _declining = false;
  bool _understood = false;
  String? _error;

  @override
  void dispose() {
    _password.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = OwnerDataService.errorMessage(e, fallback: 'Something went wrong. Try again.');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.transfer;
    const service = PlatformService();
    final approved = t.ownerApprovedAt != null;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 16, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text('Transfer ownership to ${t.toName}?',
                style: GoogleFonts.inter(fontSize: 17, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
            const SizedBox(height: 10),
            Text(
              'The SariSari Pro team opened this request${t.reason != null ? ': ${t.reason}' : '.'}\n\n'
              'If you approve and ${t.toName} accepts, ${t.toName} becomes the owner of '
              '${t.businessName ?? 'this store'}: the subscription, billing, staff and all records. '
              'Your account becomes a manager account.'
              '${t.expiresAt != null ? '\n\nThe request ends on ${_day.format(t.expiresAt!)} if not finished.' : ''}',
              style: GoogleFonts.inter(fontSize: 13.5, color: OwnerTheme.textSecondary, height: 1.45),
            ),
            const SizedBox(height: 16),
            if (approved)
              Text('You already approved. It completes when ${t.toName} accepts. You can still decline below.',
                  style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600))
            else if (!_declining) ...[
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: _understood,
                onChanged: (v) => setState(() => _understood = v == true),
                title: Text('I asked for this transfer and understand I will no longer own the store.',
                    style: GoogleFonts.inter(fontSize: 13)),
                controlAffinity: ListTileControlAffinity.leading,
              ),
              TextField(
                controller: _password,
                obscureText: true,
                autofillHints: const [AutofillHints.password],
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(labelText: 'Your password'),
              ),
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: ElevatedButton(
                  onPressed: _busy || !_understood || _password.text.isEmpty
                      ? null
                      : () => _run(() => service.approveTransfer(t.id, _password.text)),
                  child: const Text('Approve transfer'),
                ),
              ),
            ],
            if (_declining) ...[
              TextField(
                controller: _reason,
                decoration: const InputDecoration(labelText: 'Why are you declining? (optional)'),
              ),
              const SizedBox(height: 12),
            ],
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: GoogleFonts.inter(color: OwnerTheme.error, fontSize: 13)),
            ],
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              height: 48,
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(foregroundColor: OwnerTheme.error),
                onPressed: _busy
                    ? null
                    : _declining
                        ? () => _run(() => service.declineTransfer(t.id, _reason.text.trim()))
                        : () => setState(() => _declining = true),
                child: Text(_declining ? 'Decline the request' : 'I did not ask for this: decline'),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              'If you did not ask for this, decline it and contact support. The SariSari Pro team will never ask for your password.',
              style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary),
            ),
          ]),
        ),
      ),
    );
  }
}
