// Picks how the app opens its own database file. The Windows app uses
// SQLite through dart:ffi; browsers have no dart:ffi, so the web build gets
// the stand-in (the web build keeps its database in memory instead).
export 'device_database_stub.dart' if (dart.library.ffi) 'device_database_io.dart';
