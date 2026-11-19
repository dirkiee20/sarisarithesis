import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';

/// The store's subscription plan, cached on the device so plan limits still
/// apply while the cashier app is offline.
class StorePlan {
  final String tier;
  final String name;
  final String status;
  final int? maxProducts;
  final bool photoRestock;
  final int? photoScansPerMonth;
  final int photoScansUsed;
  final String? billingLabel;
  final String? billingState;

  const StorePlan({
    required this.tier,
    required this.name,
    required this.status,
    required this.maxProducts,
    required this.photoRestock,
    required this.photoScansPerMonth,
    required this.photoScansUsed,
    this.billingLabel,
    this.billingState,
  });

  factory StorePlan.fromSubscriptionJson(Map<String, dynamic> json) {
    final plan = Map<String, dynamic>.from(json['plan'] as Map? ?? {});
    final limits = Map<String, dynamic>.from(plan['limits'] as Map? ?? {});
    final features = Map<String, dynamic>.from(plan['features'] as Map? ?? {});
    final usage = Map<String, dynamic>.from(json['usage'] as Map? ?? {});
    final billing = Map<String, dynamic>.from(json['billing'] as Map? ?? {});
    return StorePlan(
      tier: plan['tier']?.toString() ?? 'free',
      name: plan['name']?.toString() ?? 'Free',
      status: json['status']?.toString() ?? 'active',
      maxProducts: (limits['maxProducts'] as num?)?.toInt(),
      photoRestock: features['photo_restock'] == true,
      photoScansPerMonth: (limits['photoScansPerMonth'] as num?)?.toInt(),
      photoScansUsed: (usage['photoScansThisMonth'] as num?)?.toInt() ?? 0,
      billingLabel: billing['label']?.toString(),
      billingState: billing['state']?.toString(),
    );
  }

  /// True when the store has been warned that a payment is late.
  bool get paymentLate => billingState == 'grace' || billingState == 'overdue';
}

class PlanService {
  static const _keySubscription = 'store_subscription_json';

  Future<StorePlan?> cached() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_keySubscription);
    if (raw == null || raw.isEmpty) return null;
    try {
      return StorePlan.fromSubscriptionJson(
        Map<String, dynamic>.from(jsonDecode(raw) as Map),
      );
    } catch (_) {
      return null;
    }
  }

  /// Fetches the latest plan from the server. Falls back to the cached plan
  /// when offline.
  Future<StorePlan?> refresh() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('auth_token');
    if (token == null || token.isEmpty) return null;

    try {
      final response = await apiClient.get('/subscription');
      final data = Map<String, dynamic>.from(response.data as Map);
      await prefs.setString(_keySubscription, jsonEncode(data));
      return StorePlan.fromSubscriptionJson(data);
    } catch (e) {
      debugPrint('Plan refresh failed: $e');
      return cached();
    }
  }

  Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keySubscription);
  }
}
