import 'dart:convert';
import 'pos_rules.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Who is signed in to the cashier app, and what they may open.
///
/// Server permissions can narrow each role, never expand it.
class StaffRole {
  StaffRole._();

  static const inventory = 'inventory';
  static const cashier = 'cashier';
  static const manager = 'manager';
  static const owner = 'owner';

  /// The signed-in user's role. Owner until a session says otherwise, as
  /// the app did before roles were checked.
  static final ValueNotifier<String> current = ValueNotifier<String>(owner);

  /// Old accounts may still say "staff"; they are cashiers now.
  static String normalize(String? role) {
    switch ((role ?? '').trim().toLowerCase()) {
      case inventory:
        return inventory;
      case owner:
        return owner;
      case manager:
        return manager;
      case cashier:
      case 'staff':
        return cashier;
      default:
        return cashier;
    }
  }

  static String get role => current.value;
  static bool get isInventory => role == inventory;
  static bool get isCashier => role == cashier;
  static bool get isManager => role == manager;
  static bool get isOwner => role == owner;

  /// Products, prices, stock changes, expenses, profit and full analytics,
  /// reports and branch shifts.
  static bool get canManage => isManager || isOwner;

  static String get label => isInventory
      ? 'Inventory Staff'
      : isCashier
          ? 'Cashier'
          : (isManager ? 'Manager' : 'Owner');

  static Map overrides = {};
  static final revision = ValueNotifier(0);
  static bool allows(String key) {
    if (isOwner) return true;
    if (key == 'reports') return isManager;
    final permitted = isManager
        ? const ['products', 'stock', 'checkout', 'expenses', 'discounts']
        : isInventory
            ? const ['products', 'stock']
            : const ['checkout', 'discounts'];
    return permitted.contains(key) &&
        (overrides[key] ?? !(isCashier && key == 'discounts')) == true;
  }

  static void require(String key) {
    if (!allows(key)) throw StateError('Ask your owner for access to $key.');
  }

  static Future<void> sync(SharedPreferences prefs, Map? access) async {
    final value = access ?? {};
    if (!mapEquals(overrides, value)) {
      overrides = Map.of(value);
      revision.value++;
    }
    final encoded = jsonEncode(value);
    if (prefs.getString('auth_access') != encoded)
      await prefs.setString('auth_access', encoded);
  }

  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    set(prefs.getString('auth_user_role'));
    overrides = jsonDecode(prefs.getString('auth_access') ?? '{}') as Map;
    PosRules.load(prefs);
  }

  static void set(String? role) => current.value = normalize(role);
}
