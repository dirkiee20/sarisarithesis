import 'package:sqflite/sqflite.dart' as sqflite;
import 'package:sqflite_common_ffi_web/sqflite_ffi_web.dart';

/// In the browser the app works online only: the database lives in memory
/// for this tab and is filled from the server after sign-in, so nothing is
/// kept in the browser between visits.
sqflite.DatabaseFactory? webDatabaseFactory() => databaseFactoryFfiWebNoWebWorker;
