import '../../widgets/branch_staff.dart';
import '../../widgets/staff_tasks.dart';
import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/app_export.dart';
import '../../core/staff_role.dart';
import '../../core/app_info.dart';
import '../../services/app_settings.dart';
import '../../services/device_branch_service.dart';
import '../../services/live/live_sync_service.dart';
import '../../services/plan_service.dart';
import '../../services/shift_service.dart';
import '../../widgets/cashier_assistant_bubble.dart';
import '../../widgets/custom_bottom_bar.dart';

class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key});

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  String _userName = '';
  String _userEmail = '';
  String _userRole = '';
  String _position = '';
  String _tenantName = '';
  String _subscriptionTier = 'free';
  bool _isLoading = true;

  /// Staff: the branch the owner assigned them to.
  String? _assignedBranch;

  /// Owner: the branch this phone records sales for.
  String? _deviceBranch;

  @override
  void initState() {
    super.initState();
    _loadUserData();
    _loadPlan();
  }

  /// The plan comes from the server (cached for offline), not from login.
  Future<void> _loadPlan() async {
    final service = PlanService();
    final cached = await service.cached();
    if (mounted && cached != null) setState(() => _subscriptionTier = cached.tier);
    final fresh = await service.refresh();
    if (mounted && fresh != null) setState(() => _subscriptionTier = fresh.tier);
  }

  Future<void> _loadUserData() async {
    final prefs = await SharedPreferences.getInstance();
    final deviceBranch = await DeviceBranchService().current();
    if (!mounted) return;
    setState(() {
      _assignedBranch = prefs.getString('auth_branch_name');
      _deviceBranch = deviceBranch?.name;
      _userName = prefs.getString('auth_user_name') ?? 'Store Owner';
      _userEmail = prefs.getString('auth_user_email') ?? '';
      _position = prefs.getString('auth_position') ?? '';
      _userRole = prefs.getString('auth_user_role') ?? 'owner';
      _tenantName = prefs.getString('auth_tenant_name') ?? 'My Store';
      _subscriptionTier = prefs.getString('auth_subscription_tier') ?? 'free';
      _isLoading = false;
    });
  }

  bool get _isOwner => _userRole.isEmpty || _userRole == 'owner';

  /// Lets an owner choose which branch this phone records sales for.
  Future<void> _pickDeviceBranch() async {
    final service = DeviceBranchService();
    final messenger = ScaffoldMessenger.of(context);
    List<BranchOption> branches;
    try {
      branches = await service.fetchBranches();
    } catch (_) {
      messenger.showSnackBar(const SnackBar(
          content: Text('Connect to the internet to change this phone\'s branch.')));
      return;
    }
    if (!mounted) return;
    if (branches.length < 2) {
      messenger.showSnackBar(const SnackBar(
          content: Text('Your store has one branch. Add branches in the owner app.')));
      return;
    }

    final currentName = _deviceBranch ?? branches.firstWhere((b) => b.isMain, orElse: () => branches.first).name;
    final picked = await showModalBottomSheet<BranchOption>(
      context: context,
      showDragHandle: true,
      backgroundColor: Colors.white,
      builder: (context) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          children: [
            Text('This phone records sales for',
                style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w800)),
            const SizedBox(height: 4),
            Text('Choose the branch where this phone is used.',
                style: GoogleFonts.inter(fontSize: 12.5, color: const Color(0xFF64748B))),
            const SizedBox(height: 10),
            ...branches.map((b) => ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(b.isMain ? Icons.store_rounded : Icons.storefront_outlined),
                  title: Text(b.isMain ? '${b.name} (main)' : b.name,
                      style: GoogleFonts.inter(fontWeight: FontWeight.w600)),
                  trailing: b.name == currentName
                      ? Icon(Icons.check_circle_rounded, color: AppTheme.primaryLight)
                      : null,
                  onTap: () => Navigator.pop(context, b),
                )),
          ],
        ),
      ),
    );
    if (picked == null || picked.name == currentName || !mounted) return;

    if (await service.hasActivityToday()) {
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Change the branch tomorrow'),
          content: Text(
            'This phone already recorded sales or expenses today for $currentName. '
            'Switching now would count today in both branches. '
            'Change it tomorrow before the first sale.',
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('OK')),
          ],
        ),
      );
      return;
    }

    await service.setCurrent(picked);
    if (!mounted) return;
    setState(() => _deviceBranch = picked.name);
    messenger.showSnackBar(
        SnackBar(content: Text('Sales on this phone are now recorded for ${picked.name}.')));
  }

  Future<void> _logout() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: Text(
          'Sign Out',
          style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 18),
        ),
        content: Text(
          'Are you sure you want to sign out of RetailPro?',
          style:
              GoogleFonts.inter(fontSize: 14, color: const Color(0xFF64748B)),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: Text(
              'Cancel',
              style: GoogleFonts.inter(color: const Color(0xFF64748B)),
            ),
          ),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFEF4444),
              foregroundColor: Colors.white,
              elevation: 0,
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8)),
            ),
            child: Text(
              'Sign Out',
              style: GoogleFonts.inter(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );

    if (confirmed == true && mounted) {
      final prefs = await SharedPreferences.getInstance();
      // Forget the session; keep this device's notification and appearance settings.
      await AppSettings.clearSessionKeepSettings(prefs);
      if (mounted) {
        Navigator.of(context).pushReplacementNamed(AppRoutes.login);
      }
    }
  }

  Color _tierColor() {
    switch (_subscriptionTier.toLowerCase()) {
      case 'pro':
        return const Color(0xFF7C3AED);
      case 'enterprise':
        return const Color(0xFF059669);
      default:
        return const Color(0xFF64748B);
    }
  }

  String _tierLabel() {
    switch (_subscriptionTier.toLowerCase()) {
      case 'pro':
        return 'Pro Plan';
      case 'enterprise':
        return 'Enterprise Plan';
      default:
        return 'Free Plan';
    }
  }

  @override
  Widget build(BuildContext context) {
    final initials = _userName.isNotEmpty
        ? _userName
            .trim()
            .split(' ')
            .map((n) => n.isNotEmpty ? n[0] : '')
            .take(2)
            .join()
            .toUpperCase()
        : 'SP';

    return Scaffold(
      backgroundColor: const Color(0xFFF8FAFC),
      body: SafeArea(
        child: _isLoading
            ? const Center(child: CircularProgressIndicator())
            : CustomScrollView(
                slivers: [
                  // ── Hero Header ────────────────────────────────
                  SliverToBoxAdapter(
                    child: Container(
                      decoration: const BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: [Color(0xFF1E293B), Color(0xFF334155)],
                        ),
                      ),
                      padding: EdgeInsets.fromLTRB(4.w, 18, 4.w, 20),
                      child: Row(
                        children: [
                          Container(
                            width: 52,
                            height: 52,
                            decoration: const BoxDecoration(
                              shape: BoxShape.circle,
                              color: Color(0xFF4F46E5),
                            ),
                            child: Center(
                              child: Text(
                                initials,
                                style: GoogleFonts.inter(
                                  color: Colors.white,
                                  fontSize: 17,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 14),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  _userName.isNotEmpty
                                      ? _userName
                                      : 'Store Owner',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: GoogleFonts.inter(
                                    color: Colors.white,
                                    fontSize: 16,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  _userEmail.isNotEmpty
                                      ? _userEmail
                                      : 'Not connected yet',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: GoogleFonts.inter(
                                    color: Colors.white.withValues(alpha: 0.65),
                                    fontSize: 12.5,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Row(
                                  children: [
                                    _Badge(
                                      label: StaffRole.isInventory ? 'Inventory Staff' : _position.isNotEmpty ? 'Staff' : _userRole.isNotEmpty
                                          ? _userRole[0].toUpperCase() +
                                              _userRole.substring(1)
                                          : 'Owner',
                                      color: const Color(0xFF38BDF8),
                                    ),
                                    if (_isOwner) ...[
                                      const SizedBox(width: 6),
                                      _Badge(
                                        label: _tierLabel(),
                                        color: _tierColor(),
                                      ),
                                    ],
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),

                  // ── Store info ──────────────────────────────────
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 0),
                      child: _SectionCard(
                        title: 'Store Info',
                        children: [
                          _InfoTile(
                            icon: Icons.store_outlined,
                            label: 'Store Name',
                            value: _tenantName.isNotEmpty ? _tenantName : '—',
                          ),
                          if (_isOwner)
                            _InfoTile(
                              icon: Icons.workspace_premium_outlined,
                              label: 'Subscription',
                              value: _tierLabel(),
                              valueColor: _tierColor(),
                            ),
                          _InfoTile(
                            icon: Icons.admin_panel_settings_outlined,
                            label: 'Your Role',
                            value: _position.isNotEmpty ? _position : _userRole.isNotEmpty
                                ? _userRole[0].toUpperCase() +
                                    _userRole.substring(1)
                                : 'Owner',
                          ),
                          if (_isOwner)
                            _ActionTile(
                              icon: Icons.storefront_outlined,
                              label: "This phone's branch",
                              onTap: _pickDeviceBranch,
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(
                                    _deviceBranch ?? 'Main Branch',
                                    style: GoogleFonts.inter(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w600,
                                      color: AppTheme.primaryLight,
                                    ),
                                  ),
                                  const Icon(Icons.chevron_right_rounded,
                                      size: 18, color: Color(0xFFCBD5E1)),
                                ],
                              ),
                            )
                          else
                            _InfoTile(
                              icon: Icons.storefront_outlined,
                              label: 'Your Branch',
                              value: _assignedBranch ?? 'Main Branch',
                            ),
                        ],
                      ),
                    ),
                  ),

                  // ── Shift & utang ───────────────────────────────
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 0),
                      child: ListenableBuilder(
                        listenable: Listenable.merge([ShiftService.instance, LiveSyncService.instance]),
                        builder: (context, _) {
                          final shift = ShiftService.instance.current;
                          final sync = LiveSyncService.instance;
                          return _SectionCard(
                            title: StaffRole.isInventory ? 'Tasks and sync' : 'Shift, Sales & Utang',
                            children: [
                              if (!_isOwner)
                                _ActionTile(
                                  icon: Icons.assignment_outlined,
                                  label: 'My tasks',
                                  onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const StaffTasks())),
                                ),
                              if (!StaffRole.isInventory) ...[ _ActionTile(
                                icon: Icons.badge_outlined,
                                label: shift == null ? 'Start my shift' : 'My shift',
                                iconColor: shift == null ? const Color(0xFF4F46E5) : const Color(0xFF16A34A),
                                trailing: Text(
                                  shift == null
                                      ? 'Not on shift'
                                      : 'Since ${TimeOfDay.fromDateTime(shift.startedAt).format(context)}',
                                  style: GoogleFonts.inter(fontSize: 13, color: const Color(0xFF64748B)),
                                ),
                                onTap: () => Navigator.pushNamed(context, AppRoutes.shift),
                              ),
                              _ActionTile(
                                icon: Icons.menu_book_outlined,
                                label: 'Utang (credit)',
                                onTap: () => Navigator.pushNamed(context, AppRoutes.utang),
                              ),
                              _ActionTile(
                                icon: Icons.people_alt_outlined,
                                label: 'Customers',
                                onTap: () => Navigator.pushNamed(context, AppRoutes.customers),
                              ),
                              _ActionTile(
                                icon: Icons.point_of_sale_outlined,
                                label: !StaffRole.allows('reports') ? 'My sales and receipts' : 'Sales and receipts',
                                onTap: () => Navigator.pushNamed(context, AppRoutes.sales),
                              ),
                              ], _InfoTile(
                                icon: sync.online ? Icons.cloud_done_outlined : Icons.cloud_off_outlined,
                                label: 'Branch stock sync',
                                value: !sync.running
                                    ? 'Off'
                                    : sync.pending > 0
                                        ? '${sync.pending} waiting to send'
                                        : sync.lastSyncAt == null
                                            ? 'Connecting...'
                                            : sync.online
                                                ? 'Live · ${TimeOfDay.fromDateTime(sync.lastSyncAt!).format(context)}'
                                                : 'Offline',
                                valueColor: sync.online ? const Color(0xFF16A34A) : const Color(0xFFF59E0B),
                              ),
                            ],
                          );
                        },
                      ),
                    ),
                  ),

                  // ── Manager tools (managers and the owner) ──────
                  if (StaffRole.canManage || ['products','expenses','stock','reports'].any(StaffRole.allows))
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 0),
                        child: _SectionCard(
                          key: const Key('manager-section'),
                          title: 'Staff tools',
                          children: [
                            if (StaffRole.canManage) _ActionTile(
                              icon: Icons.manage_accounts_outlined,
                              label: 'Staff and assignments',
                              onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const BranchStaff())),
                            ),
                            if(StaffRole.canManage) _ActionTile(
                              icon: Icons.groups_outlined,
                              label: 'Branch shifts',
                              iconColor: const Color(0xFF4F46E5),
                              onTap: () => Navigator.pushNamed(context, AppRoutes.branchShifts),
                            ),
                            if(StaffRole.allows('reports')) _ActionTile(
                              icon: Icons.analytics_outlined,
                              label: 'Analytics and reports',
                              onTap: () => Navigator.pushReplacementNamed(context, AppRoutes.analyticsTab),
                            ),
                            if(StaffRole.allows('stock')) _ActionTile(
                              icon: Icons.warehouse_outlined,
                              label: 'Stock and restocking',
                              onTap: () => Navigator.pushReplacementNamed(context, AppRoutes.stockManagementTab),
                            ),
                            if(StaffRole.allows('products')) _ActionTile(
                              icon: Icons.add_box_outlined,
                              label: 'Add a product',
                              onTap: () => Navigator.pushNamed(context, AppRoutes.addProduct),
                            ),
                            if(StaffRole.allows('expenses')) _ActionTile(
                              icon: Icons.receipt_long_outlined,
                              label: 'Expenses',
                              onTap: () => Navigator.pushNamed(context, AppRoutes.expenses),
                            ),
                          ],
                        ),
                      ),
                    ),

                  // ── App settings ────────────────────────────────
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 0),
                      child: _SectionCard(
                        title: 'App Settings',
                        children: [
                          _ActionTile(
                            icon: Icons.notifications_outlined,
                            label: 'Notifications',
                            onTap: () => Navigator.pushNamed(context, AppRoutes.notificationSettings),
                          ),
                          _ActionTile(
                            icon: Icons.color_lens_outlined,
                            label: 'Appearance',
                            trailing: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  AppSettings.instance.boldText
                                      ? '${AppSettings.instance.textSizeLabel} text, bold'
                                      : '${AppSettings.instance.textSizeLabel} text',
                                  style: GoogleFonts.inter(
                                    fontSize: 13,
                                    color: const Color(0xFF64748B),
                                  ),
                                ),
                                const Icon(Icons.chevron_right_rounded,
                                    size: 18, color: Color(0xFFCBD5E1)),
                              ],
                            ),
                            onTap: () async {
                              await Navigator.pushNamed(context, AppRoutes.appearanceSettings);
                              if (mounted) setState(() {});
                            },
                          ),
                        ],
                      ),
                    ),
                  ),

                  // ── Subscription (owners only) ──────────────────
                  if (_isOwner)
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 0),
                      child: _SectionCard(
                        title: 'Subscription & Billing',
                        children: [
                          _InfoTile(
                            icon: Icons.workspace_premium_outlined,
                            label: 'Active plan',
                            value: _tierLabel(),
                            valueColor: _tierColor(),
                          ),
                          _ActionTile(
                            icon: Icons.sync_rounded,
                            label: 'Refresh plan status',
                            onTap: () async {
                              final messenger = ScaffoldMessenger.of(context);
                              final fresh = await PlanService().refresh();
                              if (!mounted) return;
                              if (fresh != null) {
                                setState(() => _subscriptionTier = fresh.tier);
                                messenger.showSnackBar(
                                  SnackBar(content: Text('Plan synced: ${fresh.name} (${fresh.status})')),
                                );
                              }
                            },
                          ),
                        ],
                      ),
                    ),
                  ),

                  // ── Support ─────────────────────────────────────
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(4.w, 1.5.h, 4.w, 0),
                      child: _SectionCard(
                        title: 'Support',
                        children: [
                          _ActionTile(
                            icon: Icons.help_outline_rounded,
                            label: 'Help Center',
                            onTap: () => Navigator.pushNamed(context, AppRoutes.helpCenter),
                          ),
                          _ActionTile(
                            icon: Icons.info_outline_rounded,
                            label: 'About RetailPro',
                            trailing: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  'v${AppInfo.version}',
                                  style: GoogleFonts.inter(
                                    fontSize: 12,
                                    color: const Color(0xFF94A3B8),
                                  ),
                                ),
                                const Icon(Icons.chevron_right_rounded,
                                    size: 18, color: Color(0xFFCBD5E1)),
                              ],
                            ),
                            onTap: () => Navigator.pushNamed(context, AppRoutes.about),
                          ),
                        ],
                      ),
                    ),
                  ),

                  // ── Sign Out button ─────────────────────────────
                  SliverToBoxAdapter(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(4.w, 2.h, 4.w, 4.h),
                      child: SizedBox(
                        width: double.infinity,
                        height: 52,
                        child: OutlinedButton.icon(
                          onPressed: _logout,
                          icon: const Icon(Icons.logout_rounded,
                              color: Color(0xFFEF4444), size: 20),
                          label: Text(
                            'Sign Out',
                            style: GoogleFonts.inter(
                              fontWeight: FontWeight.w700,
                              color: const Color(0xFFEF4444),
                              fontSize: 15,
                            ),
                          ),
                          style: OutlinedButton.styleFrom(
                            side: const BorderSide(
                                color: Color(0xFFFECACA), width: 1.5),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                            backgroundColor: const Color(0xFFFEF2F2),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
      ),
      bottomNavigationBar: CustomBottomBar(
        currentIndex: 3,
        onTap: (index) {
          switch (index) {
            case 0:
              Navigator.pushReplacementNamed(context, AppRoutes.productsTab);
              break;
            case 1:
              Navigator.pushReplacementNamed(context, AppRoutes.analyticsTab);
              break;
            case 2:
              Navigator.pushReplacementNamed(
                  context, AppRoutes.stockManagementTab);
              break;
            case 3:
              break; // Already here
          }
        },
      ),
      floatingActionButton: const CashierAssistantBubble(),
    );
  }
}

