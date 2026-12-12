import 'package:path/path.dart';
import 'package:sqflite/sqflite.dart' as sqflite;

/// Phones keep using sqflite's own database.
sqflite.DatabaseFactory deviceDatabaseFactory() => sqflite.databaseFactory;

/// Where the database file lives.
Future<String> deviceDatabasePath(String fileName) async =>
    join(await sqflite.getDatabasesPath(), fileName);
