const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { authenticateAdmin, limitSupportRole } = require('../middleware/auth.middleware');
const { writeAudit } = require('../services/audit.service');
const { asyncHandler } = require('../middleware/error.middleware');
const { latestInventoryAggregateSql, findBranch } = require('../services/branch-scope');
const { getTenantSignals } = require('../services/summary-insights.service');
const { runJob } = require('../services/system-monitor.service');
const { getPlatformAiInsights, getTenantAiInsights } = require('../services/ai-insights.service');
const { getPlan, planMatrix } = require('../config/plans');
const {
  BILLING_POLICY,
  PENALTY_ACTIONS,
  VIOLATION_RULES,
  VIOLATION_POLICY,
  TAX_TYPES,
} = require('../config/policies');
const {
  DAYS_OVERDUE_SQL,
  dateKey,
  describeBilling,
  logStatusEvent,
  paymentStart,
  recordPayment,
  recordViolation,
  resolveViolation,
  runEnforcement,
} = require('../services/enforcement.service');
const {
  confirmSubmission,
  getBillingSettings,
  rejectSubmission,
  saveBillingSettings,
} = require('../services/billing.service');
const {
  getTaxSettings,
  planPricing,
  saveTaxSettings,
  saveTaxProfile,
  describeTaxProfile,
} = require('../services/tax.service');
const { buildInvoice } = require('../services/invoice.service');
const {
  getPlanSettings,
  getRuleSettings,
  listSettingsHistory,
  savePlanSettings,
  saveRuleSettings,
  cancelScheduledRuleChange,
  storeCounts,
  cancelScheduledPlanChange,
} = require('../services/plan-settings.service');
const {
  buildReport,
  getTenantProducts,
  listReports,
  storeTaxSummary,
} = require('../services/admin-reports.service');

const router = express.Router();

// Today's date in the Philippines, where the stores are (YYYY-MM-DD).
const manilaDateKey = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date());

// ── POST /api/admin/auth/login ─────────────────────────────────────────────
router.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const result = await pool.query(
      'SELECT * FROM platform_admins WHERE email = $1 AND is_active = TRUE',
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const admin = result.rows[0];
    const valid = await bcrypt.compare(password, admin.password_hash);
    if (!valid) {
      writeAudit({
        adminId: admin.id,
        adminEmail: admin.email,
        action: 'admin.sign_in_failed',
        method: 'POST',
        path: '/api/admin/auth/login',
        statusCode: 401,
        targetType: 'admin',
        targetId: admin.id,
        summary: 'Wrong password',
        ip: req.ip,
      });
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    await pool.query('UPDATE platform_admins SET last_login_at = NOW() WHERE id = $1', [admin.id]);
    writeAudit({
      adminId: admin.id,
      adminEmail: admin.email,
      action: 'admin.signed_in',
      method: 'POST',
      path: '/api/admin/auth/login',
      statusCode: 200,
      targetType: 'admin',
      targetId: admin.id,
      ip: req.ip,
    });

    const token = jwt.sign(
      { adminId: admin.id, type: 'platform_admin' },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.json({
      token,
      admin: { id: admin.id, email: admin.email, fullName: admin.full_name, role: admin.role || 'super_admin' },
    });
  })
);

// All routes below require platform admin auth. Support admins can read
// everything but change only support tickets (see limitSupportRole).
router.use(authenticateAdmin);
router.use(limitSupportRole);

