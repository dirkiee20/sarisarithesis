const express = require('express');
const { pausedEmployeeIds, seatMessage } = require('../services/plan-seats');
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { authenticate, authenticateForBilling, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');

const { getLimit, getPlan, hasFeature } = require('../config/plans');
const { upgradeError } = require('../middleware/plan.middleware');
const { findBranch, getMainBranchId, resolveBranchScope } = require('../services/branch-scope');
const { TAX_TYPES } = require('../config/policies');
const { describeTaxProfile, saveTaxProfile } = require('../services/tax.service');
const { storeTaxSummary } = require('../services/admin-reports.service');

/** An active branch of this store, or an error to send back. */
async function activeBranchOrError(tenantId, branchId) {
  const branch = await findBranch(tenantId, branchId);
  if (!branch) return { error: 'Branch not found', status: 404 };
  if (!branch.is_active) return { error: `The ${branch.name} branch is closed.`, status: 409 };
  return { branch };
}

const router = express.Router();

// ── PUT /api/users/me/profile ──────────────────────────────────────────────
// Allowed for inactive/suspended owners in the Customer Portal.
router.put(
  '/me/profile',
  authenticateForBilling,
  asyncHandler(async (req, res) => {
    const { fullName, currentPassword, newPassword } = req.body;
    const updates = [];
    const params = [];
    let paramIndex = 1;

    if (fullName) {
      updates.push(`full_name = $${paramIndex++}`);
      params.push(String(fullName).trim());
    }

    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Current password is required' });
      }
      const userResult = await pool.query(
        'SELECT password_hash FROM users WHERE id = $1', [req.user.id]
      );
      const valid = await bcrypt.compare(currentPassword, userResult.rows[0].password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Current password is incorrect' });
      }
      if (newPassword.length < 6) {
        return res.status(422).json({ error: 'Password must be at least 6 characters' });
      }
      const hash = await bcrypt.hash(newPassword, 12);
      updates.push(`password_hash = $${paramIndex++}`);
      params.push(hash);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    updates.push('updated_at = NOW()');
    params.push(req.user.id);

    const result = await pool.query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramIndex}
       RETURNING id, email, full_name, role`,
      params
    );

    res.json({ user: result.rows[0] });
  })
);

// ── PUT /api/users/me/store ────────────────────────────────────────────────
router.put(
  '/me/store',
  authenticateForBilling,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const { businessName, phone, address } = req.body || {};
    const updates = [];
    const params = [];
    let idx = 1;

    if (businessName !== undefined) {
      const cleaned = String(businessName).trim();
      if (!cleaned) {
        return res.status(422).json({ error: 'Business name cannot be empty' });
      }
      updates.push(`business_name = $${idx++}`);
      params.push(cleaned.slice(0, 120));
    }
    if (phone !== undefined) {
      updates.push(`phone = $${idx++}`);
      params.push(phone ? String(phone).trim().slice(0, 40) : null);
    }
    if (address !== undefined) {
      updates.push(`address = $${idx++}`);
      params.push(address ? String(address).trim().slice(0, 240) : null);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    updates.push('updated_at = NOW()');
    params.push(req.tenantId);

    const result = await pool.query(
      `UPDATE tenants SET ${updates.join(', ')} WHERE id = $${idx}
       RETURNING id, business_name, phone, address`,
      params
    );
    res.json({ tenant: result.rows[0] });
  })
);

// ── GET /api/users/me/tax ──────────────────────────────────────────────────
// The owner's own store tax profile, plus the tax types to choose from.
// Allowed for inactive/suspended owners, like the store details above.
router.get(
  '/me/tax',
  authenticateForBilling,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT tin, tax_type, rdo_code, bir_cor_number, business_permit_number
       FROM tenants WHERE id = $1`,
      [req.tenantId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Store not found' });
    }
    res.json({ tax: describeTaxProfile(result.rows[0]), taxTypes: TAX_TYPES });
  })
);

// ── PUT /api/users/me/tax ──────────────────────────────────────────────────
// The owner sets their own store's tax type and BIR details. Only the fields
// sent are changed. Same checks as the admin's PATCH /admin/tenants/:id/tax,
// so an admin can still review and correct them.
router.put(
  '/me/tax',
  authenticateForBilling,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const tenant = await saveTaxProfile(req.tenantId, req.body);
    if (!tenant) {
      return res.status(404).json({ error: 'Store not found' });
    }
    res.json({ tax: describeTaxProfile(tenant), message: 'Tax details saved' });
  })
);

