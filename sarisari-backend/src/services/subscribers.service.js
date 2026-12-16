const pool = require('../config/database');
const { latestInventoryAggregateSql } = require('./branch-scope');
const { getPlan } = require('../config/plans');
const { PENALTY_ACTIONS, VIOLATION_RULES } = require('../config/policies');
const { DAYS_OVERDUE_SQL, describeBilling, logStatusEvent } = require('./enforcement.service');
const { createResetToken, resetLink, emailResetLink } = require('./password-reset');
const transfers = require('./ownership-transfer.service');

/**
 * Subscribers: the store owners who signed up, and their whole relationship
 * with the platform from registration to termination. Reads the same
 * tenants and users rows as the Stores pages, so both always agree.
 */

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One word for where the subscriber stands.
const STATUS_SQL = `
  CASE
    WHEN t.archived_at IS NOT NULL THEN 'archived'
    WHEN t.subscription_status = 'cancelled' THEN 'closed'
    WHEN t.subscription_status = 'suspended' AND t.suspension_reason = 'free_ended' THEN 'expired'
    WHEN t.subscription_tier = 'free' AND t.free_ends_on < CURRENT_DATE THEN 'expired'
    WHEN t.subscription_status = 'suspended' THEN 'suspended'
    WHEN t.subscription_status = 'inactive' THEN 'inactive'
    WHEN t.subscription_tier <> 'free' AND t.next_due_date < CURRENT_DATE THEN 'past_due'
    ELSE 'active'
  END`;

const STATUS_LABELS = {
  active: 'Active',
  past_due: 'Past due',
  suspended: 'Suspended',
  expired: 'Expired',
  inactive: 'Setup not finished',
  closed: 'Closed',
  archived: 'Archived',
};

