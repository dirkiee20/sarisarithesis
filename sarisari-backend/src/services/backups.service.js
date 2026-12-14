const pool = require('../config/database');

/**
 * Backup & Recovery.
 *
 * The database runs on Railway, so the backups themselves are Railway's
 * volume backups. This service only reads them (list and schedule) through
 * Railway's public API when RAILWAY_API_TOKEN and
 * RAILWAY_BACKUP_VOLUME_INSTANCE_ID are set. Without them it says so and
 * shows nothing made up.
 *
 * Nothing here restores data. A restore is done in Railway by a person,
 * after a recovery request here has a verified recovery point, an impact
 * assessment and a second super admin's approval.
 */

const RAILWAY_API_URL = () => process.env.RAILWAY_API_URL || 'https://backboard.railway.com/graphql/v2';

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function railwayConfig() {
  const token = process.env.RAILWAY_API_TOKEN;
  const volumeInstanceId = process.env.RAILWAY_BACKUP_VOLUME_INSTANCE_ID;
  return { configured: Boolean(token && volumeInstanceId), token, volumeInstanceId };
}

async function railwayQuery(query, variables) {
  const { token } = railwayConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(RAILWAY_API_URL(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.errors?.length) {
      const message = body.errors?.[0]?.message || `Railway answered ${res.status}`;
      throw new Error(message);
    }
    return body.data;
  } finally {
    clearTimeout(timer);
  }
}

// Cached for a minute so the page doesn't call Railway on every refresh.
let cache = { at: 0, value: null };

/**
 * Backups and the schedule as Railway reports them, or why they can't be
 * shown. Never throws.
 */
async function railwayBackups({ fresh = false } = {}) {
  const config = railwayConfig();
  if (!config.configured) {
    return {
      connected: false,
      reason:
        'The server is not connected to Railway yet. Set RAILWAY_API_TOKEN and RAILWAY_BACKUP_VOLUME_INSTANCE_ID on the server to show the real backups here.',
      backups: [],
      schedules: [],
    };
  }
  if (!fresh && cache.value && Date.now() - cache.at < 60000) return cache.value;
  try {
    const data = await railwayQuery(
      `query Backups($volumeInstanceId: String!) {
        volumeInstanceBackupList(volumeInstanceId: $volumeInstanceId) { id name createdAt expiresAt externalId }
        volumeInstanceBackupScheduleList(volumeInstanceId: $volumeInstanceId) { id kind cron name retentionSeconds createdAt }
      }`,
      { volumeInstanceId: config.volumeInstanceId }
    );
    const backups = (data.volumeInstanceBackupList || [])
      .map((b) => ({ id: b.id, name: b.name, createdAt: b.createdAt, expiresAt: b.expiresAt }))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const schedules = (data.volumeInstanceBackupScheduleList || []).map((s) => ({
      id: s.id,
      kind: s.kind,
      cron: s.cron,
      name: s.name,
      retentionDays: s.retentionSeconds ? Math.round(s.retentionSeconds / 86400) : null,
    }));
    const value = { connected: true, checkedAt: new Date().toISOString(), backups, schedules };
    cache = { at: Date.now(), value };
    return value;
  } catch (err) {
    return {
      connected: true,
      error: `Railway could not be read: ${String(err.message || err).slice(0, 200)}`,
      backups: [],
      schedules: [],
    };
  }
}

/** How often a schedule kind should produce a backup, in hours. */
const EXPECTED_EVERY_HOURS = { DAILY: 24, WEEKLY: 24 * 7, MONTHLY: 24 * 31 };

/**
 * The overview the page opens on, with the alerts a super admin should see:
 * no schedule, no backup at all, the newest backup older than its schedule
 * allows, no passed restore test in 90 days.
 */
