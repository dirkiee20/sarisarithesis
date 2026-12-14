import 'package:dio/dio.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../core/api_client.dart';

/// An operational notice from the SariSari Pro team for the counter, such
/// as planned maintenance or a service interruption.
class CounterNotice {
  const CounterNotice({
    required this.id,
    required this.title,
    required this.message,
    required this.type,
    required this.typeLabel,
    required this.priority,
  });

  final String id;
  final String title;
  final String message;

  /// general, maintenance, update, policy or interruption.
  final String type;
  final String typeLabel;

  /// normal, important or critical.
  final String priority;

  bool get critical => priority == 'critical';

  static CounterNotice? fromJson(dynamic raw) {
    if (raw is! Map || raw['id'] == null) return null;
    return CounterNotice(
      id: '${raw['id']}',
      title: _text(raw['title']) ?? 'Notice',
      message: _text(raw['message']) ?? '',
      type: _text(raw['type']) ?? 'general',
      typeLabel: _text(raw['typeLabel']) ?? 'Notice',
      priority: _text(raw['priority']) ?? 'normal',
    );
  }
}

/// A request from the SariSari Pro team to make this staff member the
/// store's owner. The current owner approves in the Owner app, and this
/// person accepts here; both use their own password.
class StaffTransfer {
  const StaffTransfer({
    required this.id,
    required this.status,
    required this.fromName,
    this.businessName,
    this.reason,
    this.acceptedByMe = false,
    this.ownerApproved = false,
  });

  final String id;
  final String status;
  final String fromName;
  final String? businessName;
  final String? reason;
  final bool acceptedByMe;
  final bool ownerApproved;

  static StaffTransfer? fromJson(dynamic raw, dynamic side) {
    if (raw is! Map || raw['id'] == null || side != 'new_owner') return null;
    final from = raw['from'] is Map ? raw['from'] as Map : const {};
    return StaffTransfer(
      id: '${raw['id']}',
      status: _text(raw['status']) ?? 'pending',
      fromName: _text(from['name']) ?? 'The owner',
      businessName: _text(raw['businessName']),
      reason: _text(raw['reason']),
      acceptedByMe: raw['newOwnerAcceptedAt'] != null,
      ownerApproved: raw['ownerApprovedAt'] != null,
    );
  }
}

class PlatformNotices {
  const PlatformNotices({this.notices = const [], this.transfer});
  final List<CounterNotice> notices;
  final StaffTransfer? transfer;
}

/// What a person sees about a failed request, in plain words.
String platformErrorMessage(Object error, String fallback) {
  if (error is DioException) {
    final data = error.response?.data;
    if (data is Map && data['error'] != null) return '${data['error']}';
    if (error.response == null) return 'You are offline. Connect to the internet and try again.';
  }
  return fallback;
}

class PlatformNoticeService {
  static const _keyDismissed = 'dismissed_counter_notices';

  /// Notices and a transfer request, if any. Returns nothing when offline:
  /// these notices never block selling.
  Future<PlatformNotices> load() async {
    final prefs = await SharedPreferences.getInstance();
    final token = prefs.getString('auth_token');
    if (token == null || token.isEmpty) return const PlatformNotices();
    final dismissed = prefs.getStringList(_keyDismissed)?.toSet() ?? {};

    var notices = <CounterNotice>[];
    StaffTransfer? transfer;
    try {
      final response = await apiClient.get('/announcements/cashier');
      final list = response.data is Map ? response.data['announcements'] : null;
      notices = (list is List ? list : const [])
          .map(CounterNotice.fromJson)
          .whereType<CounterNotice>()
          .where((n) => n.critical || !dismissed.contains(n.id))
          .toList();
    } catch (_) {}
    try {
      final response = await apiClient.get('/ownership-transfers/open');
      final data = response.data;
      if (data is Map) transfer = StaffTransfer.fromJson(data['transfer'], data['side']);
    } catch (_) {}
    return PlatformNotices(notices: notices, transfer: transfer);
  }

  /// Hides a notice on this device. Critical notices stay until they end.
  Future<void> dismiss(String id) async {
    final prefs = await SharedPreferences.getInstance();
    final dismissed = prefs.getStringList(_keyDismissed) ?? [];
    if (!dismissed.contains(id)) {
      dismissed.add(id);
      // Keep the list short; old notices end on their own.
      await prefs.setStringList(_keyDismissed, dismissed.length > 50 ? dismissed.sublist(dismissed.length - 50) : dismissed);
    }
  }

  /// Returns the transfer as it stands after accepting.
  Future<Map<String, dynamic>> acceptTransfer(String id, String password) async {
    final response = await apiClient.post('/ownership-transfers/$id/accept', data: {'password': password});
    final data = response.data;
    return data is Map && data['transfer'] is Map ? Map<String, dynamic>.from(data['transfer'] as Map) : {};
  }

  Future<void> declineTransfer(String id, String reason) async {
    await apiClient.post('/ownership-transfers/$id/decline', data: {'reason': reason});
  }
}

String? _text(dynamic value) {
  if (value == null) return null;
  final text = '$value'.trim();
  return text.isEmpty ? null : text;
}
