const express = require('express');
const pool = require('../config/database');
const { authenticateForBilling, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { getPlan, planMatrix } = require('../config/plans');
const { upcomingPlanChange, upcomingRuleChange } = require('../services/plan-settings.service');
const {
  BILLING_POLICY,
  PENALTY_ACTIONS,
  VIOLATION_RULES,
} = require('../config/policies');
const { DAYS_OVERDUE_SQL, describeBilling, logStatusEvent } = require('../services/enforcement.service');
const {
  describeTaxProfile,
  getTaxSettings,
  planPricing,
  subscriptionPrice,
} = require('../services/tax.service');
const { buildInvoice, invoiceNumber } = require('../services/invoice.service');
const { scansThisMonth } = require('./stock-recognition.routes');
const { categoryFor } = require('../services/support.service');
const {
  PAYMENT_METHODS,
  getBillingSettings,
  submitPayment,
} = require('../services/billing.service');
const { assertCanMoveTo, describeChange } = require('../services/plan-change.service');

const router = express.Router();

// A store suspended for non-payment can still reach these, so it can pay.
router.use(authenticateForBilling);

// ── GET /api/subscription ──────────────────────────────────────────────────
// The store's plan, what it allows, current usage and billing status.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenantResult = await pool.query(
      `SELECT t.*, ${DAYS_OVERDUE_SQL} AS days_overdue,
              (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id = t.id) AS user_count
       FROM tenants t WHERE t.id = $1`,
      [req.tenantId]
    );
    const tenant = tenantResult.rows[0];
    const plan = getPlan(tenant.subscription_tier);

    const [howToPay, latestSubmission, planEnded, taxSettings] = await Promise.all([
      getBillingSettings(),
      pool.query(
        `SELECT * FROM payment_submissions WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 1`,
        [req.tenantId]
      ),
      // Rule B4 moved the store to Free in the last 30 days.
      tenant.subscription_tier === 'free'
        ? pool.query(
            `SELECT from_tier, created_at FROM tenant_status_events
             WHERE tenant_id = $1 AND event_type = 'downgraded_non_payment'
               AND created_at > NOW() - INTERVAL '30 days'
             ORDER BY created_at DESC LIMIT 1`,
            [req.tenantId]
          )
        : { rows: [] },
      getTaxSettings(),
    ]);
    const pricing = planPricing(taxSettings);
    const monthly = subscriptionPrice(plan.monthlyPrice, taxSettings);

    res.json({
      suspensionReason: tenant.subscription_status === 'suspended' ? tenant.suspension_reason : null,
      howToPay: { ...howToPay, methods: PAYMENT_METHODS },
      latestSubmission: latestSubmission.rows[0] || null,
      planEnded: planEnded.rows[0]
        ? {
            fromTier: planEnded.rows[0].from_tier,
            fromPlanName: getPlan(planEnded.rows[0].from_tier).name,
            at: planEnded.rows[0].created_at,
          }
        : null,
      plan: {
        tier: plan.tier,
        name: plan.name,
        monthlyPrice: plan.monthlyPrice,
        // One month with VAT: what the store pays.
        monthlyVat: monthly.vat,
        monthlyTotal: monthly.total,
        limits: plan.limits,
        features: plan.features,
      },
      pricing,
      // An edit an admin scheduled for this plan, if any: { effectiveOn,
      // monthlyPrice, changes }. The owner also gets a notice about it.
      upcomingPlanChange: upcomingPlanChange(tenant.subscription_tier),
      status: tenant.subscription_status,
      autoRenew: Boolean(tenant.auto_renew),
      startedAt: tenant.subscription_started_at,
      billing: describeBilling(tenant),
      usage: {
        users: tenant.user_count,
        photoScansThisMonth: await scansThisMonth(req.tenantId),
      },
      // Includes `complete` and `missing`, which the owner app's dashboard
      // uses to remind the owner until the BIR details are filled in.
      tax: describeTaxProfile(tenant),
      // The header of a sale's receipt in the cashier app.
      store: {
        name: tenant.business_name || null,
        address: tenant.address || null,
        phone: tenant.phone || null,
      },
    });
  })
);

