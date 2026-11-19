const express = require('express');
const pool = require('../config/database');
const { authenticate } = require('../middleware/auth.middleware');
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

const router = express.Router();
router.use(authenticate);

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

    res.json({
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
