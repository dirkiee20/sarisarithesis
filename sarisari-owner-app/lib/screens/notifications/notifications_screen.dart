import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:sizer/sizer.dart';

import '../../core/notification_service.dart';
import '../../core/owner_data_service.dart';
import '../../core/support_service.dart';
import '../../routes/app_routes.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/notice_style.dart';
import '../../widgets/platform_notices.dart';
import '../support/ticket_screen.dart';

final _when = DateFormat('MMM d, yyyy · h:mm a');
final _day = DateFormat('MMM d, yyyy');

/// Notices from the SariSari Pro team: violations, support replies,
/// ownership transfer requests and announcements. Opening one marks it read.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  final _service = const NotificationService();
  List<OwnerNotice> _notices = const [];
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
      final list = await _service.load();
      if (!mounted) return;
      setState(() {
        _notices = list.notices;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = OwnerDataService.errorMessage(e, fallback: 'Unable to load your notifications.');
        _loading = false;
      });
    }
  }

  Future<void> _open(OwnerNotice notice) async {
    if (!notice.read) {
      setState(() {
        _notices = [for (final n in _notices) n.id == notice.id ? n.markedRead() : n];
      });
      _service.markRead(notice.id).catchError((_) {});
    }
    final next = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (_) => _NoticeDetails(notice: notice),
    );
    if (!mounted || next == null) return;
    if (next == 'ticket' && notice.ticketId != null) {
      await Navigator.push(
          context, MaterialPageRoute(builder: (_) => TicketScreen(ticketId: notice.ticketId!)));
    } else if (next == 'support') {
      await Navigator.pushNamed(context, AppRoutes.support);
    } else if (next == 'transfer') {
      await _openTransfer();
    }
  }

  Future<void> _openTransfer() async {
    try {
      final t = await const PlatformService().openTransfer();
      if (!mounted) return;
      if (t == null) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('This transfer request is no longer open.')));
        return;
      }
      await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.white,
        shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
        builder: (_) => TransferSheet(transfer: t),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(OwnerDataService.errorMessage(e, fallback: 'Unable to open the request.'))));
    }
  }

  Future<void> _markAll() async {
    try {
      await _service.markAllRead();
      if (!mounted) return;
      setState(() => _notices = [for (final n in _notices) n.markedRead()]);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(OwnerDataService.errorMessage(e,
              fallback: 'Unable to mark them read. Try again.'))));
    }
  }

  @override
  Widget build(BuildContext context) {
    final anyUnread = _notices.any((n) => !n.read);
    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Notifications'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        actions: [
          if (anyUnread)
            TextButton(onPressed: _markAll, child: const Text('Mark all read')),
        ],
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading && _notices.isEmpty
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? _Message(
                    icon: Icons.cloud_off_rounded,
                    title: _error!,
                    action: OutlinedButton(onPressed: _load, child: const Text('Try again')),
                  )
                : _notices.isEmpty
                    ? const _Message(
                        icon: Icons.notifications_none_rounded,
                        title: 'No notifications',
                        body:
                            'Announcements, replies to your support tickets and notices about your store from the SariSari Pro team show here.',
                      )
                    : ListView.separated(
                        padding: EdgeInsets.symmetric(horizontal: 4.w, vertical: 2.h),
                        itemCount: _notices.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 10),
                        itemBuilder: (_, i) =>
                            _NoticeCard(notice: _notices[i], onTap: () => _open(_notices[i])),
                      ),
      ),
    );
  }
}

Color _colorFor(OwnerNotice notice) => noticeColor(notice);

IconData _iconFor(OwnerNotice notice) => noticeIcon(notice);

class _NoticeCard extends StatelessWidget {
  const _NoticeCard({required this.notice, required this.onTap});
  final OwnerNotice notice;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = _colorFor(notice);
    final v = notice.violation;
    return Material(
      color: notice.read ? Colors.white : const Color(0xFFF5F7FF),
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        key: ValueKey('notice-${notice.id}'),
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
                color: notice.read ? OwnerTheme.border : OwnerTheme.primary.withValues(alpha: 0.35)),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: color.withValues(alpha: 0.12),
                  shape: BoxShape.circle,
                ),
                child: Icon(_iconFor(notice), color: color, size: 20),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Expanded(
                        child: Text(notice.title,
                            style: GoogleFonts.inter(
                                fontSize: 14,
                                fontWeight: notice.read ? FontWeight.w600 : FontWeight.w800,
                                color: OwnerTheme.textPrimary)),
                      ),
                      if (!notice.read)
                        Container(
                          width: 9,
                          height: 9,
                          margin: const EdgeInsets.only(left: 6, top: 4),
                          decoration: const BoxDecoration(
                              color: OwnerTheme.primary, shape: BoxShape.circle),
                        ),
                    ]),
                    const SizedBox(height: 4),
                    Text(notice.message,
                        maxLines: 3,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.inter(
                            fontSize: 12.5, color: OwnerTheme.textSecondary, height: 1.4)),
                    const SizedBox(height: 8),
                    Row(children: [
                      if (notice.createdAt != null)
                        Text(_when.format(notice.createdAt!),
                            style: GoogleFonts.inter(fontSize: 11.5, color: OwnerTheme.textMuted)),
                      const Spacer(),
                      if (v != null && notice.isNewViolation)
                        _Chip(
                          label: v.resolved ? 'Resolved' : 'Open',
                          color: v.resolved ? OwnerTheme.success : OwnerTheme.warning,
                        ),
                    ]),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.label, required this.color});
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(label,
            style: GoogleFonts.inter(fontSize: 11, fontWeight: FontWeight.w700, color: color)),
      );
}

