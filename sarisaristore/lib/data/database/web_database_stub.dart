import 'package:sqflite/sqflite.dart' as sqflite;

/// Phones keep using sqflite's own database.
sqflite.DatabaseFactory? webDatabaseFactory() => null;
