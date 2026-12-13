import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../core/notification_service.dart';
import '../theme/owner_theme.dart';

/// A bell with the number of unread notices. [onDark] for the dashboard's
/// dark header.
class NotificationBell extends StatelessWidget {
  const NotificationBell({super.key, required this.onTap, this.onDark = false});

  final VoidCallback onTap;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<int>(
      valueListenable: NotificationService.unread,
      builder: (context, count, _) => Semantics(
        button: true,
        label: count == 0 ? 'Notifications' : 'Notifications, $count unread',
        child: InkWell(
          key: const ValueKey('notification-bell'),
          borderRadius: BorderRadius.circular(20),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(6),
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Icon(
                  count > 0 ? Icons.notifications_active_outlined : Icons.notifications_none_rounded,
                  color: onDark ? Colors.white : OwnerTheme.textPrimary,
                  size: 24,
                ),
                if (count > 0)
                  Positioned(
                    right: -6,
                    top: -5,
                    child: Container(
                      constraints: const BoxConstraints(minWidth: 18),
                      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                      decoration: BoxDecoration(
                        color: OwnerTheme.error,
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(
                            color: onDark ? const Color(0xFF1E293B) : Colors.white, width: 1.5),
                      ),
                      child: Text(count > 9 ? '9+' : '$count',
                          textAlign: TextAlign.center,
                          style: GoogleFonts.inter(
                              color: Colors.white, fontSize: 10.5, fontWeight: FontWeight.w800)),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
