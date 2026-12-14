const pool = require('../config/database');
const { PENALTY_ACTIONS, getViolationRule } = require('../config/policies');
const announcements = require('./announcements.service');

function dateKey(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : null;
}

/**
 * What the owner reads for one notice. The words are built here, from the
 * violation and its rule, so every app shows the same thing.
 */
function describeNotice(row) {
  if (row.kind === 'announcement') return describeAnnouncement(row);
  if (!row.violation_id) return describeOtherNotice(row);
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

/** Support replies and ownership transfers. */
function describeOtherNotice(row) {
  const data = row.data || {};
  const ticketNo = row.ticket_no || data.ticketNo;
  let title = 'Notice';
  let message = '';
  if (row.kind === 'ticket_reply') {
    title = `Support replied to ticket #${ticketNo}`;
    message = `SariSari Pro Support replied to "${row.ticket_subject || 'your ticket'}". Open Help & support to read it and reply.`;
  } else if (row.kind === 'ticket_resolved') {
    title = `Ticket #${ticketNo} resolved`;
    message = `Support marked "${row.ticket_subject || 'your ticket'}" as resolved.${
      row.resolution_remarks ? `\nHow it was solved: ${row.resolution_remarks}` : ''
    }\nIf the concern remains, reply on the ticket to reopen it.`;
  } else if (row.kind === 'transfer_requested') {
    title = 'Ownership transfer request';
    message = `The SariSari Pro team opened a request to transfer ownership of this store to ${
      data.toName || 'a staff member'
    }. Nothing changes unless you approve it with your password, and ${data.toName || 'they'} accept it. Open the request to approve or decline.`;
  } else if (row.kind === 'transfer_completed') {
    title = 'Ownership transferred';
    message = `Ownership of the store moved to ${data.toName || 'the new owner'}.`;
  } else if (row.kind === 'transfer_closed') {
    title = 'Ownership transfer request closed';
    message = `The ownership transfer request was ${data.status || 'closed'}. Nothing changed.`;
  }
  return {
    id: row.id,
    kind: row.kind,
    title,
    message,
    createdAt: row.created_at,
    readAt: row.read_at,
    read: row.read_at != null,
    violation: null,
    ticket: row.ticket_id ? { id: row.ticket_id, ticketNo: ticketNo ? Number(ticketNo) : null, status: row.ticket_status } : null,
    transfer: row.transfer_id ? { id: row.transfer_id, status: row.transfer_status } : null,
  };
}

function describeAnnouncement(a) {
  return {
    id: a.id,
    kind: 'announcement',
    title: a.title,
    message: a.message,
    createdAt: a.publishAt,
    readAt: a.readAt,
    read: a.read,
    violation: null,
    announcement: {
      id: a.id,
      type: a.type,
      typeLabel: a.typeLabel,
      priority: a.priority,
      expiresAt: a.expiresAt,
    },
  };
}

const NOTICE_SELECT = `
  SELECT n.id, n.tenant_id, n.kind, n.data, n.created_at, n.read_at, n.violation_id,
         v.rule_code, v.offense_number, v.action, v.action_applied, v.action_ends_at,
         v.details, v.status, v.resolution_notes, v.resolved_at,
         v.created_at AS violation_created_at,
         n.ticket_id, s.ticket_no, s.subject AS ticket_subject, s.status AS ticket_status,
         s.resolution_remarks,
         n.transfer_id, o.status AS transfer_status
  FROM owner_notifications n
  LEFT JOIN tenant_violations v ON v.id = n.violation_id
  LEFT JOIN support_requests s ON s.id = n.ticket_id
  LEFT JOIN ownership_transfers o ON o.id = n.transfer_id
`;

/** Announcements that belong in the notification list (not banner-only). */
async function listedAnnouncements(tenantId) {
  return (await announcements.activeForTenant(tenantId)).filter((a) => a.display !== 'banner');
}

/** A store's notices, newest first, with how many are unread. */
async function listNotifications(tenantId, { limit = 50 } = {}) {
  const max = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const [rows, unread, posts] = await Promise.all([
    pool.query(
      `${NOTICE_SELECT}
       WHERE n.tenant_id = $1
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT $2`,
      [tenantId, max]
    ),
    unreadCount(tenantId),
    listedAnnouncements(tenantId),
  ]);
  const notices = [...rows.rows.map(describeNotice), ...posts.map(describeAnnouncement)]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, max);
  return { notifications: notices, unreadCount: unread };
}

async function unreadCount(tenantId) {
  const [result, posts] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS count FROM owner_notifications
       WHERE tenant_id = $1 AND read_at IS NULL`,
      [tenantId]
    ),
    listedAnnouncements(tenantId),
  ]);
  return result.rows[0].count + posts.filter((a) => !a.read).length;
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
  if (result.rows.length === 0) {
    // Not a stored notice: it may be an announcement this store can see.
    if (!(await announcements.markRead(tenantId, notificationId, userId))) return null;
    const post = (await announcements.activeForTenant(tenantId)).find((a) => a.id === notificationId);
    return post ? describeAnnouncement(post) : null;
  }
  const notice = await pool.query(`${NOTICE_SELECT} WHERE n.id = $1`, [notificationId]);
  return describeNotice(notice.rows[0]);
}

async function markAllRead(tenantId, userId) {
  const result = await pool.query(
    `UPDATE owner_notifications SET read_at = NOW(), read_by = $2
     WHERE tenant_id = $1 AND read_at IS NULL`,
    [tenantId, userId]
  );
  let marked = result.rowCount;
  for (const post of await listedAnnouncements(tenantId)) {
    if (!post.read && (await announcements.markRead(tenantId, post.id, userId))) marked += 1;
  }
  return marked;
}

/** Stored notices by id, described the same way the apps show them. */
async function noticesByIds(ids) {
  if (!ids.length) return [];
  const rows = await pool.query(`${NOTICE_SELECT} WHERE n.id = ANY($1::uuid[])`, [ids]);
  return rows.rows.map((row) => ({ ...describeNotice(row), tenantId: row.tenant_id, data: row.data || {} }));
}

module.exports = { describeNotice, listNotifications, unreadCount, markRead, markAllRead, noticesByIds };
