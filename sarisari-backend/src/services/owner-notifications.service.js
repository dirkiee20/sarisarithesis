const pool = require('../config/database');
const { PENALTY_ACTIONS, getViolationRule } = require('../config/policies');
const { NOTICE_KIND, describeAdminProductNotice } = require('./admin-product-changes.service');

function dateKey(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : null;
}

/**
 * What the owner reads for one notice. The words are built here, from the
 * violation and its rule, so every app shows the same thing.
 */
function describeNotice(row) {
  // A product change made from the admin web: no violation, its own words.
  if (row.kind === NOTICE_KIND) return describeAdminProductNotice(row);
  const rule = getViolationRule(row.rule_code);
  const ruleTitle = rule ? rule.title : row.rule_code;
  const penalty = PENALTY_ACTIONS[row.action];
  const penaltyLabel = penalty ? penalty.label : row.action;
  const violation = {
    id: row.violation_id,
    ruleCode: row.rule_code,
    ruleTitle,
    ruleDescription: rule ? rule.description : null,
    severity: rule ? rule.severity : null,
    offenseNumber: row.offense_number,
    penalty: row.action,
    penaltyLabel,
    penaltyApplied: row.action_applied,
    penaltyEndsAt: row.action_ends_at,
    details: row.details,
    status: row.status,
    recordedAt: row.violation_created_at,
    resolvedAt: row.resolved_at,
    resolutionNotes: row.resolution_notes,
  };

  let title;
  const lines = [];
  if (row.kind === 'violation_resolved') {
    const lifted = row.data?.penaltyLifted === true;
    title = `Violation resolved: ${ruleTitle}`;
    lines.push(
      `The SariSari Pro team marked the ${row.rule_code} violation recorded on ${dateKey(row.violation_created_at)} as resolved.`
    );
    if (lifted) lines.push('The penalty was lifted and your store is active again.');
    if (row.resolution_notes) lines.push(`Note: ${row.resolution_notes}`);
  } else {
    title = `Violation recorded: ${ruleTitle}`;
    lines.push(
      `The SariSari Pro team recorded a violation of rule ${row.rule_code}, ${ruleTitle}. This is offense #${row.offense_number} in the last 12 months.`
    );
    if (!row.action_applied) {
      lines.push(`Penalty: ${penaltyLabel}, not applied for now.`);
    } else if (penalty?.terminate) {
      lines.push(`Penalty: ${penaltyLabel}. Your store account is closed.`);
    } else if (penalty?.suspendDays > 0) {
      lines.push(
        `Penalty: ${penaltyLabel}. Your store is suspended${row.action_ends_at ? ` until ${dateKey(row.action_ends_at)}` : ''}.`
      );
    } else {
      lines.push(`Penalty: ${penaltyLabel}.`);
    }
    if (row.details) lines.push(`What happened: ${row.details}`);
  }

  return {
    id: row.id,
    kind: row.kind,
    title,
    message: lines.join('\n'),
    createdAt: row.created_at,
    readAt: row.read_at,
    read: row.read_at != null,
    violation,
  };
}

const NOTICE_SELECT = `
  SELECT n.id, n.kind, n.data, n.created_at, n.read_at, n.violation_id,
         v.rule_code, v.offense_number, v.action, v.action_applied, v.action_ends_at,
         v.details, v.status, v.resolution_notes, v.resolved_at,
         v.created_at AS violation_created_at
  FROM owner_notifications n
  LEFT JOIN tenant_violations v ON v.id = n.violation_id
`;

/** A store's notices, newest first, with how many are unread. */
async function listNotifications(tenantId, { limit = 50 } = {}) {
  const max = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const [rows, unread] = await Promise.all([
    pool.query(
      `${NOTICE_SELECT}
       WHERE n.tenant_id = $1
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT $2`,
      [tenantId, max]
    ),
    unreadCount(tenantId),
  ]);
  return { notifications: rows.rows.map(describeNotice), unreadCount: unread };
}

async function unreadCount(tenantId) {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS count FROM owner_notifications
     WHERE tenant_id = $1 AND read_at IS NULL`,
    [tenantId]
  );
  return result.rows[0].count;
}

/** Marks one notice read. Returns it, or null when it isn't this store's. */
async function markRead(tenantId, notificationId, userId) {
  const result = await pool.query(
    `UPDATE owner_notifications
     SET read_at = COALESCE(read_at, NOW()), read_by = COALESCE(read_by, $3)
     WHERE id = $1 AND tenant_id = $2
     RETURNING id`,
    [notificationId, tenantId, userId]
  );
  if (result.rows.length === 0) return null;
  const notice = await pool.query(`${NOTICE_SELECT} WHERE n.id = $1`, [notificationId]);
  return describeNotice(notice.rows[0]);
}

async function markAllRead(tenantId, userId) {
  const result = await pool.query(
    `UPDATE owner_notifications SET read_at = NOW(), read_by = $2
     WHERE tenant_id = $1 AND read_at IS NULL`,
    [tenantId, userId]
  );
  return result.rowCount;
}

module.exports = { describeNotice, listNotifications, unreadCount, markRead, markAllRead };
