import 'package:dio/dio.dart';

import '../core/api_client.dart';
import 'live/live_sync_service.dart';

/// Talks to the server's store assistant (/assistant/ask and /briefing).
///
/// The server answers from the store's own data and sends back "cards":
/// numbers and lists straight from the database, shown as they are, and
/// "actions" the user can confirm.
class SmartAssistantService {
  const SmartAssistantService();

  Future<Map<String, dynamic>> _scope() async {
    final live = await LiveContext.load();
    final id = live?.branchId;
    return id == null ? const {} : {'branchId': id};
  }

  Future<SmartReply> ask(String question, List<SmartTurn> history) async {
    try {
      final r = await apiClient.post(
        '/assistant/ask',
        data: {
          'question': question,
          'history': history.map((t) => {'role': t.fromUser ? 'user' : 'assistant', 'text': t.text}).toList(),
          ...await _scope(),
        },
        options: Options(receiveTimeout: const Duration(seconds: 90)),
      );
      return SmartReply.fromJson(Map<String, dynamic>.from(r.data as Map));
    } on DioException catch (e) {
      throw SmartAssistantUnavailable.from(e);
    }
  }

  Future<Briefing?> briefing() async {
    try {
      final r = await apiClient.get('/assistant/briefing', queryParameters: await _scope());
      return Briefing.fromJson(Map<String, dynamic>.from(r.data as Map));
    } on DioException {
      return null;
    }
  }
}

class SmartTurn {
  const SmartTurn(this.text, {required this.fromUser});
  final String text;
  final bool fromUser;
}

/// Why the smart assistant could not answer; the screen then answers from
/// the phone's own summary instead.
class SmartAssistantUnavailable implements Exception {
  SmartAssistantUnavailable(this.reason, this.message);

  factory SmartAssistantUnavailable.from(DioException e) {
    final status = e.response?.statusCode;
    final data = e.response?.data;
    final message = data is Map && data['error'] != null ? data['error'].toString() : '';
    if (status == 402) return SmartAssistantUnavailable(SmartUnavailableReason.plan, message);
    if (status == 503 && data is Map && data['notConfigured'] == true) {
      return SmartAssistantUnavailable(SmartUnavailableReason.notSetUp, message);
    }
    if (status == 429) return SmartAssistantUnavailable(SmartUnavailableReason.limit, message);
    if (status == null) return SmartAssistantUnavailable(SmartUnavailableReason.offline, message);
    return SmartAssistantUnavailable(SmartUnavailableReason.error, message);
  }

  final SmartUnavailableReason reason;
  final String message;
}

enum SmartUnavailableReason { plan, notSetUp, limit, offline, error }

class SmartReply {
  SmartReply({required this.answer, required this.cards, required this.actions});

  factory SmartReply.fromJson(Map<String, dynamic> j) => SmartReply(
        answer: (j['answer'] ?? '').toString(),
        cards: _maps(j['cards']),
        actions: _maps(j['actions']),
      );

  final String answer;
  final List<Map<String, dynamic>> cards;
  final List<Map<String, dynamic>> actions;
}

class Briefing {
  Briefing({required this.summary, required this.alerts});

  factory Briefing.fromJson(Map<String, dynamic> j) => Briefing(
        summary: (j['summary'] ?? '').toString(),
        alerts: _maps(j['alerts']).map((a) => (a['text'] ?? '').toString()).where((t) => t.isNotEmpty).toList(),
      );

  final String summary;
  final List<String> alerts;
}

List<Map<String, dynamic>> _maps(dynamic v) =>
    (v is List ? v : const []).whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList();

double numOf(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;

String pesoText(dynamic v) {
  final value = numOf(v);
  final fixed = value.abs().toStringAsFixed(2);
  final parts = fixed.split('.');
  final whole = parts[0].replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
  return '${value < 0 ? '-' : ''}₱$whole.${parts[1]}';
}
