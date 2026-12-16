import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import '../theme/owner_theme.dart';

/// What a cashier and a manager can do in the cashier app, side by side.
///
/// Keep this in step with the cashier app's StaffRole and the server's role
/// checks. The admin site shows the same list.
class RoleAbility {
  const RoleAbility(this.what, this.cashier, this.manager);
  final String what;

  /// true = yes, false = no, or a short note such as "Today only".
  final Object cashier;
  final Object manager;
}

const List<RoleAbility> roleAbilities = [
  RoleAbility('Sell and take payments', true, true),
  RoleAbility('Sell together when both are online', true, true),
  RoleAbility('Sell offline', true, 'Solo shift only'),
  RoleAbility('Record utang and payments', true, true),
  RoleAbility('Start and end their own shift', true, true),
  RoleAbility('See stock levels', 'View only', true),
  RoleAbility('Restock or adjust stock', false, true),
  RoleAbility('Add or edit products and prices', false, true),
  RoleAbility('See cost prices and profit', false, true),
  RoleAbility('Analytics', 'Today only', 'Any dates'),
  RoleAbility('Revenue, payments, top products', 'Today only', true),
  RoleAbility('Gross profit, expenses, net income', false, true),
  RoleAbility('Generate reports', "Today's sales", 'All reports'),
  RoleAbility('Record expenses', false, true),
  RoleAbility('Apply enabled discounts', false, true),
  RoleAbility("See and end other staff's shifts", false, true),
  RoleAbility('Assistant answers', 'Own sales today', 'Whole branch'),
];

/// Opens the comparison as a sheet.
Future<void> showRoleComparison(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
    ),
    builder: (context) => DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      maxChildSize: 0.95,
      builder: (context, controller) => ListView(
        controller: controller,
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
        children: [
          Center(
            child: Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: OwnerTheme.border,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          const SizedBox(height: 14),
          Text('Cashier and manager',
              style: GoogleFonts.inter(
                  fontSize: 18, fontWeight: FontWeight.w800, color: OwnerTheme.textPrimary)),
          const SizedBox(height: 4),
          Text('Inventory Staff manage products and stock without checkout or reports. Managers can create branch staff accounts and assign tasks. To customize them, tap a staff member and choose Feature access. Cashiers and managers can sell together online. '
              'If a cashier joins an offline manager, checkout waits for the manager to sync. After that, only the cashier can sell offline.',
              style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary)),
          const SizedBox(height: 14),
          const RoleComparisonTable(),
        ],
      ),
    ),
  );
}

class RoleComparisonTable extends StatelessWidget {
  const RoleComparisonTable({super.key});

  @override
  Widget build(BuildContext context) {
    Widget head(String text, {TextAlign align = TextAlign.center}) => Text(
          text,
          textAlign: align,
          style: GoogleFonts.inter(
              fontSize: 12, fontWeight: FontWeight.w800, color: OwnerTheme.textSecondary),
        );

    return Container(
      decoration: BoxDecoration(
        border: Border.all(color: OwnerTheme.border),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: const BoxDecoration(
              color: OwnerTheme.surfaceVariant,
              borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
            ),
            child: Row(children: [
              Expanded(flex: 5, child: head('Can they…', align: TextAlign.left)),
              Expanded(flex: 3, child: head('Cashier')),
              Expanded(flex: 3, child: head('Manager')),
            ]),
          ),
          for (var i = 0; i < roleAbilities.length; i++)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                border: i == 0 ? null : const Border(top: BorderSide(color: OwnerTheme.border)),
              ),
              child: Row(children: [
                Expanded(
                  flex: 5,
                  child: Text(roleAbilities[i].what,
                      style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textPrimary)),
                ),
                Expanded(flex: 3, child: Center(child: _Cell(roleAbilities[i].cashier))),
                Expanded(flex: 3, child: Center(child: _Cell(roleAbilities[i].manager))),
              ]),
            ),
        ],
      ),
    );
  }
}

class _Cell extends StatelessWidget {
  const _Cell(this.value);
  final Object value;

  @override
  Widget build(BuildContext context) {
    if (value == true) {
      return const Icon(Icons.check_circle_rounded, size: 20, color: OwnerTheme.success);
    }
    if (value == false) {
      return const Icon(Icons.remove_circle_outline_rounded, size: 20, color: OwnerTheme.textMuted);
    }
    return Text(
      value.toString(),
      textAlign: TextAlign.center,
      style: GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w700, color: OwnerTheme.warning),
    );
  }
}
