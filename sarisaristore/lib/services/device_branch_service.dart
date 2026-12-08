import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';
import '../data/database/database_helper.dart';

/// From [from] (YYYY-MM-DD) onward, this phone recorded sales for branch [id].
class BranchAssignment {
  const BranchAssignment({required this.from, required this.id, required this.name});

  final String from;
  final String id;
  final String name;

  Map<String, String> toJson() => {'from': from, 'id': id, 'name': name};

  factory BranchAssignment.fromJson(Map<String, dynamic> json) => BranchAssignment(
        from: json['from'].toString(),
        id: json['id'].toString(),
        name: json['name'].toString(),
      );
}

/// A branch the owner can choose for this phone.
class BranchOption {
  const BranchOption({required this.id, required this.name, required this.isMain});
  final String id;
  final String name;
  final bool isMain;
}

String dateKey(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// The branch in effect on [day], or null before any branch was chosen
/// (the server then uses the main branch).
BranchAssignment? branchForDate(List<BranchAssignment> history, String day) {
  BranchAssignment? found;
  for (final entry in history) {
    if (entry.from.compareTo(day) <= 0) found = entry;
  }
  return found;
}

/// Adds a change of branch from [from]; a same-day change replaces that
/// day's entry. Keeps the list in date order.
List<BranchAssignment> withBranchFrom(
  List<BranchAssignment> history,
  BranchAssignment next,
) {
  final kept = history.where((e) => e.from.compareTo(next.from) < 0).toList();
  return [...kept, next];
}

/// Which branch an owner's phone records sales for. Staff phones don't use
/// this: the server always files their sales under their assigned branch.
///
/// The phone re-sends the last few days' totals when it syncs, so it keeps a
/// dated history and labels each day with the branch it was in that day.
class DeviceBranchService {
  static const _keyHistory = 'device_branch_history';

  Future<List<BranchAssignment>> history() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_keyHistory);
    if (raw == null || raw.isEmpty) return [];
    try {
      return (jsonDecode(raw) as List)
          .map((e) => BranchAssignment.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList();
    } catch (_) {
      return [];
    }
  }

  Future<BranchAssignment?> current() async =>
      branchForDate(await history(), dateKey(DateTime.now()));

  Future<String?> branchIdFor(DateTime day) async =>
      branchForDate(await history(), dateKey(day))?.id;

  Future<void> setCurrent(BranchOption branch) async {
    final next = BranchAssignment(from: dateKey(DateTime.now()), id: branch.id, name: branch.name);
    final updated = withBranchFrom(await history(), next);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyHistory, jsonEncode(updated.map((e) => e.toJson()).toList()));
  }

  Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keyHistory);
  }

  /// True once this phone has recorded a sale or expense today. Switching
  /// branches then would count today's sales in both branches.
  Future<bool> hasActivityToday() async {
    final now = DateTime.now();
    final start = DateTime(now.year, now.month, now.day).toIso8601String();
    final end = DateTime(now.year, now.month, now.day + 1).toIso8601String();
    final db = await DatabaseHelper.instance.database;
    final sales = await db.rawQuery(
      'SELECT COUNT(*) AS n FROM transactions WHERE transaction_date >= ? AND transaction_date < ?',
      [start, end],
    );
    final expenses = await db.rawQuery(
      'SELECT COUNT(*) AS n FROM expenses WHERE expense_date >= ? AND expense_date < ?',
      [start, end],
    );
    int count(List<Map<String, Object?>> rows) => (rows.first['n'] as num?)?.toInt() ?? 0;
    return count(sales) + count(expenses) > 0;
  }

  /// The store's open branches (owners only; needs internet).
  Future<List<BranchOption>> fetchBranches() async {
    final response = await apiClient.get('/branches');
    final data = Map<String, dynamic>.from(response.data as Map);
    return (data['branches'] as List? ?? const [])
        .map((b) => Map<String, dynamic>.from(b as Map))
        .where((b) => b['is_active'] != false)
        .map((b) => BranchOption(id: b['id'].toString(), name: b['name'].toString(), isMain: b['is_main'] == true))
        .toList();
  }
}
