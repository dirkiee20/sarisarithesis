const pool = require('../config/database');

/**
 * Real measurements of how the platform is running, kept by the server
 * itself: request counts and response times, server errors, background job
 * runs, database checks and every sync call from the cashier app.
 *
 * What the server cannot see about itself (time when it was not running,
 * Railway's own status) shows up as gaps in the 5-minute samples.
 */

const SERVER_STARTED_AT = new Date();
const SAMPLE_EVERY_MS = 5 * 60 * 1000;
const KEEP_DAYS = 30;

// ── Requests: one bucket per minute, the last 60 minutes ─────────────────
const buckets = new Map(); // minute (ms) -> { count, errors, total, durations[] }

function minuteKey(t = Date.now()) {
  return Math.floor(t / 60000) * 60000;
}

function recordRequest(durationMs, statusCode) {
  const key = minuteKey();
  let b = buckets.get(key);
  if (!b) {
    b = { count: 0, errors: 0, total: 0, durations: [] };
    buckets.set(key, b);
    const oldest = key - 60 * 60000;
    for (const k of buckets.keys()) if (k < oldest) buckets.delete(k);
  }
  b.count += 1;
  b.total += durationMs;
  if (statusCode >= 500) b.errors += 1;
  if (b.durations.length < 2000) b.durations.push(durationMs);
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);
}

/** Requests in the last `minutes` minutes. */
function requestStats(minutes = 15) {
  const since = minuteKey() - (minutes - 1) * 60000;
  let count = 0;
  let errors = 0;
  let total = 0;
  const durations = [];
  for (const [k, b] of buckets) {
    if (k < since) continue;
    count += b.count;
    errors += b.errors;
    total += b.total;
    durations.push(...b.durations);
  }
  return {
    minutes,
    requests: count,
    serverErrors: errors,
    errorRate: count ? errors / count : 0,
    avgResponseMs: count ? Math.round(total / count) : null,
    p95ResponseMs: percentile(durations, 95),
  };
}

/** Times every /api request. The health check itself is left out. */
function requestTimer(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    recordRequest(ms, res.statusCode);
  });
  next();
}

// ── Server errors ─────────────────────────────────────────────────────────
function recordAppError(req, status, err) {
  pool
    .query(
      `INSERT INTO app_errors (method, path, status_code, message, tenant_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        req.method,
        String(req.baseUrl + req.path).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id').slice(0, 200),
        status,
        String(err?.message || 'Internal server error').slice(0, 500),
        req.tenantId || null,
      ]
    )
    .catch(() => {});
}

// ── Sync calls from the cashier app ───────────────────────────────────────
const SYNC_PATHS = [
  { method: 'POST', pattern: /^\/api\/live\/push$/, name: 'live_push' },
  { method: 'POST', pattern: /^\/api\/summaries\/cashier$/, name: 'daily_summary' },
  { method: 'GET', pattern: /^\/api\/live\/changes$/, name: 'live_pull' },
];

/**
 * Records each sync call once answered. A push that answers 200 but rejects
 * some items counts as a failure, with how many were rejected.
 */
function syncTracker(req, res, next) {
  const fullPath = req.baseUrl + req.path;
  const match = SYNC_PATHS.find((s) => s.method === req.method && s.pattern.test(fullPath));
  if (!match) return next();

  let rejected = 0;
  let refusalCode = null;
  const json = res.json.bind(res);
  res.json = (body) => {
    if (match.name === 'live_push' && body && Array.isArray(body.results)) {
      rejected = body.results.filter((r) => r && r.ok === false).length;
    }
    if (body && typeof body.code === 'string') refusalCode = body.code;
    return json(body);
  };

  res.on('finish', () => {
    const authUser = req.user || res.locals.authUser;
    const tenantId = req.tenantId || authUser?.tenant_id;
    if (!tenantId) return; // not signed in: nothing to tie it to
    const ok = res.statusCode < 400 && rejected === 0;
    // Successful reads are frequent; one row per store every few minutes is
    // enough to know the store is online.
    if (ok && match.name === 'live_pull' && !shouldRecordPull(tenantId)) return;
    pool
      .query(
        `INSERT INTO sync_events (tenant_id, branch_id, user_id, endpoint, ok, status_code, rejected_items, error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          tenantId,
          req.liveBranch?.id || (isUuid(req.body?.branchId) ? req.body.branchId : authUser?.branch_id || null),
          authUser?.id || null,
          match.name,
          ok,
          res.statusCode,
          rejected,
          ok ? null : String(refusalCode || res.locals.syncError || (rejected ? `${rejected} item(s) rejected` : `HTTP ${res.statusCode}`)).slice(0, 300),
        ]
      )
      .catch(() => {});
  });
  next();
}

const lastPull = new Map();
function shouldRecordPull(tenantId) {
  const now = Date.now();
  if (now - (lastPull.get(tenantId) || 0) < 5 * 60000) return false;
  lastPull.set(tenantId, now);
  return true;
}

