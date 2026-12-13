import 'dart:io';

/// Opens [url] in the default browser on Windows. Returns false on other
/// platforms (Android goes through WebPortal's native channel) or on failure.
Future<bool> openInBrowser(String url) async {
  if (!Platform.isWindows) return false;
  try {
    final result =
        await Process.run('rundll32', ['url.dll,FileProtocolHandler', url]);
    return result.exitCode == 0;
  } catch (_) {
    return false;
  }
}
