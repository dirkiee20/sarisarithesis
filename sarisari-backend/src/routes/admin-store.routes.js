const crypto = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { getLimit, getPlan, hasFeature } = require('../config/plans');
const { authenticateAdmin, limitSupportRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { findBranch, getMainBranchId, httpError, isUuid } = require('../services/branch-scope');
const { ADMIN_ACTOR_LABEL, canonicalProductId, stockMovements } = require('../services/live-catalog');
const { createResetToken, resetLink } = require('../services/password-reset');
const { writeAudit } = require('../services/audit.service');
const { noticeStaffChange } = require('../services/admin-staff-changes.service');
const { noticeStoreChange } = require('../services/admin-store-changes.service');
const {
  activeBranchCount,
  branchCloseBlocker,
  branchNameTaken,
  customerHistory,
  customerRows,
  dateKey,
  expenseList,
  forceCloseShift,
  money,
  period,
  receivables,
  shiftHistory,
} = require('../services/store-records.service');

/**
 * The rest of what an owner can do for their store, from the admin web's
 * store page: add staff, add and change branches, see and close shifts,
 * see and correct expenses, see utang, change the store's details, and see
 * the sales list and each product's stock history.
 *
 * The rules are the owner app's own (store-records.service), so a store
 * follows the same rules whoever acts. Every change is kept in the audit log
 * and told to the owner as a notice in the owner app. Reading utang, sales
 * and stock history is also kept in the audit log, because it is the store's
 * private business. Only a super admin can make changes; a support admin can
 * read.
 */
const router = express.Router();

/** Loads the store (req.store) or answers 404. */
async function loadStore(req, res, next) {
  try {
    if (!isUuid(req.params.tenantId)) throw httpError(404, 'Store not found');
    const result = await pool.query(
      `SELECT id, business_name, phone, address, subscription_tier, subscription_status
       FROM tenants WHERE id = $1`,
      [req.params.tenantId]
    );
    if (!result.rows[0]) throw httpError(404, 'Store not found');
    req.store = result.rows[0];
    // The audit log names the store for every change made here.
    res.locals.auditTenantId = req.store.id;
    next();
  } catch (err) {
    next(err);
  }
}

// Per route (not router.use): this router sits in front of the other admin routes.
const guard = [authenticateAdmin, limitSupportRole, loadStore];

const peso = (value) =>
  `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const cleanText = (value, max) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const text = String(value).trim().slice(0, max);
  return text || null;
};

async function branchOf(req, branchId) {
  const branch = isUuid(branchId) ? await findBranch(req.store.id, branchId) : null;
  if (!branch) throw httpError(404, 'Branch not found');
  return branch;
}

/** An optional ?branchId= that must belong to this store. */
async function branchFilter(req) {
  return req.query.branchId ? (await branchOf(req, String(req.query.branchId))).id : null;
}

function planLimitError(req, message) {
  const plan = getPlan(req.store.subscription_tier);
  return httpError(402, `This store is on the ${plan.name} plan, which ${message}. Change its plan first.`);
}

/**
 * Keeps an admin's look at a store's private records in the audit log. One
 * row per admin, store and kind every 10 minutes, so paging through a list
 * doesn't flood the log.
 */
async function auditRead(req, action, summary) {
  const recent = await pool.query(
    `SELECT 1 FROM admin_audit_log
     WHERE admin_id = $1 AND tenant_id = $2 AND action = $3
       AND created_at > NOW() - INTERVAL '10 minutes'
     LIMIT 1`,
    [req.admin.id, req.store.id, action]
  );
  if (recent.rowCount) return;
  await writeAudit({
    adminId: req.admin.id,
    adminEmail: req.admin.email,
    action,
    method: req.method,
    path: req.originalUrl.split('?')[0],
    statusCode: 200,
    targetType: 'tenant',
    targetId: req.store.id,
    tenantId: req.store.id,
    summary,
    details: Object.fromEntries(
      Object.entries(req.query || {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v.slice(0, 80)])
    ),
    ip: req.ip,
  });
}

function setAudit(res, summary, action) {
  res.locals.auditSummary = summary;
  if (action) res.locals.auditAction = action;
}

// ── Staff ───────────────────────────────────────────────────────────────────

const ROLES = { manager: 'manager', cashier: 'cashier', inventory: 'inventory staff' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SETUP_LINK_HOURS = 72;

/**
 * POST /api/admin/tenants/:tenantId/staff
 * { fullName, email, role: 'manager'|'cashier', branchId? }
 * Adds a staff account. The admin never sets a password: the answer has a
 * one-time link (3 days) for the new staff member to choose their own.
 */
router.post(
  '/tenants/:tenantId/staff',
  guard,
  asyncHandler(async (req, res) => {
    const fullName = cleanText(req.body?.fullName, 120);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = req.body?.role;
    if (!fullName) throw httpError(400, 'Enter the staff member\'s name.');
    if (!EMAIL_RE.test(email) || email.length > 160) throw httpError(400, 'Enter a valid email address.');
    if (!ROLES[role]) throw httpError(400, 'Choose manager, cashier or inventory staff.');

    const tier = req.store.subscription_tier;
    if (!hasFeature(tier, 'staff_accounts')) throw planLimitError(req, 'does not include staff accounts');
    const maxUsers = getLimit(tier, 'maxUsers');
    if (maxUsers !== null && maxUsers !== undefined) {
      const count = await pool.query('SELECT COUNT(*)::int AS n FROM users WHERE tenant_id = $1', [req.store.id]);
      if (count.rows[0].n >= maxUsers) throw planLimitError(req, `allows up to ${maxUsers} accounts, including the owner`);
    }
    const taken = await pool.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [email]);
    if (taken.rowCount) throw httpError(409, 'That email already has an account.');

    const branchId = req.body?.branchId || (await getMainBranchId(req.store.id));
    const branch = await branchOf(req, branchId);
    if (!branch.is_active) throw httpError(409, `The ${branch.name} branch is closed.`);

    // No one knows this password; the staff member sets theirs from the link.
    const unusable = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 12);
    const created = await pool.query(
      `INSERT INTO users (tenant_id, email, password_hash, full_name, role, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, full_name, role, is_active, created_at, branch_id`,
      [req.store.id, email, unusable, fullName, role, branch.id]
    );
    const user = created.rows[0];
    const { rawToken, expiresAt } = await createResetToken(user.id, SETUP_LINK_HOURS * 60);
    await noticeStaffChange(req.store.id, `Added ${fullName} (${email}) as a ${ROLES[role]} at ${branch.name}.`);
    setAudit(res, `Added staff ${email} as ${role} at ${branch.name}`);
    res.status(201).json({
      user: { ...user, branch_name: branch.name },
      setupLink: { url: resetLink(rawToken), expiresAt: expiresAt.toISOString() },
    });
  })
);

// ── Branches ────────────────────────────────────────────────────────────────

function branchInput(body = {}) {
  const name = cleanText(body.name, 80);
  if (body.name !== undefined && !name) throw httpError(400, 'Branch name must be 1 to 80 characters.');
  return { name, address: cleanText(body.address, 200), phone: cleanText(body.phone, 40) };
}

/** POST /api/admin/tenants/:tenantId/branches { name, address?, phone? } */
router.post(
  '/tenants/:tenantId/branches',
  guard,
  asyncHandler(async (req, res) => {
    const input = branchInput(req.body || {});
    if (!input.name) throw httpError(400, 'Branch name is required.');
    if (await branchNameTaken(req.store.id, input.name)) {
      throw httpError(409, `This store already has a branch named "${input.name}".`);
    }
    const limit = getLimit(req.store.subscription_tier, 'maxBranches');
    if (limit !== null && limit !== undefined && (await activeBranchCount(req.store.id)) >= limit) {
      throw planLimitError(req, `allows ${limit} branch${limit === 1 ? '' : 'es'}`);
    }
    const result = await pool.query(
      `INSERT INTO branches (tenant_id, name, address, phone)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.store.id, input.name, input.address || null, input.phone || null]
    );
    await noticeStoreChange(req.store.id, `Added a branch: ${input.name}.`);
    setAudit(res, `Added branch ${input.name}`);
    res.status(201).json({ branch: result.rows[0] });
  })
);

