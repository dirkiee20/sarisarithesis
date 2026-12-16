import 'package:sqflite/sqflite.dart' as sqflite;

import 'device_database.dart';
import 'web_database.dart';

/// Database helper for SQLite database management
class DatabaseHelper {
  static final DatabaseHelper instance = DatabaseHelper._init();
  static sqflite.Database? _database;

  DatabaseHelper._init();

  /// Get database instance (singleton)
  Future<sqflite.Database> get database async {
    if (_database != null) return _database!;
    _database = await _initDB('sarisari_pro.db');
    return _database!;
  }

  /// Tests: open a database with the app's schema at [path] (any factory).
  Future<sqflite.Database> openForTesting(sqflite.DatabaseFactory factory, String path) {
    return factory.openDatabase(
      path,
      options: sqflite.OpenDatabaseOptions(version: 7, onCreate: _createDB, onUpgrade: _upgradeDB),
    );
  }

  /// Tests: make [db] the app's database (simulates switching phones).
  static void useForTesting(sqflite.Database? db) => _database = db;

  /// Initialize database
  Future<sqflite.Database> _initDB(String filePath) async {
    final web = webDatabaseFactory();
    if (web != null) {
      // Browser: online only, so the database is kept in memory for this tab.
      return web.openDatabase(
        sqflite.inMemoryDatabasePath,
        options: sqflite.OpenDatabaseOptions(version: 7, onCreate: _createDB, onUpgrade: _upgradeDB),
      );
    }

    // Phones use sqflite; the Windows app opens the same SQLite database
    // file through dart:ffi, so it works offline too.
    final path = await deviceDatabasePath(filePath);
    return deviceDatabaseFactory().openDatabase(
      path,
      options: sqflite.OpenDatabaseOptions(version: 7, onCreate: _createDB, onUpgrade: _upgradeDB),
    );
  }

  /// Create database tables
  Future<void> _createDB(sqflite.Database db, int version) async {
    // Products table
    await db.execute('''
      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        category TEXT NOT NULL,
        barcode TEXT UNIQUE,
        cost_price REAL NOT NULL,
        selling_price REAL NOT NULL,
        stock INTEGER NOT NULL DEFAULT 0,
        image_path TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    ''');

    // Categories table
    await db.execute('''
      CREATE TABLE categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        icon TEXT,
        parent_category TEXT,
        created_at TEXT NOT NULL
      )
    ''');

    // Transactions table
    await db.execute('''
      CREATE TABLE transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_number TEXT NOT NULL UNIQUE,
        total_amount REAL NOT NULL,
        total_profit REAL NOT NULL,
        transaction_date TEXT NOT NULL,
        notes TEXT,
        payment_method TEXT,
        payment_amount REAL,
        change_amount REAL,
        customer_name TEXT,
        customer_contact TEXT,
        created_at TEXT NOT NULL
      )
    ''');

    // Transaction items table
    await db.execute('''
      CREATE TABLE transaction_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        product_name TEXT NOT NULL,
        unit_price REAL NOT NULL,
        cost_price REAL NOT NULL,
        quantity INTEGER NOT NULL,
        subtotal REAL NOT NULL,
        profit REAL NOT NULL,
        FOREIGN KEY (transaction_id) REFERENCES transactions (id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products (id)
      )
    ''');

    // Stock adjustments table
    await db.execute('''
      CREATE TABLE stock_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL,
        product_name TEXT NOT NULL,
        previous_stock INTEGER NOT NULL,
        new_stock INTEGER NOT NULL,
        difference INTEGER NOT NULL,
        reason TEXT NOT NULL,
        notes TEXT,
        adjusted_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (product_id) REFERENCES products (id)
      )
    ''');

    // Expenses table
    await db.execute('''
      CREATE TABLE expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT,
        category TEXT NOT NULL,
        amount REAL NOT NULL,
        description TEXT,
        expense_date TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    ''');

    // Create indexes for better query performance
    await db
        .execute('CREATE INDEX idx_products_category ON products(category)');
    await db.execute('CREATE INDEX idx_products_barcode ON products(barcode)');
    await db.execute(
        'CREATE INDEX idx_transactions_date ON transactions(transaction_date)');
    await db.execute(
        'CREATE INDEX idx_transaction_items_transaction ON transaction_items(transaction_id)');
    await db.execute(
        'CREATE INDEX idx_stock_adjustments_product ON stock_adjustments(product_id)');
    await db
        .execute('CREATE INDEX idx_expenses_date ON expenses(expense_date)');
    await _createLiveTables(db);
    await _pricing(db);
  }

