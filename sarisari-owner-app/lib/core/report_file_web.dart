import 'dart:convert';
import 'dart:js_interop';

import 'package:web/web.dart' as web;

/// Where a saved report went, for the message after an export.
class SavedReport {
  const SavedReport({required this.where, this.path, this.canShare = false});

  /// "Downloaded" / "Saved in ...", shown to the owner.
  final String where;
  final String? path;
  final bool canShare;
}

/// Starts a browser download of [content] named [fileName].
Future<SavedReport> saveReportFile(String content, String fileName) async {
  final bytes = utf8.encode(content);
  final blob = web.Blob([bytes.toJS].toJS, web.BlobPropertyBag(type: 'text/csv'));
  final url = web.URL.createObjectURL(blob);
  final anchor = web.HTMLAnchorElement()
    ..href = url
    ..download = fileName
    ..style.display = 'none';
  web.document.body?.append(anchor);
  anchor.click();
  anchor.remove();
  web.URL.revokeObjectURL(url);
  return SavedReport(where: 'Downloaded $fileName to your browser\'s downloads.');
}

/// The browser downloads the file; there is no share sheet.
bool get shareSupported => false;

/// The browser already has the file in Downloads; nothing to share.
Future<bool> shareReportText(String content, String title) async => false;
