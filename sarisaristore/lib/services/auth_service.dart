import '../core/pos_rules.dart';
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';
import '../core/staff_role.dart';
import 'device_branch_service.dart';
import 'live/live_sync_service.dart';
import 'shift_service.dart';
import 'plan_service.dart';

/// Manages local auth state for the SaaS app.
/// Stores JWT tokens and user/tenant info in SharedPreferences.
class AuthService extends ChangeNotifier {
  static const _keyToken = 'auth_token';
  static const _keyRefreshToken = 'auth_refresh_token';
  static const _keyUserName = 'auth_user_name';
  static const _keyUserEmail = 'auth_user_email';
  static const _keyUserRole = 'auth_user_role';
  static const _keyTenantId = 'auth_tenant_id';
  static const _keyTenantName = 'auth_tenant_name';
  static const _keyOnboarded = 'auth_onboarded';
  static const _keyBranchId = 'auth_branch_id';
  static const _keyBranchName = 'auth_branch_name';
  static const _keyUserId = 'auth_user_id';

  String? _token;
  String? _refreshToken;
  String? _userName;
  String? _userEmail;
  String? _userRole;
  String? _tenantId;
  String? _tenantName;
  bool _onboarded = false;
  bool _initialized = false;

  // ─── Getters ─────────────────────────────────
  bool get isLoggedIn => _token != null && _token!.isNotEmpty;
  bool get isOnboarded => _onboarded;
  bool get initialized => _initialized;
  String? get token => _token;
  String? get refreshToken => _refreshToken;
  String? get userName => _userName;
  String? get userEmail => _userEmail;
  String? get userRole => _userRole;
  String? get tenantId => _tenantId;
  String? get tenantName => _tenantName;

  // ─── Initialization ───────────────────────────
  Future<void> init() async {
    if (_initialized) return;
    final prefs = await SharedPreferences.getInstance();
    _token = prefs.getString(_keyToken);
    _refreshToken = prefs.getString(_keyRefreshToken);
    _userName = prefs.getString(_keyUserName);
    _userEmail = prefs.getString(_keyUserEmail);
    _userRole = prefs.getString(_keyUserRole);
    _tenantId = prefs.getString(_keyTenantId);
    _tenantName = prefs.getString(_keyTenantName);
    _onboarded = prefs.getBool(_keyOnboarded) ?? false;
    StaffRole.set(_userRole);
    _initialized = true;
    notifyListeners();
  }

  // ─── Save session after login/register ────────
  Future<void> saveSession({
    required String token,
    required String refreshToken,
    required String userName,
    required String userEmail,
    required String userRole,
    required String tenantId,
    required String tenantName,
    String? branchId,
    String? branchName,
    String? userId,
    String? position,
    Map? featureAccess,
  }) async {
    _token = token;
    _refreshToken = refreshToken;
    _userName = userName;
    _userEmail = userEmail;
    _userRole = userRole;
    _tenantId = tenantId;
    _tenantName = tenantName;
    _onboarded = true;

    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyToken, token);
    await prefs.setString(_keyRefreshToken, refreshToken);
    await prefs.setString(_keyUserName, userName);
    await prefs.setString(_keyUserEmail, userEmail);
    await prefs.setString(_keyUserRole, userRole);
    await prefs.setString('auth_position',position ?? '');
    StaffRole.set(userRole);
    await StaffRole.sync(prefs,featureAccess);
    await prefs.setString(_keyTenantId, tenantId);
    PosRules.load(prefs);
    await prefs.setString(_keyTenantName, tenantName);
    await prefs.setBool(_keyOnboarded, true);
    await _saveBranch(prefs, branchId, branchName);
    if (userId != null) await prefs.setString(_keyUserId, userId);
    // Cache the store's plan so plan limits work offline.
    unawaited(PlanService().refresh());

    notifyListeners();
  }

  // ─── Logout ───────────────────────────────────
  Future<void> logout() async {
    _token = null;
    _refreshToken = null;
    _userName = null;
    _userEmail = null;
    _userRole = null;
    _tenantId = null;
    _tenantName = null;
    _onboarded = false;

    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keyToken);
    await prefs.remove(_keyRefreshToken);
    await prefs.remove(_keyUserName);
    await prefs.remove(_keyUserEmail);
    await prefs.remove(_keyUserRole);
    await prefs.remove('auth_position');
    StaffRole.set(null);
    await StaffRole.sync(prefs,null);
    await prefs.remove(_keyTenantId);
    await prefs.remove(_keyTenantName);
    await prefs.setBool(_keyOnboarded, false);
    await prefs.remove(_keyBranchId);
    await prefs.remove(_keyBranchName);
    await prefs.remove(_keyUserId);
    // Local sales stay on the phone for the next cashier; only live syncing
    // and the shift state stop.
    LiveSyncService.instance.stop();
    await ShiftService.instance.clearLocal();
    await DeviceBranchService().clear();
    await PlanService().clear();

    notifyListeners();
  }

  // ─── Update token (on refresh) ────────────────
  Future<void> _saveBranch(SharedPreferences prefs, String? id, String? name) async {
    if (id == null || id.isEmpty) {
      await prefs.remove(_keyBranchId);
      await prefs.remove(_keyBranchName);
    } else {
      await prefs.setString(_keyBranchId, id);
      await prefs.setString(_keyBranchName, name ?? 'Branch');
    }
  }

  /// Re-reads the user's branch, in case the owner moved them. Ignores
  /// failures (offline).
  Future<void> refreshBranch() async {
    try {
      final response = await apiClient.get('/auth/me');
      final user = Map<String, dynamic>.from((response.data as Map)['user'] as Map);
      final prefs = await SharedPreferences.getInstance();
      await _saveBranch(prefs, user['branch_id']?.toString(), user['branch_name']?.toString());
      // The owner may have changed this person's role since they signed in.
      final role = user['role']?.toString();
      if (role != null && role.isNotEmpty) {
        await prefs.setString(_keyUserRole, role);
        await prefs.setString('auth_position',user['position'] ?? '');
        _userRole = role;
        StaffRole.set(role);
        await StaffRole.sync(prefs,user['feature_access'] as Map?);
      }
    } catch (e) {
      debugPrint('Branch refresh failed: $e');
    }
  }

  Future<void> updateToken(String newToken) async {
    _token = newToken;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyToken, newToken);
    notifyListeners();
  }
}
