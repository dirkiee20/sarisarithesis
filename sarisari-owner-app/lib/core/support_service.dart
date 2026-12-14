import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import 'api_client.dart';

String? _text(dynamic v) {
  final s = v == null ? '' : '$v'.trim();
  return s.isEmpty ? null : s;
}

DateTime? _date(dynamic v) => v == null ? null : DateTime.tryParse('$v')?.toLocal();

const ticketCategories = {
  'billing': 'Billing',
  'technical': 'Technical problem',
  'account': 'Account',
  'subscription': 'Subscription',
  'general': 'Something else',
};

const ticketPriorities = {
  'low': 'Low',
  'medium': 'Normal',
  'high': 'High',
  'urgent': 'Urgent: I can\'t sell',
};

/// How a ticket's status reads to the owner.
String ticketStatusLabel(String status) => switch (status) {
      'open' => 'Sent',
      'assigned' => 'Received',
      'in_progress' => 'Being worked on',
      'awaiting_customer' => 'Waiting for your reply',
      'resolved' => 'Resolved',
      'closed' => 'Closed',
      _ => status,
    };

class TicketAttachment {
  const TicketAttachment({required this.id, required this.filename, required this.mime, this.size = 0});
  final String id;
  final String filename;
  final String mime;
  final int size;

  bool get isImage => mime.startsWith('image/');

  static TicketAttachment? fromJson(dynamic raw) {
    if (raw is! Map || _text(raw['id']) == null) return null;
    return TicketAttachment(
      id: '${raw['id']}',
      filename: _text(raw['filename']) ?? 'file',
      mime: _text(raw['mime']) ?? '',
      size: int.tryParse('${raw['size_bytes']}') ?? 0,
    );
  }
}

class TicketMessage {
  const TicketMessage({
    required this.id,
    required this.author,
    required this.authorName,
    required this.body,
    this.createdAt,
    this.attachments = const [],
  });
  final String id;

  /// customer, admin or system.
  final String author;
  final String authorName;
  final String body;
  final DateTime? createdAt;
  final List<TicketAttachment> attachments;

  bool get fromMe => author == 'customer';
  bool get fromSystem => author == 'system';

  static TicketMessage? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    return TicketMessage(
      id: '${raw['id']}',
      author: _text(raw['author_type']) ?? 'system',
      authorName: _text(raw['author_name']) ?? '',
      body: _text(raw['body']) ?? '',
      createdAt: _date(raw['created_at']),
      attachments: (raw['attachments'] as List? ?? const [])
          .map(TicketAttachment.fromJson)
          .whereType<TicketAttachment>()
          .toList(),
    );
  }
}

class SupportTicket {
  const SupportTicket({
    required this.id,
    required this.ticketNo,
    required this.subject,
    required this.category,
    required this.priority,
    required this.status,
    this.createdAt,
    this.lastActivityAt,
    this.resolutionRemarks,
    this.lastReplyBy,
  });

  final String id;
  final int ticketNo;
  final String subject;
  final String category;
  final String priority;
  final String status;
  final DateTime? createdAt;
  final DateTime? lastActivityAt;
  final String? resolutionRemarks;
  final String? lastReplyBy;

  bool get closed => status == 'closed';
  bool get resolved => status == 'resolved';
  bool get waitingForMe => status == 'awaiting_customer' || (resolved && lastReplyBy != 'customer');
  String get statusLabel => ticketStatusLabel(status);

  static SupportTicket? fromJson(dynamic raw) {
    if (raw is! Map || _text(raw['id']) == null) return null;
    return SupportTicket(
      id: '${raw['id']}',
      ticketNo: int.tryParse('${raw['ticket_no']}') ?? 0,
      subject: _text(raw['subject']) ?? 'Ticket',
      category: _text(raw['category']) ?? 'general',
      priority: _text(raw['priority']) ?? 'medium',
      status: _text(raw['status']) ?? 'open',
      createdAt: _date(raw['created_at']),
      lastActivityAt: _date(raw['last_activity_at']),
      resolutionRemarks: _text(raw['resolution_remarks']),
      lastReplyBy: _text(raw['last_reply_by']),
    );
  }
}

class TicketThread {
  const TicketThread({required this.ticket, required this.messages});
  final SupportTicket ticket;
  final List<TicketMessage> messages;

  static TicketThread fromJson(dynamic raw) {
    final data = raw is Map ? raw : const {};
    return TicketThread(
      ticket: SupportTicket.fromJson(data['ticket'])!,
      messages: (data['messages'] as List? ?? const [])
          .map(TicketMessage.fromJson)
          .whereType<TicketMessage>()
          .toList(),
    );
  }
}

/// A picture or PDF to send with a message, at most 2 MB, 3 per message.
class NewAttachment {
  const NewAttachment({required this.filename, required this.mime, required this.bytes});
  final String filename;
  final String mime;
  final Uint8List bytes;

  static const maxBytes = 2 * 1024 * 1024;
  static const maxCount = 3;

  Map<String, dynamic> toJson() => {'filename': filename, 'mime': mime, 'data': base64Encode(bytes)};

  static String mimeFor(String name) {
    final lower = name.toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.pdf')) return 'application/pdf';
    return 'image/jpeg';
  }
}

/// Help & support: the owner's tickets with the SariSari Pro team
/// (/support). Works while the store is suspended, so owners can still ask.
class SupportService {
  const SupportService();

