const express = require('express');
const pool = require('../config/database');
const { authenticateAdmin, limitSupportRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { findBranch, httpError, isUuid } = require('../services/branch-scope');
const { createResetToken, resetLink } = require('../services/password-reset');
const { noticeStaffChange } = require('../services/admin-staff-changes.service');

/**
 * A store's staff, managed from the admin web the way the owner manages them
 * in the owner app: deactivate or reactivate an account, change a role
 * between manager and cashier, move someone to another branch, and make a
 * one-time password reset link. The owner account itself is not changed
 * here. Every change is told to the owner as a notice and kept in the audit
 * log. Only a super admin can make these changes.
 */
const router = express.Router();

// Per route (not router.use): this router sits in front of the other admin routes.
const guard = [authenticateAdmin, limitSupportRole];

const ROLE_LABEL = { manager: 'manager', cashier: 'cashier', inventory: 'inventory staff' };

async function staffOf(req) {
  if (!isUuid(req.params.tenantId) || !isUuid(req.params.userId)) throw httpError(404, 'Staff account not found');
  const result = await pool.query(
    `SELECT u.id, u.email, u.full_name, u.role, u.is_active, u.branch_id, b.name AS branch_name
     FROM users u LEFT JOIN branches b ON b.id = u.branch_id
     WHERE u.id = $1 AND u.tenant_id = $2`,
    [req.params.userId, req.params.tenantId]
  );
  const user = result.rows[0];
  if (!user) throw httpError(404, 'Staff account not found');
  if (user.role === 'owner') {
    throw httpError(403, "The owner's own account can't be changed here. Use Support to help the owner.");
  }
  return user;
}

/**
 * PATCH /api/admin/tenants/:tenantId/staff/:userId
 * Body: { isActive?, role?: 'manager'|'cashier', branchId? }
 */
router.patch(
  '/tenants/:tenantId/staff/:userId',
  guard,
  asyncHandler(async (req, res) => {
    const user = await staffOf(req);
    const { isActive, role, branchId } = req.body || {};
    if (isActive !== undefined && typeof isActive !== 'boolean') throw httpError(400, 'isActive must be true or false.');
    if (role !== undefined && !ROLE_LABEL[role]) throw httpError(400, 'Choose manager, cashier or inventory staff.');
    let branch = null;
    if (branchId !== undefined && branchId !== user.branch_id) {
      branch = isUuid(branchId) ? await findBranch(req.params.tenantId, branchId) : null;
      if (!branch) throw httpError(404, 'Branch not found');
      if (!branch.is_active) throw httpError(409, `The ${branch.name} branch is closed.`);
    }

    const lines = [];
    const name = user.full_name || user.email;
    if (isActive !== undefined && isActive !== user.is_active) {
      lines.push(isActive ? `${name} can sign in again.` : `${name} can no longer sign in.`);
    }
    if (role !== undefined && role !== user.role) {
      if ((await pool.query("SELECT 1 FROM shifts WHERE tenant_id=$1 AND user_id=$2 AND status='open'",
        [req.params.tenantId,user.id])).rowCount)
        throw httpError(409, 'End the open shift before changing roles.');
      lines.push(`${name} is now a ${ROLE_LABEL[role]} (was ${ROLE_LABEL[user.role] || user.role}).`);
    }
    if (branch) lines.push(`${name} now works at ${branch.name} (was ${user.branch_name || 'no branch'}).`);
    if (lines.length === 0) return res.json({ user, changed: false });

    const client = await pool.connect();
    let updated;
    try {
      await client.query('BEGIN');
      updated = await client.query(
        `UPDATE users SET
           is_active = COALESCE($3, is_active),
           position = CASE WHEN $4::text IS NOT NULL AND role <> $4 THEN NULL ELSE position END,
           feature_access = CASE WHEN $4::text IS NOT NULL AND role <> $4 THEN '{}'::jsonb ELSE feature_access END,
           role = COALESCE($4, role),
           branch_id = COALESCE($5, branch_id),
           updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND role <> 'owner'
         RETURNING id, email, full_name, role, is_active, branch_id`,
        [user.id, req.params.tenantId, isActive ?? null, role ?? null, branch?.id ?? null]
      );
      // A deactivated account is signed out on every phone.
      if (isActive === false) await client.query('DELETE FROM refresh_tokens WHERE user_id = $1', [user.id]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    for (const line of lines) await noticeStaffChange(req.params.tenantId, line);
    res.locals.auditTenantId = req.params.tenantId;
    res.locals.auditSummary = lines.join(' ');
    res.json({ user: updated.rows[0], changed: true });
  })
);

/**
 * POST /api/admin/tenants/:tenantId/staff/:userId/reset-link
 * A one-time link (24 hours) for the staff member to choose a new password.
 * The admin passes it to the owner or the staff member; the admin never sees
 * or sets a password.
 */
router.post(
  '/tenants/:tenantId/staff/:userId/reset-link',
  guard,
  asyncHandler(async (req, res) => {
    const user = await staffOf(req);
    if (!user.is_active) throw httpError(409, 'Reactivate this account before resetting its password.');
    const { rawToken, expiresAt } = await createResetToken(user.id, 24 * 60);
    await noticeStaffChange(
      req.params.tenantId,
      `Made a one-time password reset link for ${user.full_name || user.email}.`
    );
    res.locals.auditTenantId = req.params.tenantId;
    res.locals.auditSummary = `Reset link created for staff ${user.email}`;
    res.json({ url: resetLink(rawToken), expiresAt: expiresAt.toISOString(), email: user.email, name: user.full_name });
  })
);

module.exports = router;