/**
 * PATCH /api/admin/tenants/:tenantId/branches/:branchId
 * { name?, address?, phone?, isActive? } — rename, change details, close or
 * reopen. The owner app's rules apply: the main branch stays open, a branch
 * with active staff can't close, and reopening counts against the plan.
 */
router.patch(
  '/tenants/:tenantId/branches/:branchId',
  guard,
  asyncHandler(async (req, res) => {
    const branch = await branchOf(req, req.params.branchId);
    const input = branchInput(req.body || {});
    const { isActive } = req.body || {};
    if (isActive !== undefined && typeof isActive !== 'boolean') throw httpError(400, 'isActive must be true or false.');

    const lines = [];
    if (input.name && input.name !== branch.name) {
      if (await branchNameTaken(req.store.id, input.name, branch.id)) {
        throw httpError(409, `This store already has a branch named "${input.name}".`);
      }
      lines.push(`Renamed the ${branch.name} branch to ${input.name}.`);
    }
    const label = input.name || branch.name;
    if (input.address !== undefined && input.address !== (branch.address || null)) {
      lines.push(input.address ? `Changed the address of ${label} to ${input.address}.` : `Removed the address of ${label}.`);
    }
    if (input.phone !== undefined && input.phone !== (branch.phone || null)) {
      lines.push(input.phone ? `Changed the phone number of ${label} to ${input.phone}.` : `Removed the phone number of ${label}.`);
    }
    if (isActive === false && branch.is_active) {
      const blocker = await branchCloseBlocker(branch);
      if (blocker) {
        const error = httpError(blocker.status, blocker.error);
        error.activeStaff = blocker.activeStaff;
        throw error;
      }
      lines.push(`Closed the ${label} branch. Its history is kept.`);
    }
    if (isActive === true && !branch.is_active) {
      const limit = getLimit(req.store.subscription_tier, 'maxBranches');
      if (limit !== null && limit !== undefined && (await activeBranchCount(req.store.id)) >= limit) {
        throw planLimitError(req, `allows ${limit} open branch${limit === 1 ? '' : 'es'}`);
      }
      lines.push(`Reopened the ${label} branch.`);
    }
    if (lines.length === 0) return res.json({ branch, changed: false });

    const result = await pool.query(
      `UPDATE branches SET
         name = COALESCE($2, name),
         address = CASE WHEN $3::boolean THEN $4 ELSE address END,
         phone = CASE WHEN $5::boolean THEN $6 ELSE phone END,
         is_active = COALESCE($7, is_active),
         updated_at = NOW()
       WHERE id = $1 AND tenant_id = $8
       RETURNING *`,
      [
        branch.id,
        input.name || null,
        input.address !== undefined, input.address || null,
        input.phone !== undefined, input.phone || null,
        typeof isActive === 'boolean' ? isActive : null,
        req.store.id,
      ]
    );
    for (const line of lines) await noticeStoreChange(req.store.id, line);
    setAudit(res, lines.join(' '));
    res.json({ branch: result.rows[0], changed: true });
  })
);

