import '../../widgets/staff_tasks.dart';
import 'staff_controls.dart';
import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';
import 'package:google_fonts/google_fonts.dart';
import '../../core/branch_scope.dart';
import '../../core/owner_data_service.dart';
import '../../routes/app_routes.dart';
import '../../theme/owner_theme.dart';
import '../../widgets/role_comparison.dart';
import '../../widgets/owner_assistant_bubble.dart';
import '../../widgets/owner_bottom_bar.dart';

class StaffScreen extends StatefulWidget {
  const StaffScreen({super.key});

  @override
  State<StaffScreen> createState() => _StaffScreenState();
}

class _StaffScreenState extends State<StaffScreen> {
  final _dataService = const OwnerDataService();
  OwnerStaffData? _data;
  bool _loading = true;
  String? _error;

  /// Branch filter for this screen; null shows every branch.
  String? _branchFilter;

  @override
  void initState() {
    super.initState();
    _branchFilter = BranchScope.instance.selectedId;
    _loadStaff();
  }

  Future<void> _loadStaff() async {
    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final results = await Future.wait([
        _dataService.loadStaff(),
        BranchScope.instance.refresh().then<Object?>((v) => v).catchError((_) => null),
      ]);
      if (!mounted) return;
      setState(() {
        _data = results[0] as OwnerStaffData;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Unable to load staff data.';
        _loading = false;
      });
    }
  }

  Future<void> _openAddStaff() async {
    final created = await Navigator.of(context)
        .pushNamed(AppRoutes.addStaff, arguments: _branchFilter);
    if (created == true) {
      await _loadStaff();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Staff account added successfully')),
      );
    }
  }

  List<Map<String, dynamic>> get _visibleStaff {
    final staff = _data?.staff ?? const <Map<String, dynamic>>[];
    if (_branchFilter == null) return staff;
    return staff.where((s) => s['branchId'] == _branchFilter).toList();
  }

  /// The owner picks a new password for a cashier or manager and tells it
  /// to them. No email is needed.
  Future<void> _resetPassword(Map<String, dynamic> staff) async {
    final name = staff['name'] as String;
    final controller = TextEditingController();
    final formKey = GlobalKey<FormState>();
    var hidden = true;
    final password = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialog) => AlertDialog(
          title: Text('New password for $name',
              style: GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 17)),
          content: Form(
            key: formKey,
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                'Tell $name the new password in person. They will be signed out on every phone and sign in again with it.',
                style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textSecondary, height: 1.4),
              ),
              const SizedBox(height: 14),
              TextFormField(
                key: const Key('staff-new-password'),
                controller: controller,
                obscureText: hidden,
                decoration: InputDecoration(
                  labelText: 'New password',
                  suffixIcon: IconButton(
                    icon: Icon(hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                    onPressed: () => setDialog(() => hidden = !hidden),
                  ),
                ),
                validator: (v) => (v ?? '').length < 6 ? 'Use at least 6 characters' : null,
              ),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            FilledButton(
              key: const Key('staff-reset-confirm'),
              onPressed: () {
                if (formKey.currentState!.validate()) Navigator.pop(ctx, controller.text);
              },
              child: const Text('Change password'),
            ),
          ],
        ),
      ),
    );
    if (password == null || !mounted) return;
    try {
      await _dataService.resetStaffPassword(staff['id'] as String, password);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text('$name\'s password was changed. Tell them the new one.'),
      ));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(OwnerDataService.errorMessage(e, fallback: 'Could not change the password. Try again.'))),
      );
    }
  }

  Future<void> _openStaffActions(Map<String, dynamic> staff) async {
    final branches = BranchScope.instance.activeBranches;
    final action = await showModalBottomSheet<_StaffAction>(
      context: context,
      showDragHandle: true,
      backgroundColor: Colors.white,
      builder: (context) => _StaffActionsSheet(staff: staff, branches: branches),
    );
    if (action == null || !mounted) return;
    if (action.tasks) {
      await Navigator.push(context, MaterialPageRoute(builder: (_) => StaffTasks(staff: staff)));
      return;
    }
    if(action.access){
      final saved=await Navigator.push<bool>(context,MaterialPageRoute(builder:(_)=>StaffAccessScreen(staff)));
      if(saved==true && mounted)await _loadStaff();
      return;
    }
    if(action.activity){
      await Navigator.push(context,MaterialPageRoute(builder:(_)=>ActivityScreen(staff:staff)));
      return;
    }
    if (action.resetPassword) return _resetPassword(staff);
    try {
      await _dataService.updateStaff(
        staff['id'] as String,
        branchId: action.branch?.id,
        isActive: action.setActive,
      );
      await _loadStaff();
      if (!mounted) return;
      final name = staff['name'];
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(action.branch != null
            ? '$name now works at ${action.branch!.name}'
            : action.setActive == true
                ? '$name can sign in again'
                : '$name can no longer sign in'),
      ));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(OwnerDataService.errorMessage(e))),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final visible = _visibleStaff;
    final active = visible.where((s) => s['active'] == true).length;
    final branches = BranchScope.instance.branches;
    final multiBranch = branches.length > 1;

    // Group by branch, in the branch list's order (main branch first).
    final groups = <String, List<Map<String, dynamic>>>{};
    for (final b in branches) {
      groups[b.id] = [];
    }
    for (final s in visible) {
      groups.putIfAbsent(s['branchId'] as String, () => []).add(s);
    }
    String branchName(String id) => branches
        .firstWhere((b) => b.id == id,
            orElse: () => const OwnerBranch(
                id: '', name: 'Other', address: '', phone: '', isMain: false, isActive: true,
                staffCount: 0, activeStaff: 0, todaySales: 0, todayTransactions: 0, weekSales: 0,
                weekProfit: 0, lastSyncAt: null, productCount: 0, lowStockCount: 0, outOfStockCount: 0))
        .name;

    return Scaffold(
      backgroundColor: OwnerTheme.background,
      appBar: AppBar(
        title: const Text('Staff'),
        backgroundColor: Colors.white,
        surfaceTintColor: Colors.transparent,
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(1),
          child: Container(height: 1, color: OwnerTheme.border),
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.history),
            tooltip: 'Activity log',
            onPressed: () => Navigator.push(context,
                MaterialPageRoute(builder: (_) => const ActivityScreen())),
          ),
          IconButton(
            key: const Key('staff-compare-roles'),
            tooltip: 'Cashier and manager',
            onPressed: () => showRoleComparison(context),
            icon: const Icon(Icons.info_outline_rounded, color: OwnerTheme.textSecondary),
          ),
          TextButton.icon(
            onPressed: _openAddStaff,
            icon: const Icon(Icons.add_rounded,
                size: 18, color: OwnerTheme.primary),
            label: Text('Add',
                style: GoogleFonts.inter(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: OwnerTheme.primary)),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? _StaffMessage(message: _error!, onRetry: _loadStaff)
              : RefreshIndicator(
                  onRefresh: _loadStaff,
                  child: ListView(
                    padding: EdgeInsets.symmetric(horizontal: 4.w, vertical: 2.h),
                    children: [
                      if (_data?.pausedMessage != null) ...[
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: OwnerTheme.error.withValues(alpha: 0.06),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: OwnerTheme.error.withValues(alpha: 0.3)),
                          ),
                          child: Row(children: [
                            const Icon(Icons.pause_circle_outline_rounded, color: OwnerTheme.error, size: 20),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(_data!.pausedMessage!,
                                  style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textPrimary, height: 1.35)),
                            ),
                          ]),
                        ),
                        SizedBox(height: 2.h),
                      ],
                      if (multiBranch) ...[
                        SizedBox(
                          height: 38,
                          child: ListView(
                            scrollDirection: Axis.horizontal,
                            children: [
                              _BranchChip(
                                label: 'All branches',
                                count: _data?.staff.length ?? 0,
                                selected: _branchFilter == null,
                                onTap: () => setState(() => _branchFilter = null),
                              ),
                              ...branches.where((b) => b.isActive).map((b) => _BranchChip(
                                    label: b.name,
                                    count: (_data?.staff ?? const [])
                                        .where((s) => s['branchId'] == b.id)
                                        .length,
                                    selected: _branchFilter == b.id,
                                    onTap: () => setState(() => _branchFilter = b.id),
                                  )),
                            ],
                          ),
                        ),
                        SizedBox(height: 2.h),
                      ],
                      Row(
                        children: [
                          _StatTile(
                              label: 'Total Staff',
                              value: '${visible.length}',
                              icon: Icons.people_rounded,
                              color: OwnerTheme.primary),
                          SizedBox(width: 3.w),
                          _StatTile(
                              label: 'Active',
                              value: '$active',
                              icon: Icons.check_circle_rounded,
                              color: OwnerTheme.accent),
                          SizedBox(width: 3.w),
                          _StatTile(
                              label: 'Inactive',
                              value: '${visible.length - active}',
                              icon: Icons.free_breakfast_rounded,
                              color: OwnerTheme.warning),
                        ],
                      ),
                      SizedBox(height: 2.5.h),
                      if (visible.isEmpty)
                        const _StaffEmptyCard(
                          message: 'No staff in this branch yet. Tap Add to create a staff account.',
                        )
                      else if (!multiBranch)
                        ...visible.map((s) => _StaffCard(staff: s, onTap: () => _openStaffActions(s)))
                      else
                        ...groups.entries.where((g) => g.value.isNotEmpty).expand((g) => [
                              _GroupHeader(name: branchName(g.key), count: g.value.length),
                              ...g.value.map((s) => _StaffCard(
                                    staff: s,
                                    showBranch: _branchFilter == null,
                                    onTap: () => _openStaffActions(s),
                                  )),
                              SizedBox(height: 1.h),
                            ]),
                      SizedBox(height: 10.h),
                    ],
                  ),
                ),
      floatingActionButton: const OwnerAssistantBubble(),
      floatingActionButtonLocation: FloatingActionButtonLocation.endFloat,
      bottomNavigationBar: const OwnerBottomBar(currentIndex: 3),
    );
  }
}

