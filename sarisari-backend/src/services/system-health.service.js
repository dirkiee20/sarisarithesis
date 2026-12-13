const pool = require('../config/database');
const monitor = require('./system-monitor.service');
const backups = require('./backups.service');

/**
 * System Health: only what this server measures itself. Each component is
 * ok | warning | down | unknown, with the numbers behind it. Nothing is
 * estimated: where there is no measurement yet, the status is unknown.
 *
 * A store that is offline is not a system failure: the cashier app keeps
 * selling and syncs later. Store problems are kept apart from platform
 * problems below.
 */

const ENFORCEMENT_EVERY_HOURS = 1;

function worst(statuses) {
  const order = ['down', 'warning', 'unknown', 'ok'];
  for (const s of order) if (statuses.includes(s)) return s;
  return 'unknown';
}

async function lastRuns(job, limit = 1) {
  const r = await pool.query(
    `SELECT id, job, trigger, started_at, finished_at, ok, summary, error,
            EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000 AS duration_ms
     FROM job_runs WHERE job = $1 ORDER BY started_at DESC LIMIT $2`,
    [job, limit]
  );
  return r.rows;
}

/** Whether a platform-wide sync outage is happening now (last 15 minutes). */
async function platformSyncOutage() {
  const r = await pool.query(
    `SELECT COUNT(DISTINCT tenant_id) FILTER (WHERE NOT ok AND (status_code >= 500 OR status_code IS NULL))::int AS failing_stores,
            COUNT(*) FILTER (WHERE ok)::int AS successes
     FROM sync_events WHERE created_at > NOW() - INTERVAL '15 minutes'`
  );
  const { failing_stores: failing, successes } = r.rows[0];
  return { outage: failing >= 3 && successes === 0, failingStores: failing, successes };
}

