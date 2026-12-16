const pool = require('../config/database');

// Keys never written to the audit log, whatever route they come from.
const SECRET_KEY = /pass(word)?|token|secret|confirm|image|base64|data|attachment|receipt/i;

/** A copy of a request body that is safe to keep: no secrets or files. */
function safeDetails(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    if (SECRET_KEY.test(key)) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      out[key] = typeof value === 'string' ? value.slice(0, 300) : value;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 20).map((v) => (typeof v === 'string' ? v.slice(0, 80) : v)).filter(
        (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v)
      );
    }
  }
  return out;
}

/**
 * Adds one row to the audit log. Never throws: a failure to log is printed,
 * because the change it describes has already happened.
 */
async function writeAudit(entry, db = pool) {
  try {
    await db.query(
      `INSERT INTO admin_audit_log
         (admin_id, admin_email, action, method, path, status_code, target_type,
          target_id, tenant_id, summary, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)`,
      [
        entry.adminId || null,
        entry.adminEmail || null,
        String(entry.action || 'admin.change').slice(0, 80),
        entry.method || null,
        entry.path ? String(entry.path).slice(0, 200) : null,
        entry.statusCode || null,
        entry.targetType || null,
        entry.targetId ? String(entry.targetId).slice(0, 80) : null,
        isUuid(entry.tenantId) ? entry.tenantId : null,
        entry.summary ? String(entry.summary).slice(0, 500) : null,
        JSON.stringify(entry.details || {}),
        entry.ip ? String(entry.ip).slice(0, 64) : null,
      ]
    );
  } catch (err) {
    console.error('Audit log write failed:', err.message);
  }
}

function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

// Route patterns → action name and what the id in the path points to.
const ACTIONS = [
  [/^\/tenants\/([^/]+)\/staff\/[^/]+\/reset-link$/, 'store.staff_reset_link_created', 'tenant'],
  [/^\/tenants\/([^/]+)\/staff$/, 'store.staff_added', 'tenant'],
  [/^\/tenants\/([^/]+)\/branches\/[^/]+$/, 'store.branch_changed', 'tenant'],
  [/^\/tenants\/([^/]+)\/branches$/, 'store.branch_added', 'tenant'],
  [/^\/tenants\/([^/]+)\/store$/, 'store.details_changed', 'tenant'],
  [/^\/tenants\/([^/]+)\/shifts\/[^/]+\/close$/, 'store.shift_closed', 'tenant'],
  [/^\/tenants\/([^/]+)\/expenses\/[^/]+$/, 'store.expense_changed', 'tenant'],
  [/^\/tenants\/([^/]+)\/expenses$/, 'store.expense_added', 'tenant'],
  [/^\/tenants\/([^/]+)\/staff\/[^/]+$/, 'store.staff_changed', 'tenant'],
  [/^\/tenants\/([^/]+)\/subscription$/, 'store.subscription_change', 'tenant'],
  [/^\/tenants\/([^/]+)\/payments$/, 'billing.payment_recorded', 'tenant'],
  [/^\/tenants\/([^/]+)\/violations$/, 'store.violation_recorded', 'tenant'],
  [/^\/tenants\/([^/]+)\/tax$/, 'store.tax_details_changed', 'tenant'],
  [/^\/tenants\/([^/]+)$/, 'store.deleted', 'tenant'],
  [/^\/violations\/([^/]+)$/, 'store.violation_resolved', 'violation'],
  [/^\/payment-submissions\/([^/]+)\/confirm$/, 'billing.payment_confirmed', 'payment_submission'],
  [/^\/payment-submissions\/([^/]+)\/reject$/, 'billing.payment_rejected', 'payment_submission'],
  [/^\/settings\/billing$/, 'settings.billing_changed', 'settings'],
  [/^\/settings\/tax$/, 'settings.tax_changed', 'settings'],
  [/^\/enforcement\/run$/, 'system.enforcement_run', 'system'],
  [/^\/subscribers\/([^/]+)\/suspend$/, 'subscriber.suspended', 'tenant'],
  [/^\/subscribers\/([^/]+)\/restore$/, 'subscriber.restored', 'tenant'],
  [/^\/subscribers\/([^/]+)\/archive$/, 'subscriber.archived', 'tenant'],
  [/^\/subscribers\/([^/]+)\/unarchive$/, 'subscriber.unarchived', 'tenant'],
  [/^\/subscribers\/([^/]+)\/owner-password$/, 'subscriber.owner_password_reset', 'tenant'],
  [/^\/subscribers\/([^/]+)\/recovery-link$/, 'subscriber.recovery_link_created', 'tenant'],
  [/^\/subscribers\/([^/]+)\/transfers$/, 'subscriber.transfer_requested', 'tenant'],
  [/^\/transfers\/([^/]+)\/cancel$/, 'subscriber.transfer_cancelled', 'ownership_transfer'],
  [/^\/support\/([^/]+)\/messages$/, 'support.message_added', 'ticket'],
  [/^\/support\/([^/]+)\/reset-link$/, 'support.reset_link_created', 'ticket'],
  [/^\/support\/([^/]+)$/, 'support.ticket_updated', 'ticket'],
  [/^\/announcements\/([^/]+)\/cancel$/, 'announcement.ended', 'announcement'],
  [/^\/announcements\/([^/]+)$/, 'announcement.updated', 'announcement'],
  [/^\/announcements$/, 'announcement.created', 'announcement'],
  [/^\/accounts\/([^/]+)$/, 'admin_account.updated', 'admin'],
  [/^\/accounts$/, 'admin_account.created', 'admin'],
  [/^\/me\/password$/, 'admin_account.password_changed', 'admin'],
  [/^\/backups\/verifications$/, 'backup.verification_recorded', 'backup'],
  [/^\/recovery-requests\/([^/]+)\/(approve|reject|complete|cancel)$/, 'recovery.request_', 'recovery_request'],
  [/^\/recovery-requests$/, 'recovery.requested', 'recovery_request'],
];