  Future<List<SupportTicket>> list() async {
    final res = await apiClient.get('/support/tickets');
    final data = res.data is Map ? res.data as Map : const {};
    return (data['tickets'] as List? ?? const [])
        .map(SupportTicket.fromJson)
        .whereType<SupportTicket>()
        .toList();
  }

  Future<TicketThread> get(String id) async {
    final res = await apiClient.get('/support/tickets/$id');
    return TicketThread.fromJson(res.data);
  }

  Future<TicketThread> create({
    required String subject,
    required String message,
    required String category,
    required String priority,
    List<NewAttachment> attachments = const [],
  }) async {
    final res = await apiClient.post('/support/tickets', data: {
      'subject': subject,
      'message': message,
      'category': category,
      'priority': priority,
      'attachments': attachments.map((a) => a.toJson()).toList(),
    });
    return TicketThread.fromJson(res.data);
  }

  Future<TicketThread> reply(String id, String body, {List<NewAttachment> attachments = const []}) async {
    final res = await apiClient.post('/support/tickets/$id/messages', data: {
      'body': body,
      'attachments': attachments.map((a) => a.toJson()).toList(),
    });
    return TicketThread.fromJson(res.data);
  }

  /// The owner confirms a resolved ticket is fixed.
  Future<void> close(String id) async {
    await apiClient.post('/support/tickets/$id/close');
  }

  Future<Uint8List> attachment(String id) async {
    final res = await apiClient.get<List<int>>('/support/attachments/$id',
        options: Options(responseType: ResponseType.bytes));
    return Uint8List.fromList(res.data ?? const []);
  }
}

/// An announcement from the SariSari Pro team showing now.
class PlatformAnnouncement {
  const PlatformAnnouncement({
    required this.id,
    required this.title,
    required this.message,
    required this.type,
    required this.typeLabel,
    required this.priority,
    required this.display,
    this.read = false,
    this.expiresAt,
  });
  final String id;
  final String title;
  final String message;
  final String type;
  final String typeLabel;

  /// normal, important or critical.
  final String priority;

  /// notification, banner or both.
  final String display;
  final bool read;
  final DateTime? expiresAt;

  bool get asBanner => display == 'banner' || display == 'both';

  static PlatformAnnouncement? fromJson(dynamic raw) {
    if (raw is! Map || _text(raw['id']) == null) return null;
    return PlatformAnnouncement(
      id: '${raw['id']}',
      title: _text(raw['title']) ?? 'Announcement',
      message: _text(raw['message']) ?? '',
      type: _text(raw['type']) ?? 'general',
      typeLabel: _text(raw['typeLabel']) ?? 'Announcement',
      priority: _text(raw['priority']) ?? 'normal',
      display: _text(raw['display']) ?? 'both',
      read: raw['read'] == true,
      expiresAt: _date(raw['expiresAt']),
    );
  }
}

/// A request from the SariSari Pro team to make a staff member the owner.
class OwnershipTransfer {
  const OwnershipTransfer({
    required this.id,
    required this.status,
    required this.side,
    required this.fromName,
    required this.toName,
    this.toRole,
    this.businessName,
    this.reason,
    this.ownerApprovedAt,
    this.expiresAt,
  });
  final String id;

  /// pending or owner_approved while open.
  final String status;

  /// owner (the current owner) or new_owner.
  final String side;
  final String fromName;
  final String toName;
  final String? toRole;
  final String? businessName;
  final String? reason;
  final DateTime? ownerApprovedAt;
  final DateTime? expiresAt;

  bool get iAmOwner => side == 'owner';
  bool get waitingForMe => iAmOwner ? ownerApprovedAt == null : status == 'owner_approved' || status == 'pending';

  static OwnershipTransfer? fromJson(dynamic raw, String? side) {
    if (raw is! Map || _text(raw['id']) == null || side == null) return null;
    final from = raw['from'] is Map ? raw['from'] as Map : const {};
    final to = raw['to'] is Map ? raw['to'] as Map : const {};
    return OwnershipTransfer(
      id: '${raw['id']}',
      status: _text(raw['status']) ?? 'pending',
      side: side,
      fromName: _text(from['name']) ?? 'The owner',
      toName: _text(to['name']) ?? 'a staff member',
      toRole: _text(to['role']),
      businessName: _text(raw['businessName']),
      reason: _text(raw['reason']),
      ownerApprovedAt: _date(raw['ownerApprovedAt']),
      expiresAt: _date(raw['expiresAt']),
    );
  }
}

class PlatformService {
  const PlatformService();

  Future<List<PlatformAnnouncement>> announcements() async {
    final res = await apiClient.get('/announcements');
    final data = res.data is Map ? res.data as Map : const {};
    return (data['announcements'] as List? ?? const [])
        .map(PlatformAnnouncement.fromJson)
        .whereType<PlatformAnnouncement>()
        .toList();
  }

  Future<void> markAnnouncementRead(String id) async {
    await apiClient.post('/announcements/$id/read');
  }

  Future<OwnershipTransfer?> openTransfer() async {
    final res = await apiClient.get('/ownership-transfers/open');
    final data = res.data is Map ? res.data as Map : const {};
    return OwnershipTransfer.fromJson(data['transfer'], _text(data['side']));
  }

  /// The current owner approves with their own password.
  Future<void> approveTransfer(String id, String password) async {
    await apiClient.post('/ownership-transfers/$id/approve', data: {'password': password});
  }

  Future<void> declineTransfer(String id, String reason) async {
    await apiClient.post('/ownership-transfers/$id/decline', data: {'reason': reason});
  }
}