async function listSubscribers(query = {}) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const params = [];
  const where = [];
  if (query.search) {
    params.push(`%${String(query.search).slice(0, 80)}%`);
    where.push(`(t.business_name ILIKE $${params.length} OR o.full_name ILIKE $${params.length} OR o.email ILIKE $${params.length} OR t.owner_email ILIKE $${params.length})`);
  }
  if (['free', 'pro', 'enterprise'].includes(query.tier)) {
    params.push(query.tier);
    where.push(`t.subscription_tier = $${params.length}`);
  }
  // Account access and billing standing are independent (e.g. active but past due).
  if (['active', 'inactive', 'suspended', 'cancelled'].includes(query.accountStatus)) {
    params.push(query.accountStatus);
    where.push(`t.subscription_status = $${params.length}`);
  }
  if (STATUS_LABELS[query.status]) {
    params.push(query.status);
    where.push(`(${STATUS_SQL}) = $${params.length}`);
  } else if (query.status !== 'all_including_archived') {
    where.push('t.archived_at IS NULL');
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `
    FROM tenants t
    LEFT JOIN LATERAL (
      SELECT u.id, u.full_name, u.email, u.last_login_at, u.is_active
      FROM users u WHERE u.tenant_id = t.id AND u.role = 'owner'
      ORDER BY u.created_at LIMIT 1
    ) o ON TRUE`;

  // Keep lightweight owner lookups in announcements and backups unchanged.
  const metrics = query.includeMetrics === 'true';
  const [rows, count, stats] = await Promise.all([
    pool.query(
      `SELECT t.id AS tenant_id, t.business_name, t.owner_email, t.subscription_tier,
              t.subscription_status, t.suspension_reason, t.next_due_date, t.free_ends_on,
              t.created_at, t.archived_at, ${DAYS_OVERDUE_SQL} AS days_overdue,
              o.id AS owner_id, o.full_name AS owner_name, o.email AS owner_user_email,
              o.last_login_at AS owner_last_login_at,
              (SELECT COUNT(*)::int FROM branches b WHERE b.tenant_id = t.id AND b.is_active) AS branch_count,
              (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id = t.id AND u.role <> 'owner') AS staff_count,
              (SELECT COUNT(*)::int FROM support_requests s WHERE s.tenant_id = t.id AND s.status NOT IN ('resolved', 'closed')) AS open_tickets,
              (SELECT COUNT(*)::int FROM tenant_violations v WHERE v.tenant_id = t.id AND v.status = 'open') AS open_violations,
              ${metrics ? `COALESCE(summary.transaction_count, 0) AS transaction_count,
                COALESCE(summary.total_revenue, 0) AS total_revenue,
                COALESCE((SELECT COUNT(*) FILTER (WHERE NOT is_deleted) FROM live_products
                          WHERE tenant_id = t.id HAVING COUNT(*) > 0), inventory.product_count, 0) AS product_count,` : ''}
              ${STATUS_SQL} AS subscriber_status
       ${from}
       ${metrics ? `LEFT JOIN v_store_summary_totals summary ON summary.tenant_id = t.id
                   LEFT JOIN LATERAL (${latestInventoryAggregateSql('t.id')}) inventory ON TRUE` : ''}
       ${clause}
       ORDER BY t.created_at DESC, t.id
       LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      params
    ),
    pool.query(`SELECT COUNT(*)::int AS count ${from} ${clause}`, params),
    pool.query(`SELECT ${STATUS_SQL} AS status, COUNT(*)::int AS count FROM tenants t GROUP BY 1`),
  ]);
  const byStatus = Object.fromEntries(Object.keys(STATUS_LABELS).map((k) => [k, 0]));
  for (const r of stats.rows) byStatus[r.status] = r.count;
  return {
    subscribers: rows.rows.map((r) => ({
      ...r,
      status_label: STATUS_LABELS[r.subscriber_status],
      billing: describeBilling(r),
    })),
    counts: byStatus,
    statusLabels: STATUS_LABELS,
    pagination: { total: count.rows[0].count, page, limit, totalPages: Math.max(Math.ceil(count.rows[0].count / limit), 1) },
  };
}

/** Everything on one subscriber's profile tabs. */
async function getSubscriber(tenantId) {
  if (!UUID.test(String(tenantId))) return null;
  const tenantRow = await pool.query(
    `SELECT t.*, ${DAYS_OVERDUE_SQL} AS days_overdue, ${STATUS_SQL} AS subscriber_status FROM tenants t WHERE t.id = $1`,
    [tenantId]
  );
  if (tenantRow.rows.length === 0) return null;
  const tenant = tenantRow.rows[0];

  const [owner, branches, staff, payments, submissions, violations, events, audit, tickets, transferList, devices] =
    await Promise.all([
      pool.query(
        `SELECT id, full_name, email, is_active, last_login_at, created_at FROM users
         WHERE tenant_id = $1 AND role = 'owner' ORDER BY created_at LIMIT 1`,
        [tenantId]
      ),
      pool.query(
        `SELECT b.id, b.name, b.address, b.phone, b.is_main, b.is_active, b.created_at,
                (SELECT COUNT(*)::int FROM users u WHERE u.branch_id = b.id AND u.role <> 'owner') AS staff_count,
                (SELECT MAX(e.created_at) FROM sync_events e WHERE e.branch_id = b.id AND e.ok) AS last_sync_at
         FROM branches b WHERE b.tenant_id = $1
         ORDER BY b.is_main DESC, b.is_active DESC, b.name`,
        [tenantId]
      ),
      pool.query(
        `SELECT u.id, u.full_name, u.email, u.role, u.is_active, u.last_login_at, u.created_at,
                b.name AS branch_name
         FROM users u LEFT JOIN branches b ON b.id = u.branch_id
         WHERE u.tenant_id = $1 AND u.role <> 'owner'
         ORDER BY u.role, u.full_name`,
        [tenantId]
      ),
      pool.query(
        `SELECT p.id, p.tier, p.months, p.amount, p.method, p.reference, p.period_start, p.period_end,
                p.paid_at, s.purpose
         FROM subscription_payments p
         LEFT JOIN payment_submissions s ON s.payment_id = p.id
         WHERE p.tenant_id = $1 ORDER BY p.paid_at DESC LIMIT 50`,
        [tenantId]
      ),
      pool.query(
        `SELECT id, tier, months, amount, method, reference, status, review_note, purpose, created_at, reviewed_at
         FROM payment_submissions WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [tenantId]
      ),
      pool.query(
        `SELECT * FROM tenant_violations WHERE tenant_id = $1 ORDER BY created_at DESC`,
        [tenantId]
      ),
      pool.query(
        `SELECT id, event_type, from_tier, to_tier, from_status, to_status, reason, actor, created_at
         FROM tenant_status_events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [tenantId]
      ),
      pool.query(
        `SELECT id, action, admin_email, summary, status_code, created_at FROM admin_audit_log
         WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [tenantId]
      ),
      pool.query(
        `SELECT s.id, s.ticket_no, s.category, s.priority, s.subject, s.status, s.created_at,
                s.resolved_at, s.closed_at, s.resolution_remarks, a.full_name AS assigned_admin_name
         FROM support_requests s LEFT JOIN platform_admins a ON a.id = s.assigned_admin_id
         WHERE s.tenant_id = $1 ORDER BY s.created_at DESC LIMIT 50`,
        [tenantId]
      ),
      transfers.listForTenant(tenantId),
      pool.query(
        `SELECT r.device_label, r.last_used_at, r.created_at FROM refresh_tokens r
         JOIN users u ON u.id = r.user_id
         WHERE u.tenant_id = $1 AND u.role = 'owner' AND r.expires_at > NOW()
         ORDER BY r.last_used_at DESC NULLS LAST LIMIT 10`,
        [tenantId]
      ),
    ]);

  const plan = getPlan(tenant.subscription_tier);
  return {
    tenant,
    status: tenant.subscriber_status,
    statusLabel: STATUS_LABELS[tenant.subscriber_status],
    owner: owner.rows[0] || null,
    ownerSessions: devices.rows,
    plan: { tier: plan.tier, name: plan.name, monthlyPrice: plan.monthlyPrice, limits: plan.limits },
    billing: describeBilling(tenant),
    branches: branches.rows,
    staff: staff.rows,
    payments: payments.rows,
    submissions: submissions.rows,
    violations: violations.rows.map((v) => ({
      ...v,
      actionLabel: PENALTY_ACTIONS[v.action]?.label || v.action,
      rule: VIOLATION_RULES.find((rule) => rule.code === v.rule_code) || null,
    })),
    events: events.rows,
    audit: audit.rows,
    tickets: tickets.rows,
    transfers: transferList,
    actions: allowedActions(tenant),
  };
}