class _StaffAction {
  final bool access,activity,tasks;
  const _StaffAction({this.tasks=false,this.access=false,this.activity=false,this.branch, this.setActive, this.resetPassword = false});
  final OwnerBranch? branch;
  final bool? setActive;
  final bool resetPassword;
}

class _StaffActionsSheet extends StatelessWidget {
  const _StaffActionsSheet({required this.staff, required this.branches});
  final Map<String, dynamic> staff;
  final List<OwnerBranch> branches;

  @override
  Widget build(BuildContext context) {
    final active = staff['active'] == true;
    final others = branches.where((b) => b.id != staff['branchId']).toList();
    return SafeArea(
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        children: [
          Text(staff['name'] as String,
              style: GoogleFonts.inter(fontSize: 16, fontWeight: FontWeight.w800)),
          Text('${staff['role']} · ${staff['branchName']}',
              style: GoogleFonts.inter(fontSize: 12.5, color: OwnerTheme.textSecondary)),
          const SizedBox(height: 14),
          ListTile(
            leading: const Icon(Icons.assignment_outlined),
            title: const Text('Assign and track tasks'),
            onTap: () => Navigator.pop(context, const _StaffAction(tasks: true)),
          ),
          if(staff['access'] is Map) ListTile(leading:const Icon(Icons.tune),title:const Text('Feature access'),
            onTap:()=>Navigator.pop(context,const _StaffAction(access:true))),
          ListTile(leading:const Icon(Icons.history),title:const Text('Activity log'),
            onTap:()=>Navigator.pop(context,const _StaffAction(activity:true))),
          if (others.isNotEmpty) ...[
            Text('Move to another branch',
                style: GoogleFonts.inter(
                    fontSize: 12, fontWeight: FontWeight.w700, color: OwnerTheme.textSecondary)),
            const SizedBox(height: 6),
            ...others.map((b) => ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.swap_horiz_rounded, color: OwnerTheme.primary),
                  title: Text(b.name, style: GoogleFonts.inter(fontWeight: FontWeight.w600)),
                  subtitle: b.address.isEmpty ? null : Text(b.address),
                  onTap: () => Navigator.pop(context, _StaffAction(branch: b)),
                )),
            const Divider(),
          ],
          ListTile(
            key: const Key('staff-reset-password'),
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.key_rounded, color: OwnerTheme.primary),
            title: Text('Reset password', style: GoogleFonts.inter(fontWeight: FontWeight.w600)),
            subtitle: const Text('Set a new password if they forgot theirs.'),
            onTap: () => Navigator.pop(context, const _StaffAction(resetPassword: true)),
          ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(active ? Icons.block_rounded : Icons.check_circle_outline,
                color: active ? OwnerTheme.error : OwnerTheme.accent),
            title: Text(active ? 'Deactivate account' : 'Reactivate account',
                style: GoogleFonts.inter(
                    fontWeight: FontWeight.w600, color: active ? OwnerTheme.error : OwnerTheme.accent)),
            subtitle: Text(active
                ? 'They will no longer be able to sign in.'
                : 'They will be able to sign in again.'),
            onTap: () => Navigator.pop(context, _StaffAction(setActive: !active)),
          ),
        ],
      ),
    );
  }
}