// ── GET /api/users/me/tax-summary?startDate=&endDate= ──────────────────────
// The owner's estimated tax for a period: the same computation and figures
// the admin web shows for this store (admin-reports.service storeTaxSummary).
// Dates are YYYY-MM-DD; the default is this month so far.
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
router.get(
  '/me/tax-summary',
  authenticateForBilling,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = req.query;
    for (const value of [startDate, endDate]) {
      if (value !== undefined && (!DATE_KEY.test(String(value)) || Number.isNaN(Date.parse(value)))) {
        return res.status(400).json({ error: 'Dates must look like 2026-12-31.' });
      }
    }
    if (startDate && endDate && startDate > endDate) {
      return res.status(400).json({ error: 'The start date must be on or before the end date.' });
    }
    if (startDate && endDate && startDate.slice(0, 4) !== endDate.slice(0, 4)) {
      return res.status(400).json({ error: 'Pick a period within one calendar year.' });
    }
    const summary = await storeTaxSummary(req.tenantId, { startDate, endDate });
    if (!summary) return res.status(404).json({ error: 'Store not found' });
    const { settings, ...figures } = summary;
    res.json({
      ...figures,
      // Only the rates behind the figures; the platform's own details stay out.
      rates: {
        vatRate: settings.vatRate,
        percentageTaxRate: settings.percentageTaxRate,
        eightPercentRate: settings.eightPercentRate,
        eightPercentExemption: settings.eightPercentExemption,
        vatThreshold: settings.vatThreshold,
      },
      taxTypes: TAX_TYPES,
    });
  })
);

router.use(authenticate);
require('./owner-controls')(router);
router.use(require('../services/staff-access').auditRequests);

// ── GET /api/users ─────────────────────────────────────────────────────────
// Owner/manager: list staff on this tenant
// Optional ?branchId= (owners); managers only see their own branch.
router.get(
  '/',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const params = [req.tenantId];
    let branchFilter = '';
    if (req.branchScope) {
      params.push(req.branchScope);
      branchFilter = `AND u.branch_id = $${params.length}`;
    }
    const result = await pool.query(
      `SELECT u.id, u.email, u.full_name, u.role, u.position, u.feature_access, u.is_active, u.last_login_at, u.created_at,
              u.branch_id, b.name AS branch_name
       FROM users u
       LEFT JOIN branches b ON b.id = u.branch_id
       WHERE u.tenant_id = $1 ${branchFilter}
       ORDER BY b.is_main DESC NULLS FIRST, b.name, u.role, u.full_name`,
      params
    );
    const paused = await pausedEmployeeIds(req.tenantId, req.user.subscription_tier);
    res.json({
      users: result.rows.map((u) => ({ ...u, access: require('../services/staff-access').access(u), over_plan_limit: paused.has(u.id) })),
      pausedMessage: paused.size ? seatMessage(req.user.subscription_tier) : null,
    });
  })
);