// ── Store details ───────────────────────────────────────────────────────────

/** PATCH /api/admin/tenants/:tenantId/store { businessName?, phone?, address? } */
router.patch(
  '/tenants/:tenantId/store',
  guard,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const name = cleanText(body.businessName, 120);
    if (body.businessName !== undefined && !name) throw httpError(400, 'The store name can\'t be empty.');
    const phone = cleanText(body.phone, 40);
    const address = cleanText(body.address, 240);
    const store = req.store;

    const lines = [];
    if (name && name !== store.business_name) lines.push(`Changed the store name from ${store.business_name} to ${name}.`);
    if (phone !== undefined && phone !== (store.phone || null)) {
      lines.push(phone ? `Changed the store phone number to ${phone}.` : 'Removed the store phone number.');
    }
    if (address !== undefined && address !== (store.address || null)) {
      lines.push(address ? `Changed the store address to ${address}.` : 'Removed the store address.');
    }
    if (lines.length === 0) return res.json({ tenant: store, changed: false });

    const result = await pool.query(
      `UPDATE tenants SET
         business_name = COALESCE($2, business_name),
         phone = CASE WHEN $3::boolean THEN $4 ELSE phone END,
         address = CASE WHEN $5::boolean THEN $6 ELSE address END,
         updated_at = NOW()
       WHERE id = $1
       RETURNING id, business_name, phone, address`,
      [store.id, name || null, phone !== undefined, phone || null, address !== undefined, address || null]
    );
    for (const line of lines) await noticeStoreChange(store.id, line);
    setAudit(res, lines.join(' '));
    res.json({ tenant: result.rows[0], changed: true });
  })
);

// ── Shifts ──────────────────────────────────────────────────────────────────

/** GET /api/admin/tenants/:tenantId/shifts?branchId=&startDate=&endDate= */
router.get(
  '/tenants/:tenantId/shifts',
  guard,
  asyncHandler(async (req, res) => {
    res.json(await shiftHistory(req.store.id, await branchFilter(req), req.query));
  })
);

