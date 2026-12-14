const pool = require('../config/database');
const { ADMIN_ACTOR_LABEL } = require('./live-catalog');

/**
 * Staff changes a platform admin makes from the admin web (deactivate,
 * reactivate, role, branch, password reset link). Each one is told to the
 * store's owner as a notice in the owner app, so a change to their staff
 * never goes unexplained. Changes close together share one unread notice.
 */
const NOTICE_KIND = 'admin_staff_change';
const NOTICE_WINDOW_HOURS = 12;
const NOTICE_MAX_LINES = 30;

async function noticeStaffChange(tenantId, line, db = pool) {
  const client = db === pool ? await pool.connect() : db;
  try {
    if (db === pool) await client.query('BEGIN');
    const open = await client.query(
      `SELECT id, data FROM owner_notifications
       WHERE tenant_id = $1 AND kind = $2 AND read_at IS NULL
         AND created_at > NOW() - ($3 || ' hours')::interval
       ORDER BY created_at DESC LIMIT 1
       FOR UPDATE`,
      [tenantId, NOTICE_KIND, String(NOTICE_WINDOW_HOURS)]
    );
    if (open.rows[0]) {
      const data = open.rows[0].data || {};
      const lines = [...(data.lines || []), line];
      await client.query('UPDATE owner_notifications SET data = $2, created_at = NOW() WHERE id = $1', [
        open.rows[0].id,
        JSON.stringify({ lines: lines.slice(-NOTICE_MAX_LINES), count: (data.count || (data.lines || []).length) + 1 }),
      ]);
    } else {
      await client.query('INSERT INTO owner_notifications (tenant_id, kind, data) VALUES ($1, $2, $3)', [
        tenantId,
        NOTICE_KIND,
        JSON.stringify({ lines: [line], count: 1 }),
      ]);
    }
    if (db === pool) await client.query('COMMIT');
  } catch (err) {
    if (db === pool) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (db === pool) client.release();
  }
}

/** The words of an admin_staff_change notice. */
function describeAdminStaffNotice(row) {
  const lines = row.data?.lines || [];
  const count = row.data?.count || lines.length;
  const hidden = count - lines.length;
  return {
    id: row.id,
    kind: row.kind,
    title: count === 1 ? `The ${ADMIN_ACTOR_LABEL} changed a staff account` : `The ${ADMIN_ACTOR_LABEL} made ${count} staff changes`,
    message: [
      `The ${ADMIN_ACTOR_LABEL} changed your staff accounts:`,
      ...lines.map((l) => `• ${l}`),
      ...(hidden > 0 ? [`…and ${hidden} earlier change${hidden === 1 ? '' : 's'}.`] : []),
      'You can see and change them under Staff. Contact support if you did not expect this.',
    ].join('\n'),
    createdAt: row.created_at,
    readAt: row.read_at,
    read: row.read_at != null,
    violation: null,
  };
}

module.exports = { NOTICE_KIND, noticeStaffChange, describeAdminStaffNotice };
