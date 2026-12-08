const express = require('express');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { upgradeError } = require('../middleware/plan.middleware');
const { getLimit, getPlan } = require('../config/plans');
const { findBranch } = require('../services/branch-scope');
const { latestInventorySelect } = require('../services/summary.service');

const router = express.Router();
router.use(authenticate);

function dateParam(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null;
}

async function activeBranchCount(tenantId) {
  const result = await pool.query(
    'SELECT COUNT(*)::int AS count FROM branches WHERE tenant_id = $1 AND is_active',
    [tenantId]
  );
  return result.rows[0].count;
}

function branchLimitError(res, req, limit) {
  const plan = getPlan(req.user.subscription_tier);
  return upgradeError(res, {
    feature: null,
    tier: req.user.subscription_tier,
    message: `The ${plan.name} plan allows ${limit} branch${limit === 1 ? '' : 'es'}. Upgrade your plan to open more.`,
  });
}

// ── GET /api/branches ──────────────────────────────────────────────────────
// Owners see every branch; managers see their own. Includes each branch's
// staff count, sales for today and this week, and latest stock alerts.
// Optional ?todayDate=YYYY-MM-DD&weekStartDate=YYYY-MM-DD (the phone's dates).
router.get(
  '/',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const todayDate = dateParam(req.query.todayDate);
    const weekStartDate = dateParam(req.query.weekStartDate);
    const params = [req.tenantId, todayDate, weekStartDate];
    let ownBranchFilter = '';
    if (req.user.role !== 'owner') {
      params.push(req.user.branch_id);
      ownBranchFilter = `AND b.id = $${params.length}`;
    }

    const result = await pool.query(
      `SELECT
         b.*,
         COALESCE(staff.staff_count, 0)::int AS staff_count,
         COALESCE(staff.active_staff, 0)::int AS active_staff,
         COALESCE(sales.today_sales, 0)::float AS today_sales,
         COALESCE(sales.today_transactions, 0)::int AS today_transactions,
         COALESCE(sales.week_sales, 0)::float AS week_sales,
         COALESCE(sales.week_profit, 0)::float AS week_profit,
         sales.last_sync_at,
         COALESCE(inv.product_count, 0)::int AS product_count,
         COALESCE(inv.low_stock_count, 0)::int AS low_stock_count,
         COALESCE(inv.out_of_stock_count, 0)::int AS out_of_stock_count
       FROM branches b
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS staff_count, COUNT(*) FILTER (WHERE u.is_active) AS active_staff
         FROM users u WHERE u.branch_id = b.id
       ) staff ON TRUE
       LEFT JOIN LATERAL (
         SELECT
           SUM(net_revenue) FILTER (WHERE summary_date = COALESCE($2::date, CURRENT_DATE)) AS today_sales,
           SUM(transaction_count) FILTER (WHERE summary_date = COALESCE($2::date, CURRENT_DATE)) AS today_transactions,
           SUM(net_revenue) FILTER (WHERE summary_date >= COALESCE($3::date, DATE_TRUNC('week', CURRENT_DATE)::date)) AS week_sales,
           SUM(gross_profit) FILTER (WHERE summary_date >= COALESCE($3::date, DATE_TRUNC('week', CURRENT_DATE)::date)) AS week_profit,
           MAX(received_at) AS last_sync_at
         FROM cashier_daily_summaries s
         WHERE s.branch_id = b.id
           AND s.summary_date >= LEAST(
             COALESCE($3::date, DATE_TRUNC('week', CURRENT_DATE)::date),
             COALESCE($2::date, CURRENT_DATE)
           )
       ) sales ON TRUE
       LEFT JOIN LATERAL (
         SELECT ${latestInventorySelect('latest')}
         FROM cashier_daily_summaries latest
         WHERE latest.branch_id = b.id AND latest.inventory_summary <> '{}'::jsonb
         ORDER BY latest.summary_date DESC, latest.received_at DESC
         LIMIT 1
       ) inv ON TRUE
       WHERE b.tenant_id = $1 ${ownBranchFilter}
       ORDER BY b.is_main DESC, b.is_active DESC, b.name ASC`,
      params
    );

    const limit = getLimit(req.user.subscription_tier, 'maxBranches');
    const active = result.rows.filter((b) => b.is_active).length;
    res.json({
      branches: result.rows,
      limit: { maxBranches: limit, activeBranches: active, canAddMore: limit === null || active < limit },
    });
  })
);