// ── GET /api/subscription/payments ─────────────────────────────────────────
// The store's subscription payments (receipts), newest first.
router.get(
  '/payments',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const [payments, submissions] = await Promise.all([
      pool.query(
        `SELECT p.id, p.tier, p.months, p.amount, p.vat_amount, p.net_amount, p.period_start,
                p.period_end, p.method, p.reference, p.paid_at, s.purpose, s.from_tier
         FROM subscription_payments p
         LEFT JOIN payment_submissions s ON s.payment_id = p.id
         WHERE p.tenant_id = $1
         ORDER BY p.paid_at DESC LIMIT 36`,
        [req.tenantId]
      ),
      pool.query(
        `SELECT id, tier, months, amount, method, reference, paid_on, status, review_note,
                created_at, reviewed_at, purpose, from_tier
         FROM payment_submissions WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [req.tenantId]
      ),
    ]);
    res.json({
      payments: payments.rows.map((p) => ({ ...p, invoice_number: invoiceNumber(p.id) })),
      submissions: submissions.rows,
    });
  })
);

// ── POST /api/subscription/payment-submissions ─────────────────────────────
// The owner paid (e.g. by GCash) and sends the reference for confirmation.
router.post(
  '/payment-submissions',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const result = await submitPayment(req.tenantId, req.user.id, req.body || {});
    res.status(201).json({
      ...result,
      message: 'Payment sent. We will confirm it soon.',
    });
  })
);

// ── GET /api/subscription/change-check?tier=pro ────────────────────────────
// Before the owner pays for another plan: is it an upgrade or a downgrade,
// what it costs, and for a downgrade, what to reduce first.
router.get(
  '/change-check',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const tier = String(req.query.tier || '');
    if (!['free', 'pro', 'enterprise'].includes(tier)) {
      return res.status(400).json({ error: 'Choose the Free, Pro or Enterprise plan.' });
    }
    const current = await pool.query('SELECT subscription_tier FROM tenants WHERE id = $1', [req.tenantId]);
    const change = await describeChange(req.tenantId, current.rows[0]?.subscription_tier || 'free', tier);
    // What one month of the new plan costs with VAT.
    res.json({ ...change, price: subscriptionPrice(change.monthlyPrice, await getTaxSettings()) });
  })
);

// ── GET /api/subscription/plans ────────────────────────────────────────────
router.get(
  '/plans',
  asyncHandler(async (_req, res) => {
    res.json({ ...planMatrix(), pricing: planPricing(await getTaxSettings()) });
  })
);

// ── GET /api/subscription/policies ─────────────────────────────────────────
// The rules a store agrees to: billing timeline and violation penalties.
router.get('/policies', (_req, res) => {
  res.json({
    billing: BILLING_POLICY,
    // Retired rules stay on old records but no longer apply.
    violations: VIOLATION_RULES.filter((rule) => rule.active !== false).map((rule) => ({
      ...rule,
      penalties: rule.penalties.map((key) => PENALTY_ACTIONS[key].label),
    })),
    // A rule change that has been announced but hasn't started yet.
    upcomingRuleChange: upcomingRuleChange(),
  });
});

// ── PUT /api/subscription/auto-renew ───────────────────────────────────────
router.put(
  '/auto-renew',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const autoRenew = Boolean(req.body?.autoRenew);
    const result = await pool.query(
      `UPDATE tenants SET auto_renew = $2, updated_at = NOW()
       WHERE id = $1
       RETURNING subscription_tier, subscription_status, auto_renew`,
      [req.tenantId, autoRenew]
    );
    await logStatusEvent(pool, {
      tenantId: req.tenantId,
      eventType: autoRenew ? 'auto_renew_enabled' : 'auto_renew_disabled',
      fromTier: result.rows[0].subscription_tier,
      toTier: result.rows[0].subscription_tier,
      fromStatus: result.rows[0].subscription_status,
      toStatus: result.rows[0].subscription_status,
      reason: autoRenew ? 'Owner enabled renewal reminders/auto-renew.' : 'Owner turned off renewal.',
      actor: 'owner',
    });
    res.json({ autoRenew: result.rows[0].auto_renew });
  })
);

// ── POST /api/subscription/cancel ──────────────────────────────────────────
router.post(
  '/cancel',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const immediate = Boolean(req.body?.immediate);
    const reason = req.body?.reason ? String(req.body.reason).trim().slice(0, 300) : null;

    const currentRes = await pool.query(
      'SELECT subscription_tier, subscription_status FROM tenants WHERE id = $1',
      [req.tenantId]
    );
    const current = currentRes.rows[0];
    if (!current) return res.status(404).json({ error: 'Store not found' });
    if (current.subscription_tier === 'free') {
      return res.status(400).json({ error: 'Free plan does not have a paid subscription to cancel.' });
    }

    if (immediate) {
      await assertCanMoveTo(req.tenantId, current.subscription_tier, 'free');
      await pool.query(
        `UPDATE tenants
         SET subscription_tier = 'free',
             subscription_status = 'active',
             next_due_date = NULL,
             auto_renew = FALSE,
             updated_at = NOW()
         WHERE id = $1`,
        [req.tenantId]
      );
      await logStatusEvent(pool, {
        tenantId: req.tenantId,
        eventType: 'subscription_cancelled_to_free',
        fromTier: current.subscription_tier,
        toTier: 'free',
        fromStatus: current.subscription_status,
        toStatus: 'active',
        reason: reason || 'Owner downgraded immediately to the Free plan.',
        actor: 'owner',
      });
      return res.json({
        message: 'Subscription moved to the Free plan immediately.',
        tier: 'free',
        autoRenew: false,
      });
    }

    await pool.query(
      `UPDATE tenants SET auto_renew = FALSE, updated_at = NOW() WHERE id = $1`,
      [req.tenantId]
    );
    await logStatusEvent(pool, {
      tenantId: req.tenantId,
      eventType: 'subscription_cancel_scheduled',
      fromTier: current.subscription_tier,
      toTier: current.subscription_tier,
      fromStatus: current.subscription_status,
      toStatus: current.subscription_status,
      reason: reason || 'Owner turned off renewal; paid access remains until due date.',
      actor: 'owner',
    });

    res.json({
      message: 'Renewal cancelled. Your current plan stays active until the end of the billing period.',
      tier: current.subscription_tier,
      autoRenew: false,
    });
  })
);

// ── POST /api/subscription/activate-free ───────────────────────────────────
router.post(
  '/activate-free',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const currentRes = await pool.query(
      'SELECT subscription_tier, subscription_status FROM tenants WHERE id = $1',
      [req.tenantId]
    );
    const current = currentRes.rows[0];
    if (!current) return res.status(404).json({ error: 'Store not found' });
    if (current.subscription_status === 'suspended' || current.subscription_status === 'cancelled') {
      return res.status(403).json({ error: 'Account cannot activate Free plan while suspended or closed.' });
    }
    await assertCanMoveTo(req.tenantId, current.subscription_tier, 'free');

    await pool.query(
      `UPDATE tenants
       SET subscription_tier = 'free',
           subscription_status = 'active',
           subscription_started_at = COALESCE(subscription_started_at, NOW()),
           next_due_date = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [req.tenantId]
    );
    await logStatusEvent(pool, {
      tenantId: req.tenantId,
      eventType: 'free_plan_activated',
      fromTier: current.subscription_tier,
      toTier: 'free',
      fromStatus: current.subscription_status,
      toStatus: 'active',
      reason: 'Owner activated Free plan from customer portal.',
      actor: 'owner',
    });

    res.json({ message: 'Free plan activated.', tier: 'free', status: 'active' });
  })
);

