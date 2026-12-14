const pool = require('../config/database');

/**
 * Support tickets. Owners write from the owner app (or the website's
 * customer portal); the Contact page and Forgot password also make tickets.
 *
 * Workflow: open → assigned → in_progress → awaiting_customer → resolved →
 * closed. A resolved ticket can be reopened while the concern remains;
 * a resolved ticket with no reply for 7 days closes by itself.
 */

const STATUSES = ['open', 'assigned', 'in_progress', 'awaiting_customer', 'resolved', 'closed'];
const CATEGORIES = ['billing', 'technical', 'account', 'subscription', 'general'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
// Hours to the first reply from support, by priority.
const RESPONSE_TARGET_HOURS = { urgent: 4, high: 24, medium: 48, low: 72 };
const AUTO_CLOSE_DAYS = 7;

const ATTACHMENT_TYPES = {
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/webp': [0x52, 0x49, 0x46, 0x46],
  'application/pdf': [0x25, 0x50, 0x44, 0x46],
};
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_ATTACHMENTS = 3;

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Checks files sent as [{ filename, mime, data (base64) }]. Only pictures and
 * PDFs, 2 MB each, 3 at most; the bytes must match the stated type.
 */
function parseAttachments(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw httpError(400, 'Attachments must be a list.');
  if (raw.length > MAX_ATTACHMENTS) throw httpError(400, `Attach up to ${MAX_ATTACHMENTS} files at a time.`);
  return raw.map((file, i) => {
    const mime = String(file?.mime || '').toLowerCase();
    const magic = ATTACHMENT_TYPES[mime];
    if (!magic) throw httpError(400, 'Attach a picture (PNG, JPG, WebP) or a PDF.');
    const base64 = String(file?.data || '').replace(/^data:[^,]*,/, '');
    const data = Buffer.from(base64, 'base64');
    if (data.length === 0) throw httpError(400, `File ${i + 1} is empty.`);
    if (data.length > MAX_ATTACHMENT_BYTES) throw httpError(400, 'Each file must be 2 MB or smaller.');
    if (!magic.every((byte, j) => data[j] === byte)) {
      throw httpError(400, `File ${i + 1} is not a real ${mime.split('/')[1].toUpperCase()} file.`);
    }
    const filename = String(file?.filename || `attachment-${i + 1}`)
      .replace(/[^\w.\- ]+/g, '_')
      .slice(0, 100);
    return { filename, mime, data };
  });
}

async function saveAttachments(db, ticketId, messageId, files, internal = false) {
  const saved = [];
  for (const f of files) {
    const row = await db.query(
      `INSERT INTO support_attachments (ticket_id, message_id, filename, mime, size_bytes, data, internal)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, filename, mime, size_bytes, created_at`,
      [ticketId, messageId, f.filename, f.mime, f.data.length, f.data, internal]
    );
    saved.push(row.rows[0]);
  }
  return saved;
}

function cleanText(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function categoryFor(topic) {
  if (CATEGORIES.includes(topic)) return topic;
  if (['payment'].includes(topic)) return 'billing';
  if (['password_reset'].includes(topic)) return 'account';
  if (['plan'].includes(topic)) return 'subscription';
  if (['downloads', 'bug', 'sync'].includes(topic)) return 'technical';
  return 'general';
}

/** A ticket from a signed-in owner. */
async function createOwnerTicket(user, body, source = 'owner_app') {
  const subject = cleanText(body.subject, 140);
  const message = cleanText(body.message, 4000);
  if (subject.length < 3) throw httpError(422, 'Enter a subject of at least 3 characters.');
  if (message.length < 10) throw httpError(422, 'Describe the concern in at least 10 characters.');
  const category = CATEGORIES.includes(body.category) ? body.category : categoryFor(body.topic);
  // Owners can say it is urgent; support can change the priority later.
  const priority = PRIORITIES.includes(body.priority) ? body.priority : 'medium';
  const files = parseAttachments(body.attachments);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ticket = await client.query(
      `INSERT INTO support_requests
         (tenant_id, user_id, name, email, topic, category, priority, subject, message, source, last_activity_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
       RETURNING *`,
      [user.tenant_id, user.id, user.full_name, user.email, category, category, priority, subject, message, source]
    );
    const t = ticket.rows[0];
    const msg = await client.query(
      `INSERT INTO support_messages (ticket_id, author_type, author_user_id, author_name, body)
       VALUES ($1, 'customer', $2, $3, $4) RETURNING id`,
      [t.id, user.id, user.full_name, message]
    );
    await saveAttachments(client, t.id, msg.rows[0].id, files);
    await client.query('COMMIT');
    return t;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const LIST_COLUMNS = `
  s.id, s.ticket_no, s.tenant_id, s.user_id, s.name, s.email, s.topic, s.category,
  s.priority, s.source, s.subject, s.status, s.assigned_admin_id, s.assigned_at,
  s.first_response_at, s.resolution_remarks, s.resolved_at, s.closed_at,
  s.reopened_count, s.created_at, s.last_activity_at, s.updated_at
`;

function decorate(row) {
  const target = RESPONSE_TARGET_HOURS[row.priority] || 48;
  const responseDueAt = new Date(new Date(row.created_at).getTime() + target * 3600000);
  const waitingForSupport = ['open', 'assigned', 'in_progress'].includes(row.status);
  return {
    ...row,
    response_due_at: responseDueAt.toISOString(),
    response_overdue: !row.first_response_at && waitingForSupport && Date.now() > responseDueAt.getTime(),
    resolution_hours: row.resolved_at
      ? Math.round(((new Date(row.resolved_at) - new Date(row.created_at)) / 3600000) * 10) / 10
      : null,
  };
}

/** Admin list with filters, counts by status and service figures. */
async function listTicketsForAdmin(query = {}, adminId = null) {
  const params = [];
  const where = [];
  if (STATUSES.includes(query.status)) {
    params.push(query.status);
    where.push(`s.status = $${params.length}`);
  } else if (query.status === 'active') {
    where.push(`s.status NOT IN ('resolved', 'closed')`);
  }
  if (CATEGORIES.includes(query.category)) {
    params.push(query.category);
    where.push(`s.category = $${params.length}`);
  }
  if (PRIORITIES.includes(query.priority)) {
    params.push(query.priority);
    where.push(`s.priority = $${params.length}`);
  }
  if (query.assigned === 'me' && adminId) {
    params.push(adminId);
    where.push(`s.assigned_admin_id = $${params.length}`);
  } else if (query.assigned === 'unassigned') {
    where.push('s.assigned_admin_id IS NULL');
  } else if (isUuid(query.assigned)) {
    params.push(query.assigned);
    where.push(`s.assigned_admin_id = $${params.length}`);
  }
  if (isUuid(query.tenantId)) {
    params.push(query.tenantId);
    where.push(`s.tenant_id = $${params.length}`);
  }
  if (query.search) {
    const term = cleanText(query.search, 80);
    const asNumber = term.replace(/^#/, '');
    params.push(`%${term}%`);
    const like = `$${params.length}`;
    let numberClause = '';
    if (/^\d{1,12}$/.test(asNumber)) {
      params.push(Number(asNumber));
      numberClause = ` OR s.ticket_no = $${params.length}`;
    }
    where.push(`(s.subject ILIKE ${like} OR s.email ILIKE ${like} OR s.name ILIKE ${like} OR t.business_name ILIKE ${like}${numberClause})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [list, counts, stats] = await Promise.all([
    pool.query(
      `SELECT ${LIST_COLUMNS}, t.business_name, a.full_name AS assigned_admin_name,
              EXISTS (SELECT 1 FROM users u WHERE u.email = s.email AND u.is_active) AS has_account,
              (SELECT COUNT(*)::int FROM support_messages m WHERE m.ticket_id = s.id) AS message_count,
              (SELECT COUNT(*)::int FROM support_attachments f WHERE f.ticket_id = s.id) AS attachment_count,
              s.message
       FROM support_requests s
       LEFT JOIN tenants t ON t.id = s.tenant_id
       LEFT JOIN platform_admins a ON a.id = s.assigned_admin_id
       ${clause}
       ORDER BY (s.status IN ('resolved', 'closed')),
                CASE s.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                s.last_activity_at DESC NULLS LAST
       LIMIT 200`,
      params
    ),
    pool.query('SELECT status, COUNT(*)::int AS count FROM support_requests GROUP BY status'),
    pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed'))::int AS active,
        COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND assigned_admin_id IS NULL)::int AS unassigned,
        COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed') AND priority = 'urgent')::int AS urgent,
        ROUND(AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600)
          FILTER (WHERE resolved_at >= NOW() - INTERVAL '30 days')::numeric, 1)::float AS avg_resolution_hours_30d,
        ROUND(AVG(EXTRACT(EPOCH FROM (first_response_at - created_at)) / 3600)
          FILTER (WHERE first_response_at >= NOW() - INTERVAL '30 days')::numeric, 1)::float AS avg_first_response_hours_30d,
        COUNT(*) FILTER (WHERE resolved_at >= NOW() - INTERVAL '30 days')::int AS resolved_30d,
        COUNT(*) FILTER (WHERE reopened_count > 0 AND created_at >= NOW() - INTERVAL '30 days')::int AS reopened_30d
      FROM support_requests
    `),
  ]);
  const byStatus = Object.fromEntries(STATUSES.map((st) => [st, 0]));
  for (const row of counts.rows) byStatus[row.status] = row.count;
  const tickets = list.rows.map(decorate);
  return {
    // `requests` kept for older pages and the website portal.
    requests: tickets,
    tickets,
    counts: byStatus,
    stats: {
      ...stats.rows[0],
      response_overdue: tickets.filter((t) => t.response_overdue).length,
    },
  };
}

async function ticketThread(ticketId, { includeInternal }) {
  const [messages, files] = await Promise.all([
    pool.query(
      `SELECT m.id, m.author_type, m.author_name, m.body, m.internal, m.created_at,
              a.full_name AS admin_name
       FROM support_messages m
       LEFT JOIN platform_admins a ON a.id = m.author_admin_id
       WHERE m.ticket_id = $1 ${includeInternal ? '' : 'AND m.internal = FALSE'}
       ORDER BY m.created_at, m.id`,
      [ticketId]
    ),
    pool.query(
      `SELECT id, message_id, filename, mime, size_bytes, internal, created_at
       FROM support_attachments
       WHERE ticket_id = $1 ${includeInternal ? '' : 'AND internal = FALSE'}
       ORDER BY created_at`,
      [ticketId]
    ),
  ]);
  return messages.rows.map((m) => ({
    ...m,
    // Owners see "RetailPro Support", not the admin's name.
    author_name: includeInternal ? m.admin_name || m.author_name : m.author_type === 'admin' ? 'RetailPro Support' : m.author_name,
    admin_name: includeInternal ? m.admin_name : undefined,
    attachments: files.rows.filter((f) => f.message_id === m.id),
  }));
}

/** Older requests have their message only on the ticket row. */
function withFirstMessage(ticket, thread) {
  if (thread.some((m) => m.author_type === 'customer') || !ticket.message) return thread;
  return [
    {
      id: `${ticket.id}-first`,
      author_type: 'customer',
      author_name: ticket.name,
      body: ticket.message,
      internal: false,
      created_at: ticket.created_at,
      attachments: [],
    },
    ...thread,
  ];
}

async function getTicketForAdmin(id) {
  if (!isUuid(id)) return null;
  const result = await pool.query(
    `SELECT s.*, t.business_name, t.subscription_tier, t.subscription_status, t.phone AS store_phone,
            a.full_name AS assigned_admin_name,
            EXISTS (SELECT 1 FROM users u WHERE u.email = s.email AND u.is_active) AS has_account,
            (SELECT u.role FROM users u WHERE u.email = s.email AND u.is_active LIMIT 1) AS account_role
     FROM support_requests s
     LEFT JOIN tenants t ON t.id = s.tenant_id
     LEFT JOIN platform_admins a ON a.id = s.assigned_admin_id
     WHERE s.id = $1`,
    [id]
  );
  if (result.rows.length === 0) return null;
  const ticket = decorate(result.rows[0]);
  const thread = withFirstMessage(ticket, await ticketThread(id, { includeInternal: true }));
  const history = await pool.query(
    `SELECT action, admin_email, summary, created_at FROM admin_audit_log
     WHERE target_type = 'ticket' AND target_id = $1 AND status_code < 400
     ORDER BY created_at DESC LIMIT 50`,
    [id]
  );
  return { ticket, messages: thread, history: history.rows };
}

async function getTicketForOwner(tenantId, id) {
  if (!isUuid(id)) return null;
  const result = await pool.query(
    `SELECT ${LIST_COLUMNS}, s.message FROM support_requests s WHERE s.id = $1 AND s.tenant_id = $2`,
    [id, tenantId]
  );
  if (result.rows.length === 0) return null;
  const { assigned_admin_id: _a, ...ticket } = decorate(result.rows[0]);
  const thread = withFirstMessage(ticket, await ticketThread(id, { includeInternal: false }));
  return { ticket, messages: thread };
}

async function listTicketsForOwner(tenantId) {
  const result = await pool.query(
    `SELECT s.id, s.ticket_no, s.category, s.priority, s.subject, s.status, s.created_at,
            s.last_activity_at, s.resolved_at, s.closed_at, s.resolution_remarks,
            (SELECT m.author_type FROM support_messages m
              WHERE m.ticket_id = s.id AND m.internal = FALSE
              ORDER BY m.created_at DESC LIMIT 1) AS last_reply_by
     FROM support_requests s
     WHERE s.tenant_id = $1
     ORDER BY (s.status = 'closed'), s.last_activity_at DESC NULLS LAST
     LIMIT 100`,
    [tenantId]
  );
  return result.rows;
}

async function notifyOwner(db, ticket, kind, data = {}) {
  if (!ticket.tenant_id) return;
  await db.query(
    `INSERT INTO owner_notifications (tenant_id, kind, ticket_id, data)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [ticket.tenant_id, kind, ticket.id, JSON.stringify(data)]
  );
}

/**
 * Someone without a store account (from the website) can't read replies in
 * the Owner app, so with email set up the reply itself goes to them.
 * Store owners get a notice instead (sent by push and email elsewhere).
 */
function emailReplyToGuest(ticket, text) {
  const email = require('./email.service');
  if (!email.configured() || !ticket.email) return;
  email
    .send({
      kind: 'ticket_reply_guest',
      to: ticket.email,
      subject: `Re: ${ticket.subject || 'your request'} [#${ticket.ticket_no}]`,
      text: `Hi ${ticket.name || 'there'},\n\n${text}\n\nRetailPro Support\n\nThe RetailPro team never asks for your password.`,
    })
    .catch(() => {});
}

/** A reply or an internal note from support. */
async function addAdminMessage(ticketId, admin, body) {
  const text = cleanText(body.body ?? body.message, 4000);
  if (text.length < 2) throw httpError(422, 'Write a message.');
  const internal = body.internal === true;
  const files = parseAttachments(body.attachments);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM support_requests WHERE id = $1 FOR UPDATE', [ticketId]);
    if (found.rows.length === 0) throw httpError(404, 'Ticket not found');
    const ticket = found.rows[0];
    if (ticket.status === 'closed' && !internal) {
      throw httpError(409, 'This ticket is closed. Reopen it before replying.');
    }
    const msg = await client.query(
      `INSERT INTO support_messages (ticket_id, author_type, author_admin_id, author_name, body, internal)
       VALUES ($1, 'admin', $2, $3, $4, $5) RETURNING id, created_at`,
      [ticketId, admin.id, admin.full_name, text, internal]
    );
    await saveAttachments(client, ticketId, msg.rows[0].id, files, internal);

    if (!internal) {
      // A reply to the owner: first response time, and the ball is in
      // their court unless support says otherwise.
      const nextStatus = STATUSES.includes(body.status) ? body.status : 'awaiting_customer';
      await client.query(
        `UPDATE support_requests SET
           first_response_at = COALESCE(first_response_at, NOW()),
           status = CASE WHEN status IN ('resolved') THEN status ELSE $2 END,
           assigned_admin_id = COALESCE(assigned_admin_id, $3),
           assigned_at = COALESCE(assigned_at, NOW()),
           last_activity_at = NOW(), updated_at = NOW()
         WHERE id = $1`,
        [ticketId, nextStatus === 'resolved' || nextStatus === 'closed' ? 'awaiting_customer' : nextStatus, admin.id]
      );
      await notifyOwner(client, ticket, 'ticket_reply', { ticketNo: Number(ticket.ticket_no) });
    } else {
      await client.query('UPDATE support_requests SET updated_at = NOW() WHERE id = $1', [ticketId]);
    }
    await client.query('COMMIT');
    if (!internal && !ticket.tenant_id) emailReplyToGuest(ticket, text);
    return { messageId: msg.rows[0].id, ticket };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Support changes status, priority, category or who handles the ticket.
 * Resolving or closing needs resolution remarks. Moving a resolved or closed
 * ticket back to work is a reopen.
 */
async function updateTicketAsAdmin(ticketId, admin, body = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM support_requests WHERE id = $1 FOR UPDATE', [ticketId]);
    if (found.rows.length === 0) throw httpError(404, 'Ticket not found');
    const before = found.rows[0];
    const changes = [];
    let status = before.status;
    let priority = before.priority;
    let category = before.category;
    let assigned = before.assigned_admin_id;
    let remarks = before.resolution_remarks;

    if (body.priority !== undefined) {
      if (!PRIORITIES.includes(body.priority)) throw httpError(400, 'Priority must be low, medium, high or urgent.');
      if (body.priority !== priority) changes.push(`priority ${priority} → ${body.priority}`);
      priority = body.priority;
    }
    if (body.category !== undefined) {
      if (!CATEGORIES.includes(body.category)) throw httpError(400, 'Category must be billing, technical, account, subscription or general.');
      if (body.category !== category) changes.push(`category ${category} → ${body.category}`);
      category = body.category;
    }
    if (body.assignedAdminId !== undefined) {
      if (body.assignedAdminId === null || body.assignedAdminId === '') {
        if (assigned) changes.push('unassigned');
        assigned = null;
      } else {
        const who = isUuid(body.assignedAdminId)
          ? await client.query('SELECT id, full_name FROM platform_admins WHERE id = $1 AND is_active', [body.assignedAdminId])
          : { rows: [] };
        if (who.rows.length === 0) throw httpError(400, 'Choose an active admin to assign.');
        if (who.rows[0].id !== assigned) changes.push(`assigned to ${who.rows[0].full_name}`);
        assigned = who.rows[0].id;
      }
    }
    if (body.resolutionRemarks !== undefined) {
      remarks = cleanText(body.resolutionRemarks, 2000) || null;
    }
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) {
        throw httpError(400, `Status must be one of: ${STATUSES.join(', ')}.`);
      }
      status = body.status;
    } else if (body.assignedAdminId && before.status === 'open') {
      status = 'assigned';
    }
    if (status === 'assigned' && !assigned) throw httpError(400, 'Choose who handles the ticket.');
    if ((status === 'resolved' || status === 'closed') && status !== before.status && !remarks) {
      throw httpError(422, 'Write resolution remarks: how the concern was solved, or why it is closed.');
    }

    const reopening = ['resolved', 'closed'].includes(before.status) && !['resolved', 'closed'].includes(status);
    if (status !== before.status) changes.push(reopening ? `reopened (${before.status} → ${status})` : `status ${before.status} → ${status}`);

    const result = await client.query(
      `UPDATE support_requests SET
         status = $2, priority = $3, category = $4,
         assigned_admin_id = $5,
         assigned_at = CASE WHEN $5::uuid IS DISTINCT FROM assigned_admin_id THEN NOW() ELSE assigned_at END,
         resolution_remarks = $6,
         resolved_at = CASE WHEN $2 = 'resolved' AND status <> 'resolved' THEN NOW()
                            WHEN $2 NOT IN ('resolved', 'closed') THEN NULL ELSE resolved_at END,
         closed_at = CASE WHEN $2 = 'closed' AND status <> 'closed' THEN NOW()
                          WHEN $2 <> 'closed' THEN NULL ELSE closed_at END,
         reopened_count = reopened_count + $7,
         last_activity_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [ticketId, status, priority, category, assigned, remarks, reopening ? 1 : 0]
    );
    const after = result.rows[0];
    if (status === 'resolved' && before.status !== 'resolved') {
      // A resolved ticket that was never answered counts as answered now.
      await client.query('UPDATE support_requests SET first_response_at = COALESCE(first_response_at, NOW()) WHERE id = $1', [ticketId]);
      await client.query(
        `INSERT INTO support_messages (ticket_id, author_type, author_admin_id, author_name, body)
         VALUES ($1, 'system', $2, 'RetailPro Support', $3)`,
        [ticketId, admin.id, `Marked resolved. ${remarks}`]
      );
      await notifyOwner(client, after, 'ticket_resolved', { ticketNo: Number(after.ticket_no) });
    }
    if (reopening) {
      await client.query(
        `INSERT INTO support_messages (ticket_id, author_type, author_admin_id, author_name, body)
         VALUES ($1, 'system', $2, 'RetailPro Support', 'Ticket reopened by support.')`,
        [ticketId, admin.id]
      );
    }
    await client.query('COMMIT');
    return { ticket: decorate(after), changes };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** The owner writes on their own ticket. A resolved ticket reopens. */
async function addOwnerMessage(tenantId, user, ticketId, body = {}) {
  const text = cleanText(body.body ?? body.message, 4000);
  if (text.length < 2) throw httpError(422, 'Write a message.');
  const files = parseAttachments(body.attachments);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      'SELECT * FROM support_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
      [ticketId, tenantId]
    );
    if (found.rows.length === 0) throw httpError(404, 'Ticket not found');
    const ticket = found.rows[0];
    if (ticket.status === 'closed') {
      throw httpError(409, 'This ticket is closed. Open a new ticket and mention ticket #' + ticket.ticket_no + '.', 'TICKET_CLOSED');
    }
    const msg = await client.query(
      `INSERT INTO support_messages (ticket_id, author_type, author_user_id, author_name, body)
       VALUES ($1, 'customer', $2, $3, $4) RETURNING id`,
      [ticketId, user.id, user.full_name, text]
    );
    await saveAttachments(client, ticketId, msg.rows[0].id, files);
    const reopening = ticket.status === 'resolved';
    await client.query(
      `UPDATE support_requests SET
         status = CASE WHEN status IN ('awaiting_customer', 'resolved') THEN 'in_progress' ELSE status END,
         resolved_at = CASE WHEN status = 'resolved' THEN NULL ELSE resolved_at END,
         reopened_count = reopened_count + $2,
         last_activity_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [ticketId, reopening ? 1 : 0]
    );
    if (reopening) {
      await client.query(
        `INSERT INTO support_messages (ticket_id, author_type, author_name, body)
         VALUES ($1, 'system', 'RetailPro', 'Reopened by the store owner: the concern is not solved yet.')`,
        [ticketId]
      );
    }
    await client.query('COMMIT');
    return getTicketForOwner(tenantId, ticketId);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** The owner confirms the fix: a resolved ticket closes. */
async function closeAsOwner(tenantId, ticketId) {
  const result = await pool.query(
    `UPDATE support_requests SET status = 'closed', closed_at = NOW(), last_activity_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2 AND status = 'resolved'
     RETURNING id`,
    [ticketId, tenantId]
  );
  if (result.rows.length === 0) throw httpError(409, 'Only a resolved ticket can be closed.');
  return getTicketForOwner(tenantId, ticketId);
}

/** Resolved tickets with no reply for 7 days close by themselves. */
async function autoCloseResolved(days = AUTO_CLOSE_DAYS) {
  const result = await pool.query(
    `UPDATE support_requests SET status = 'closed', closed_at = NOW(), updated_at = NOW()
     WHERE status = 'resolved' AND resolved_at < NOW() - ($1 || ' days')::interval
     RETURNING id`,
    [String(days)]
  );
  return { closed: result.rows.map((r) => r.id) };
}

async function getAttachment(id, { tenantId = null, admin = false } = {}) {
  if (!isUuid(id)) return null;
  const result = await pool.query(
    `SELECT f.filename, f.mime, f.data, f.internal, s.tenant_id
     FROM support_attachments f JOIN support_requests s ON s.id = f.ticket_id
     WHERE f.id = $1`,
    [id]
  );
  const row = result.rows[0];
  if (!row) return null;
  if (!admin && (row.internal || row.tenant_id !== tenantId)) return null;
  return row;
}

module.exports = {
  STATUSES,
  CATEGORIES,
  PRIORITIES,
  RESPONSE_TARGET_HOURS,
  AUTO_CLOSE_DAYS,
  parseAttachments,
  createOwnerTicket,
  listTicketsForAdmin,
  listTicketsForOwner,
  getTicketForAdmin,
  getTicketForOwner,
  addAdminMessage,
  addOwnerMessage,
  updateTicketAsAdmin,
  closeAsOwner,
  autoCloseResolved,
  getAttachment,
  categoryFor,
};
