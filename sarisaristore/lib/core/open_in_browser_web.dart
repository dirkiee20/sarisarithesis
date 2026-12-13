import 'dart:js_interop';

@JS('window.open')
external JSAny? _windowOpen(JSString url, JSString target);

/// Opens [url] in a new browser tab.
Future<bool> openInBrowser(String url) async {
  try {
    _windowOpen(url.toJS, '_blank'.toJS);
    return true;
  } catch (_) {
    return false;
  }
}
