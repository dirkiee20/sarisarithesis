const pool = require('../config/database');

/**
 * Live store data shared by every phone in a branch: the product catalog,
 * each branch's stock, customers who buy on credit (utang), and cashier
 * shifts. Phones send changes with ids they generate themselves, so a retried
 * request never applies twice. Every change gets a number from
 * `live_change_seq`; phones ask for "everything after N" to stay current.
 * Idempotent; safe on every server start.
 */
async function ensureLiveSchema() {
  await pool.query('CREATE SEQUENCE IF NOT EXISTS live_change_seq');

  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS position TEXT;
    CREATE TABLE IF NOT EXISTS staff_tasks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      assignee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done','cancelled')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS tasks_by_assignee ON staff_tasks(tenant_id,assignee_id,updated_at DESC);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS feature_access JSONB NOT NULL DEFAULT '{}';
    ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pos_settings JSONB NOT NULL DEFAULT '{}';
    CREATE TABLE IF NOT EXISTS staff_activity (
      id BIGSERIAL PRIMARY KEY, tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      actor_id UUID NOT NULL, actor_name TEXT NOT NULL, actor_role TEXT NOT NULL,
      branch_id UUID, action TEXT NOT NULL, detail TEXT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS staff_activity_store ON staff_activity(tenant_id, id DESC);
  `);

  // Catalog, shared by the store's branches. Stock is per branch.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS live_products (
      id UUID PRIMARY KEY,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      barcode TEXT,
      description TEXT,
      cost_price NUMERIC(12,2) NOT NULL DEFAULT 0,
      selling_price NUMERIC(12,2) NOT NULL DEFAULT 0,
      is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
      updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      seq BIGINT NOT NULL DEFAULT nextval('live_change_seq')
    )
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_live_products_name
    ON live_products(tenant_id, LOWER(name), LOWER(category)) WHERE NOT is_deleted
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_live_products_barcode
    ON live_products(tenant_id, barcode) WHERE barcode IS NOT NULL AND NOT is_deleted
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_live_products_seq ON live_products(tenant_id, seq)');

  // A product's picture, set from the owner app. Kept apart from the row so
  // pulling the catalog stays small; image_updated_at tells apps when to
  // fetch it again.
  await pool.query(`ALTER TABLE live_products ADD COLUMN IF NOT EXISTS tax_mode TEXT NOT NULL DEFAULT 'standard',
      ADD COLUMN IF NOT EXISTS benefit_eligible BOOLEAN NOT NULL DEFAULT FALSE`);
  await pool.query('ALTER TABLE live_products ADD COLUMN IF NOT EXISTS image_updated_at TIMESTAMPTZ');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS live_product_images (
      product_id UUID PRIMARY KEY REFERENCES live_products(id) ON DELETE CASCADE,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      image BYTEA NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Two phones may create the same product before they hear of each other.
  // The later id is kept as an alias of the first.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS live_product_aliases (
      alias_id UUID PRIMARY KEY,
      product_id UUID NOT NULL REFERENCES live_products(id) ON DELETE CASCADE
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS branch_stock (
      branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      product_id UUID NOT NULL REFERENCES live_products(id) ON DELETE CASCADE,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      stock INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      seq BIGINT NOT NULL DEFAULT nextval('live_change_seq'),
      PRIMARY KEY (branch_id, product_id)
    )
  `);
  // A removed assignment must still reach devices pulling from an older cursor.
  await pool.query('ALTER TABLE branch_stock ADD COLUMN IF NOT EXISTS is_removed BOOLEAN NOT NULL DEFAULT FALSE');
  // A branch's own selling price; NULL means the store price (live_products).
  await pool.query('ALTER TABLE branch_stock ADD COLUMN IF NOT EXISTS selling_price NUMERIC(12,2)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_branch_stock_seq ON branch_stock(branch_id, seq)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shifts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      cashier_name TEXT NOT NULL,
      device_id TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
      opening_cash NUMERIC(12,2) NOT NULL DEFAULT 0,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ,
      transaction_count INTEGER,
      sales_total NUMERIC(12,2),
      cash_sales NUMERIC(12,2),
      gcash_sales NUMERIC(12,2),
      credit_sales NUMERIC(12,2),
      credit_collected_cash NUMERIC(12,2),
      cash_expenses NUMERIC(12,2),
      expected_cash NUMERIC(12,2),
      counted_cash NUMERIC(12,2),
      cash_difference NUMERIC(12,2),
      notes TEXT,
      closed_by UUID REFERENCES users(id) ON DELETE SET NULL,
      close_reason TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      seq BIGINT NOT NULL DEFAULT nextval('live_change_seq')
    )
  `);
  // Whose drawer the shift is: a cashier's, or a manager's (the owner selling
  // at the counter counts as a manager). One of each can be open per branch.
  await pool.query(`
    ALTER TABLE shifts ADD COLUMN IF NOT EXISTS shift_kind TEXT NOT NULL DEFAULT 'cashier'
  `);
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE shifts ADD CONSTRAINT shifts_kind_check CHECK (shift_kind IN ('cashier', 'manager'));
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$
  `);
  // Only pre-upgrade shifts may finish uploading their old offline queue.
  await pool.query('ALTER TABLE shifts ADD COLUMN IF NOT EXISTS legacy_sales BOOLEAN NOT NULL DEFAULT TRUE');
  await pool.query('ALTER TABLE shifts ALTER COLUMN legacy_sales SET DEFAULT FALSE');
  await pool.query('ALTER TABLE shifts ADD COLUMN IF NOT EXISTS selling_device UUID');
  // The selling phone of a shift the owner closed because that phone was lost
  // or not working; its unsent sales are still taken when it comes back.
  await pool.query('ALTER TABLE shifts ADD COLUMN IF NOT EXISTS lost_device UUID');
  // Each open shift has one selling phone. Only updated manager clients
  // that obtain approval before each local sale may share a branch.
  await pool.query('ALTER TABLE shifts ADD COLUMN IF NOT EXISTS online_checkout BOOLEAN NOT NULL DEFAULT FALSE');
  await pool.query('ALTER TABLE shifts ADD COLUMN IF NOT EXISTS checkout_seen_at TIMESTAMPTZ');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shift_sale_approvals (
      shift_id UUID NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
      device_id UUID NOT NULL,
      item_id UUID NOT NULL,
      PRIMARY KEY (shift_id, device_id, item_id)
    )
  `);
  await pool.query('DROP INDEX IF EXISTS idx_branch_seller');
  // Running totals the phone on shift reports, so a manager or the owner can
  // see an open shift's sales before it ends.
  await pool.query('ALTER TABLE shifts ADD COLUMN IF NOT EXISTS totals_updated_at TIMESTAMPTZ');
  // Was one open shift per branch; now one cashier and one manager.
  await pool.query('DROP INDEX IF EXISTS idx_shifts_one_open');
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_shifts_one_open_per_kind
    ON shifts(branch_id, shift_kind) WHERE status = 'open'
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_shifts_branch_time ON shifts(tenant_id, branch_id, started_at DESC)');

  // Every stock change, so the owner can see why stock moved.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_movements (
      id UUID PRIMARY KEY,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      product_id UUID NOT NULL REFERENCES live_products(id) ON DELETE CASCADE,
      delta INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT 'adjustment',
      reference TEXT,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      shift_id UUID REFERENCES shifts(id) ON DELETE SET NULL,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(branch_id, product_id, occurred_at DESC)');
  // A stock change a platform admin made from the admin web (user_id is null).
  await pool.query(
    'ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS admin_id UUID REFERENCES platform_admins(id) ON DELETE SET NULL'
  );

  // Every product change a platform admin made, with what changed, so the
  // admin web can show who changed what and the owner gets a notice.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_product_changes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      product_id UUID REFERENCES live_products(id) ON DELETE CASCADE,
      branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
      admin_id UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      admin_name TEXT,
      product_name TEXT NOT NULL,
      action TEXT NOT NULL,
      changes JSONB NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(
    'CREATE INDEX IF NOT EXISTS idx_admin_product_changes_product ON admin_product_changes(tenant_id, product_id, created_at DESC)'
  );

  // Price changes and removals that apply to one branch only, by the owner,
  // a manager or a platform admin. Kept so a branch's own price never goes
  // unexplained.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS branch_product_changes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
      product_id UUID REFERENCES live_products(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      admin_id UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      actor_name TEXT,
      action TEXT NOT NULL,
      price_before NUMERIC(12,2),
      price_after NUMERIC(12,2),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(
    'CREATE INDEX IF NOT EXISTS idx_branch_product_changes_product ON branch_product_changes(tenant_id, product_id, created_at DESC)'
  );

  // Utang: customers who buy on credit, per branch.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS credit_customers (
      id UUID PRIMARY KEY,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      contact TEXT,
      note TEXT,
      credit_limit NUMERIC(12,2),
      is_archived BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      seq BIGINT NOT NULL DEFAULT nextval('live_change_seq')
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_credit_customers_branch ON credit_customers(branch_id, seq)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS credit_entries (
      id UUID PRIMARY KEY,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
      customer_id UUID NOT NULL REFERENCES credit_customers(id) ON DELETE CASCADE,
      entry_type TEXT NOT NULL CHECK (entry_type IN ('credit', 'payment')),
      amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
      payment_method TEXT,
      reference TEXT,
      note TEXT,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      cashier_name TEXT,
      shift_id UUID REFERENCES shifts(id) ON DELETE SET NULL,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      seq BIGINT NOT NULL DEFAULT nextval('live_change_seq')
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_credit_entries_customer ON credit_entries(customer_id, occurred_at DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_credit_entries_branch_seq ON credit_entries(branch_id, seq)');

  // The products behind a credit sale, sent by the cashier app with the
  // credit entry, so the store can see what a customer's utang is for.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS credit_entry_items (
      id BIGSERIAL PRIMARY KEY,
      entry_id UUID NOT NULL REFERENCES credit_entries(id) ON DELETE CASCADE,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      product_id UUID REFERENCES live_products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price NUMERIC(12,2) NOT NULL DEFAULT 0,
      subtotal NUMERIC(12,2) NOT NULL DEFAULT 0
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_credit_entry_items_entry ON credit_entry_items(entry_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_stock_movements_reference ON stock_movements(tenant_id, reference) WHERE reference IS NOT NULL');
}

module.exports = ensureLiveSchema;