class _BranchChip extends StatelessWidget {
  const _BranchChip({required this.label, required this.count, required this.selected, required this.onTap});
  final String label;
  final int count;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(right: 8),
        child: ChoiceChip(
          selected: selected,
          onSelected: (_) => onTap(),
          showCheckmark: false,
          label: Text('$label  $count'),
          labelStyle: GoogleFonts.inter(
              fontSize: 12.5,
              fontWeight: FontWeight.w700,
              color: selected ? Colors.white : OwnerTheme.textPrimary),
          selectedColor: OwnerTheme.primary,
          backgroundColor: Colors.white,
          side: BorderSide(color: selected ? OwnerTheme.primary : OwnerTheme.border),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        ),
      );
}

class _GroupHeader extends StatelessWidget {
  const _GroupHeader({required this.name, required this.count});
  final String name;
  final int count;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8, top: 4),
        child: Row(
          children: [
            const Icon(Icons.storefront_outlined, size: 16, color: OwnerTheme.textSecondary),
            const SizedBox(width: 6),
            Text(name,
                style: GoogleFonts.inter(
                    fontSize: 14, fontWeight: FontWeight.w700, color: OwnerTheme.textPrimary)),
            const SizedBox(width: 6),
            Text('$count', style: GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted)),
          ],
        ),
      );
}

