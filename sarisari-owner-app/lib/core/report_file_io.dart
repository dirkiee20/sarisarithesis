import 'dart:io';

import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';

/// Where a saved report went, for the message after an export.
class SavedReport {
  const SavedReport({required this.where, this.path, this.canShare = false});

  /// "Saved in ...", shown to the owner.
  final String where;
  final String? path;

  /// Android can pass the report to Messenger, Gmail and the like.
  final bool canShare;
}

/// Whether this device can pass a report to other apps.
bool get shareSupported => Platform.isAndroid;

const MethodChannel _channel = MethodChannel('com.sarisaripro/browser');

Future<Directory> _reportsFolder() async {
  Directory? base;
  try {
    if (Platform.isAndroid) {
      // The app's own folder on the phone's storage, readable from a file
      // manager under Android/data, like the cashier app's reports.
      final external = await getExternalStorageDirectory();
      if (external != null) base = Directory('${external.path}/Download');
    } else if (Platform.isWindows || Platform.isMacOS || Platform.isLinux) {
      base = await getDownloadsDirectory();
    }
  } catch (_) {
    base = null;
  }
  base ??= Directory('${(await getApplicationDocumentsDirectory()).path}/Reports');
  if (!await base.exists()) await base.create(recursive: true);
  return base;
}

/// Writes [content] to [fileName] in the reports folder.
Future<SavedReport> saveReportFile(String content, String fileName) async {
  final folder = await _reportsFolder();
  final file = File('${folder.path}${Platform.pathSeparator}$fileName');
  await file.writeAsString(content);
  return SavedReport(
    where: 'Saved $fileName in ${folder.path}',
    path: file.path,
    canShare: Platform.isAndroid,
  );
}

/// Opens Android's share sheet with the report as text. Returns false where
/// sharing isn't available.
Future<bool> shareReportText(String content, String title) async {
  if (!Platform.isAndroid) return false;
  try {
    return await _channel.invokeMethod<bool>('shareText', {'text': content, 'subject': title}) == true;
  } catch (_) {
    return false;
  }
}
