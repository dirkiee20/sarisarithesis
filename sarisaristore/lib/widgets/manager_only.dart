import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../core/staff_role.dart';

/// Shows [child] to managers and the owner. A cashier who reaches a manager
/// page (an old link, a shortcut) sees who to ask instead.
class ManagerOnly extends StatelessWidget {
  const ManagerOnly({super.key, required this.child, required this.what, this.feature});

  final Widget child;

  /// What the page is, for the notice: "Analytics and reports".
  final String what;
  final String? feature;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: Listenable.merge([StaffRole.current,StaffRole.revision]),
      builder: (context, _) {
        if (feature==null?StaffRole.canManage:StaffRole.allows(feature!)) return child;
        return Scaffold(
          appBar: AppBar(title: Text(what)),
          body: Center(
            key: const Key('manager-only'),
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(Icons.lock_outline_rounded, size: 44, color: Color(0xFF64748B)),
                  const SizedBox(height: 14),
                  Text('Access restricted',
                      textAlign: TextAlign.center,
                      style: GoogleFonts.inter(fontSize: 18, fontWeight: FontWeight.w800)),
                  const SizedBox(height: 8),
                  Text(
                    '$what is disabled for your account. '
                    'Ask the store owner for access.',
                    textAlign: TextAlign.center,
                    style: GoogleFonts.inter(height: 1.45, color: const Color(0xFF475569)),
                  ),
                  const SizedBox(height: 20),
                  FilledButton(
                    onPressed: () => Navigator.of(context).pushNamedAndRemoveUntil('/products-tab', (_) => false),
                    child: const Text('Back to products'),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
