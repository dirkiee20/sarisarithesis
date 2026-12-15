const express = require('express');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { findBranch, resolveBranchScope } = require('../services/branch-scope');
const { ADMIN_ACTOR_LABEL } = require('../services/live-catalog');

const router = express.Router();
router.use(authenticate);

/**
 * The branch an expense is recorded against. Staff and managers record for
 * their own branch. Owners pick a branch, or "shared" / nothing for costs
 * shared by all branches (stored without a branch).
 */
async function expenseBranchId(req, requested) {
  if (req.user.role !== 'owner') return req.user.branch_id || null;
  if (!requested || requested === 'shared') return null;
  const branch = await findBranch(req.tenantId, String(requested));
  if (!branch) {
    const error = new Error('Branch not found');
    error.statusCode = 404;
    throw error;
  }
  return branch.id;
}

// ── GET /api/expenses ──────────────────────────────────────────────────────
// Expense lists and totals are for the owner and managers; cashiers only
// record payouts from the drawer (POST).
router.get(
  '/',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 20, startDate, endDate, category } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const params = [req.tenantId];
    // Columns are qualified with the `e` alias: users (joined below) also
    // has tenant_id, so unqualified names are ambiguous.
    let whereClause = 'WHERE e.tenant_id = $1';
    let paramIndex = 2;

    if (startDate) {
      whereClause += ` AND e.expense_date >= $${paramIndex}`;
      params.push(new Date(startDate));
      paramIndex++;
    }
    if (endDate) {
      whereClause += ` AND e.expense_date <= $${paramIndex}`;
      params.push(new Date(endDate + 'T23:59:59'));
      paramIndex++;
    }
    if (category) {
      whereClause += ` AND e.category = $${paramIndex}`;
      params.push(category);
      paramIndex++;
    }
    if (req.branchScope) {
      whereClause += ` AND e.branch_id = $${paramIndex}`;
      params.push(req.branchScope);
      paramIndex++;
    }

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM expenses e ${whereClause}`, params
    );
    const expResult = await pool.query(
      // An expense an admin recorded or corrected shows as the RetailPro team's.
      `SELECT e.*,
              COALESCE(u.full_name, CASE WHEN e.recorded_by_admin IS NOT NULL THEN $${paramIndex + 2}::text END) AS recorded_by_name,
              b.name AS branch_name
       FROM expenses e
       LEFT JOIN users u ON u.id = e.recorded_by
       LEFT JOIN branches b ON b.id = e.branch_id
       ${whereClause}
       ORDER BY e.expense_date DESC
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, parseInt(limit), offset, ADMIN_ACTOR_LABEL]
    );

    const total = parseInt(countResult.rows[0].count);

    res.json({
      expenses: expResult.rows,
      pagination: {
        total,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(total / parseInt(limit)),
      },
    });
  })
);

// ── POST /api/expenses ─────────────────────────────────────────────────────
router.post(
  '/',
  // A cashier has no authority to record expenses.
  requireRole('owner', 'manager'),
  [
    body('title').trim().notEmpty().withMessage('Title is required'),
    body('amount').isFloat({ min: 0.01 }).withMessage('Amount must be > 0'),
  ],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ errors: errors.array() });
    }

    const { title, description, amount, category, expenseDate, branchId } = req.body;
    const expenseBranch = await expenseBranchId(req, branchId);

    const result = await pool.query(
      `INSERT INTO expenses (tenant_id, title, description, amount, category, expense_date, recorded_by, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        req.tenantId, title, description || null, amount,
        category || 'General',
        expenseDate ? new Date(expenseDate) : new Date(),
        req.user.id,
        expenseBranch,
      ]
    );

    res.status(201).json({ expense: result.rows[0] });
  })
);

// ── PUT /api/expenses/:id ──────────────────────────────────────────────────
router.put(
  '/:id',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const { title, description, amount, category, expenseDate, branchId } = req.body;
    const changeBranch = req.user.role === 'owner' && branchId !== undefined;
    const newBranch = changeBranch ? await expenseBranchId(req, branchId) : null;

    const result = await pool.query(
      `UPDATE expenses SET
         title = COALESCE($1, title),
         description = COALESCE($2, description),
         amount = COALESCE($3, amount),
         category = COALESCE($4, category),
         expense_date = COALESCE($5, expense_date),
         branch_id = CASE WHEN $8::boolean THEN $9::uuid ELSE branch_id END
       WHERE id = $6 AND tenant_id = $7
         AND ($10::uuid IS NULL OR branch_id = $10::uuid)
       RETURNING *`,
      [title, description, amount, category,
       expenseDate ? new Date(expenseDate) : null,
       req.params.id, req.tenantId,
       changeBranch, newBranch,
       req.user.role === 'owner' ? null : req.user.branch_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Expense not found' });
    }

    res.json({ expense: result.rows[0] });
  })
);

// ── DELETE /api/expenses/:id ───────────────────────────────────────────────
router.delete(
  '/:id',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `DELETE FROM expenses
       WHERE id = $1 AND tenant_id = $2
         AND ($3::uuid IS NULL OR branch_id = $3::uuid)
       RETURNING id`,
      [req.params.id, req.tenantId, req.user.role === 'owner' ? null : req.user.branch_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Expense not found' });
    }
    res.json({ message: 'Expense deleted' });
  })
);

// ── GET /api/expenses/summary/period ──────────────────────────────────────
router.get(
  '/summary/period',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const { period = 'month' } = req.query;
    const now = new Date();
    let startDate;

    switch (period.toLowerCase()) {
      case 'today':
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case 'week':
        startDate = new Date(now);
        startDate.setDate(now.getDate() - 6);
        startDate.setHours(0, 0, 0, 0);
        break;
      case 'month':
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        break;
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
    }

    const result = await pool.query(
      `SELECT
         COALESCE(SUM(amount), 0) AS total,
         COUNT(*) AS count,
         category
       FROM expenses
       WHERE tenant_id = $1 AND expense_date >= $2
       GROUP BY category
       ORDER BY total DESC`,
      [req.tenantId, startDate]
    );

    const totalAll = result.rows.reduce((sum, r) => sum + parseFloat(r.total), 0);

    res.json({
      totalExpenses: totalAll,
      byCategory: result.rows,
      period,
    });
  })
);

module.exports = router;
