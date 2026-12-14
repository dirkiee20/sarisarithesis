const pool = require('../config/database');

/**
 * Announcements from the platform to store owners: general news,
 * maintenance, app updates, policy changes and service interruptions.
 *
 * Audience is all stores, the stores on one plan, or chosen stores. An
 * announcement shows between its publish time and its expiry, in the owner
 * app's notifications and, if chosen, as a banner. Operational notices can
 * also show in the cashier app. Reads are counted per store.
 */

const TYPES = {
  general: 'General announcement',
  maintenance: 'Scheduled maintenance',
  update: 'Application update',
  policy: 'Subscription policy change',
  interruption: 'Service interruption',
};
const AUDIENCES = ['all', 'free', 'pro', 'enterprise', 'selected'];
const PRIORITIES = ['normal', 'important', 'critical'];
const DISPLAYS = ['notification', 'banner', 'both'];

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseTime(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw httpError(400, `${label} is not a valid date and time.`);
  return d;
}

/** Checks the admin's form. `existing` when editing. */
async function normalize(body, existing = null) {
  const pick = (key, fallback) => (body[key] !== undefined ? body[key] : existing ? existing[fallback || key] : undefined);
  const title = String(pick('title') ?? '').trim().slice(0, 140);
  const message = String(pick('message') ?? '').trim().slice(0, 4000);
  const type = pick('type') || 'general';
  const audience = pick('audience') || 'all';
  const priority = pick('priority') || 'normal';
  const display = pick('display') || 'both';
  if (title.length < 3) throw httpError(422, 'Write a title of at least 3 characters.');
  if (message.length < 5) throw httpError(422, 'Write the message.');
  if (!TYPES[type]) throw httpError(400, 'Choose a type.');
  if (!AUDIENCES.includes(audience)) throw httpError(400, 'Choose who sees it.');
  if (!PRIORITIES.includes(priority)) throw httpError(400, 'Priority must be normal, important or critical.');
  if (!DISPLAYS.includes(display)) throw httpError(400, 'Show it as a notification, a banner or both.');

  let tenantIds = body.tenantIds !== undefined ? body.tenantIds : existing?.tenant_ids || [];
  if (audience === 'selected') {
    if (!Array.isArray(tenantIds) || tenantIds.length === 0) throw httpError(400, 'Choose at least one store.');
    tenantIds = [...new Set(tenantIds.filter((id) => UUID.test(String(id))))].slice(0, 500);
    const found = await pool.query('SELECT id FROM tenants WHERE id = ANY($1::uuid[])', [tenantIds]);
    if (found.rows.length !== tenantIds.length) throw httpError(400, 'One of the chosen stores does not exist.');
  } else {
    tenantIds = [];
  }

  const publishAt =
    body.publishAt !== undefined ? parseTime(body.publishAt, 'Publish date') || new Date() : existing?.publish_at || new Date();
  const expiresAt = body.expiresAt !== undefined ? parseTime(body.expiresAt, 'Expiry') : existing?.expires_at || null;
  if (expiresAt && expiresAt <= publishAt) throw httpError(400, 'The expiry must be after the publish date.');

  // Maintenance and interruptions affect selling and sync, so they show in
  // the cashier app unless the admin says otherwise.
  const showInCashier =
    body.showInCashier !== undefined
      ? body.showInCashier === true
      : existing
        ? existing.show_in_cashier
        : ['maintenance', 'interruption'].includes(type);

  return { title, message, type, audience, tenantIds, priority, display, publishAt, expiresAt, showInCashier };
}

function statusOf(row, now = new Date()) {
  if (row.cancelled_at) return 'ended';
  if (new Date(row.publish_at) > now) return 'scheduled';
  if (row.expires_at && new Date(row.expires_at) <= now) return 'expired';
  return 'active';
}

// Stores an announcement reaches: not archived, matching the audience.
const AUDIENCE_SQL = (a) => `
  t.archived_at IS NULL AND (
    ${a}.audience = 'all'
    OR (${a}.audience IN ('free', 'pro', 'enterprise') AND t.subscription_tier = ${a}.audience)
    OR (${a}.audience = 'selected' AND t.id = ANY(${a}.tenant_ids))
  )`;