// ── POST /api/users/invite ─────────────────────────────────────────────────
// Invite / create a new staff account under this tenant
router.post(
  '/invite',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  [
    body('email').isEmail().normalizeEmail(),
    body('fullName').trim().notEmpty(),
    body('position').optional().isString().trim().isLength({min:1,max:60}),
    body('password').isLength({ min: 6 }),
    body('role')
      .isIn(['manager', 'cashier','inventory'])
      .withMessage('Choose manager, cashier or inventory staff'),
  ],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ errors: errors.array() });
    }

    const { email, fullName, password, role, branchId, position } = req.body;
    if (req.user.role === 'manager' && (role === 'manager' || (branchId && branchId !== req.branchScope))) {
      return res.status(403).json({error:'Only create cashiers or inventory staff in your own branch.'});
    }
    if (position && !['cashier','inventory'].includes(role)) return res.status(422).json({error:'Use a staff account for a custom position.'});

    const tier = req.user.subscription_tier;
    if (!hasFeature(tier, 'staff_accounts')) {
      return upgradeError(res, {
        feature: 'staff_accounts',
        tier,
        message: `The ${getPlan(tier).name} plan does not include staff accounts. Upgrade to Pro to add staff and cashiers.`,
      });
    }
    const maxUsers = getLimit(tier, 'maxUsers');
    if (maxUsers !== null) {
      const countResult = await pool.query(
        'SELECT COUNT(*)::int AS count FROM users WHERE tenant_id = $1',
        [req.tenantId]
      );
      if (countResult.rows[0].count >= maxUsers) {
        return upgradeError(res, {
          feature: 'staff_accounts',
          tier,
          message: `The ${getPlan(tier).name} plan allows up to ${maxUsers} user accounts, including the owner. Upgrade to add more.`,
        });
      }
    }

    // Check email not already in use
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    // Staff work in one branch; the main branch when none is given.
    let staffBranchId = req.branchScope || await getMainBranchId(req.tenantId);
    if (branchId) {
      const found = await activeBranchOrError(req.tenantId, branchId);
      if (found.error) return res.status(found.status).json({ error: found.error });
      staffBranchId = found.branch.id;
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users (tenant_id, email, password_hash, full_name, role, branch_id, position, feature_access)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, email, full_name, role, position, is_active, created_at, branch_id`,
      [req.tenantId, email, passwordHash, fullName, role, staffBranchId, position || null, position && role === 'cashier' ? {checkout:false} : {}]
    );

    res.status(201).json({ user: result.rows[0] });
  })
);

// ── PUT /api/users/:id ─────────────────────────────────────────────────────
router.put(
  '/:id',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const { fullName, role, isActive, branchId } = req.body;

    // Can't modify yourself through this endpoint (use /me)
    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'Use /me endpoint to update your own profile' });
    }
    if (role === 'owner') {
      return res.status(400).json({ error: 'Staff cannot be made owners.' });
    }
    if (role !== undefined && role !== null && !['manager', 'cashier','inventory'].includes(role)) {
      return res.status(400).json({ error: 'Choose manager, cashier or inventory staff' });
    }

    if (role && (await pool.query(
      "SELECT 1 FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'",[req.tenantId,req.params.id])).rowCount)
      return res.status(409).json({error:'End the open shift before changing roles.'});
    // Move staff to another branch.
    let newBranchId = null;
    if (branchId) {
      const found = await activeBranchOrError(req.tenantId, branchId);
      if (found.error) return res.status(found.status).json({ error: found.error });
      newBranchId = found.branch.id;
    }

    const result = await pool.query(
      `UPDATE users SET
         full_name = COALESCE($1, full_name),
         position = CASE WHEN $2::text IS NOT NULL AND role <> $2 THEN NULL ELSE position END,
         feature_access = CASE WHEN $2::text IS NOT NULL AND role <> $2 THEN '{}'::jsonb ELSE feature_access END,
         role = COALESCE($2, role),
         is_active = COALESCE($3, is_active),
         branch_id = COALESCE($6, branch_id),
         updated_at = NOW()
       WHERE id = $4 AND tenant_id = $5 AND role <> 'owner'
       RETURNING id, email, full_name, role, is_active, branch_id`,
      [fullName, role, isActive, req.params.id, req.tenantId, newBranchId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user: result.rows[0] });
  })
);

// ── POST /api/users/:id/password ───────────────────────────────────────────
// The owner sets a new password for a cashier or manager who forgot theirs,
// and tells it to them in person. Signs that account out on every phone.
router.post(
  '/:id/password',
  requireRole('owner'),
  [body('password').isLength({ min: 6 }).withMessage('The new password needs at least 6 characters.')],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ error: errors.array()[0].msg, errors: errors.array() });
    }
    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'Change your own password from your account settings.' });
    }
    const passwordHash = await bcrypt.hash(String(req.body.password), 12);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE users SET password_hash = $1, updated_at = NOW()
         WHERE id::text = $2 AND tenant_id = $3 AND role <> 'owner'
         RETURNING id, full_name`,
        [passwordHash, req.params.id, req.tenantId]
      );
      if (result.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'User not found' });
      }
      await client.query('DELETE FROM refresh_tokens WHERE user_id = $1', [result.rows[0].id]);
      await client.query('COMMIT');
      res.json({ message: `${result.rows[0].full_name}'s password was changed.` });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
