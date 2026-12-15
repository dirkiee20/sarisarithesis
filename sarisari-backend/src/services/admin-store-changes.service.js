const pool = require('../config/database');
const { ADMIN_ACTOR_LABEL } = require('./live-catalog');

/**
 * Store changes a platform admin makes from the admin web other than to
 * products and staff accounts: branches, shifts, expenses and the store's
 * own details. Each one is told to the owner as a notice in the owner app,
 * so a change to their store never goes unexplained. Changes close together
 * share one unread notice, like staff and product changes.
 */
const NOTICE_KIND = 'admin_store_change';
const NOTICE_WINDOW_HOURS = 12;
const NOTICE_MAX_LINES = 30;

/**
 * Adds a line to the newest unread notice of this kind from the last few
 * hours, or starts a new notice. Shared with the staff notices.
 */
async function appendAdminNotice(kind, tenantId, line) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const open = await client.query(
      `SELECT id, data FROM owner_notifications
       WHERE tenant_id = $1 AND kind = $2 AND read_at IS NULL
         AND created_at > NOW() - ($3 || ' hours')::interval
       ORDER BY created_at DESC LIMIT 1
       FOR UPDATE`,
      [tenantId, kind, String(NOTICE_WINDOW_HOURS)]
    );
    if (open.rows[0]) {
      const data = open.rows[0].data || {};
      const lines = [...(data.lines || []), line];
      await client.query(
        'UPDATE owner_notifications SET data = $2, created_at = NOW() WHERE id = $1',
        [
          open.rows[0].id,
          JSON.stringify({ lines: lines.slice(-NOTICE_MAX_LINES), count: (data.count || (data.lines || []).length) + 1 }),
        ]
      );
    } else {
      await client.query('INSERT INTO owner_notifications (tenant_id, kind, data) VALUES ($1, $2, $3)', [
        tenantId,
        kind,
        JSON.stringify({ lines: [line], count: 1 }),
      ]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const noticeStoreChange = (tenantId, line) => appendAdminNotice(NOTICE_KIND, tenantId, line);

/** The words of an admin_store_change notice. */
function describeAdminStoreNotice(row) {
  const lines = row.data?.lines || [];
  const count = row.data?.count || lines.length;
  const hidden = count - lines.length;
  return {
    id: row.id,
    kind: row.kind,
    title: count === 1 ? `The ${ADMIN_ACTOR_LABEL} changed your store` : `The ${ADMIN_ACTOR_LABEL} made ${count} changes to your store`,
    message: [
      `The ${ADMIN_ACTOR_LABEL} made these changes to your store:`,
      ...lines.map((l) => `• ${l}`),
      ...(hidden > 0 ? [`…and ${hidden} earlier change${hidden === 1 ? '' : 's'}.`] : []),
      'Contact support if you did not expect this.',
    ].join('\n'),
    createdAt: row.created_at,
    readAt: row.read_at,
    read: row.read_at != null,
    violation: null,
  };
}

module.exports = { NOTICE_KIND, appendAdminNotice, noticeStoreChange, describeAdminStoreNotice };