// ── GET /api/admin/tenants ─────────────────────────────────────────────────
router.get(
  '/tenants',
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 20, search, tier, status } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const params = [];
    let whereClause = 'WHERE 1=1';
    let paramIndex = 1;

    if (search) {
      whereClause += ` AND (t.business_name ILIKE $${paramIndex} OR t.owner_email ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }
    if (tier) {
      whereClause += ` AND t.subscription_tier = $${paramIndex++}`;
      params.push(tier);
    }
    if (status) {
      whereClause += ` AND t.subscription_status = $${paramIndex++}`;
      params.push(status);
    }

    const { billing } = req.query;
    if (['active', 'upcoming', 'overdue'].includes(billing)) {
      whereClause += " AND t.archived_at IS NULL AND t.subscription_tier <> 'free'";
      if (billing === 'overdue') {
        whereClause += " AND t.subscription_status IN ('active', 'suspended') AND t.next_due_date < CURRENT_DATE";
      } else {
        whereClause += " AND t.subscription_status = 'active'";
        if (billing === 'upcoming') whereClause += ' AND t.next_due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 30';
      }
    }
    const byDueDate = billing === 'upcoming' || billing === 'overdue';
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM tenants t ${whereClause}`, params
    );

    const tenantsResult = await pool.query(
      `SELECT
         t.*,
         ${DAYS_OVERDUE_SQL} AS days_overdue,
         (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) AS user_count,
         (SELECT COUNT(*) FROM branches br WHERE br.tenant_id = t.id AND br.is_active) AS branch_count,
         (SELECT COUNT(*) FROM tenant_violations v
           WHERE v.tenant_id = t.id AND v.status = 'open') AS open_violations,
         COALESCE(summary.transaction_count, 0) AS transaction_count,
         COALESCE(summary.total_revenue, 0) AS total_revenue,
         COALESCE(summary.gross_profit, 0) AS gross_profit,
         COALESCE(summary.total_expenses, 0) AS total_expenses,
         COALESCE(summary.reporting_cashiers, 0) AS reporting_cashiers,
         summary.latest_summary_at,
         COALESCE(inventory.product_count, 0) AS product_count,
         COALESCE(inventory.low_stock_count, 0) AS low_stock_count
       FROM tenants t
       LEFT JOIN v_store_summary_totals summary ON summary.tenant_id = t.id
       LEFT JOIN LATERAL (${latestInventoryAggregateSql('t.id')}) inventory ON TRUE
       ${whereClause}
       ORDER BY ${byDueDate ? 't.next_due_date ASC' : 't.created_at DESC'}, t.id
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, parseInt(limit), offset]
    );

    res.json({
      tenants: tenantsResult.rows.map((row) => ({
        ...row,
        billing: describeBilling(row),
      })),
      pagination: {
        total: parseInt(countResult.rows[0].count),
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(parseInt(countResult.rows[0].count) / parseInt(limit)),
      },
    });
  })
);

// ── GET /api/admin/users ───────────────────────────────────────────────────
router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 20, search, role, status } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const params = [];
    let whereClause = 'WHERE 1=1';
    let paramIndex = 1;

    if (search) {
      whereClause += ` AND (
        u.full_name ILIKE $${paramIndex}
        OR u.email ILIKE $${paramIndex}
        OR t.business_name ILIKE $${paramIndex}
      )`;
      params.push(`%${search}%`);
      paramIndex++;
    }

    if (role) {
      whereClause += ` AND u.role = $${paramIndex++}`;
      params.push(role);
    }

    if (status === 'active') {
      whereClause += ` AND u.is_active = TRUE`;
    } else if (status === 'inactive') {
      whereClause += ` AND u.is_active = FALSE`;
    }

    const countResult = await pool.query(
      `SELECT COUNT(*) AS count
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       ${whereClause}`,
      params
    );

    const usersResult = await pool.query(
      `SELECT
         u.id,
         u.email,
         u.full_name,
         u.role,
         u.is_active,
         u.last_login_at,
         u.created_at,
         u.tenant_id,
         t.business_name,
         t.subscription_tier,
         t.subscription_status
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       ${whereClause}
       ORDER BY
         u.last_login_at DESC NULLS LAST,
         u.created_at DESC,
         u.full_name ASC
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, parseInt(limit), offset]
    );

    const statsResult = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM users) AS total_users,
        (SELECT COUNT(*) FROM users WHERE is_active = TRUE) AS active_users,
        (SELECT COUNT(*) FROM users WHERE is_active = FALSE) AS inactive_users,
        (SELECT COUNT(*) FROM users WHERE role = 'owner') AS owners,
        (SELECT COUNT(*) FROM users WHERE role = 'manager') AS managers,
        (SELECT COUNT(*) FROM users WHERE role = 'cashier') AS cashiers,
        (SELECT COUNT(*) FROM users WHERE last_login_at >= NOW() - INTERVAL '7 days') AS recent_logins_7d
    `);

    res.json({
      users: usersResult.rows,
      pagination: {
        total: parseInt(countResult.rows[0].count),
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(parseInt(countResult.rows[0].count) / parseInt(limit)),
      },
      stats: statsResult.rows[0],
    });
  })
);

// ── GET /api/admin/tenants/:id ─────────────────────────────────────────────
router.get(
  '/tenants/:id',
  asyncHandler(async (req, res) => {
    const tenantResult = await pool.query(
      `SELECT t.*, ${DAYS_OVERDUE_SQL} AS days_overdue FROM tenants t WHERE t.id = $1`,
      [req.params.id]
    );
    if (tenantResult.rows.length === 0) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    const [paymentsResult, violationsResult, eventsResult, submissionsResult] = await Promise.all([
      pool.query(
        `SELECT p.*, s.purpose, s.from_tier
         FROM subscription_payments p
         LEFT JOIN payment_submissions s ON s.payment_id = p.id
         WHERE p.tenant_id = $1
         ORDER BY p.paid_at DESC LIMIT 50`,
        [req.params.id]
      ),
      pool.query(
        // owner_seen_at: when the owner opened the notice in the owner app.
        `SELECT v.*,
                (SELECT n.read_at FROM owner_notifications n
                  WHERE n.violation_id = v.id AND n.kind = 'violation_recorded'
                  ORDER BY n.created_at LIMIT 1) AS owner_seen_at
         FROM tenant_violations v WHERE v.tenant_id = $1
         ORDER BY v.created_at DESC`,
        [req.params.id]
      ),
      pool.query(
        `SELECT * FROM tenant_status_events WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 30`,
        [req.params.id]
      ),
      pool.query(
        `SELECT s.*, EXISTS (SELECT 1 FROM payment_receipts r WHERE r.submission_id = s.id) AS has_receipt
         FROM payment_submissions s WHERE s.tenant_id = $1
         ORDER BY s.created_at DESC LIMIT 20`,
        [req.params.id]
      ),
    ]);

    const usersResult = await pool.query(
      `SELECT u.id, u.email, u.full_name, u.role, u.is_active, u.last_login_at,
              u.created_at, u.branch_id, b.name AS branch_name
       FROM users u
       LEFT JOIN branches b ON b.id = u.branch_id
       WHERE u.tenant_id = $1
       ORDER BY b.is_main DESC NULLS FIRST, b.name, u.role`, [req.params.id]
    );

    const branchesResult = await pool.query(
      `SELECT b.id, b.name, b.address, b.phone, b.is_main, b.is_active, b.created_at,
              (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id)::int AS staff_count,
              COALESCE(SUM(s.transaction_count), 0)::int AS transactions,
              COALESCE(SUM(s.net_revenue), 0)::float AS total_revenue,
              COALESCE(SUM(s.net_revenue) FILTER (WHERE s.summary_date >= CURRENT_DATE - 29), 0)::float AS revenue_30d,
              MAX(s.received_at) AS last_sync_at
       FROM branches b
       LEFT JOIN cashier_daily_summaries s ON s.branch_id = b.id
       WHERE b.tenant_id = $1
       GROUP BY b.id
       ORDER BY b.is_main DESC, b.is_active DESC, b.name`,
      [req.params.id]
    );

    const statsResult = await pool.query(
      `SELECT
         COALESCE(summary.transaction_count, 0) AS transactions,
         COALESCE(summary.total_revenue, 0) AS total_revenue,
         COALESCE(summary.gross_profit, 0) AS gross_profit,
         COALESCE(summary.total_expenses, 0) AS expenses,
         COALESCE(summary.reporting_cashiers, 0) AS reporting_cashiers,
         summary.latest_summary_at,
         COALESCE((SELECT COUNT(*) FILTER (WHERE NOT is_deleted) FROM live_products
                   WHERE tenant_id = t.id HAVING COUNT(*) > 0), inventory.product_count, 0) AS products,
         COALESCE(inventory.low_stock_count, 0) AS low_stock_count,
         COALESCE(inventory.out_of_stock_count, 0) AS out_of_stock_count
       FROM tenants t
       LEFT JOIN v_store_summary_totals summary ON summary.tenant_id = t.id
       LEFT JOIN LATERAL (${latestInventoryAggregateSql('t.id')}) inventory ON TRUE
       WHERE t.id = $1`,
      [req.params.id]
    );

    const tenant = tenantResult.rows[0];
    const plan = getPlan(tenant.subscription_tier);
    res.json({
      tenant,
      users: usersResult.rows,
      branches: branchesResult.rows,
      stats: statsResult.rows[0],
      plan: {
        tier: plan.tier,
        name: plan.name,
        monthlyPrice: plan.monthlyPrice,
        limits: plan.limits,
        features: plan.features,
      },
      billing: describeBilling(tenant),
      paymentStart: paymentStart(tenant),
      // Plan prices with VAT, for the Record payment form.
      pricing: planPricing(await getTaxSettings()),
      payments: paymentsResult.rows,
      submissions: submissionsResult.rows,
      violations: violationsResult.rows.map((v) => ({
        ...v,
        actionLabel: PENALTY_ACTIONS[v.action]?.label || v.action,
        rule: VIOLATION_RULES.find((rule) => rule.code === v.rule_code) || null,
      })),
      events: eventsResult.rows,
    });
  })
);

router.get(
  '/tenants/:id/ai-insights',
  asyncHandler(async (req, res) => {
    const tenantResult = await pool.query(
      'SELECT id, business_name, subscription_tier, subscription_status FROM tenants WHERE id = $1',
      [req.params.id]
    );

    if (tenantResult.rows.length === 0) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    const insights = await getTenantAiInsights(req.params.id);

    res.json({
      tenant: tenantResult.rows[0],
      ...insights,
    });
  })
);

// ── PATCH /api/admin/tenants/:id/subscription ──────────────────────────────
// Manual plan or status change. Billing dates follow the plan: moving to a
// paid plan starts a billing cycle due today (the grace period applies),
// moving to Free stops billing.
// ── DELETE /api/admin/tenants/:id ──────────────────────────────────────────
// Permanently removes a store and everything that belongs to it: staff
// accounts, branches, products, stock, sales, utang, shifts and billing.
// The caller must send the store's exact name as { confirm } to go ahead.
router.delete(
  '/tenants/:id',
  asyncHandler(async (req, res) => {
    const existing = await pool.query('SELECT id, business_name FROM tenants WHERE id = $1', [req.params.id]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ error: 'Tenant not found' });
    }
    const name = existing.rows[0].business_name;
    const confirm = typeof req.body?.confirm === 'string' ? req.body.confirm.trim() : '';
    if (confirm !== name.trim()) {
      return res.status(400).json({ error: 'Type the store name exactly to delete it.' });
    }
    // Every store table cascades from tenants, so one delete removes it all.
    await pool.query('DELETE FROM tenants WHERE id = $1', [req.params.id]);
    console.log(`[admin] ${req.admin?.email || 'admin'} deleted store "${name}" (${req.params.id})`);
    res.json({ deleted: true, id: req.params.id, businessName: name });
  })
);

router.patch(
  '/tenants/:id/subscription',
  asyncHandler(async (req, res) => {
    const { tier, status, reason, nextDueDate, freeEndsOn } = req.body;
    // The owner hears about the change unless the admin says not to.
    const notifyOwner = req.body.notifyOwner !== false;

    const allowed_tiers = ['free', 'pro', 'enterprise'];
    const allowed_statuses = ['active', 'inactive', 'suspended', 'cancelled'];
    const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

    if (tier && !allowed_tiers.includes(tier)) {
      return res.status(400).json({ error: 'Invalid tier' });
    }
    if (status && !allowed_statuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    if (!tier && !status) {
      return res.status(400).json({ error: 'Provide a tier and/or status to change' });
    }
    if (nextDueDate !== undefined && nextDueDate !== null && !isDate(nextDueDate)) {
      return res.status(400).json({ error: 'Paid-until date must look like 2026-01-31.' });
    }
    if (freeEndsOn !== undefined && freeEndsOn !== null && !isDate(freeEndsOn)) {
      return res.status(400).json({ error: 'Free-until date must look like 2026-01-31.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        'SELECT * FROM tenants WHERE id = $1 FOR UPDATE',
        [req.params.id]
      );
      if (current.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Tenant not found' });
      }
      const before = current.rows[0];
      const nextTier = tier || before.subscription_tier;
      const today = dateKey(new Date());

      // Free: the admin may set when the free month ends. Moving a paid store
      // to Free starts a new free month unless a date is given.
      let nextFreeEndsOn = dateKey(before.free_ends_on);
      if (nextTier === 'free') {
        if (isDate(freeEndsOn)) nextFreeEndsOn = freeEndsOn;
        else if (before.subscription_tier !== 'free' || !nextFreeEndsOn) {
          const d = new Date();
          d.setMonth(d.getMonth() + 1);
          nextFreeEndsOn = dateKey(d);
        }
      }

      // A store paused because its free month ended opens again when the admin
      // gives it a paid plan or more free time, unless a status is chosen.
      let nextStatus = status || before.subscription_status;
      if (
        !status &&
        before.subscription_status === 'suspended' &&
        before.suspension_reason === 'free_ended' &&
        (nextTier !== 'free' || nextFreeEndsOn >= today)
      ) {
        nextStatus = 'active';
      }

      // A store paused for an unpaid bill opens again when the admin moves its
      // due date so it is no longer late enough to be suspended (rule B3),
      // unless the admin picks another status. The Change plan screen sends
      // the current status back, so an unchanged status counts as none.
      let liftedNonPayment = false;
      if (
        (!status || status === before.subscription_status) &&
        before.subscription_status === 'suspended' &&
        before.suspension_reason === 'non_payment' &&
        nextTier !== 'free' &&
        isDate(nextDueDate)
      ) {
        const late = await client.query(`SELECT (CURRENT_DATE - $1::date) AS days`, [nextDueDate]);
        if (Number(late.rows[0].days) < BILLING_POLICY.suspendAfterDays) {
          nextStatus = 'active';
          liftedNonPayment = true;
        }
      }

      const result = await client.query(
        `UPDATE tenants SET
           subscription_tier = $2::text,
           subscription_status = $3::text,
           next_due_date = CASE
             WHEN $2::text = 'free' THEN NULL
             WHEN $4::date IS NOT NULL THEN $4::date
             WHEN next_due_date IS NULL OR subscription_tier = 'free' THEN CURRENT_DATE
             ELSE next_due_date END,
           free_ends_on = $5::date,
           subscription_started_at = CASE
             WHEN $2::text <> 'free' THEN COALESCE(subscription_started_at, NOW())
             ELSE subscription_started_at END,
           suspension_reason = CASE
             WHEN $3::text = 'active' THEN NULL
             WHEN $3::text <> subscription_status THEN 'manual'
             ELSE suspension_reason END,
           suspended_until = CASE WHEN $3::text = 'active' THEN NULL ELSE suspended_until END,
           updated_at = NOW()
         WHERE id = $1
         RETURNING id, business_name, subscription_tier, subscription_status, next_due_date, free_ends_on`,
        [req.params.id, nextTier, nextStatus, isDate(nextDueDate) ? nextDueDate : null, nextFreeEndsOn]
      );
      const after = result.rows[0];
      const dates = nextTier === 'free'
        ? ` Free until ${dateKey(after.free_ends_on)}.`
        : ` Paid until ${dateKey(after.next_due_date)}.`;

      await logStatusEvent(client, {
        tenantId: req.params.id,
        eventType: 'manual_change',
        fromTier: before.subscription_tier,
        toTier: nextTier,
        fromStatus: before.subscription_status,
        toStatus: nextStatus,
        reason: (reason ? String(reason).slice(0, 400) : 'Changed by platform admin.') + dates +
          (liftedNonPayment ? ' The new due date is not late enough for suspension, so the store is active again.' : ''),
        actor: req.admin.email,
      });

      // Tell the owner app (notifications screen, and push where it is set
      // up) when the plan, status or paid-until/free-until date changed.
      const changed =
        before.subscription_tier !== after.subscription_tier ||
        before.subscription_status !== after.subscription_status ||
        dateKey(before.next_due_date) !== dateKey(after.next_due_date) ||
        dateKey(before.free_ends_on) !== dateKey(after.free_ends_on);
      if (notifyOwner && changed) {
        await client.query(
          `INSERT INTO owner_notifications (tenant_id, kind, data) VALUES ($1, 'subscription_changed', $2)`,
          [req.params.id, JSON.stringify({
            fromTier: before.subscription_tier,
            toTier: after.subscription_tier,
            fromStatus: before.subscription_status,
            toStatus: after.subscription_status,
            effectiveOn: manilaDateKey(),
            paidUntil: after.subscription_tier === 'free' ? null : dateKey(after.next_due_date),
            freeUntil: after.subscription_tier === 'free' ? dateKey(after.free_ends_on) : null,
          })]
        );
      }

      await client.query('COMMIT');
      res.json({ tenant: result.rows[0], liftedSuspension: liftedNonPayment, message: 'Subscription updated' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// ── GET /api/admin/tenants/:id/products ────────────────────────────────────
// Prefer live inventory. Older stores may only have cashier summaries.
router.get(
  '/tenants/:id/products',
  asyncHandler(async (req, res) => {
    const exists = await pool.query(
      'SELECT EXISTS (SELECT 1 FROM live_products WHERE tenant_id = $1) AS live FROM tenants WHERE id = $1',
      [req.params.id]
    );
    if (!exists.rowCount) return res.status(404).json({ error: 'Tenant not found' });
    const { search, category, stock, branchId } = req.query;
    if (branchId && !(await findBranch(req.params.id, branchId))) {
      return res.status(404).json({ error: 'Branch not found' });
    }
    res.json(await getTenantProducts(req.params.id, { search, category, stock, branchId, live: exists.rows[0].live }));
  })
);

// ── PATCH /api/admin/tenants/:id/tax ───────────────────────────────────────
router.patch(
  '/tenants/:id/tax',
  asyncHandler(async (req, res) => {
    // Same checks and columns as the owner's own Tax settings screen, so an
    // admin can check and correct what the owner entered.
    const tenant = await saveTaxProfile(req.params.id, req.body);
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }
    res.json({ tenant, tax: describeTaxProfile(tenant), message: 'Tax details updated' });
  })
);

// ── GET /api/admin/tenants/:id/tax-summary ─────────────────────────────────
router.get(
  '/tenants/:id/tax-summary',
  asyncHandler(async (req, res) => {
    // Same figures the owner sees in the owner app (GET /users/me/tax-summary).
    const summary = await storeTaxSummary(req.params.id, {
      startDate: req.query.startDate,
      endDate: req.query.endDate,
    });
    if (!summary) {
      return res.status(404).json({ error: 'Tenant not found' });
    }
    res.json({ ...summary, taxTypes: TAX_TYPES });
  })
);

// ── POST /api/admin/tenants/:id/payments ───────────────────────────────────
router.post(
  '/tenants/:id/payments',
  asyncHandler(async (req, res) => {
    const result = await recordPayment(req.params.id, req.body || {}, req.admin.id, { manual: true });
    res.status(201).json({ ...result, message: 'Payment recorded' });
  })
);

// ── POST /api/admin/tenants/:id/violations ─────────────────────────────────
router.post(
  '/tenants/:id/violations',
  asyncHandler(async (req, res) => {
    const result = await recordViolation(req.params.id, req.body || {}, req.admin.id);
    res.status(201).json({ ...result, message: 'Violation recorded' });
  })
);

// ── PATCH /api/admin/violations/:id ────────────────────────────────────────
router.patch(
  '/violations/:id',
  asyncHandler(async (req, res) => {
    const violation = await resolveViolation(req.params.id, req.body || {});
    res.json({ violation, message: 'Violation resolved' });
  })
);

// ── GET /api/admin/policies ────────────────────────────────────────────────
// Rules and guidelines, plan matrix and tax types in one payload.
router.get(
  '/policies',
  asyncHandler(async (_req, res) => {
    res.json({
      billing: BILLING_POLICY,
      penalties: PENALTY_ACTIONS,
      violations: VIOLATION_RULES,
      violationWindowMonths: VIOLATION_POLICY.windowMonths,
      plans: planMatrix(),
      taxTypes: TAX_TYPES,
    });
  })
);

// ── GET/PUT /api/admin/settings/plans ──────────────────────────────────────
// Plan prices, descriptions, limits and features. A save starts on the date
// the admin picks (effectiveOn): today applies at once, a later date waits as
// the scheduled change. Owners of affected stores get a notice, and every
// save is kept in the edit history.
router.get(
  '/settings/plans',
  asyncHandler(async (_req, res) => {
    res.json({ ...getPlanSettings(), storeCounts: await storeCounts(pool) });
  })
);

router.put(
  '/settings/plans',
  asyncHandler(async (req, res) => {
    const saved = await savePlanSettings(req.body || {}, req.admin);
    res.json({ ...saved, storeCounts: await storeCounts(pool) });
  })
);

// ── DELETE /api/admin/settings/plans/scheduled ─────────────────────────────
router.delete(
  '/settings/plans/scheduled',
  asyncHandler(async (req, res) => {
    const result = await cancelScheduledPlanChange(req.admin);
    res.json({ ...result, storeCounts: await storeCounts(pool) });
  })
);

// ── GET/PUT /api/admin/settings/rules ──────────────────────────────────────
// Late-payment steps, penalties and violation rules. Like plans, a save starts
// on the date the admin picks, and every open store's owner gets a notice.
router.get(
  '/settings/rules',
  asyncHandler(async (_req, res) => {
    res.json(getRuleSettings());
  })
);

router.put(
  '/settings/rules',
  asyncHandler(async (req, res) => {
    res.json(await saveRuleSettings(req.body || {}, req.admin));
  })
);

// ── DELETE /api/admin/settings/rules/scheduled ─────────────────────────────
router.delete(
  '/settings/rules/scheduled',
  asyncHandler(async (req, res) => {
    res.json(await cancelScheduledRuleChange(req.admin));
  })
);

// ── GET /api/admin/settings/history?key=plans|rules ────────────────────────
router.get(
  '/settings/history',
  asyncHandler(async (req, res) => {
    res.json({ history: await listSettingsHistory({ key: req.query.key, limit: req.query.limit }) });
  })
);

// ── Payment submissions (owners report a GCash/bank payment) ──────────────
router.get(
  '/payment-submissions',
  asyncHandler(async (req, res) => {
    const status = ['pending', 'confirmed', 'rejected'].includes(req.query.status)
      ? req.query.status
      : 'pending';
    const result = await pool.query(
      `SELECT s.*, t.business_name, t.subscription_tier AS current_tier,
              t.subscription_status, u.full_name AS submitted_by_name,
              EXISTS (SELECT 1 FROM payment_receipts r WHERE r.submission_id = s.id) AS has_receipt
       FROM payment_submissions s
       JOIN tenants t ON t.id = s.tenant_id
       LEFT JOIN users u ON u.id = s.submitted_by
       WHERE s.status = $1
       ORDER BY s.created_at ${status === 'pending' ? 'ASC' : 'DESC'}
       LIMIT 100`,
      [status]
    );
    res.json({ submissions: result.rows });
  })
);

// The receipt screenshot the owner attached, if any.
router.get(
  '/payment-submissions/:id/receipt',
  asyncHandler(async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ error: 'No screenshot' });
    const result = await pool.query(
      'SELECT mime, image FROM payment_receipts WHERE submission_id = $1',
      [req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'No screenshot was attached.' });
    res.set('Content-Type', result.rows[0].mime);
    res.set('Cache-Control', 'private, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(result.rows[0].image);
  })
);

router.post(
  '/payment-submissions/:id/confirm',
  asyncHandler(async (req, res) => {
    const result = await confirmSubmission(req.params.id, req.admin.id);
    res.json({ ...result, message: 'Payment confirmed' });
  })
);

router.post(
  '/payment-submissions/:id/reject',
  asyncHandler(async (req, res) => {
    const submission = await rejectSubmission(req.params.id, req.admin.id, req.body?.reason);
    res.json({ submission, message: 'Payment rejected' });
  })
);

// ── GET/PUT /api/admin/settings/billing ────────────────────────────────────
// How stores pay: GCash and bank details shown in the owner app.
router.get(
  '/settings/billing',
  asyncHandler(async (_req, res) => {
    res.json({ settings: await getBillingSettings() });
  })
);

router.put(
  '/settings/billing',
  asyncHandler(async (req, res) => {
    res.json({ settings: await saveBillingSettings(req.body || {}), message: 'Payment details saved' });
  })
);

// ── GET /api/admin/payments/:id/invoice ────────────────────────────────────
// The invoice for one confirmed payment, for the admin to view or print.
router.get(
  '/payments/:id/invoice',
  asyncHandler(async (req, res) => {
    const invoice = await buildInvoice(req.params.id);
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    res.json({ invoice });
  })
);

// ── GET/PUT /api/admin/settings/tax ────────────────────────────────────────
router.get(
  '/settings/tax',
  asyncHandler(async (_req, res) => {
    res.json({ settings: await getTaxSettings(), taxTypes: TAX_TYPES });
  })
);

router.put(
  '/settings/tax',
  asyncHandler(async (req, res) => {
    res.json({ settings: await saveTaxSettings(req.body || {}), message: 'Tax settings saved' });
  })
);

// ── POST /api/admin/enforcement/run ────────────────────────────────────────
// Applies the billing rules now instead of waiting for the hourly run.
router.post(
  '/enforcement/run',
  asyncHandler(async (_req, res) => {
    // Recorded as a manual run for the System health page.
    res.json(await runJob('subscription_enforcement', runEnforcement, 'manual'));
  })
);

// ── GET /api/admin/reports ─────────────────────────────────────────────────
router.get('/reports', (_req, res) => {
  res.json({ reports: listReports() });
});

router.get(
  '/reports/:type',
  asyncHandler(async (req, res) => {
    res.json(await buildReport(req.params.type, req.query));
  })
);

// ── GET /api/admin/platform-stats ──────────────────────────────────────────
router.get(
  '/platform-stats',
  asyncHandler(async (req, res) => {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM tenants) AS total_tenants,
        (SELECT COUNT(*) FROM tenants WHERE subscription_status = 'active') AS active_tenants,
        (SELECT COUNT(*) FROM tenants WHERE subscription_tier = 'free') AS free_tenants,
        (SELECT COUNT(*) FROM tenants WHERE subscription_tier = 'pro') AS pro_tenants,
        (SELECT COUNT(*) FROM tenants WHERE subscription_tier = 'enterprise') AS enterprise_tenants,
        (SELECT COUNT(*) FROM tenants WHERE subscription_status = 'suspended') AS suspended_tenants,
        (SELECT COUNT(*) FROM users) AS total_users,
        (SELECT COALESCE(SUM(transaction_count), 0) FROM cashier_daily_summaries) AS total_transactions,
        (SELECT COALESCE(SUM(net_revenue), 0) FROM cashier_daily_summaries) AS platform_total_revenue,
        (SELECT COALESCE(SUM(gross_profit), 0) FROM cashier_daily_summaries) AS platform_gross_profit,
        (SELECT COUNT(DISTINCT tenant_id) FROM cashier_daily_summaries) AS tenants_reporting,
        (SELECT COUNT(*) FROM tenants WHERE created_at >= NOW() - INTERVAL '30 days') AS new_tenants_30d,
        (SELECT COUNT(*) FROM tenants WHERE subscription_tier <> 'free'
           AND next_due_date < CURRENT_DATE AND subscription_status = 'active') AS past_due_tenants,
        (SELECT COUNT(*) FROM tenant_violations WHERE status = 'open') AS open_violations,
        (SELECT COUNT(*) FROM payment_submissions WHERE status = 'pending') AS pending_payments,
        (SELECT COALESCE(SUM(amount), 0) FROM subscription_payments
           WHERE paid_at >= date_trunc('month', NOW())) AS subscription_revenue_this_month
    `);

    // New signups per day (last 30 days)
    const signupTrend = await pool.query(`
      SELECT DATE(created_at) AS date, COUNT(*) AS count
      FROM tenants
      WHERE created_at >= NOW() - INTERVAL '30 days'
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `);

    res.json({
      stats: result.rows[0],
      signupTrend: signupTrend.rows,
    });
  })
);

router.get(
  '/ai/overview',
  asyncHandler(async (_req, res) => {
    const [insights, tenantSignals] = await Promise.all([getPlatformAiInsights(10), getTenantSignals(6)]);
    res.json({ ...insights, tenantSignals });
  })
);

// The support inbox moved to admin-platform.routes.js (ticket workflow).

module.exports = router;
