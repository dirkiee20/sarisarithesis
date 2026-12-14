import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';

String? _text(dynamic v) {
  final s = v == null ? '' : '$v'.trim();
  return s.isEmpty ? null : s;
}

DateTime? _date(dynamic v) => v == null ? null : DateTime.tryParse('$v')?.toLocal();

/// The violation a notice is about, as the admin recorded it.
class NoticeViolation {
  const NoticeViolation({
    required this.ruleCode,
    required this.ruleTitle,
    this.ruleDescription,
    this.severity,
    this.offenseNumber = 1,
    this.penaltyLabel = '',
    this.penaltyApplied = true,
    this.penaltyEndsAt,
    this.details,
    this.status = 'open',
    this.resolutionNotes,
  });

  final String ruleCode;
  final String ruleTitle;
  final String? ruleDescription;

  /// minor, major or critical.
  final String? severity;
  final int offenseNumber;
  final String penaltyLabel;
  final bool penaltyApplied;
  final DateTime? penaltyEndsAt;
  final String? details;

  /// open or resolved.
  final String status;
  final String? resolutionNotes;

  bool get resolved => status == 'resolved';

  static NoticeViolation? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    return NoticeViolation(
      ruleCode: _text(raw['ruleCode']) ?? '',
      ruleTitle: _text(raw['ruleTitle']) ?? '',
      ruleDescription: _text(raw['ruleDescription']),
      severity: _text(raw['severity']),
      offenseNumber: int.tryParse('${raw['offenseNumber']}') ?? 1,
      penaltyLabel: _text(raw['penaltyLabel']) ?? '',
      penaltyApplied: raw['penaltyApplied'] != false,
      penaltyEndsAt: _date(raw['penaltyEndsAt']),
      details: _text(raw['details']),
      status: _text(raw['status']) ?? 'open',
      resolutionNotes: _text(raw['resolutionNotes']),
    );
  }
}

/// One notice from the SariSari Pro team: a violation, a support reply, an
/// ownership transfer or an announcement. The server writes the title and
/// message.
class OwnerNotice {
  const OwnerNotice({
    required this.id,
    required this.kind,
    required this.title,
    required this.message,
    this.createdAt,
    this.read = false,
    this.violation,
    this.ticketId,
    this.transferId,
    this.announcementType,
    this.announcementPriority,
  });

  final String id;

  /// violation_recorded, violation_resolved, ticket_reply, ticket_resolved,
  /// transfer_requested, transfer_completed, transfer_closed, announcement,
  /// or a plan or rule change: plan_change, rule_change and their _reminder
  /// and _cancelled forms.
  final String kind;
  final String title;
  final String message;
  final DateTime? createdAt;
  final bool read;
  final NoticeViolation? violation;

  /// The support ticket a reply or resolution is about.
  final String? ticketId;

  /// The ownership transfer request a notice is about.
  final String? transferId;

  /// For announcements: general, maintenance, update, policy, interruption;
  /// and normal, important or critical.
  final String? announcementType;
  final String? announcementPriority;

  bool get isNewViolation => kind == 'violation_recorded';
  bool get isViolation => kind.startsWith('violation_');
  bool get isTicket => kind.startsWith('ticket_');
  bool get isTransfer => kind.startsWith('transfer_');
  bool get isAnnouncement => kind == 'announcement';
  bool get isPlanChange => kind.startsWith('plan_change') || kind.startsWith('rule_change');

  OwnerNotice markedRead() => OwnerNotice(
        id: id,
        kind: kind,
        title: title,
        message: message,
        createdAt: createdAt,
        read: true,
        violation: violation,
        ticketId: ticketId,
        transferId: transferId,
        announcementType: announcementType,
        announcementPriority: announcementPriority,
      );

  static OwnerNotice? fromJson(dynamic raw) {
    if (raw is! Map || _text(raw['id']) == null) return null;
    return OwnerNotice(
      id: '${raw['id']}',
      kind: _text(raw['kind']) ?? '',
      title: _text(raw['title']) ?? 'Notice',
      message: _text(raw['message']) ?? '',
      createdAt: _date(raw['createdAt']),
      read: raw['read'] == true || raw['readAt'] != null,
      violation: NoticeViolation.fromJson(raw['violation']),
      ticketId: raw['ticket'] is Map ? _text((raw['ticket'] as Map)['id']) : null,
      transferId: raw['transfer'] is Map ? _text((raw['transfer'] as Map)['id']) : null,
      announcementType: raw['announcement'] is Map ? _text((raw['announcement'] as Map)['type']) : null,
      announcementPriority: raw['announcement'] is Map ? _text((raw['announcement'] as Map)['priority']) : null,
    );
  }
}

class NoticeList {
  const NoticeList({required this.notices, required this.unreadCount});
  final List<OwnerNotice> notices;
  final int unreadCount;
}

/// Unread notices that have not popped up on this phone yet, newest first.
/// A notice pops up once; after that the bell's count is the reminder.
List<OwnerNotice> noticesToAlert(List<OwnerNotice> notices, Set<String> alreadyShown) =>
    notices.where((n) => !n.read && !alreadyShown.contains(n.id)).toList();

/// Notices for the owner (GET /notifications). There is no push service in
/// the app yet, so notices arrive when the app opens or refreshes.
class NotificationService {
  const NotificationService();

  /// The bell's number, shared by every screen that shows it.
  static final ValueNotifier<int> unread = ValueNotifier<int>(0);

  static const _shownKey = 'notices_popped_up';

  Future<NoticeList> load() async {
    final res = await apiClient.get('/notifications');
    final data = res.data is Map ? res.data as Map : const {};
    final notices = (data['notifications'] as List? ?? const [])
        .map(OwnerNotice.fromJson)
        .whereType<OwnerNotice>()
        .toList();
    final count = int.tryParse('${data['unreadCount']}') ??
        notices.where((n) => !n.read).length;
    unread.value = count;
    return NoticeList(notices: notices, unreadCount: count);
  }

  Future<int> refreshUnreadCount() async {
    final res = await apiClient.get('/notifications/unread-count');
    final data = res.data is Map ? res.data as Map : const {};
    final count = int.tryParse('${data['unreadCount']}') ?? 0;
    unread.value = count;
    return count;
  }

  Future<void> markRead(String id) async {
    final res = await apiClient.post('/notifications/$id/read');
    final data = res.data is Map ? res.data as Map : const {};
    final count = int.tryParse('${data['unreadCount']}');
    if (count != null) unread.value = count;
  }

  Future<void> markAllRead() async {
    await apiClient.post('/notifications/read-all');
    unread.value = 0;
  }

  /// Unread notices that should pop up now. Remembers them as shown.
  Future<List<OwnerNotice>> takeNewAlerts() async {
    final list = await load();
    if (list.unreadCount == 0) return const [];
    final prefs = await SharedPreferences.getInstance();
    final shown = (prefs.getStringList(_shownKey) ?? const <String>[]).toSet();
    final fresh = noticesToAlert(list.notices, shown);
    if (fresh.isNotEmpty) {
      // Keep the list short: only ids the server still lists matter.
      final keep = {...shown, ...fresh.map((n) => n.id)}
          .where((id) => list.notices.any((n) => n.id == id))
          .toList();
      await prefs.setStringList(_shownKey, keep);
    }
    return fresh;
  }
}