/**
 * What an admin may do now, following the existing rules: a store
 * suspended for non-payment comes back by paying, one whose free month
 * ended by choosing a paid plan or more free time, one suspended for a
 * violation by resolving the violation.
 */
function allowedActions(t) {
  const archived = !!t.archived_at;
  const suspended = t.subscription_status === 'suspended';
  return {
    suspend: !archived && t.subscription_status === 'active',
    restore: !archived && suspended && (t.suspension_reason === 'manual' || !t.suspension_reason),
    restoreBlockedReason: !suspended
      ? null
      : t.suspension_reason === 'non_payment'
        ? 'Suspended for non-payment: record or confirm a payment to reactivate it.'
        : t.suspension_reason === 'free_ended'
          ? 'The free month ended: change the plan or give more free time on the store page.'
          : t.suspension_reason === 'violation'
            ? 'Suspended for a violation: resolve the violation on the store page to lift it.'
            : null,
    archive: !archived,
    unarchive: archived,
    recoveryLink: !archived,
    transfer: !archived,
  };
}

async function lockTenant(client, tenantId) {
  if (!UUID.test(String(tenantId))) throw httpError(404, 'Subscriber not found');
  const result = await client.query('SELECT * FROM tenants WHERE id = $1 FOR UPDATE', [tenantId]);
  if (result.rows.length === 0) throw httpError(404, 'Subscriber not found');
  return result.rows[0];
}