class _NoticeDetails extends StatelessWidget {
  const _NoticeDetails({required this.notice});
  final OwnerNotice notice;

  @override
  Widget build(BuildContext context) {
    final v = notice.violation;
    final color = _colorFor(notice);
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.85),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                      color: OwnerTheme.border, borderRadius: BorderRadius.circular(4)),
                ),
              ),
              const SizedBox(height: 16),
              Row(children: [
                Icon(_iconFor(notice), color: color),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(notice.title,
                      style: GoogleFonts.inter(
                          fontSize: 17, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
                ),
              ]),
              if (notice.createdAt != null) ...[
                const SizedBox(height: 4),
                Text(_when.format(notice.createdAt!),
                    style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted)),
              ],
              const SizedBox(height: 14),
              Text(notice.message,
                  style: GoogleFonts.inter(
                      fontSize: 14, color: OwnerTheme.textPrimary, height: 1.5)),
              if (v != null) ...[
                const SizedBox(height: 16),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: OwnerTheme.surfaceVariant,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Rule ${v.ruleCode}: ${v.ruleTitle}',
                          style: GoogleFonts.inter(
                              fontSize: 13, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
                      if (v.ruleDescription != null) ...[
                        const SizedBox(height: 4),
                        Text(v.ruleDescription!,
                            style: GoogleFonts.inter(
                                fontSize: 12.5, color: OwnerTheme.textSecondary, height: 1.4)),
                      ],
                      const SizedBox(height: 8),
                      Text(
                        [
                          'Penalty: ${v.penaltyLabel}${v.penaltyApplied ? '' : ' (not applied)'}',
                          if (v.penaltyEndsAt != null && !v.resolved)
                            'Ends ${_day.format(v.penaltyEndsAt!)}',
                          v.resolved ? 'Resolved' : 'Open',
                        ].join(' · '),
                        style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 16),
              if (notice.isTicket && notice.ticketId != null)
                _SheetButton(label: 'Open the ticket', primary: true, onTap: () => Navigator.pop(context, 'ticket'))
              else if (notice.kind == 'transfer_requested')
                _SheetButton(label: 'Review the request', primary: true, onTap: () => Navigator.pop(context, 'transfer'))
              else if (notice.isViolation)
                _SheetButton(label: 'Ask the SariSari Pro team', onTap: () => Navigator.pop(context, 'support')),
              const SizedBox(height: 8),
              _SheetButton(label: 'Close', onTap: () => Navigator.pop(context)),
            ],
          ),
        ),
      ),
    );
  }
}

class _SheetButton extends StatelessWidget {
  const _SheetButton({required this.label, required this.onTap, this.primary = false});
  final String label;
  final VoidCallback onTap;
  final bool primary;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: double.infinity,
        height: 46,
        child: primary
            ? ElevatedButton(onPressed: onTap, child: Text(label))
            : OutlinedButton(onPressed: onTap, child: Text(label)),
      );
}

class _Message extends StatelessWidget {
  const _Message({required this.icon, required this.title, this.body, this.action});
  final IconData icon;
  final String title;
  final String? body;
  final Widget? action;

  @override
  Widget build(BuildContext context) => ListView(
        // A list so pull-to-refresh still works on an empty page.
        padding: const EdgeInsets.fromLTRB(32, 80, 32, 32),
        children: [
          Icon(icon, size: 44, color: OwnerTheme.textMuted),
          const SizedBox(height: 12),
          Text(title,
              textAlign: TextAlign.center,
              style: GoogleFonts.inter(
                  fontSize: 15, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
          if (body != null) ...[
            const SizedBox(height: 6),
            Text(body!,
                textAlign: TextAlign.center,
                style: GoogleFonts.inter(
                    fontSize: 13, color: OwnerTheme.textSecondary, height: 1.45)),
          ],
          if (action != null) ...[const SizedBox(height: 14), Center(child: action!)],
        ],
      );
}
