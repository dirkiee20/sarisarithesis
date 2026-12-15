const pool = require('../config/database');

/**
 * Tables for running the platform: admin roles and the audit log, support
 * tickets, announcements, ownership transfers, system monitoring, and backup
 * and recovery records. Idempotent: safe on every server start.
 */
async function ensureAdminSchema() {
  // ── Admin accounts and roles ────────────────────────────────────────────
  // super_admin: everything. support: subscribers (read), support tickets
  // and account recovery links; no plan, billing, store or system changes.
  await pool.query(`
    ALTER TABLE platform_admins
      ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'super_admin',
      ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS created_by UUID
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_admins_role_check') THEN
        ALTER TABLE platform_admins ADD CONSTRAINT platform_admins_role_check
          CHECK (role IN ('super_admin', 'support'));
      END IF;
    END $$;
  `);

  // Every change an admin makes. Rows are only ever added.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id BIGSERIAL PRIMARY KEY,
      admin_id UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      admin_email TEXT,
      action TEXT NOT NULL,
      method TEXT,
      path TEXT,
      status_code INTEGER,
      target_type TEXT,
      target_id TEXT,
      tenant_id UUID,
      summary TEXT,
      details JSONB NOT NULL DEFAULT '{}',
      ip_address TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log(created_at DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_admin_audit_tenant ON admin_audit_log(tenant_id, created_at DESC)');

  // ── Stores: archive keeps every record but closes access ────────────────
  await pool.query(`
    ALTER TABLE tenants
      ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS archived_reason TEXT,
      ADD COLUMN IF NOT EXISTS status_before_archive TEXT
  `);

  // ── Support tickets ─────────────────────────────────────────────────────
  await pool.query(`
    ALTER TABLE support_requests
      ADD COLUMN IF NOT EXISTS category TEXT,
      ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium',
      ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'website',
      ADD COLUMN IF NOT EXISTS assigned_admin_id UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS first_response_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS resolution_remarks TEXT,
      ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reopened_count INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      -- A phone number given on Forgot password, for owners without email.
      ADD COLUMN IF NOT EXISTS contact_phone TEXT
  `);
  // A short number people can quote ("ticket #12"). Added once: a serial
  // column fills in numbers for the older requests.
  const hasTicketNo = await pool.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_name = 'support_requests' AND column_name = 'ticket_no'`
  );
  if (hasTicketNo.rows.length === 0) {
    await pool.query('ALTER TABLE support_requests ADD COLUMN ticket_no BIGSERIAL');
  }
  await pool.query('ALTER TABLE support_requests DROP CONSTRAINT IF EXISTS support_requests_status_check');
  await pool.query(`
    ALTER TABLE support_requests ADD CONSTRAINT support_requests_status_check
    CHECK (status IN ('open', 'assigned', 'in_progress', 'awaiting_customer', 'resolved', 'closed'))
  `);
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'support_requests_priority_check') THEN
        ALTER TABLE support_requests ADD CONSTRAINT support_requests_priority_check
          CHECK (priority IN ('low', 'medium', 'high', 'urgent'));
      END IF;
    END $$;
  `);
  // Older requests: category from the topic, resolved ones keep their date.
  await pool.query(`
    UPDATE support_requests SET category = CASE
        WHEN topic IN ('billing', 'payment') THEN 'billing'
        WHEN topic IN ('password_reset', 'account') THEN 'account'
        WHEN topic IN ('subscription', 'plan') THEN 'subscription'
        WHEN topic IN ('downloads', 'technical', 'bug', 'sync') THEN 'technical'
        ELSE 'general' END
    WHERE category IS NULL
  `);
  await pool.query(`
    UPDATE support_requests SET source = 'forgot_password'
    WHERE topic = 'password_reset' AND source = 'website'
  `);
  await pool.query(`
    UPDATE support_requests SET resolved_at = created_at
    WHERE status = 'resolved' AND resolved_at IS NULL
  `);
  await pool.query(`
    UPDATE support_requests SET last_activity_at = created_at WHERE last_activity_at IS NULL
  `);
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_support_ticket_no ON support_requests(ticket_no)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_support_tenant ON support_requests(tenant_id, created_at DESC)');

  // The conversation on a ticket. internal = admin-only note.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS support_messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ticket_id UUID NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE,
      author_type TEXT NOT NULL CHECK (author_type IN ('customer', 'admin', 'system')),
      author_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      author_admin_id UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      author_name TEXT,
      body TEXT NOT NULL,
      internal BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, created_at)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS support_attachments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      ticket_id UUID NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE,
      message_id UUID REFERENCES support_messages(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      mime TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      data BYTEA NOT NULL,
      internal BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_support_attachments_ticket ON support_attachments(ticket_id)');

  // ── Announcements ───────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS announcements (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('general', 'maintenance', 'update', 'policy', 'interruption')),
      audience TEXT NOT NULL CHECK (audience IN ('all', 'free', 'pro', 'enterprise', 'selected')),
      tenant_ids UUID[] NOT NULL DEFAULT '{}',
      message TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'important', 'critical')),
      display TEXT NOT NULL DEFAULT 'both' CHECK (display IN ('notification', 'banner', 'both')),
      show_in_cashier BOOLEAN NOT NULL DEFAULT FALSE,
      publish_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ,
      cancelled_at TIMESTAMPTZ,
      created_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_announcements_publish ON announcements(publish_at DESC)');
  // One row per store that opened it (the owner reads for the store).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS announcement_reads (
      announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (announcement_id, tenant_id)
    )
  `);

  // Owner notices now also cover ticket replies and ownership transfers.
  await pool.query(`
    ALTER TABLE owner_notifications
      ADD COLUMN IF NOT EXISTS ticket_id UUID REFERENCES support_requests(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS transfer_id UUID
  `);

  // ── Ownership transfers ─────────────────────────────────────────────────
  // Admin opens it after checking identity; the current owner approves with
  // their own password; the new owner accepts with their own password.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ownership_transfers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      from_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'owner_approved', 'completed', 'declined', 'cancelled', 'expired')),
      verification_note TEXT NOT NULL,
      reason TEXT,
      requested_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      owner_approved_at TIMESTAMPTZ,
      new_owner_accepted_at TIMESTAMPTZ,
      declined_by TEXT,
      decline_reason TEXT,
      completed_at TIMESTAMPTZ,
      cancelled_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_ownership_transfers_tenant ON ownership_transfers(tenant_id, created_at DESC)');

  // ── Monitoring ──────────────────────────────────────────────────────────
  // Runs of background jobs (subscription rules, ticket auto-close, checks).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS job_runs (
      id BIGSERIAL PRIMARY KEY,
      job TEXT NOT NULL,
      trigger TEXT NOT NULL DEFAULT 'schedule',
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at TIMESTAMPTZ,
      ok BOOLEAN,
      summary JSONB NOT NULL DEFAULT '{}',
      error TEXT
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_job_runs_job ON job_runs(job, started_at DESC)');

  // Server errors (HTTP 500s) as they happen.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_errors (
      id BIGSERIAL PRIMARY KEY,
      method TEXT,
      path TEXT,
      status_code INTEGER,
      message TEXT,
      tenant_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_app_errors_created ON app_errors(created_at DESC)');

  // Crashes and uncaught errors reported by the owner and cashier phone apps.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_crashes (
      id BIGSERIAL PRIMARY KEY,
      app TEXT NOT NULL,
      app_version TEXT,
      platform TEXT,
      fatal BOOLEAN NOT NULL DEFAULT FALSE,
      message TEXT NOT NULL,
      stack TEXT,
      fingerprint TEXT NOT NULL,
      tenant_id UUID,
      user_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_app_crashes_created ON app_crashes(created_at DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_app_crashes_fingerprint ON app_crashes(fingerprint, created_at DESC)');

  // Server starts, database check failures and recoveries, outages.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS system_events (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_system_events_created ON system_events(created_at DESC)');

  // The server's own check every 5 minutes. A missing sample means the
  // server was not running then.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS health_samples (
      id BIGSERIAL PRIMARY KEY,
      db_ok BOOLEAN NOT NULL,
      db_latency_ms INTEGER,
      requests INTEGER NOT NULL DEFAULT 0,
      server_errors INTEGER NOT NULL DEFAULT 0,
      avg_response_ms INTEGER,
      p95_response_ms INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_health_samples_created ON health_samples(created_at DESC)');

  // Each sync call from the cashier app: when it worked, when it failed.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sync_events (
      id BIGSERIAL PRIMARY KEY,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      branch_id UUID,
      user_id UUID,
      endpoint TEXT NOT NULL,
      ok BOOLEAN NOT NULL,
      status_code INTEGER,
      rejected_items INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_sync_events_tenant ON sync_events(tenant_id, created_at DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_sync_events_created ON sync_events(created_at DESC)');

  // ── Backup and recovery ─────────────────────────────────────────────────
  // Restore tests an admin performed (outside the app) and their result.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS backup_verifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      backup_ref TEXT NOT NULL,
      backup_taken_at TIMESTAMPTZ,
      tested_at TIMESTAMPTZ NOT NULL,
      result TEXT NOT NULL CHECK (result IN ('passed', 'failed')),
      method TEXT,
      notes TEXT,
      recorded_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // A request to restore data. Needs a verified recovery point, an impact
  // assessment and a second super admin's approval. The restore itself is
  // done in the database host, never by a button here.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS recovery_requests (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      scope TEXT NOT NULL CHECK (scope IN ('platform', 'store')),
      tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
      backup_ref TEXT NOT NULL,
      recovery_point TIMESTAMPTZ NOT NULL,
      point_verified BOOLEAN NOT NULL DEFAULT FALSE,
      reason TEXT NOT NULL,
      impact JSONB NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'completed', 'cancelled')),
      requested_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      decided_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      decided_at TIMESTAMPTZ,
      decision_note TEXT,
      completed_by UUID REFERENCES platform_admins(id) ON DELETE SET NULL,
      completed_at TIMESTAMPTZ,
      completion_note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // ── Email, push and alert delivery ──────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_log (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
      error TEXT,
      provider_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_log(created_at DESC)');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS push_devices (
      token TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      app TEXT NOT NULL DEFAULT 'owner',
      platform TEXT NOT NULL DEFAULT 'android',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      disabled_at TIMESTAMPTZ,
      failure_reason TEXT
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_push_devices_tenant ON push_devices(tenant_id)');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS push_log (
      id BIGSERIAL PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_push_log_created ON push_log(created_at DESC)');
  // One alert email per problem per day.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_alerts_sent (
      alert_key TEXT PRIMARY KEY,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  // An expense an admin recorded or corrected from the admin web: who, so
  // the owner app and the admin web show "RetailPro team" for it.
  await pool.query(`
    ALTER TABLE expenses
      ADD COLUMN IF NOT EXISTS recorded_by_admin UUID REFERENCES platform_admins(id) ON DELETE SET NULL
  `);
  // Notices and announcements sent by email and push. Rows that existed
  // before delivery was added count as delivered, so nothing old is sent.
  const delivered = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'owner_notifications' AND column_name = 'delivered_at'`
  );
  if (delivered.rows.length === 0) {
    await pool.query('ALTER TABLE owner_notifications ADD COLUMN delivered_at TIMESTAMPTZ');
    await pool.query('UPDATE owner_notifications SET delivered_at = created_at');
  }
  const pushed = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'announcements' AND column_name = 'pushed_at'`
  );
  if (pushed.rows.length === 0) {
    await pool.query('ALTER TABLE announcements ADD COLUMN pushed_at TIMESTAMPTZ');
    await pool.query('UPDATE announcements SET pushed_at = NOW()');
  }
}

module.exports = ensureAdminSchema;