class _StaffMessage extends StatelessWidget {
  final String message;
  final VoidCallback? onRetry;

  const _StaffMessage({
    required this.message,
    this.onRetry,
  });

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: EdgeInsets.all(6.w),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              message,
              textAlign: TextAlign.center,
              style:
                  GoogleFonts.inter(fontSize: 13, color: OwnerTheme.textMuted),
            ),
            if (onRetry != null) ...[
              const SizedBox(height: 12),
              ElevatedButton(onPressed: onRetry, child: const Text('Retry')),
            ],
          ],
        ),
      ),
    );
  }
}

class _StaffEmptyCard extends StatelessWidget {
  final String message;
  const _StaffEmptyCard({required this.message});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: OwnerTheme.border),
      ),
      child: Text(
        message,
        style: GoogleFonts.inter(fontSize: 12, color: OwnerTheme.textMuted),
      ),
    );
  }
}

class _StatTile extends StatelessWidget {
  final String label, value;
  final IconData icon;
  final Color color;
  const _StatTile(
      {required this.label,
      required this.value,
      required this.icon,
      required this.color});
  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 16),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.2)),
        ),
        child: Column(
          children: [
            Icon(icon, color: color, size: 22),
            const SizedBox(height: 6),
            Text(value,
                style: GoogleFonts.inter(
                    fontSize: 18,
                    fontWeight: FontWeight.w800,
                    color: OwnerTheme.textPrimary)),
            Text(label,
                style: GoogleFonts.inter(
                    fontSize: 10, color: OwnerTheme.textSecondary),
                textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }
}

class _StaffCard extends StatelessWidget {
  final Map<String, dynamic> staff;
  final bool showBranch;
  final VoidCallback onTap;
  const _StaffCard({required this.staff, required this.onTap, this.showBranch = false});

  @override
  Widget build(BuildContext context) {
    final active = staff['status'] == 'Active';
    final email = staff['email'] as String? ?? '';
    final initials = (staff['name'] as String)
        .split(' ')
        .where((n) => n.isNotEmpty)
        .map((n) => n[0])
        .take(2)
        .join();
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: OwnerTheme.border),
            ),
            child: Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                        colors: active
                            ? const [Color(0xFF4F46E5), Color(0xFF7C3AED)]
                            : const [Color(0xFF94A3B8), Color(0xFFCBD5E1)]),
                    shape: BoxShape.circle,
                  ),
                  child: Center(
                    child: Text(initials,
                        style: GoogleFonts.inter(
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                            fontSize: 14)),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: 8,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(staff['name'] as String,
                              style: GoogleFonts.inter(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w700,
                                  color: OwnerTheme.textPrimary)),
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: active
                                  ? const Color(0xFFECFDF5)
                                  : staff['paused'] == true
                                      ? const Color(0xFFFEE2E2)
                                      : const Color(0xFFFEF3C7),
                              borderRadius: BorderRadius.circular(99),
                            ),
                            child: Text(staff['status'] as String,
                                style: GoogleFonts.inter(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w700,
                                    color: active
                                        ? OwnerTheme.accent
                                        : staff['paused'] == true
                                            ? OwnerTheme.error
                                            : OwnerTheme.warning)),
                          ),
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text(
                          showBranch
                              ? '${staff['role']} · ${staff['branchName']}'
                              : staff['role'] as String,
                          style: GoogleFonts.inter(
                              fontSize: 11, color: OwnerTheme.textSecondary)),
                      if (email.isNotEmpty)
                        Text(email,
                            overflow: TextOverflow.ellipsis,
                            style: GoogleFonts.inter(
                                fontSize: 11, color: OwnerTheme.textMuted)),
                      Text(staff['shift'] as String,
                          style: GoogleFonts.inter(
                              fontSize: 11, color: OwnerTheme.textMuted)),
                    ],
                  ),
                ),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(staff['sales'] as String,
                        style: GoogleFonts.inter(
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                            color: OwnerTheme.primary)),
                    Text('this week',
                        style: GoogleFonts.inter(
                            fontSize: 10, color: OwnerTheme.textMuted)),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