function describeRoute(path) {
  for (const [pattern, action, targetType] of ACTIONS) {
    const match = pattern.exec(path);
    if (match) {
      const name = action.endsWith('_') ? action + match[2] : action;
      return { action: name, targetType, targetId: match[1] || null };
    }
  }
  return { action: 'admin.change', targetType: null, targetId: null };
}

/**
 * Logs every change made through /api/admin once it has been answered:
 * who did it, what, to which record, and whether it worked. Handlers can add
 * a readable sentence in res.locals.auditSummary and the store in
 * res.locals.auditTenantId. Reads (GET) are not logged.
 */
function auditAdminChanges(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  // Taken now: the router rewrites req.url and req.baseUrl as it goes.
  const routePath = req.path;
  const basePath = req.baseUrl;
  res.on('finish', () => {
    if (!req.admin) return; // not signed in: nothing changed
    const described = describeRoute(routePath);
    // A handler can name the action more exactly (e.g. a delete).
    const action = res.locals.auditAction || described.action;
    const { targetType, targetId } = described;
    const succeeded = res.statusCode < 400;
    writeAudit({
      adminId: req.admin.id,
      adminEmail: req.admin.email,
      action: succeeded ? action : `${action}.refused`,
      method: req.method,
      path: basePath + routePath,
      statusCode: res.statusCode,
      targetType,
      targetId,
      tenantId:
        res.locals.auditTenantId || (targetType === 'tenant' ? targetId : null),
      summary: res.locals.auditSummary || null,
      details: safeDetails(req.body),
      ip: req.ip,
    });
  });
  next();
}

const AUDIT_PAGE = 50;

async function listAudit({ page = 1, adminId, action, tenantId, from, to, search } = {}) {
  const params = [];
  const where = [];
  if (isUuid(adminId)) { params.push(adminId); where.push(`a.admin_id = $${params.length}`); }
  if (action) { params.push(`${String(action).slice(0, 60)}%`); where.push(`a.action LIKE $${params.length}`); }
  if (isUuid(tenantId)) { params.push(tenantId); where.push(`a.tenant_id = $${params.length}`); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || '')) { params.push(from); where.push(`a.created_at >= $${params.length}::date`); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || '')) { params.push(to); where.push(`a.created_at < $${params.length}::date + 1`); }
  if (search) {
    params.push(`%${String(search).slice(0, 80)}%`);
    where.push(`(a.summary ILIKE $${params.length} OR a.admin_email ILIKE $${params.length} OR t.business_name ILIKE $${params.length})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const pageNo = Math.max(parseInt(page, 10) || 1, 1);
  const [rows, count] = await Promise.all([
    pool.query(
      `SELECT a.*, t.business_name
       FROM admin_audit_log a
       LEFT JOIN tenants t ON t.id = a.tenant_id
       ${clause}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ${AUDIT_PAGE} OFFSET ${(pageNo - 1) * AUDIT_PAGE}`,
      params
    ),
    pool.query(
      `SELECT COUNT(*)::int AS count FROM admin_audit_log a
       LEFT JOIN tenants t ON t.id = a.tenant_id ${clause}`,
      params
    ),
  ]);
  return {
    entries: rows.rows,
    pagination: {
      total: count.rows[0].count,
      page: pageNo,
      limit: AUDIT_PAGE,
      totalPages: Math.max(Math.ceil(count.rows[0].count / AUDIT_PAGE), 1),
    },
  };
}

module.exports = { writeAudit, auditAdminChanges, listAudit, safeDetails, describeRoute, isUuid };