async function health() {
  const [db, stats15, uptime24, uptime7d, uptime30d] = await Promise.all([
    monitor.checkDatabase(),
    Promise.resolve(monitor.requestStats(15)),
    monitor.uptime(24).catch(() => null),
    monitor.uptime(24 * 7).catch(() => null),
    monitor.uptime(24 * 30).catch(() => null),
  ]);

  const components = [];

  // Backend API: this server answering, and how fast.
  const apiStatus =
    stats15.requests === 0
      ? 'ok'
      : stats15.errorRate >= 0.2
        ? 'down'
        : stats15.errorRate >= 0.05 || (stats15.p95ResponseMs || 0) > 3000
          ? 'warning'
          : 'ok';
  components.push({
    key: 'api',
    name: 'Backend API',
    status: apiStatus,
    detail:
      stats15.requests === 0
        ? 'Running. No requests in the last 15 minutes.'
        : `${stats15.requests} requests in 15 minutes, ${stats15.serverErrors} server errors, average ${stats15.avgResponseMs} ms.`,
    metrics: { ...stats15, startedAt: monitor.SERVER_STARTED_AT.toISOString() },
  });

  // Database.
  components.push({
    key: 'database',
    name: 'Database',
    status: db.ok ? (db.latencyMs > 500 ? 'warning' : 'ok') : 'down',
    detail: db.ok ? `Answered in ${db.latencyMs} ms.` : `Not answering: ${db.error}`,
    metrics: { latencyMs: db.latencyMs },
  });

  if (!db.ok) {
    // Nothing else can be read without the database.
    return {
      checkedAt: new Date().toISOString(),
      overall: 'down',
      components,
      uptime: null,
      alerts: [{ severity: 'critical', message: 'The database is not answering. Stores keep selling offline and sync once it is back.' }],
    };
  }

  // Cloud sync.
  const [syncHour, outage] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS calls,
              COUNT(*) FILTER (WHERE NOT ok)::int AS failed,
              COUNT(*) FILTER (WHERE NOT ok AND error IN ('STORE_SUSPENDED', 'STORE_CANCELLED'))::int AS restricted,
              COALESCE(SUM(rejected_items), 0)::int AS rejected_items,
              COUNT(DISTINCT tenant_id) FILTER (WHERE ok)::int AS stores_synced
       FROM sync_events WHERE created_at > NOW() - INTERVAL '1 hour'`
    ),
    platformSyncOutage(),
  ]);
  const s = syncHour.rows[0];
  const realFailures = s.failed - s.restricted;
  const failRate = s.calls ? realFailures / s.calls : 0;
  components.push({
    key: 'sync',
    name: 'Cloud sync',
    status: outage.outage ? 'down' : s.calls >= 5 && failRate >= 0.2 ? 'warning' : 'ok',
    detail: outage.outage
      ? `Platform-wide problem: ${outage.failingStores} stores failing and none syncing in the last 15 minutes.`
      : s.calls === 0
        ? 'No sync calls in the last hour.'
        : `${s.stores_synced} stores synced in the last hour. ${realFailures} failed calls, ${s.rejected_items} rejected items, ${s.restricted} refused for suspended stores.`,
    metrics: { ...s, failedExcludingRestricted: realFailures, outage },
  });

  // Subscription enforcement (hourly job).
  const [lastEnforcement] = await lastRuns('subscription_enforcement');
  let enforcementStatus = 'unknown';
  let enforcementDetail = 'No run recorded yet. It runs every hour once the server is up.';
  if (lastEnforcement) {
    const ageH = (Date.now() - new Date(lastEnforcement.started_at).getTime()) / 3600000;
    if (lastEnforcement.ok === false) {
      enforcementStatus = 'down';
      enforcementDetail = `The last run failed: ${lastEnforcement.error}`;
    } else if (ageH > ENFORCEMENT_EVERY_HOURS * 2 + 0.25) {
      enforcementStatus = 'warning';
      enforcementDetail = `The last run was ${Math.floor(ageH)} hours ago; it should run every hour.`;
    } else {
      enforcementStatus = 'ok';
      enforcementDetail = `Last run ${new Date(lastEnforcement.started_at).toISOString()}.`;
    }
  }
  components.push({ key: 'enforcement', name: 'Subscription enforcement', status: enforcementStatus, detail: enforcementDetail, metrics: { lastRun: lastEnforcement || null } });

  // Notifications: stored in the database and read by the apps. There is no
  // push service to check, so this reports what was delivered to inboxes.
  const notices = await pool.query(
    `SELECT COUNT(*)::int AS last_24h, MAX(created_at) AS last_at FROM owner_notifications
     WHERE created_at > NOW() - INTERVAL '24 hours'`
  );
  components.push({
    key: 'notifications',
    name: 'Notification service',
    status: 'ok',
    detail: `In-app notices only (no push service). ${notices.rows[0].last_24h} notices created in the last 24 hours.`,
    metrics: notices.rows[0],
  });

  // Database backup (Railway).
  const backupInfo = await backups.railwayBackups();
  let backupStatus = 'unknown';
  let backupDetail = backupInfo.reason || backupInfo.error || '';
  if (backupInfo.connected && !backupInfo.error) {
    const latest = backupInfo.backups[0];
    if (!latest) {
      backupStatus = 'down';
      backupDetail = 'Railway has no backup of the database.';
    } else {
      const ageH = (Date.now() - new Date(latest.createdAt).getTime()) / 3600000;
      backupStatus = backupInfo.schedules.length === 0 ? 'warning' : ageH > 30 ? 'warning' : 'ok';
      backupDetail = `Newest backup ${Math.floor(ageH)} hours old. ${backupInfo.schedules.length ? 'Scheduled.' : 'No schedule set.'}`;
    }
  } else if (backupInfo.error) {
    backupStatus = 'warning';
  }
  components.push({ key: 'backup', name: 'Database backup', status: backupStatus, detail: backupDetail, metrics: { latest: backupInfo.backups[0] || null } });

  // Errors and alerts.
  const errors = await pool.query(
    `SELECT COUNT(*)::int AS last_24h, COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour')::int AS last_hour
     FROM app_errors WHERE created_at > NOW() - INTERVAL '24 hours'`
  );
  const alerts = [];
  for (const c of components) {
    if (c.status === 'down') alerts.push({ severity: 'critical', component: c.key, message: `${c.name}: ${c.detail}` });
    else if (c.status === 'warning') alerts.push({ severity: 'warning', component: c.key, message: `${c.name}: ${c.detail}` });
  }
  if (errors.rows[0].last_hour >= 10) {
    alerts.push({ severity: 'warning', component: 'errors', message: `${errors.rows[0].last_hour} server errors in the last hour.` });
  }

  return {
    checkedAt: new Date().toISOString(),
    overall: worst(components.map((c) => c.status).filter((st) => st !== 'unknown')),
    components,
    uptime: { day: uptime24, week: uptime7d, month: uptime30d },
    errors: errors.rows[0],
    alerts,
  };
}

/**
 * Each store's sync state, kept apart from platform problems:
 *   restricted  – sync refused because the store is suspended or closed
 *   sync_errors – the store reaches the server but its sync fails
 *   offline     – nothing heard for a day; the app keeps selling offline
 *   never       – never synced (new store or not using the cashier app)
 *   ok          – synced in the last day
 */
async function syncStatus(query = {}) {
  const r = await pool.query(
    `SELECT t.id AS tenant_id, t.business_name, t.subscription_status, t.suspension_reason,
            last_ok.at AS last_success_at,
            last_any.ok AS last_ok, last_any.error AS last_error, last_any.at AS last_attempt_at,
            COALESCE(f.failed_24h, 0)::int AS failed_24h,
            COALESCE(f.rejected_24h, 0)::int AS rejected_24h
     FROM tenants t
     LEFT JOIN LATERAL (SELECT MAX(created_at) AS at FROM sync_events e WHERE e.tenant_id = t.id AND e.ok) last_ok ON TRUE
     LEFT JOIN LATERAL (
       SELECT e.ok, e.error, e.created_at AS at FROM sync_events e WHERE e.tenant_id = t.id
       ORDER BY e.created_at DESC LIMIT 1
     ) last_any ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*) FILTER (WHERE NOT e.ok) AS failed_24h, SUM(e.rejected_items) AS rejected_24h
       FROM sync_events e WHERE e.tenant_id = t.id AND e.created_at > NOW() - INTERVAL '24 hours'
     ) f ON TRUE
     WHERE t.archived_at IS NULL
     ORDER BY t.business_name`
  );
  const dayAgo = Date.now() - 86400000;
  const stores = r.rows.map((row) => {
    let state;
    if (['suspended', 'cancelled'].includes(row.subscription_status)) state = 'restricted';
    else if (row.last_attempt_at && row.last_ok === false) state = 'sync_errors';
    else if (row.failed_24h > 0 && row.rejected_24h > 0) state = 'sync_errors';
    else if (!row.last_success_at) state = 'never';
    else if (new Date(row.last_success_at).getTime() < dayAgo) state = 'offline';
    else state = 'ok';
    return { ...row, state };
  });
  const counts = { ok: 0, offline: 0, sync_errors: 0, restricted: 0, never: 0 };
  for (const st of stores) counts[st.state] += 1;
  const outage = await platformSyncOutage();
  const filtered = counts[query.state] !== undefined ? stores.filter((st) => st.state === query.state) : stores;
  return { counts, platformOutage: outage, stores: filtered.slice(0, 300) };
}

async function recentErrors(limit = 100) {
  const r = await pool.query(
    `SELECT e.id, e.method, e.path, e.status_code, e.message, e.tenant_id, e.created_at, t.business_name
     FROM app_errors e LEFT JOIN tenants t ON t.id = e.tenant_id
     ORDER BY e.created_at DESC LIMIT $1`,
    [limit]
  );
  const grouped = await pool.query(
    `SELECT method, path, COUNT(*)::int AS count, MAX(created_at) AS last_at, MAX(message) AS message
     FROM app_errors WHERE created_at > NOW() - INTERVAL '7 days'
     GROUP BY method, path ORDER BY count DESC LIMIT 20`
  );
  return { errors: r.rows, byRoute: grouped.rows };
}

async function jobHistory() {
  const r = await pool.query(
    `SELECT id, job, trigger, started_at, finished_at, ok, summary, error,
            ROUND(EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000)::int AS duration_ms
     FROM job_runs ORDER BY started_at DESC LIMIT 100`
  );
  return { runs: r.rows };
}

/** Server starts, database outages and recoveries, sync outages. */
async function interruptions() {
  const events = await pool.query(
    `SELECT id, kind, severity, message, details, created_at FROM system_events
     ORDER BY created_at DESC LIMIT 100`
  );
  // Gaps of more than 15 minutes between 5-minute samples: the server was
  // not running (or could not reach the database) during the gap.
  const gaps = await pool.query(
    `SELECT prev_at AS from_at, created_at AS to_at,
            ROUND(EXTRACT(EPOCH FROM (created_at - prev_at)) / 60)::int AS minutes
     FROM (
       SELECT created_at, LAG(created_at) OVER (ORDER BY created_at) AS prev_at
       FROM health_samples WHERE created_at > NOW() - INTERVAL '30 days'
     ) s
     WHERE prev_at IS NOT NULL AND created_at - prev_at > INTERVAL '15 minutes'
     ORDER BY created_at DESC LIMIT 50`
  );
  return { events: events.rows, gaps: gaps.rows };
}

/** Response time and errors per 5-minute sample, for the charts. */
async function samples(hours = 24) {
  const h = Math.min(Math.max(parseInt(hours, 10) || 24, 1), 24 * 30);
  const r = await pool.query(
    `SELECT created_at, db_latency_ms, requests, server_errors, avg_response_ms, p95_response_ms
     FROM health_samples WHERE created_at > NOW() - ($1 || ' hours')::interval ORDER BY created_at`,
    [String(h)]
  );
  return { hours: h, samples: r.rows };
}

module.exports = { health, syncStatus, recentErrors, jobHistory, interruptions, samples, platformSyncOutage };