function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// ── Background jobs ───────────────────────────────────────────────────────
/**
 * Runs a job and keeps a record of the run: when, how long, and whether it
 * worked. Returns the job's result, or rethrows its error.
 */
async function runJob(job, fn, trigger = 'schedule') {
  let runId = null;
  try {
    const row = await pool.query(
      'INSERT INTO job_runs (job, trigger) VALUES ($1, $2) RETURNING id',
      [job, trigger]
    );
    runId = row.rows[0].id;
  } catch {
    // The database may be the thing that is down; run the job anyway.
  }
  try {
    const result = await fn();
    if (runId) {
      await pool
        .query('UPDATE job_runs SET finished_at = NOW(), ok = TRUE, summary = $2::jsonb WHERE id = $1', [
          runId,
          JSON.stringify(summarize(result)),
        ])
        .catch(() => {});
    }
    return result;
  } catch (err) {
    if (runId) {
      await pool
        .query('UPDATE job_runs SET finished_at = NOW(), ok = FALSE, error = $2 WHERE id = $1', [
          runId,
          String(err.message || err).slice(0, 500),
        ])
        .catch(() => {});
    }
    throw err;
  }
}

function summarize(result) {
  if (!result || typeof result !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(result)) {
    out[k] = Array.isArray(v) ? v.length : typeof v === 'object' && v !== null ? undefined : v;
  }
  return out;
}

// ── Database check and samples ────────────────────────────────────────────
let dbHealthy = null; // unknown until the first check

async function checkDatabase() {
  const start = Date.now();
  try {
    await pool.query('SELECT 1');
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - start, error: err.message };
  }
}

async function logEvent(kind, severity, message, details = {}) {
  await pool
    .query(
      'INSERT INTO system_events (kind, severity, message, details) VALUES ($1, $2, $3, $4::jsonb)',
      [kind, severity, message, JSON.stringify(details)]
    )
    .catch(() => {});
}

/** One 5-minute sample. Logs when the database stops or starts answering. */
async function takeSample() {
  const db = await checkDatabase();
  if (dbHealthy !== null && db.ok !== dbHealthy) {
    // The event is written once the database answers again.
    pendingDbEvents.push(
      db.ok
        ? { kind: 'database_recovered', severity: 'info', message: 'The database is answering again.' }
        : { kind: 'database_unreachable', severity: 'critical', message: `The database stopped answering: ${db.error}` }
    );
  }
  dbHealthy = db.ok;
  if (!db.ok) return db;

  while (pendingDbEvents.length) {
    const e = pendingDbEvents.shift();
    await logEvent(e.kind, e.severity, e.message, { at: new Date().toISOString() });
  }
  const stats = requestStats(5);
  await pool
    .query(
      `INSERT INTO health_samples (db_ok, db_latency_ms, requests, server_errors, avg_response_ms, p95_response_ms)
       VALUES (TRUE, $1, $2, $3, $4, $5)`,
      [db.latencyMs, stats.requests, stats.serverErrors, stats.avgResponseMs, stats.p95ResponseMs]
    )
    .catch(() => {});
  return db;
}
const pendingDbEvents = [];

/** Deletes monitoring rows older than 30 days. */
async function pruneOld() {
  const tables = ['sync_events', 'app_errors', 'app_crashes', 'health_samples', 'job_runs', 'system_events'];
  const removed = {};
  for (const table of tables) {
    const col = table === 'job_runs' ? 'started_at' : 'created_at';
    const r = await pool.query(`DELETE FROM ${table} WHERE ${col} < NOW() - INTERVAL '${KEEP_DAYS} days'`);
    removed[table] = r.rowCount;
  }
  return removed;
}

/**
 * Uptime from the 5-minute samples in a window: the share of 5-minute slots
 * since the first sample that have one. A server that was down leaves gaps.
 */
async function uptime(hours) {
  const result = await pool.query(
    `SELECT COUNT(DISTINCT date_trunc('hour', created_at) + floor(extract(minute FROM created_at) / 5) * INTERVAL '5 minutes')::int AS slots,
            MIN(created_at) AS first_sample
     FROM health_samples
     WHERE created_at >= NOW() - ($1 || ' hours')::interval`,
    [String(hours)]
  );
  const { slots, first_sample: first } = result.rows[0];
  if (!first) return { hours, percent: null, measuredSince: null };
  const spanMs = Math.min(hours * 3600000, Date.now() - new Date(first).getTime());
  const expected = Math.max(Math.floor(spanMs / SAMPLE_EVERY_MS) + 1, 1);
  return {
    hours,
    percent: Math.min(100, Math.round((slots / expected) * 10000) / 100),
    measuredSince: first,
    samples: slots,
    expectedSamples: expected,
  };
}

module.exports = {
  SERVER_STARTED_AT,
  SAMPLE_EVERY_MS,
  requestTimer,
  requestStats,
  recordAppError,
  syncTracker,
  runJob,
  checkDatabase,
  takeSample,
  logEvent,
  pruneOld,
  uptime,
  isDbHealthy: () => dbHealthy,
};
