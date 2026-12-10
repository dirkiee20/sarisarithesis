const express = require('express');
const pool = require('../config/database');
const { authenticateForBilling, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { getPlan, planMatrix } = require('../config/plans');
const {
  BILLING_POLICY,
  PENALTY_ACTIONS,
  VIOLATION_RULES,
  TAX_TYPES,
} = require('../config/policies');
const { DAYS_OVERDUE_SQL, describeBilling } = require('../services/enforcement.service');
const { scansThisMonth } = require('./stock-recognition.routes');
const {
  PAYMENT_METHODS,
  getBillingSettings,
  submitPayment,
} = require('../services/billing.service');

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

    const [howToPay, latestSubmission, planEnded] = await Promise.all([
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
    ]);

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
        limits: plan.limits,
        features: plan.features,
      },
      status: tenant.subscription_status,
      billing: describeBilling(tenant),
      usage: {
        users: tenant.user_count,
        photoScansThisMonth: await scansThisMonth(req.tenantId),
      },
      tax: {
        tin: tenant.tin,
        taxType: tenant.tax_type,
        taxTypeLabel: TAX_TYPES[tenant.tax_type]?.label || null,
        rdoCode: tenant.rdo_code,
        birCorNumber: tenant.bir_cor_number,
        businessPermitNumber: tenant.business_permit_number,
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
        `SELECT id, tier, months, amount, vat_amount, net_amount, period_start, period_end,
                method, reference, paid_at
         FROM subscription_payments WHERE tenant_id = $1
         ORDER BY paid_at DESC LIMIT 36`,
        [req.tenantId]
      ),
      pool.query(
        `SELECT id, tier, months, amount, method, reference, paid_on, status, review_note,
                created_at, reviewed_at
         FROM payment_submissions WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [req.tenantId]
      ),
    ]);
    res.json({ payments: payments.rows, submissions: submissions.rows });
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

// ── GET /api/subscription/plans ────────────────────────────────────────────
router.get('/plans', (_req, res) => {
  res.json(planMatrix());
});

// ── GET /api/subscription/policies ─────────────────────────────────────────
// The rules a store agrees to: billing timeline and violation penalties.
router.get('/policies', (_req, res) => {
  res.json({
    billing: BILLING_POLICY,
    violations: VIOLATION_RULES.map((rule) => ({
      ...rule,
      penalties: rule.penalties.map((key) => PENALTY_ACTIONS[key].label),
    })),
  });
});

module.exports = router;