  /// v5: shared branch data (stock, utang, shifts). Products get the id the
  /// server knows them by; sales and expenses remember who made them and in
  /// which shift, so a phone shared by several cashiers reports each one's own
  /// sales. Changes wait in sync_outbox until the server has them.
  Future<void> _createLiveTables(sqflite.Database db) async {
    await _addColumnIfMissing(db, 'products', 'server_id', 'TEXT');
    // v6: the store's price when this branch sells at its own price
    // (selling_price); null or equal when the branch uses the store price.
    await _addColumnIfMissing(db, 'products', 'store_price', 'REAL');
    await _addColumnIfMissing(db, 'transactions', 'cashier_id', 'TEXT');
    await _addColumnIfMissing(db, 'transactions', 'cashier_name', 'TEXT');
    await _addColumnIfMissing(db, 'transactions', 'shift_id', 'TEXT');
    await _addColumnIfMissing(db, 'transactions', 'customer_id', 'TEXT');
    await _addColumnIfMissing(db, 'expenses', 'cashier_id', 'TEXT');
    await _addColumnIfMissing(db, 'expenses', 'shift_id', 'TEXT');
    await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_products_server_id ON products(server_id)');
    await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_transactions_shift ON transactions(shift_id)');
    await db.execute('''
      CREATE TABLE IF NOT EXISTS sync_outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        branch_key TEXT,
        created_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      )
    ''');
    await db.execute('''
      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        contact TEXT,
        note TEXT,
        credit_limit REAL,
        balance REAL NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        last_activity_at TEXT,
        updated_at TEXT NOT NULL
      )
    ''');
    await db.execute('''
      CREATE TABLE IF NOT EXISTS credit_entries (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        amount REAL NOT NULL,
        payment_method TEXT,
        reference TEXT,
        note TEXT,
        cashier_name TEXT,
        shift_id TEXT,
        occurred_at TEXT NOT NULL,
        synced INTEGER NOT NULL DEFAULT 0
      )
    ''');
    await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_credit_entries_customer ON credit_entries(customer_id, occurred_at)');
  }

  /// Upgrade database
  Future<void> _upgradeDB(
      sqflite.Database db, int oldVersion, int newVersion) async {
    if (oldVersion < 2) {
      // Add payment_method and payment_amount columns to transactions table
      await db
          .execute('ALTER TABLE transactions ADD COLUMN payment_method TEXT');
      await db
          .execute('ALTER TABLE transactions ADD COLUMN payment_amount REAL');
    }
    if (oldVersion < 3) {
      // Add customer_name and customer_contact columns to transactions table
      await db
          .execute('ALTER TABLE transactions ADD COLUMN customer_name TEXT');
      await db
          .execute('ALTER TABLE transactions ADD COLUMN customer_contact TEXT');
    }
    if (oldVersion < 4) {
      await _addColumnIfMissing(
        db,
        'transactions',
        'change_amount',
        'REAL',
      );
      await _addColumnIfMissing(
        db,
        'transactions',
        'customer_name',
        'TEXT',
      );
      await _addColumnIfMissing(
        db,
        'transactions',
        'customer_contact',
        'TEXT',
      );
      await _addColumnIfMissing(
        db,
        'expenses',
        'title',
        'TEXT',
      );
    }
    if (oldVersion < 5) {
      await _createLiveTables(db);
    }
    if(oldVersion<7)await _pricing(db);
    if (oldVersion < 6) {
      await _addColumnIfMissing(db, 'products', 'store_price', 'REAL');
    }
  }

  Future<void> _pricing(sqflite.Database db) async {
    await _addColumnIfMissing(db,'sync_outbox','actor_id','TEXT');
    await _addColumnIfMissing(db,'products','tax_mode',"TEXT NOT NULL DEFAULT 'standard'");
    await _addColumnIfMissing(db,'products','benefit_eligible','INTEGER NOT NULL DEFAULT 0');
    await _addColumnIfMissing(db,'transactions','offer_name','TEXT');
    for(final k in ['discount','vat','vat_relief','vat_excluded']){
      await _addColumnIfMissing(db,'transactions',k,'REAL NOT NULL DEFAULT 0');
    }
  }

  Future<void> _addColumnIfMissing(
    sqflite.Database db,
    String table,
    String column,
    String type,
  ) async {
    final columns = await db.rawQuery('PRAGMA table_info($table)');
    final exists = columns.any((row) => row['name'] == column);
    if (!exists) {
      await db.execute('ALTER TABLE $table ADD COLUMN $column $type');
    }
  }

  /// Close database connection
  Future<void> close() async {
    final db = await instance.database;
    await db.close();
  }

  /// Delete database (for testing/reset)
  Future<void> deleteDatabase() async {
    if (_database != null) {
      await _database!.close();
      _database = null;
    }
    if (webDatabaseFactory() != null) return; // in memory: closing removed it
    await deviceDatabaseFactory().deleteDatabase(await deviceDatabasePath('sarisari_pro.db'));
  }
}