// ─── Helper Widgets ─────────────────────────────────

class _Badge extends StatelessWidget {
  final String label;
  final Color color;

  const _Badge({required this.label, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.18),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: GoogleFonts.inter(
          color: color,
          fontSize: 11,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _SectionCard extends StatelessWidget {
  final String title;
  final List<Widget> children;

  const _SectionCard({super.key, required this.title, required this.children});

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(left: 4, bottom: 8),
          child: Text(
            title.toUpperCase(),
            style: GoogleFonts.inter(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              color: const Color(0xFF94A3B8),
              letterSpacing: 0.8,
            ),
          ),
        ),
        Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xFFE2E8F0)),
          ),
          child: Column(children: children),
        ),
      ],
    );
  }
}

class _InfoTile extends StatelessWidget {
  final IconData icon;
  final String label;
  final String value;
  final Color? valueColor;

  const _InfoTile({
    required this.icon,
    required this.label,
    required this.value,
    this.valueColor,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(
        children: [
          Icon(icon, size: 19, color: const Color(0xFF94A3B8)),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              label,
              style: GoogleFonts.inter(
                fontSize: 13.5,
                color: const Color(0xFF475569),
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.right,
              overflow: TextOverflow.ellipsis,
              style: GoogleFonts.inter(
                fontSize: 13.5,
                color: valueColor ?? const Color(0xFF1E293B),
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ActionTile extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color? iconColor;
  final Color? labelColor;
  final Widget? trailing;
  final VoidCallback onTap;

  const _ActionTile({
    required this.icon,
    required this.label,
    this.iconColor,
    this.labelColor,
    this.trailing,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: Row(
          children: [
            Icon(icon, size: 19, color: iconColor ?? const Color(0xFF94A3B8)),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                label,
                style: GoogleFonts.inter(
                  fontSize: 13.5,
                  color: labelColor ?? const Color(0xFF1E293B),
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
            trailing ??
                const Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: Color(0xFFCBD5E1),
                ),
          ],
        ),
      ),
    );
  }
}