async function overview() {
  const railway = await railwayBackups();
  const [verifications, requests] = await Promise.all([
    pool.query(
      `SELECT v.*, a.full_name AS recorded_by_name FROM backup_verifications v
       LEFT JOIN platform_admins a ON a.id = v.recorded_by
       ORDER BY v.tested_at DESC LIMIT 50`
    ),
    listRecoveryRequests(),
  ]);
  const latest = railway.backups[0] || null;
  const alerts = [];
  if (!railway.connected) {
    alerts.push({ severity: 'warning', message: 'Backups cannot be checked from here until the server is connected to Railway.' });
  } else if (railway.error) {
    alerts.push({ severity: 'critical', message: railway.error });
  } else {
    if (railway.schedules.length === 0) {
      alerts.push({ severity: 'critical', message: 'No backup schedule is set for the database. Turn on backups in Railway.' });
    }
    if (!latest) {
      alerts.push({ severity: 'critical', message: 'Railway has no backup of the database.' });
    } else {
      const shortest = Math.min(...railway.schedules.map((s) => EXPECTED_EVERY_HOURS[s.kind] || 24), 24 * 7);
      const ageHours = (Date.now() - new Date(latest.createdAt).getTime()) / 3600000;
      if (ageHours > shortest + 6) {
        alerts.push({
          severity: 'critical',
          message: `The newest backup is ${Math.floor(ageHours)} hours old, longer than the schedule allows. A scheduled backup may have failed.`,
        });
      }
    }
  }
  const lastPassed = verifications.rows.find((v) => v.result === 'passed');
  if (!lastPassed || Date.now() - new Date(lastPassed.tested_at).getTime() > 90 * 86400000) {
    alerts.push({ severity: 'warning', message: 'No restore test has passed in the last 90 days. Test a backup and record the result.' });
  }
  const lastFailed = verifications.rows[0]?.result === 'failed' ? verifications.rows[0] : null;
  if (lastFailed) {
    alerts.push({ severity: 'critical', message: `The latest restore test failed (${lastFailed.backup_ref}).` });
  }
  return {
    railway,
    latestBackup: latest,
    verifications: verifications.rows,
    lastVerifiedAt: lastPassed?.tested_at || null,
    recoveryRequests: requests,
    alerts,
  };
}