// ── GET /api/subscription/invoices/:id ─────────────────────────────────────
router.get(
  '/invoices/:id',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const invoice = await buildInvoice(req.params.id, req.tenantId);
    if (!invoice) return res.status(404).json({ error: 'Invoice or receipt not found' });
    res.json({ invoice });
  })
);

// ── GET /api/subscription/activity ─────────────────────────────────────────
router.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const [events, downloads] = await Promise.all([
      pool.query(
        `SELECT id, event_type, from_tier, to_tier, from_status, to_status, reason, actor, created_at
         FROM tenant_status_events
         WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 25`,
        [req.tenantId]
      ),
      pool.query(
        `SELECT id, app_id, version, tier, created_at
         FROM download_logs
         WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [req.tenantId]
      ),
    ]);
    res.json({ events: events.rows, downloads: downloads.rows });
  })
);

// ── GET /api/subscription/devices ──────────────────────────────────────────
router.get(
  '/devices',
  asyncHandler(async (req, res) => {
    const [posDevices, sessions] = await Promise.all([
      pool.query(
        `SELECT
           COALESCE(NULLIF(device_id, ''), cashier_key) AS device_identifier,
           MAX(cashier_name) AS cashier_name,
           MAX(b.name) AS branch_name,
           MAX(received_at) AS last_sync_at,
           COUNT(*)::int AS sync_count
         FROM cashier_daily_summaries cds
         LEFT JOIN branches b ON b.id = cds.branch_id
         WHERE cds.tenant_id = $1
         GROUP BY COALESCE(NULLIF(device_id, ''), cashier_key)
         ORDER BY MAX(received_at) DESC
         LIMIT 20`,
        [req.tenantId]
      ),
      pool.query(
        `SELECT id, device_label, ip_address, last_used_at, created_at, expires_at
         FROM refresh_tokens
         WHERE user_id = $1 AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 20`,
        [req.user.id]
      ),
    ]);

    res.json({
      posDevices: posDevices.rows,
      sessions: sessions.rows,
    });
  })
);

// ── GET /api/subscription/support & POST /api/subscription/support ─────────
router.get(
  '/support',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT id, ticket_no, topic, category, priority, subject, message, status, created_at, resolution_remarks
       FROM support_requests
       WHERE tenant_id = $1
       ORDER BY created_at DESC LIMIT 20`,
      [req.tenantId]
    );
    res.json({ tickets: result.rows });
  })
);

router.post(
  '/support',
  asyncHandler(async (req, res) => {
    const topic = String(req.body?.topic || 'general').trim().slice(0, 60);
    const subject = String(req.body?.subject || '').trim().slice(0, 140);
    const message = String(req.body?.message || '').trim().slice(0, 2000);
    if (subject.length < 3 || message.length < 10) {
      return res.status(422).json({
        error: 'Enter a subject (3+ chars) and message (10+ chars).',
      });
    }
    const result = await pool.query(
      `INSERT INTO support_requests (tenant_id, user_id, name, email, topic, category, source, subject, message, last_activity_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'customer_portal', $7, $8, NOW())
       RETURNING id, ticket_no, topic, subject, status, created_at`,
      [req.tenantId, req.user.id, req.user.full_name, req.user.email, topic, categoryFor(topic), subject, message]
    );
    res.status(201).json({
      ticket: result.rows[0],
      message: 'Support ticket submitted.',
    });
  })
);

module.exports = router;
