import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../core/branch_scope.dart';
import '../theme/owner_theme.dart';

/// "All branches ▾" pill. Tapping it lets the owner pick which branch the
/// screen shows. Hidden for single-branch stores. [onChanged] runs after a
/// new branch is picked so the screen can reload.
class BranchSwitcher extends StatelessWidget {
  const BranchSwitcher({super.key, required this.onChanged, this.onDark = false});

  final VoidCallback onChanged;

  /// Light text for the dark dashboard header.
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final scope = BranchScope.instance;
    return ListenableBuilder(
      listenable: scope,
      builder: (context, _) {
        if (!scope.hasMultipleBranches) return const SizedBox.shrink();
        final fg = onDark ? Colors.white : OwnerTheme.primary;
        return Semantics(
          button: true,
          label: 'Branch: ${scope.selectedLabel}. Change branch',
          child: InkWell(
            borderRadius: BorderRadius.circular(20),
            onTap: () => _pick(context),
            child: Container(
              constraints: const BoxConstraints(minHeight: 36),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
              decoration: BoxDecoration(
                color: onDark
                    ? Colors.white.withValues(alpha: 0.12)
                    : OwnerTheme.primary.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(20),
                border: Border.all(
                  color: onDark
                      ? Colors.white.withValues(alpha: 0.25)
                      : OwnerTheme.primary.withValues(alpha: 0.25),
                ),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.storefront_rounded, size: 16, color: fg),
                  const SizedBox(width: 6),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 140),
                    child: Text(
                      scope.selectedLabel,
                      overflow: TextOverflow.ellipsis,
                      style: GoogleFonts.inter(
                          fontSize: 12.5, fontWeight: FontWeight.w700, color: fg),
                    ),
                  ),
                  Icon(Icons.keyboard_arrow_down_rounded, size: 18, color: fg),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Future<void> _pick(BuildContext context) async {
    final scope = BranchScope.instance;
    final picked = await showModalBottomSheet<_Pick>(
      context: context,
      showDragHandle: true,
      backgroundColor: Colors.white,
      builder: (context) => _BranchSheet(selectedId: scope.selectedId),
    );
    if (picked == null) return;
    if (picked.branch?.id == scope.selectedId) return;
    await scope.select(picked.branch);
    onChanged();
  }
}

class _Pick {
  const _Pick(this.branch);
  final OwnerBranch? branch;
}

class _BranchSheet extends StatelessWidget {
  const _BranchSheet({required this.selectedId});
  final String? selectedId;

  @override
  Widget build(BuildContext context) {
    final branches = BranchScope.instance.activeBranches;
    final money = NumberFormat('#,##0');
    final total = branches.fold<double>(0, (sum, b) => sum + b.todaySales);
    return SafeArea(
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        children: [
          Text('Show data for',
              style: GoogleFonts.inter(
                  fontSize: 16, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
          const SizedBox(height: 4),
          Text('Applies to the dashboard, analytics, products, expenses and reports.',
              style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
          const SizedBox(height: 12),
          _Option(
            icon: Icons.dashboard_customize_outlined,
            title: 'All branches',
            subtitle: 'Today: ₱${money.format(total)} combined',
            selected: selectedId == null,
            onTap: () => Navigator.pop(context, const _Pick(null)),
          ),
          ...branches.map((b) => _Option(
                icon: b.isMain ? Icons.store_rounded : Icons.storefront_outlined,
                title: b.isMain ? '${b.name} (main)' : b.name,
                subtitle: 'Today: ₱${money.format(b.todaySales)} · ${b.activeStaff} staff',
                selected: selectedId == b.id,
                onTap: () => Navigator.pop(context, _Pick(b)),
              )),
        ],
      ),
    );
  }
}

class _Option extends StatelessWidget {
  const _Option({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: selected ? OwnerTheme.primary.withValues(alpha: 0.06) : Colors.white,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: selected ? OwnerTheme.primary : OwnerTheme.border),
            ),
            child: Row(
              children: [
                Icon(icon, color: selected ? OwnerTheme.primary : OwnerTheme.textSecondary),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title,
                          style: GoogleFonts.inter(
                              fontSize: 14, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
                      Text(subtitle,
                          style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textSecondary)),
                    ],
                  ),
                ),
                if (selected) const Icon(Icons.check_circle_rounded, color: OwnerTheme.primary),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
