import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/widgets.dart';
import 'package:sarisari_owner/core/push_service.dart';

void main() {
  test('a support push opens its ticket; others open the notifications', () {
    expect(ticketToOpen({'kind': 'ticket_reply', 'ticketId': 'abc-123'}), 'abc-123');
    expect(ticketToOpen({'kind': 'transfer_requested', 'transferId': 't1'}), isNull);
    expect(ticketToOpen({'kind': 'announcement', 'ticketId': ''}), isNull);
  });

  test('pushes stay off until the Firebase settings are built in', () async {
    expect(PushConfig.isSet, isFalse);
    // Starting without settings does nothing and never throws.
    await PushService.instance.start(GlobalKeyHolder.key);
    await PushService.instance.signedIn();
    await PushService.instance.signingOut();
  });
}

class GlobalKeyHolder {
  static final key = GlobalKey<NavigatorState>();
}