const branchValidators = [
  body('name').optional().trim().isLength({ min: 1, max: 80 }).withMessage('Branch name must be 1 to 80 characters'),
  body('address').optional({ nullable: true }).trim().isLength({ max: 200 }),
  body('phone').optional({ nullable: true }).trim().isLength({ max: 40 }),
];

async function nameTaken(tenantId, name, exceptId = null) {
  const result = await pool.query(
    `SELECT 1 FROM branches
     WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [tenantId, name, exceptId]
  );
  return result.rows.length > 0;
}

// ── POST /api/branches ─────────────────────────────────────────────────────
router.post(
  '/',
  requireRole('owner'),
  [body('name').trim().notEmpty().withMessage('Branch name is required'), ...branchValidators],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });

    const { name, address, phone } = req.body;
    if (await nameTaken(req.tenantId, name)) {
      return res.status(409).json({ error: `You already have a branch named "${name}".` });
    }

    const limit = getLimit(req.user.subscription_tier, 'maxBranches');
    if (limit !== null && (await activeBranchCount(req.tenantId)) >= limit) {
      return branchLimitError(res, req, limit);
    }

    const result = await pool.query(
      `INSERT INTO branches (tenant_id, name, address, phone)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.tenantId, name, address || null, phone || null]
    );
    res.status(201).json({ branch: result.rows[0], message: 'Branch added' });
  })
);

// ── PUT /api/branches/:id ──────────────────────────────────────────────────
// Rename, change details, or close/reopen a branch. Closing keeps its history.
router.put(
  '/:id',
  requireRole('owner'),
  [...branchValidators, body('isActive').optional().isBoolean()],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });

    const branch = await findBranch(req.tenantId, req.params.id);
    if (!branch) return res.status(404).json({ error: 'Branch not found' });

    const { name, address, phone, isActive } = req.body;
    if (name && (await nameTaken(req.tenantId, name, branch.id))) {
      return res.status(409).json({ error: `You already have a branch named "${name}".` });
    }

    if (isActive === false && branch.is_active) {
      if (branch.is_main) {
        return res.status(409).json({ error: 'The main branch cannot be closed.' });
      }
      const staff = await pool.query(
        'SELECT COUNT(*)::int AS count FROM users WHERE branch_id = $1 AND is_active',
        [branch.id]
      );
      if (staff.rows[0].count > 0) {
        return res.status(409).json({
          error: `Move or deactivate this branch's ${staff.rows[0].count} active staff before closing it.`,
          activeStaff: staff.rows[0].count,
        });
      }
    }
    if (isActive === true && !branch.is_active) {
      const limit = getLimit(req.user.subscription_tier, 'maxBranches');
      if (limit !== null && (await activeBranchCount(req.tenantId)) >= limit) {
        return branchLimitError(res, req, limit);
      }
    }

    const result = await pool.query(
      `UPDATE branches SET
         name = COALESCE($1, name),
         address = CASE WHEN $2::boolean THEN $3 ELSE address END,
         phone = CASE WHEN $4::boolean THEN $5 ELSE phone END,
         is_active = COALESCE($6, is_active),
         updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [
        name || null,
        address !== undefined, address || null,
        phone !== undefined, phone || null,
        typeof isActive === 'boolean' ? isActive : null,
        branch.id,
      ]
    );
    res.json({ branch: result.rows[0], message: 'Branch updated' });
  })
);

module.exports = router;
