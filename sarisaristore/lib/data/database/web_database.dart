// Picks the browser's database only in the web build, so the phone builds
// never import the web package.
export 'web_database_stub.dart' if (dart.library.js_interop) 'web_database_web.dart';
