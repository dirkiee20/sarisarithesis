const pool = require('../config/database');

/**
 * Branches: a store (tenant) can run several branches, each with its own
 * staff, sales and stock. Idempotent; safe on every server start.
 *
 * Existing stores get a "Main Branch" that receives their current staff and
 * history, so single-branch stores keep working exactly as before.
 */
async function ensureBranchSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS branches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      address TEXT,
      phone TEXT,
      is_main BOOLEAN NOT NULL DEFAULT FALSE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_branches_tenant_name
    ON branches(tenant_id, LOWER(name))
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_branches_one_main
    ON branches(tenant_id) WHERE is_main
  `);

  for (const table of ['users', 'cashier_daily_summaries', 'cashier_product_summaries', 'expenses']) {
    await pool.query(`
      ALTER TABLE ${table}
      ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES branches(id) ON DELETE SET NULL
    `);
  }
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_cashier_summaries_branch
    ON cashier_daily_summaries(tenant_id, branch_id, summary_date)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_cashier_product_summaries_branch
    ON cashier_product_summaries(tenant_id, branch_id, summary_date)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_expenses_branch
    ON expenses(tenant_id, branch_id, expense_date)
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_branch ON users(tenant_id, branch_id)`);

  // Every store has a main branch.
  await pool.query(`
    INSERT INTO branches (tenant_id, name, address, phone, is_main)
    SELECT t.id, 'Main Branch', t.address, t.phone, TRUE
    FROM tenants t
    WHERE NOT EXISTS (SELECT 1 FROM branches b WHERE b.tenant_id = t.id AND b.is_main)
  `);

  // Staff without a branch, and synced summaries, always belong to a branch.
  await pool.query(`
    UPDATE users u SET branch_id = b.id
    FROM branches b
    WHERE b.tenant_id = u.tenant_id AND b.is_main
      AND u.branch_id IS NULL AND u.role <> 'owner'
  `);
  for (const table of ['cashier_daily_summaries', 'cashier_product_summaries']) {
    await pool.query(`
      UPDATE ${table} s SET branch_id = b.id
      FROM branches b
      WHERE b.tenant_id = s.tenant_id AND b.is_main AND s.branch_id IS NULL
    `);
  }

  // Expenses recorded before branches existed belong to the main branch.
  // Runs once: after this, an expense without a branch means "shared by all
  // branches" and must not be reassigned.
  const migrated = await pool.query(
    "SELECT 1 FROM platform_settings WHERE key = 'migration.branches_v1'"
  );
  if (migrated.rows.length === 0) {
    await pool.query(`
      UPDATE expenses e SET branch_id = b.id
      FROM branches b
      WHERE b.tenant_id = e.tenant_id AND b.is_main AND e.branch_id IS NULL
    `);
    await pool.query(
      `INSERT INTO platform_settings (key, value) VALUES ('migration.branches_v1', $1::jsonb)
       ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify({ completedAt: new Date().toISOString() })]
    );
  }
}

module.exports = ensureBranchSchema;