async function recordVerification(admin, body = {}) {
  const backupRef = String(body.backupRef || '').trim().slice(0, 200);
  if (!backupRef) throw httpError(422, 'Name the backup you tested.');
  if (!['passed', 'failed'].includes(body.result)) throw httpError(422, 'Result must be passed or failed.');
  const testedAt = body.testedAt ? new Date(body.testedAt) : new Date();
  if (Number.isNaN(testedAt.getTime()) || testedAt.getTime() > Date.now() + 60000) {
    throw httpError(422, 'The test date is not valid.');
  }
  const notes = String(body.notes || '').trim().slice(0, 2000);
  if (notes.length < 10) throw httpError(422, 'Write what you checked (at least 10 characters).');
  const backupTakenAt = body.backupTakenAt ? new Date(body.backupTakenAt) : null;
  const result = await pool.query(
    `INSERT INTO backup_verifications (backup_ref, backup_taken_at, tested_at, result, method, notes, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [
      backupRef,
      backupTakenAt && !Number.isNaN(backupTakenAt.getTime()) ? backupTakenAt : null,
      testedAt,
      body.result,
      String(body.method || '').trim().slice(0, 200) || null,
      notes,
      admin.id,
    ]
  );
  return result.rows[0];
}

// ── Recovery requests ─────────────────────────────────────────────────────

async function listRecoveryRequests() {
  const result = await pool.query(
    `SELECT r.*, t.business_name,
            rq.full_name AS requested_by_name, rq.email AS requested_by_email,
            d.full_name AS decided_by_name, c.full_name AS completed_by_name
     FROM recovery_requests r
     LEFT JOIN tenants t ON t.id = r.tenant_id
     LEFT JOIN platform_admins rq ON rq.id = r.requested_by
     LEFT JOIN platform_admins d ON d.id = r.decided_by
     LEFT JOIN platform_admins c ON c.id = r.completed_by
     ORDER BY r.created_at DESC LIMIT 50`
  );
  return result.rows;
}

/**
 * What restoring to `point` would undo: rows created or changed after it,
 * table by table, for one store or the whole platform. Reads the schema so
 * new tables are counted too.
 */
async function assessImpact(point, tenantId = null) {
  const tables = await pool.query(
    `SELECT c.table_name,
            BOOL_OR(c.column_name = 'tenant_id') AS has_tenant,
            BOOL_OR(c.column_name = 'updated_at') AS has_updated
     FROM information_schema.columns c
     JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
     WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
       AND c.column_name IN ('tenant_id', 'created_at', 'updated_at')
     GROUP BY c.table_name
     HAVING BOOL_OR(c.column_name = 'created_at')`
  );
  // Monitoring tables are not business data.
  const skip = new Set(['health_samples', 'job_runs', 'system_events', 'app_errors', 'app_crashes', 'sync_events', 'admin_audit_log']);
  const rows = [];
  for (const t of tables.rows) {
    if (skip.has(t.table_name)) continue;
    if (tenantId && !t.has_tenant && t.table_name !== 'tenants') continue;
    const params = [point];
    let where = t.has_updated ? '(created_at > $1 OR updated_at > $1)' : 'created_at > $1';
    if (tenantId) {
      params.push(tenantId);
      where += t.table_name === 'tenants' ? ' AND id = $2' : ' AND tenant_id = $2';
    }
    const name = t.table_name.replace(/"/g, '');
    const count = await pool.query(`SELECT COUNT(*)::int AS n FROM "${name}" WHERE ${where}`, params);
    if (count.rows[0].n > 0) rows.push({ table: name, rows: count.rows[0].n });
  }
  rows.sort((a, b) => b.rows - a.rows);
  const affectedStores = tenantId
    ? 1
    : (
        await pool.query(
          `SELECT COUNT(*)::int AS n FROM tenants t WHERE t.created_at > $1 OR t.updated_at > $1
             OR EXISTS (SELECT 1 FROM transactions x WHERE x.tenant_id = t.id AND x.created_at > $1)`,
          [point]
        ).catch(() => ({ rows: [{ n: null }] }))
      ).rows[0].n;
  return {
    assessedAt: new Date().toISOString(),
    recoveryPoint: new Date(point).toISOString(),
    scope: tenantId ? 'store' : 'platform',
    affectedStores,
    totalRows: rows.reduce((sum, r) => sum + r.rows, 0),
    tables: rows,
    note: tenantId
      ? 'Railway restores the whole database. To recover one store, restore into a separate copy and move that store\'s rows back by hand; other stores must not be overwritten.'
      : 'Everything recorded after the recovery point, for every store, would be lost unless it is copied out first.',
  };
}

/**
 * A recovery point is verified when it is a backup Railway lists now, or
 * a backup that passed a restore test recorded here.
 */
async function verifyPoint(backupRef) {
  const railway = await railwayBackups({ fresh: true });
  const fromRailway = railway.backups.find((b) => b.id === backupRef || b.name === backupRef);
  if (fromRailway) return { verified: true, point: fromRailway.createdAt, source: 'railway' };
  const tested = await pool.query(
    `SELECT backup_taken_at FROM backup_verifications
     WHERE backup_ref = $1 AND result = 'passed' AND backup_taken_at IS NOT NULL
     ORDER BY tested_at DESC LIMIT 1`,
    [backupRef]
  );
  if (tested.rows[0]) return { verified: true, point: tested.rows[0].backup_taken_at, source: 'restore_test' };
  return { verified: false };
}

async function createRecoveryRequest(admin, body = {}) {
  const scope = body.scope === 'store' ? 'store' : body.scope === 'platform' ? 'platform' : null;
  if (!scope) throw httpError(422, 'Choose whether this recovers one store or the whole platform.');
  let tenantId = null;
  if (scope === 'store') {
    if (!UUID.test(String(body.tenantId || ''))) throw httpError(422, 'Choose the store to recover.');
    const t = await pool.query('SELECT id FROM tenants WHERE id = $1', [body.tenantId]);
    if (!t.rows[0]) throw httpError(404, 'Store not found');
    tenantId = body.tenantId;
  }
  const reason = String(body.reason || '').trim().slice(0, 2000);
  if (reason.length < 20) throw httpError(422, 'Explain what was lost or damaged and why a restore is needed (at least 20 characters).');
  const backupRef = String(body.backupRef || '').trim().slice(0, 200);
  if (!backupRef) throw httpError(422, 'Choose the backup to recover from.');
  const point = await verifyPoint(backupRef);
  if (!point.verified) {
    throw httpError(
      422,
      'That recovery point could not be verified: it is not a backup Railway lists now, and no passed restore test is recorded for it.',
      'RECOVERY_POINT_NOT_VERIFIED'
    );
  }
  const open = await pool.query(
    `SELECT id FROM recovery_requests WHERE status IN ('pending', 'approved')
       AND scope = $1 AND tenant_id IS NOT DISTINCT FROM $2`,
    [scope, tenantId]
  );
  if (open.rows[0]) throw httpError(409, 'There is already an open recovery request for this. Finish or cancel it first.');
  const impact = await assessImpact(point.point, tenantId);
  const result = await pool.query(
    `INSERT INTO recovery_requests (scope, tenant_id, backup_ref, recovery_point, point_verified, reason, impact, requested_by)
     VALUES ($1, $2, $3, $4, TRUE, $5, $6::jsonb, $7) RETURNING *`,
    [scope, tenantId, backupRef, point.point, reason, JSON.stringify({ ...impact, pointSource: point.source }), admin.id]
  );
  return result.rows[0];
}

async function lockRequest(client, id) {
  if (!UUID.test(String(id))) throw httpError(404, 'Recovery request not found');
  const r = await client.query('SELECT * FROM recovery_requests WHERE id = $1 FOR UPDATE', [id]);
  if (!r.rows[0]) throw httpError(404, 'Recovery request not found');
  return r.rows[0];
}

/**
 * approve | reject: a different super admin than the one who asked.
 * complete: after the restore was done in Railway, by any super admin, once
 * approved. cancel: the requester or any super admin while not finished.
 */
async function decide(admin, id, action, body = {}) {
  const note = String(body.note || '').trim().slice(0, 2000);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await lockRequest(client, id);
    if (action === 'approve' || action === 'reject') {
      if (r.status !== 'pending') throw httpError(409, 'Only a pending request can be approved or rejected.');
      if (r.requested_by === admin.id) {
        throw httpError(403, 'Another super admin has to approve or reject this request, not the one who made it.', 'SECOND_ADMIN_REQUIRED');
      }
      if (note.length < 5) throw httpError(422, 'Write a note for your decision.');
      await client.query(
        `UPDATE recovery_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1`,
        [id, action === 'approve' ? 'approved' : 'rejected', admin.id, note]
      );
    } else if (action === 'complete') {
      if (r.status !== 'approved') throw httpError(409, 'Only an approved request can be marked done.');
      if (note.length < 10) throw httpError(422, 'Write what was restored and how you checked it (at least 10 characters).');
      await client.query(
        `UPDATE recovery_requests SET status = 'completed', completed_by = $2, completed_at = NOW(), completion_note = $3 WHERE id = $1`,
        [id, admin.id, note]
      );
    } else if (action === 'cancel') {
      if (!['pending', 'approved'].includes(r.status)) throw httpError(409, 'This request is already finished.');
      await client.query(
        `UPDATE recovery_requests SET status = 'cancelled', decision_note = COALESCE(NULLIF($2, ''), decision_note),
           decided_by = COALESCE(decided_by, $3), decided_at = COALESCE(decided_at, NOW()) WHERE id = $1`,
        [id, note, admin.id]
      );
    } else {
      throw httpError(404, 'Unknown action');
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  const updated = await pool.query('SELECT * FROM recovery_requests WHERE id = $1', [id]);
  return updated.rows[0];
}

function resetCache() {
  cache = { at: 0, value: null };
}

module.exports = {
  railwayBackups,
  overview,
  recordVerification,
  listRecoveryRequests,
  assessImpact,
  createRecoveryRequest,
  decide,
  resetCache,
};