async function create(body, adminId) {
  const a = await normalize(body);
  const result = await pool.query(
    `INSERT INTO announcements
       (title, type, audience, tenant_ids, message, priority, display, show_in_cashier, publish_at, expires_at, created_by)
     VALUES ($1, $2, $3, $4::uuid[], $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [a.title, a.type, a.audience, a.tenantIds, a.message, a.priority, a.display, a.showInCashier, a.publishAt, a.expiresAt, adminId]
  );
  return describeForAdmin(result.rows[0]);
}

async function update(id, body) {
  if (!UUID.test(String(id))) throw httpError(404, 'Announcement not found');
  const found = await pool.query('SELECT * FROM announcements WHERE id = $1', [id]);
  if (found.rows.length === 0) throw httpError(404, 'Announcement not found');
  if (found.rows[0].cancelled_at) throw httpError(409, 'This announcement has ended and can no longer be changed.');
  const a = await normalize(body, found.rows[0]);
  const result = await pool.query(
    `UPDATE announcements SET title = $2, type = $3, audience = $4, tenant_ids = $5::uuid[], message = $6,
       priority = $7, display = $8, show_in_cashier = $9, publish_at = $10, expires_at = $11, updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [id, a.title, a.type, a.audience, a.tenantIds, a.message, a.priority, a.display, a.showInCashier, a.publishAt, a.expiresAt]
  );
  return describeForAdmin(result.rows[0]);
}

/** Ends it now: it stops showing everywhere. */
async function end(id) {
  if (!UUID.test(String(id))) throw httpError(404, 'Announcement not found');
  const result = await pool.query(
    `UPDATE announcements SET cancelled_at = COALESCE(cancelled_at, NOW()), updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [id]
  );
  if (result.rows.length === 0) throw httpError(404, 'Announcement not found');
  return describeForAdmin(result.rows[0]);
}

function describeForAdmin(row) {
  return { ...row, status: statusOf(row), typeLabel: TYPES[row.type] || row.type };
}

/** Admin list with how many stores it reaches and how many opened it. */
async function listForAdmin() {
  const result = await pool.query(
    `SELECT a.*, ad.full_name AS created_by_name,
            (SELECT COUNT(*)::int FROM tenants t WHERE ${AUDIENCE_SQL('a')}) AS audience_count,
            (SELECT COUNT(*)::int FROM announcement_reads r WHERE r.announcement_id = a.id) AS read_count,
            (SELECT COALESCE(array_agg(t.business_name ORDER BY t.business_name), '{}')
               FROM tenants t WHERE t.id = ANY(a.tenant_ids)) AS selected_names
     FROM announcements a
     LEFT JOIN platform_admins ad ON ad.id = a.created_by
     ORDER BY a.publish_at DESC
     LIMIT 200`
  );
  return result.rows.map(describeForAdmin);
}

async function readersOf(id) {
  if (!UUID.test(String(id))) throw httpError(404, 'Announcement not found');
  const result = await pool.query(
    `SELECT r.tenant_id, t.business_name, r.read_at, u.full_name AS read_by
     FROM announcement_reads r
     JOIN tenants t ON t.id = r.tenant_id
     LEFT JOIN users u ON u.id = r.user_id
     WHERE r.announcement_id = $1
     ORDER BY r.read_at DESC`,
    [id]
  );
  return result.rows;
}

/** Announcements showing to one store now, newest first. */
async function activeForTenant(tenantId, { cashierOnly = false, bannerOnly = false } = {}) {
  const result = await pool.query(
    `SELECT a.id, a.title, a.type, a.message, a.priority, a.display, a.show_in_cashier,
            a.publish_at, a.expires_at, r.read_at
     FROM announcements a
     JOIN tenants t ON t.id = $1
     LEFT JOIN announcement_reads r ON r.announcement_id = a.id AND r.tenant_id = $1
     WHERE a.cancelled_at IS NULL
       AND a.publish_at <= NOW()
       AND (a.expires_at IS NULL OR a.expires_at > NOW())
       AND ${AUDIENCE_SQL('a')}
       ${cashierOnly ? 'AND a.show_in_cashier' : ''}
       ${bannerOnly ? "AND a.display IN ('banner', 'both')" : ''}
     ORDER BY CASE a.priority WHEN 'critical' THEN 0 WHEN 'important' THEN 1 ELSE 2 END, a.publish_at DESC`,
    [tenantId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    type: row.type,
    typeLabel: TYPES[row.type] || row.type,
    message: row.message,
    priority: row.priority,
    display: row.display,
    publishAt: row.publish_at,
    expiresAt: row.expires_at,
    read: row.read_at != null,
    readAt: row.read_at,
  }));
}

async function markRead(tenantId, announcementId, userId) {
  const visible = (await activeForTenant(tenantId)).some((a) => a.id === announcementId);
  if (!visible) return false;
  await pool.query(
    `INSERT INTO announcement_reads (announcement_id, tenant_id, user_id)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [announcementId, tenantId, userId]
  );
  return true;
}

module.exports = {
  TYPES,
  AUDIENCES,
  PRIORITIES,
  DISPLAYS,
  create,
  update,
  end,
  listForAdmin,
  readersOf,
  activeForTenant,
  markRead,
  statusOf,
};
