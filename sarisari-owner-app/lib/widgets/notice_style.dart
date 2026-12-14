import 'package:flutter/material.dart';

import '../core/notification_service.dart';
import '../theme/owner_theme.dart';
import 'platform_notices.dart';

/// The colour of a notice: red for a violation or a critical
/// announcement, amber for a transfer request or a plan or rule change,
/// green for good news.
Color noticeColor(OwnerNotice n) {
  if (n.isAnnouncement) return announcementColor(n.announcementPriority ?? 'normal');
  if (n.isPlanChange) return OwnerTheme.warning;
  return switch (n.kind) {
    'violation_recorded' => OwnerTheme.error,
    'violation_resolved' || 'ticket_resolved' || 'transfer_completed' => OwnerTheme.success,
    'transfer_requested' => OwnerTheme.warning,
    _ => OwnerTheme.primary,
  };
}

IconData noticeIcon(OwnerNotice n) {
  if (n.isAnnouncement) return announcementIcon(n.announcementType ?? 'general');
  if (n.isPlanChange) return Icons.workspace_premium_outlined;
  return switch (n.kind) {
    'violation_recorded' => Icons.gavel_rounded,
    'violation_resolved' => Icons.verified_outlined,
    'ticket_reply' => Icons.mark_chat_unread_outlined,
    'ticket_resolved' => Icons.task_alt_rounded,
    'transfer_requested' || 'transfer_completed' || 'transfer_closed' => Icons.swap_horiz_rounded,
    _ => Icons.notifications_none_rounded,
  };
}
