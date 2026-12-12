import 'package:flutter/foundation.dart';
import 'package:path/path.dart';
import 'package:path_provider/path_provider.dart';
import 'package:sqflite/sqflite.dart' as sqflite;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

/// Windows (and Linux) have no sqflite plugin, so the app opens SQLite
/// through dart:ffi. The SQLite library is bundled with the app, and the
/// database is a file on the computer, so the app works offline there just
/// like on the phone.
bool get _usesFfi =>
    defaultTargetPlatform == TargetPlatform.windows ||
    defaultTargetPlatform == TargetPlatform.linux;

sqflite.DatabaseFactory deviceDatabaseFactory() {
  if (!_usesFfi) return sqflite.databaseFactory;
  sqfliteFfiInit();
  return databaseFactoryFfi;
}

/// Where the database file lives. On Windows that is the app's own folder
/// under the user's AppData, which stays put across updates.
Future<String> deviceDatabasePath(String fileName) async {
  if (!_usesFfi) return join(await sqflite.getDatabasesPath(), fileName);
  final dir = await getApplicationSupportDirectory();
  await dir.create(recursive: true);
  return join(dir.path, fileName);
}