/**
 * POST /api/admin/tenants/:tenantId/shifts/:shiftId/close { reason, phoneLost? }
 * Closes a shift someone left open, without a cash count, as the owner can.
 * While a phone still has checkout, phoneLost: true is needed, for a phone
 * that is lost or not working. A reason is required.
 */
router.post(
  '/tenants/:tenantId/shifts/:shiftId/close',
  guard,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.shiftId)) throw httpError(404, 'Shift not found');
    const found = await pool.query(
      `SELECT s.*, b.name AS branch_name FROM shifts s JOIN branches b ON b.id = s.branch_id
       WHERE s.id = $1 AND s.tenant_id = $2`,
      [req.params.shiftId, req.store.id]
    );
    const shift = found.rows[0];
    if (!shift) throw httpError(404, 'Shift not found');
    const reason = cleanText(req.body?.reason, 300);
    if (!reason || reason.length < 5) throw httpError(400, 'Say why you are closing this shift (5 characters or more).');
    const phoneLost = req.body?.phoneLost === true;

    const row = await forceCloseShift(shift, { closedBy: null, closer: `the ${ADMIN_ACTOR_LABEL}`, reason, phoneLost });
    const who = shift.cashier_name || 'A cashier';
    const started = new Date(shift.started_at).toLocaleString('en-PH', {
      timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    });
    const line = phoneLost
      ? `Closed ${who}'s shift at ${shift.branch_name} (started ${started}) without its selling phone, which was reported lost or not working. Reason: ${reason}`
      : `Closed ${who}'s shift at ${shift.branch_name} (started ${started}) without a cash count. Reason: ${reason}`;
    await noticeStoreChange(req.store.id, line);
    setAudit(res, line);
    const { selling_device: _s, lost_device: _l, ...out } = row;
    res.json({ shift: out });
  })
);

// ── Expenses ────────────────────────────────────────────────────────────────

/** GET /api/admin/tenants/:tenantId/expenses?branchId=|shared&startDate=&endDate=&category=&page= */
router.get(
  '/tenants/:tenantId/expenses',
  guard,
  asyncHandler(async (req, res) => {
    const branchId = req.query.branchId === 'shared' ? 'shared' : await branchFilter(req);
    const list = await expenseList(req.store.id, { ...req.query, branchId }, ADMIN_ACTOR_LABEL);
    const categories = await pool.query(
      'SELECT DISTINCT category FROM expenses WHERE tenant_id = $1 AND category IS NOT NULL ORDER BY category',
      [req.store.id]
    );
    res.json({ ...list, categories: categories.rows.map((r) => r.category) });
  })
);

/** Validated expense fields from a request body; only the ones sent. */
async function expenseInput(req, body, { creating }) {
  const out = {};
  if (creating || body.title !== undefined) {
    out.title = cleanText(body.title, 200);
    if (!out.title) throw httpError(400, 'Enter what the expense was for.');
  }
  if (creating || body.amount !== undefined) {
    out.amount = money(body.amount);
    if (!(out.amount >= 0.01) || out.amount > 10000000) throw httpError(400, 'The amount must be more than ₱0.');
  }
  if (body.category !== undefined) out.category = cleanText(body.category, 60) || 'General';
  if (body.description !== undefined) out.description = cleanText(body.description, 500);
  if (creating || body.expenseDate !== undefined) {
    const day = body.expenseDate ? dateKey(body.expenseDate) : null;
    if (body.expenseDate && !day) throw httpError(400, 'Dates must look like 2026-12-31.');
    out.expenseDate = day || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }
  if (body.branchId !== undefined) {
    out.branch = !body.branchId || body.branchId === 'shared' ? null : await branchOf(req, body.branchId);
  }
  return out;
}

const branchLabel = (branch) => (branch ? branch.name : 'all branches (shared)');

