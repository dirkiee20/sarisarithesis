// Support tickets, announcements and ownership transfers as the owner app
// reads them from the server.
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:sarisari_owner/core/notification_service.dart';
import 'package:sarisari_owner/core/support_service.dart';

void main() {
  test('a ticket thread reads from the server', () {
    final thread = TicketThread.fromJson({
      'ticket': {
        'id': 't1',
        'ticket_no': '1042',
        'subject': 'Sync stopped',
        'category': 'technical',
        'priority': 'high',
        'status': 'resolved',
        'resolution_remarks': 'Reinstalled the app',
        'last_reply_by': 'admin',
      },
      'messages': [
        {'id': 'm1', 'author_type': 'customer', 'author_name': 'Ana', 'body': 'It stopped', 'attachments': [
          {'id': 'a1', 'filename': 'shot.png', 'mime': 'image/png', 'size_bytes': 2048},
        ]},
        {'id': 'm2', 'author_type': 'admin', 'author_name': 'SariSari Pro Support', 'body': 'Fixed'},
        {'id': 'm3', 'author_type': 'system', 'body': 'Ticket resolved'},
      ],
    });
    expect(thread.ticket.ticketNo, 1042);
    expect(thread.ticket.resolved, isTrue);
    expect(thread.ticket.waitingForMe, isTrue);
    expect(thread.ticket.statusLabel, 'Resolved');
    expect(thread.messages.map((m) => m.fromMe), [true, false, false]);
    expect(thread.messages.last.fromSystem, isTrue);
    expect(thread.messages.first.attachments.single.isImage, isTrue);
    expect(thread.messages.first.attachments.single.size, 2048);
  });

  test('ticket statuses read plainly to the owner', () {
    expect(ticketStatusLabel('awaiting_customer'), 'Waiting for your reply');
    expect(ticketStatusLabel('in_progress'), 'Being worked on');
    final waiting = SupportTicket.fromJson({'id': 't', 'status': 'awaiting_customer'})!;
    expect(waiting.waitingForMe, isTrue);
    final open = SupportTicket.fromJson({'id': 't', 'status': 'open'})!;
    expect(open.waitingForMe, isFalse);
    expect(SupportTicket.fromJson({'subject': 'no id'}), isNull);
  });

  test('attachments are sent as base64 with a known type', () {
    final file = NewAttachment(
        filename: 'receipt.PDF', mime: NewAttachment.mimeFor('receipt.PDF'), bytes: Uint8List.fromList([1, 2, 3]));
    expect(file.toJson(), {'filename': 'receipt.PDF', 'mime': 'application/pdf', 'data': 'AQID'});
    expect(NewAttachment.mimeFor('a.webp'), 'image/webp');
    expect(NewAttachment.mimeFor('a.jpg'), 'image/jpeg');
    expect(NewAttachment.maxBytes, 2 * 1024 * 1024);
  });

  test('an announcement reads from the server', () {
    final a = PlatformAnnouncement.fromJson({
      'id': 'x1',
      'title': 'Maintenance tonight',
      'message': 'Sync pauses from 1 to 2 AM.',
      'type': 'maintenance',
      'typeLabel': 'Maintenance',
      'priority': 'important',
      'display': 'banner',
      'expiresAt': '2026-12-20T00:00:00.000Z',
    })!;
    expect(a.asBanner, isTrue);
    expect(a.read, isFalse);
    expect(a.expiresAt, isNotNull);
    expect(PlatformAnnouncement.fromJson({'id': 'x2', 'display': 'notification'})!.asBanner, isFalse);
  });

  test('a transfer request knows whose turn it is', () {
    final raw = {
      'id': 'tr1',
      'status': 'pending',
      'businessName': 'Ana Store',
      'from': {'name': 'Ana'},
      'to': {'name': 'Ben', 'role': 'manager'},
    };
    final owner = OwnershipTransfer.fromJson(raw, 'owner')!;
    expect(owner.iAmOwner, isTrue);
    expect(owner.waitingForMe, isTrue);
    expect(owner.toName, 'Ben');
    final approved = OwnershipTransfer.fromJson({...raw, 'ownerApprovedAt': '2026-12-13T08:00:00Z'}, 'owner')!;
    expect(approved.waitingForMe, isFalse);
    expect(OwnershipTransfer.fromJson(raw, null), isNull);
  });

  test('ticket, transfer and announcement notices keep their links', () {
    final ticket = OwnerNotice.fromJson({
      'id': 'n1', 'kind': 'ticket_reply', 'title': 'Support replied',
      'ticket': {'id': 't1', 'ticketNo': 1042, 'status': 'awaiting_customer'},
    })!;
    expect(ticket.isTicket, isTrue);
    expect(ticket.ticketId, 't1');
    expect(ticket.markedRead().ticketId, 't1');

    final transfer = OwnerNotice.fromJson({
      'id': 'n2', 'kind': 'transfer_requested', 'title': 'Ownership transfer',
      'transfer': {'id': 'tr1', 'status': 'pending'},
    })!;
    expect(transfer.isTransfer, isTrue);
    expect(transfer.transferId, 'tr1');

    final notice = OwnerNotice.fromJson({
      'id': 'n3', 'kind': 'announcement', 'title': 'New plan prices', 'read': true,
      'announcement': {'id': 'x1', 'type': 'policy', 'priority': 'critical'},
    })!;
    expect(notice.isAnnouncement, isTrue);
    expect(notice.isViolation, isFalse);
    expect(notice.announcementPriority, 'critical');
    expect(notice.read, isTrue);
  });
}
