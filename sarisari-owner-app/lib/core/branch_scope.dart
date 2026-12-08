import 'package:flutter/foundation.dart';
import 'package:intl/intl.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_client.dart';

/// One branch of the owner's store, with its latest numbers.
class OwnerBranch {
  const OwnerBranch({
    required this.id,
    required this.name,
    required this.address,
    required this.phone,
    required this.isMain,
    required this.isActive,
    required this.staffCount,
    required this.activeStaff,
    required this.todaySales,
    required this.todayTransactions,
    required this.weekSales,
    required this.weekProfit,
    required this.lastSyncAt,
    required this.productCount,
    required this.lowStockCount,
    required this.outOfStockCount,
  });

  final String id;
  final String name;
  final String address;
  final String phone;
  final bool isMain;
  final bool isActive;
  final int staffCount;
  final int activeStaff;
  final double todaySales;
  final int todayTransactions;
  final double weekSales;
  final double weekProfit;
  final DateTime? lastSyncAt;
  final int productCount;
  final int lowStockCount;
  final int outOfStockCount;

  factory OwnerBranch.fromJson(Map<String, dynamic> json) {
    double number(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
    int whole(dynamic v) => v is num ? v.round() : int.tryParse('$v') ?? 0;
    return OwnerBranch(
      id: json['id'].toString(),
      name: (json['name'] ?? 'Branch').toString(),
      address: (json['address'] ?? '').toString(),
      phone: (json['phone'] ?? '').toString(),
      isMain: json['is_main'] == true,
      isActive: json['is_active'] != false,
      staffCount: whole(json['staff_count']),
      activeStaff: whole(json['active_staff']),
      todaySales: number(json['today_sales']),
      todayTransactions: whole(json['today_transactions']),
      weekSales: number(json['week_sales']),
      weekProfit: number(json['week_profit']),
      lastSyncAt: DateTime.tryParse('${json['last_sync_at'] ?? ''}')?.toLocal(),
      productCount: whole(json['product_count']),
      lowStockCount: whole(json['low_stock_count']),
      outOfStockCount: whole(json['out_of_stock_count']),
    );
  }

  String get lastSyncLabel {
    final at = lastSyncAt;
    if (at == null) return 'No sales synced yet';
    final diff = DateTime.now().difference(at);
    if (diff.inMinutes < 1) return 'Synced just now';
    if (diff.inMinutes < 60) return 'Synced ${diff.inMinutes} min ago';
    if (diff.inHours < 24) return 'Synced ${diff.inHours} h ago';
    return 'Synced ${DateFormat('MMM d').format(at)}';
  }
}

class BranchList {
  const BranchList({required this.branches, required this.maxBranches, required this.canAddMore});

  final List<OwnerBranch> branches;
  final int? maxBranches;
  final bool canAddMore;

  List<OwnerBranch> get active => branches.where((b) => b.isActive).toList();
}

/// Which branch the owner is looking at, shared by every screen. `null`
/// means all branches. Saved on the phone so it survives restarts.
class BranchScope extends ChangeNotifier {
  BranchScope._();
  static final BranchScope instance = BranchScope._();

  static const _keyId = 'owner_branch_id';
  static const _keyName = 'owner_branch_name';

  String? _selectedId;
  String? _selectedName;
  List<OwnerBranch> _branches = const [];
  bool _restored = false;

  String? get selectedId => _selectedId;
  String get selectedLabel => _selectedName ?? 'All branches';
  List<OwnerBranch> get branches => _branches;
  List<OwnerBranch> get activeBranches => _branches.where((b) => b.isActive).toList();

  /// The switcher only appears once the store has more than one branch.
  bool get hasMultipleBranches => activeBranches.length > 1 || _selectedId != null;

  /// Query parameters that narrow a report to the selected branch.
  Map<String, String> get queryParams =>
      _selectedId == null ? const {} : {'branchId': _selectedId!};

  Future<void> restore() async {
    if (_restored) return;
    final prefs = await SharedPreferences.getInstance();
    _selectedId = prefs.getString(_keyId);
    _selectedName = prefs.getString(_keyName);
    _restored = true;
  }

  /// Loads the branch list (with today's and this week's numbers).
  Future<BranchList> refresh() async {
    await restore();
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final weekStart = today.subtract(Duration(days: today.weekday - 1));
    final response = await apiClient.get('/branches', queryParameters: {
      'todayDate': _dateOnly(today),
      'weekStartDate': _dateOnly(weekStart),
    });
    final data = Map<String, dynamic>.from(response.data as Map);
    final list = (data['branches'] as List? ?? const [])
        .map((b) => OwnerBranch.fromJson(Map<String, dynamic>.from(b as Map)))
        .toList();
    final limit = Map<String, dynamic>.from(data['limit'] as Map? ?? {});
    _branches = list;

    // Forget a saved branch that was closed or belongs to another account.
    if (_selectedId != null && !list.any((b) => b.id == _selectedId && b.isActive)) {
      await select(null);
    }
    notifyListeners();
    return BranchList(
      branches: list,
      maxBranches: (limit['maxBranches'] as num?)?.toInt(),
      canAddMore: limit['canAddMore'] != false,
    );
  }

  /// Loads branches once if they haven't been loaded; ignores failures so a
  /// screen can still show store-wide data while offline.
  Future<void> ensureLoaded() async {
    await restore();
    if (_branches.isNotEmpty) return;
    try {
      await refresh();
    } catch (e) {
      debugPrint('Branch list unavailable: $e');
    }
  }

  Future<void> select(OwnerBranch? branch) async {
    _selectedId = branch?.id;
    _selectedName = branch?.name;
    final prefs = await SharedPreferences.getInstance();
    if (branch == null) {
      await prefs.remove(_keyId);
      await prefs.remove(_keyName);
    } else {
      await prefs.setString(_keyId, branch.id);
      await prefs.setString(_keyName, branch.name);
    }
    notifyListeners();
  }

  /// Call on sign-in and sign-out so one account's branch isn't reused.
  Future<void> reset() async {
    _branches = const [];
    await select(null);
  }

  static String _dateOnly(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
}
