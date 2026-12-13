// Opens a web address in the system browser on the web build and on Windows.
// Android uses the app's own native channel (see WebPortal).
export 'open_in_browser_io.dart'
    if (dart.library.js_interop) 'open_in_browser_web.dart';