/** POST /api/admin/tenants/:tenantId/expenses { title, amount, category?, description?, expenseDate?, branchId?|'shared' } */
router.post(
  '/tenants/:tenantId/expenses',
  guard,
  asyncHandler(async (req, res) => {
    const input = await expenseInput(req, req.body || {}, { creating: true });
    const branch = input.branch === undefined ? null : input.branch;
    const result = await pool.query(
      `INSERT INTO expenses (tenant_id, title, description, amount, category, expense_date, branch_id, recorded_by_admin)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [req.store.id, input.title, input.description || null, input.amount, input.category || 'General',
        input.expenseDate, branch?.id || null, req.admin.id]
    );
    const line = `Recorded an expense for ${branchLabel(branch)}: ${input.title}, ${peso(input.amount)} on ${input.expenseDate}.`;
    await noticeStoreChange(req.store.id, line);
    setAudit(res, line);
    res.status(201).json({ expense: result.rows[0] });
  })
);

async function expenseOf(req) {
  if (!isUuid(req.params.expenseId)) throw httpError(404, 'Expense not found');
  const result = await pool.query(
    `SELECT e.*, b.name AS branch_name FROM expenses e LEFT JOIN branches b ON b.id = e.branch_id
     WHERE e.id = $1 AND e.tenant_id = $2`,
    [req.params.expenseId, req.store.id]
  );
  if (!result.rows[0]) throw httpError(404, 'Expense not found');
  return result.rows[0];
}

const dayOf = (value) => (value instanceof Date
  ? new Date(value.getTime() + 8 * 3600000).toISOString().slice(0, 10)
  : String(value).slice(0, 10));

/** PATCH /api/admin/tenants/:tenantId/expenses/:expenseId — correct any field. */
router.patch(
  '/tenants/:tenantId/expenses/:expenseId',
  guard,
  asyncHandler(async (req, res) => {
    const expense = await expenseOf(req);
    const input = await expenseInput(req, req.body || {}, { creating: false });
    const changes = [];
    if (input.title !== undefined && input.title !== expense.title) changes.push(`title to "${input.title}"`);
    if (input.amount !== undefined && input.amount !== Number(expense.amount)) {
      changes.push(`amount from ${peso(expense.amount)} to ${peso(input.amount)}`);
    }
    if (input.category !== undefined && input.category !== expense.category) changes.push(`category to ${input.category}`);
    if (input.description !== undefined && input.description !== (expense.description || null)) changes.push('note');
    if (input.expenseDate !== undefined && input.expenseDate !== dayOf(expense.expense_date)) {
      changes.push(`date to ${input.expenseDate}`);
    }
    if (input.branch !== undefined && (input.branch?.id || null) !== (expense.branch_id || null)) {
      changes.push(`branch to ${branchLabel(input.branch)}`);
    }
    if (changes.length === 0) return res.json({ expense, changed: false });

    const result = await pool.query(
      `UPDATE expenses SET
         title = COALESCE($3, title),
         amount = COALESCE($4, amount),
         category = COALESCE($5, category),
         description = CASE WHEN $6::boolean THEN $7 ELSE description END,
         expense_date = COALESCE($8::date, expense_date),
         branch_id = CASE WHEN $9::boolean THEN $10::uuid ELSE branch_id END,
         recorded_by_admin = $11
       WHERE id = $1 AND tenant_id = $2
       RETURNING *`,
      [
        expense.id, req.store.id,
        input.title ?? null, input.amount ?? null, input.category ?? null,
        input.description !== undefined, input.description ?? null,
        input.expenseDate ?? null,
        input.branch !== undefined, input.branch?.id || null,
        req.admin.id,
      ]
    );
    const line = `Corrected the expense "${expense.title}" (${peso(expense.amount)}): changed the ${changes.join(', ')}.`;
    await noticeStoreChange(req.store.id, line);
    setAudit(res, line);
    res.json({ expense: result.rows[0], changed: true });
  })
);

/** DELETE /api/admin/tenants/:tenantId/expenses/:expenseId */
router.delete(
  '/tenants/:tenantId/expenses/:expenseId',
  guard,
  asyncHandler(async (req, res) => {
    const expense = await expenseOf(req);
    await pool.query('DELETE FROM expenses WHERE id = $1 AND tenant_id = $2', [expense.id, req.store.id]);
    const line = `Deleted the expense "${expense.title}" (${peso(expense.amount)} on ${dayOf(expense.expense_date)}, ${branchLabel(expense.branch_id ? { name: expense.branch_name } : null)}).`;
    await noticeStoreChange(req.store.id, line);
    setAudit(res, line, 'store.expense_deleted');
    res.json({ deleted: true });
  })
);

// ── Utang (read only, audit-logged) ─────────────────────────────────────────

/** GET /api/admin/tenants/:tenantId/utang?branchId= — who owes the store, and how much. */
router.get(
  '/tenants/:tenantId/utang',
  guard,
  asyncHandler(async (req, res) => {
    const data = await receivables(req.store.id, await branchFilter(req));
    await auditRead(req, 'store.utang_viewed', 'Viewed the store\'s utang list');
    res.json(data);
  })
);

/** GET /api/admin/tenants/:tenantId/utang/:customerId — one customer's credit and payments. */
router.get(
  '/tenants/:tenantId/utang/:customerId',
  guard,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.customerId)) throw httpError(404, 'Customer not found');
    const rows = await customerRows('c.id = $1 AND c.tenant_id = $2', [req.params.customerId, req.store.id]);
    if (!rows[0]) throw httpError(404, 'Customer not found');
    const data = await customerHistory(req.store.id, rows[0]);
    await auditRead(req, 'store.utang_customer_viewed', `Viewed the utang history of ${rows[0].name}`);
    res.json(data);
  })
);

// ── Sales and stock history (read only, audit-logged) ───────────────────────

/**
 * GET /api/admin/tenants/:tenantId/sales?branchId=&startDate=&endDate=
 * The store's sales list: one row per cashier per day per branch, as the
 * phones reported them, with totals and the best-selling products. The
 * default is the last 30 days.
 */
router.get(
  '/tenants/:tenantId/sales',
  guard,
  asyncHandler(async (req, res) => {
    const branchId = await branchFilter(req);
    const { startDate, endDate } = period(req.query, 30);
    const params = [req.store.id, startDate, endDate];
    const scope = branchId ? (params.push(branchId), `AND s.branch_id = $${params.length}`) : '';
    const [rows, products] = await Promise.all([
      pool.query(
        `SELECT s.id, s.summary_date, s.branch_id, b.name AS branch_name,
                COALESCE(s.cashier_name, u.full_name, 'Unknown cashier') AS cashier_name,
                s.transaction_count, s.items_sold_count,
                s.net_revenue::float AS revenue, s.gross_profit::float AS gross_profit,
                s.cash_sales::float AS cash_sales, s.gcash_sales::float AS gcash_sales,
                s.credit_sales::float AS credit_sales, s.other_payment_sales::float AS other_sales,
                s.discount_total::float AS discounts, s.refund_total::float AS refunds,
                s.received_at
         FROM cashier_daily_summaries s
         LEFT JOIN branches b ON b.id = s.branch_id
         LEFT JOIN users u ON u.id = s.cashier_user_id
         WHERE s.tenant_id = $1 AND s.summary_date BETWEEN $2 AND $3 ${scope}
         ORDER BY s.summary_date DESC, b.name, cashier_name
         LIMIT 500`,
        params
      ),
      pool.query(
        `SELECT p.product_name AS name, MAX(p.category) AS category,
                SUM(p.units_sold)::int AS units, SUM(p.sales_revenue)::float AS revenue
         FROM cashier_product_summaries p
         JOIN cashier_daily_summaries s ON s.id = p.cashier_summary_id
         WHERE p.tenant_id = $1 AND p.summary_date BETWEEN $2 AND $3 ${scope}
         GROUP BY p.product_name
         HAVING SUM(p.units_sold) > 0
         ORDER BY revenue DESC, units DESC
         LIMIT 10`,
        params
      ),
    ]);
    const list = rows.rows;
    const sum = (key) => money(list.reduce((s, r) => s + Number(r[key] || 0), 0));
    await auditRead(req, 'store.sales_viewed', `Viewed the store's sales from ${startDate} to ${endDate}`);
    res.json({
      period: { startDate, endDate },
      sales: list,
      totals: {
        days: new Set(list.map((r) => String(r.summary_date))).size,
        transactions: list.reduce((s, r) => s + r.transaction_count, 0),
        items: list.reduce((s, r) => s + r.items_sold_count, 0),
        revenue: sum('revenue'),
        grossProfit: sum('gross_profit'),
        cash: sum('cash_sales'),
        gcash: sum('gcash_sales'),
        credit: sum('credit_sales'),
      },
      topProducts: products.rows,
    });
  })
);

/**
 * GET /api/admin/tenants/:tenantId/products/:productId/movements?branchId=&limit=
 * Every recorded change to a product's stock (sales, restocks, counts,
 * returns, damage), newest first. Up to 500.
 */
router.get(
  '/tenants/:tenantId/products/:productId/movements',
  guard,
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.store.id, req.params.productId);
    if (!productId) throw httpError(404, 'Product not found');
    const product = await pool.query('SELECT name FROM live_products WHERE id = $1 AND tenant_id = $2', [productId, req.store.id]);
    if (!product.rows[0]) throw httpError(404, 'Product not found');
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
    const movements = await stockMovements(productId, await branchFilter(req), { limit });
    await auditRead(req, 'store.stock_history_viewed', `Viewed the stock history of ${product.rows[0].name}`);
    res.json({ product: { id: productId, name: product.rows[0].name }, movements });
  })
);

module.exports = router;