function requireReason(body) {
  const reason = String(body?.reason || '').trim().slice(0, 500);
  if (reason.length < 5) throw httpError(422, 'Write the reason (at least 5 characters). It goes in the activity history.');
  return reason;
}

async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function suspend(tenantId, admin, body) {
  const reason = requireReason(body);
  return inTransaction(async (client) => {
    const t = await lockTenant(client, tenantId);
    if (!allowedActions(t).suspend) throw httpError(409, 'Only an active store can be suspended.');
    await client.query(
      `UPDATE tenants SET subscription_status = 'suspended', suspension_reason = 'manual',
         suspended_until = NULL, updated_at = NOW() WHERE id = $1`,
      [tenantId]
    );
    await logStatusEvent(client, {
      tenantId, eventType: 'suspended', fromStatus: t.subscription_status, toStatus: 'suspended',
      fromTier: t.subscription_tier, toTier: t.subscription_tier, reason: `Suspended by admin: ${reason}`, actor: admin.email,
    });
    return { businessName: t.business_name };
  });
}

async function restore(tenantId, admin, body) {
  const reason = requireReason(body);
  return inTransaction(async (client) => {
    const t = await lockTenant(client, tenantId);
    const allowed = allowedActions(t);
    if (!allowed.restore) {
      throw httpError(409, allowed.restoreBlockedReason || 'This store is not suspended.', 'RESTORE_NOT_ALLOWED');
    }
    await client.query(
      `UPDATE tenants SET subscription_status = 'active', suspension_reason = NULL,
         suspended_until = NULL, updated_at = NOW() WHERE id = $1`,
      [tenantId]
    );
    await logStatusEvent(client, {
      tenantId, eventType: 'restored', fromStatus: 'suspended', toStatus: 'active',
      fromTier: t.subscription_tier, toTier: t.subscription_tier, reason: `Access restored by admin: ${reason}`, actor: admin.email,
    });
    return { businessName: t.business_name };
  });
}

/**
 * Archive closes the store's access but keeps every record, unlike Delete.
 * Restoring puts back the status it had, and the hourly subscription rules
 * then apply as usual.
 */
async function archive(tenantId, admin, body) {
  const reason = requireReason(body);
  return inTransaction(async (client) => {
    const t = await lockTenant(client, tenantId);
    if (t.archived_at) throw httpError(409, 'This store is already archived.');
    const confirm = String(body?.confirm || '').trim();
    if (confirm !== t.business_name.trim()) throw httpError(400, 'Type the store name exactly to archive it.');
    await client.query(
      `UPDATE tenants SET archived_at = NOW(), archived_reason = $2, status_before_archive = subscription_status,
         subscription_status = 'cancelled', updated_at = NOW() WHERE id = $1`,
      [tenantId, reason]
    );
    // Everyone is signed out; signing in again is refused while archived.
    await client.query(
      'DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE tenant_id = $1)',
      [tenantId]
    );
    await logStatusEvent(client, {
      tenantId, eventType: 'archived', fromStatus: t.subscription_status, toStatus: 'cancelled',
      reason: `Archived by admin: ${reason}. All records are kept.`, actor: admin.email,
    });
    return { businessName: t.business_name };
  });
}

