const pool = require('../config/database');

/**
 * Tables for the admin System health page: background job runs, server
 * errors, system events, 5-minute health samples and each sync call from
 * the apps. Idempotent: safe on every server start.
 */
async function ensureMonitorSchema() {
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

}

module.exports = ensureMonitorSchema;
