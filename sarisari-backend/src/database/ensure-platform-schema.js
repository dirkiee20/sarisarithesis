const pool = require('../config/database');
const { backfillPurposes } = require('../services/plan-change.service');

/**
 * Billing, rules enforcement, tax and usage tables. Idempotent: safe to run
 * on every server start against new and existing databases.
 */
async function ensurePlatformSchema() {
  await pool.query(`
    ALTER TABLE tenants
      ADD COLUMN IF NOT EXISTS next_due_date DATE,
      ADD COLUMN IF NOT EXISTS last_payment_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS suspension_reason TEXT,
      ADD COLUMN IF NOT EXISTS suspended_until TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS tin TEXT,
      ADD COLUMN IF NOT EXISTS tax_type TEXT NOT NULL DEFAULT 'non_vat',
      ADD COLUMN IF NOT EXISTS rdo_code TEXT,
      ADD COLUMN IF NOT EXISTS bir_cor_number TEXT,
      ADD COLUMN IF NOT EXISTS business_permit_number TEXT
  `);

  await pool.query(`
    ALTER TABLE refresh_tokens
      ADD COLUMN IF NOT EXISTS device_label TEXT,
      ADD COLUMN IF NOT EXISTS ip_address TEXT,
      ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ
  `);

  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'tenants_tax_type_check'
      ) THEN
        ALTER TABLE tenants ADD CONSTRAINT tenants_tax_type_check
          CHECK (tax_type IN ('non_vat', 'eight_percent', 'vat'));
      END IF;
    END $$;
  `);

  // Paid stores that predate billing tracking start a fresh cycle instead of
  // being treated as overdue the moment this runs.
  await pool.query(`
    UPDATE tenants
    SET next_due_date = (CURRENT_DATE + INTERVAL '1 month')::date
    WHERE subscription_tier <> 'free' AND next_due_date IS NULL
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS subscription_payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      tier TEXT NOT NULL,
      months INTEGER NOT NULL DEFAULT 1 CHECK (months > 0),
      amount DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
      vat_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      net_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      period_start DATE NOT NULL,
      period_end DATE NOT NULL,
      method TEXT NOT NULL DEFAULT 'cash',
      reference TEXT,
      notes TEXT,
      recorded_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tenant_violations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      rule_code TEXT NOT NULL,
      offense_number INTEGER NOT NULL DEFAULT 1,
      action TEXT NOT NULL,
      action_applied BOOLEAN NOT NULL DEFAULT FALSE,
      action_ends_at TIMESTAMPTZ,
      details TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
      resolution_notes TEXT,
      created_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tenant_status_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      from_tier TEXT,
      to_tier TEXT,
      from_status TEXT,
      to_status TEXT,
      reason TEXT,
      actor TEXT NOT NULL DEFAULT 'system',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL DEFAULT '{}',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Every edit an admin makes to the plans or the rules: who, when, what.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS platform_settings_history (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      key TEXT NOT NULL,
      before_value JSONB,
      after_value JSONB NOT NULL,
      changes JSONB NOT NULL DEFAULT '[]',
      note TEXT,
      changed_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      changed_by_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE platform_settings_history
      ADD COLUMN IF NOT EXISTS event TEXT NOT NULL DEFAULT 'saved',
      ADD COLUMN IF NOT EXISTS effective_on DATE
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_platform_settings_history_key
    ON platform_settings_history(key, created_at DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_usage_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      feature TEXT NOT NULL,
      units INTEGER NOT NULL DEFAULT 1,
      metadata JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Payments an owner reports (e.g. a GCash reference) for the admin to
  // confirm; confirming records a subscription payment.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_submissions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      tier TEXT NOT NULL,
      months INTEGER NOT NULL DEFAULT 1 CHECK (months BETWEEN 1 AND 24),
      amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
      method TEXT NOT NULL,
      reference TEXT NOT NULL,
      paid_on DATE,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
      review_note TEXT,
      payment_id UUID REFERENCES subscription_payments(id) ON DELETE SET NULL,
      submitted_by UUID REFERENCES users(id) ON DELETE SET NULL,
      reviewed_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_at TIMESTAMPTZ
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_payment_submissions_status
    ON payment_submissions(status, created_at)
  `);
  // What each payment is for, so the admin isn't left guessing:
  // new | renewal | upgrade | downgrade, and the plan the store was on.
  await pool.query(`
    ALTER TABLE payment_submissions
      ADD COLUMN IF NOT EXISTS purpose TEXT,
      ADD COLUMN IF NOT EXISTS from_tier TEXT
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_subscription_payments_tenant
    ON subscription_payments(tenant_id, paid_at)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_tenant_violations_tenant
    ON tenant_violations(tenant_id, rule_code, created_at)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_tenant_status_events_tenant
    ON tenant_status_events(tenant_id, created_at)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_ai_usage_events_tenant
    ON ai_usage_events(tenant_id, feature, created_at)
  `);

  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0');

  // Inventory work has its own role. The old "staff" role is folded
  // into cashier (the least access), then ruled out for good.
  await pool.query(`UPDATE users SET role = 'cashier' WHERE role = 'staff'`);
  await pool.query(`ALTER TABLE users ALTER COLUMN role SET DEFAULT 'cashier'`);
  await pool.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`);
  await pool.query(`
    ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('owner', 'manager', 'cashier', 'inventory'))
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS checkout_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tier TEXT NOT NULL CHECK (tier IN ('free', 'pro', 'enterprise')),
      months INTEGER NOT NULL DEFAULT 1 CHECK (months BETWEEN 1 AND 24),
      billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
      subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
      vat_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      net_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      payment_method TEXT,
      status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'pending_verification', 'completed', 'failed', 'cancelled', 'expired')),
      idempotency_key TEXT UNIQUE,
      provider TEXT NOT NULL DEFAULT 'manual_reference',
      provider_session_id TEXT,
      provider_checkout_url TEXT,
      payment_submission_id UUID REFERENCES payment_submissions(id) ON DELETE SET NULL,
      payment_id UUID REFERENCES subscription_payments(id) ON DELETE SET NULL,
      failure_reason TEXT,
      expires_at TIMESTAMPTZ NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_checkout_sessions_tenant
    ON checkout_sessions(tenant_id, created_at DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS download_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      app_id TEXT NOT NULL,
      version TEXT NOT NULL,
      tier TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_download_logs_tenant
    ON download_logs(tenant_id, created_at DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS support_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT 'general',
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_analytics_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      event_name TEXT NOT NULL,
      page_path TEXT,
      tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      session_id TEXT,
      properties JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Free lasts one month per store; after that the store must pay.
  await pool.query('ALTER TABLE tenants ADD COLUMN IF NOT EXISTS free_ends_on DATE');
  // Stores already on Free get their month from sign-up, but at least a week
  // from today so nobody is cut off without warning.
  await pool.query(`
    UPDATE tenants
    SET free_ends_on = GREATEST((created_at::date + INTERVAL '1 month')::date, CURRENT_DATE + 7)
    WHERE subscription_tier = 'free' AND free_ends_on IS NULL
  `);

  // Screenshot of the payment receipt, kept apart so lists stay light.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_receipts (
      submission_id UUID PRIMARY KEY REFERENCES payment_submissions(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      image BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Notices the platform sends a store owner, shown in the owner app's
  // Notifications screen. For now: a violation recorded or resolved.
  // The text is built when read, from the violation and its rule.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS owner_notifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      violation_id UUID REFERENCES tenant_violations(id) ON DELETE CASCADE,
      data JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      read_at TIMESTAMPTZ,
      read_by UUID REFERENCES users(id) ON DELETE SET NULL
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_owner_notifications_tenant
    ON owner_notifications(tenant_id, created_at DESC)
  `);
  // Violations recorded before notices existed: open ones arrive unread,
  // resolved ones count as already seen.
  await pool.query(`
    INSERT INTO owner_notifications (tenant_id, kind, violation_id, created_at, read_at)
    SELECT v.tenant_id, 'violation_recorded', v.id, v.created_at,
           CASE WHEN v.status = 'resolved' THEN COALESCE(v.resolved_at, NOW()) END
    FROM tenant_violations v
    WHERE NOT EXISTS (
      SELECT 1 FROM owner_notifications n
      WHERE n.violation_id = v.id AND n.kind = 'violation_recorded'
    )
  `);

  // Payments sent before purposes were recorded get a best guess.
  await backfillPurposes(pool);
}

module.exports = ensurePlatformSchema;