async function unarchive(tenantId, admin, body) {
  const reason = requireReason(body);
  return inTransaction(async (client) => {
    const t = await lockTenant(client, tenantId);
    if (!t.archived_at) throw httpError(409, 'This store is not archived.');
    const back = t.status_before_archive && t.status_before_archive !== 'cancelled' ? t.status_before_archive : 'active';
    await client.query(
      `UPDATE tenants SET archived_at = NULL, archived_reason = NULL, status_before_archive = NULL,
         subscription_status = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, back]
    );
    await logStatusEvent(client, {
      tenantId, eventType: 'unarchived', fromStatus: 'cancelled', toStatus: back,
      reason: `Restored from archive by admin: ${reason}`, actor: admin.email,
    });
    return { businessName: t.business_name, status: back };
  });
}

/**
 * Account recovery: a one-time reset link for the owner, valid 24 hours.
 * The admin must say how the person's identity was checked, and may only
 * send the link to the owner's email on file. The admin never sees or sets
 * the password; the raw link is not kept anywhere.
 */
async function recoveryLink(tenantId, admin, body) {
  const note = String(body?.verificationNote || '').trim().slice(0, 1000);
  if (note.length < 15) {
    throw httpError(422, 'Write how you verified this is the owner (at least 15 characters).');
  }
  if (!UUID.test(String(tenantId))) throw httpError(404, 'Subscriber not found');
  const owner = await pool.query(
    `SELECT u.id, u.email, u.full_name, u.is_active, t.archived_at, t.business_name
     FROM users u JOIN tenants t ON t.id = u.tenant_id
     WHERE u.tenant_id = $1 AND u.role = 'owner' ORDER BY u.created_at LIMIT 1`,
    [tenantId]
  );
  const o = owner.rows[0];
  if (!o) throw httpError(404, 'This store has no owner account.');
  if (o.archived_at) throw httpError(409, 'The store is archived. Restore it first.');
  if (!o.is_active) throw httpError(409, 'The owner account is turned off.');
  const { rawToken, expiresAt } = await createResetToken(o.id, 24 * 60, pool, o.email);
  await logStatusEvent(pool, {
    tenantId,
    eventType: 'account_recovery',
    reason: `Owner reset link created. Identity check: ${note}`,
    actor: admin.email,
  });
  const base = { expiresAt: expiresAt.toISOString(), email: o.email, name: o.full_name, businessName: o.business_name };
  // With email set up, the link goes straight to the owner and the admin
  // never sees it.
  const mailed = await emailResetLink({ to: o.email, name: o.full_name, rawToken, validFor: '24 hours', requestedBy: 'admin' });
  if (mailed.sent) return { ...base, sent: true };
  return {
    ...base,
    sent: false,
    url: resetLink(rawToken),
    emailError: mailed.reason === 'not_configured' ? null : mailed.reason,
  };
}

async function resetOwnerPassword(tenantId, admin, { ownerId, email, verificationNote, hash }) {
  const note = typeof verificationNote === 'string' ? verificationNote.trim() : '';
  if (note.length < 15 || note.length > 1000) {
    throw httpError(422, 'Describe how you verified the owner in 15 to 1000 characters.');
  }
  try {
    return await inTransaction(async client => {
      const tenant = await lockTenant(client, tenantId);
      if (tenant.archived_at) throw httpError(409, 'Restore the archived store first.');
      const { rows: [owner] } = await client.query(
        "SELECT id, email, is_active FROM users WHERE tenant_id=$1 AND role='owner' FOR UPDATE", [tenantId]);
      if (!owner || owner.id !== ownerId) throw httpError(409, 'Reload the store and verify its current owner.');
      if (!owner.is_active) throw httpError(409, 'The owner account is turned off.');
      const emailChanged = email !== owner.email;
      await client.query(
        `UPDATE users SET email=$2, password_hash=$3, session_version=session_version+1, updated_at=NOW()
         WHERE id=$1`, [owner.id, email, hash]);
      await client.query('UPDATE tenants SET owner_email=$2, updated_at=NOW() WHERE id=$1', [tenantId, email]);
      await client.query('DELETE FROM refresh_tokens WHERE user_id=$1', [owner.id]);
      await client.query('DELETE FROM password_reset_tokens WHERE user_id=$1 AND used_at IS NULL', [owner.id]);
      await logStatusEvent(client, {
        tenantId, eventType: 'account_recovery', actor: admin.email,
        reason: `Owner password reset${emailChanged ? ' and email corrected' : ''}. Identity check: ${note}`,
      });
      return { email, emailChanged };
    });
  } catch (err) {
    if (err.code === '23505') throw httpError(409, 'That email is already registered. No changes were made.');
    throw err;
  }
}

module.exports = {
  resetOwnerPassword,
  STATUS_LABELS,
  STATUS_SQL,
  listSubscribers,
  getSubscriber,
  allowedActions,
  suspend,
  restore,
  archive,
  unarchive,
  recoveryLink,
};
