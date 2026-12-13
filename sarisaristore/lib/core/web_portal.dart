import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'open_in_browser.dart';

class WebPortal {
  WebPortal._();

  static const String baseUrl = String.fromEnvironment(
    'WEB_PORTAL_URL',
    defaultValue: 'https://sarisari-download-web-production.up.railway.app',
  );

  static const MethodChannel _channel = MethodChannel('com.sarisaripro/browser');

  static Uri buildUri(String path, {Map<String, String>? query}) {
    final normalizedBase = baseUrl.replaceAll(RegExp(r'/+$'), '');
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    final uri = Uri.parse('$normalizedBase$normalizedPath');
    if (query == null || query.isEmpty) return uri;
    return uri.replace(queryParameters: query);
  }

  /// Opens the official SariSari Pro website in the device browser without
  /// placing any authentication tokens in the URL.
  static Future<void> openPath(
    BuildContext context,
    String path, {
    Map<String, String>? query,
  }) async {
    final uri = buildUri(path, query: query);
    final url = uri.toString();

    var opened = false;
    if (kIsWeb || defaultTargetPlatform == TargetPlatform.windows) {
      opened = await openInBrowser(url);
    } else {
      try {
        final result =
            await _channel.invokeMethod<bool>('openUrl', {'url': url});
        opened = result == true;
      } catch (_) {
        opened = false;
      }
    }

    if (!opened) {
      await Clipboard.setData(ClipboardData(text: url));
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Website link copied to clipboard: $url'),
        ),
      );
    }
  }
}
