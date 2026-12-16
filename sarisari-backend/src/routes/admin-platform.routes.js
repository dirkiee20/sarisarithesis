const express = require('express');
const { body, validationResult } = require('express-validator');
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { authenticateAdmin, limitSupportRole, requireAdminRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const subscribers = require('../services/subscribers.service');
const support = require('../services/support.service');
const announcements = require('../services/announcements.service');
const transfers = require('../services/ownership-transfer.service');
const health = require('../services/system-health.service');
const crashReports = require('../services/crash-reports.service');
const backups = require('../services/backups.service');
const { listAudit } = require('../services/audit.service');
const { createResetToken, resetLink, emailResetLink } = require('../services/password-reset');

/**
 * The admin web's platform modules: Subscribers, Support tickets,
 * Announcements, System health, Backup & recovery, Admin accounts and the
 * Audit log. Mounted at /api/admin next to admin.routes.js. Every change
 * here is written to the audit log by auditAdminChanges (server.js).
 */
const router = express.Router();
router.use(authenticateAdmin);
router.use(limitSupportRole);

const superOnly = requireAdminRole('super_admin');

function notFound(res, what) {
  return res.status(404).json({ error: `${what} not found` });
}

// ── Subscribers ───────────────────────────────────────────────────────────

router.get(
  '/subscribers',
  asyncHandler(async (req, res) => {
    res.json(await subscribers.listSubscribers(req.query));
  })
);

router.get(
  '/subscribers/:tenantId',
  asyncHandler(async (req, res) => {
    const profile = await subscribers.getSubscriber(req.params.tenantId);
    if (!profile) return notFound(res, 'Subscriber');
    res.json(profile);
  })
);

for (const action of ['suspend', 'restore', 'archive', 'unarchive']) {
  router.post(
    `/subscribers/:tenantId/${action}`,
    asyncHandler(async (req, res) => {
      const result = await subscribers[action](req.params.tenantId, req.admin, req.body || {});
      res.locals.auditSummary = `${action[0].toUpperCase()}${action.slice(1)} ${result.businessName}: ${String(req.body?.reason || '').slice(0, 200)}`;
      res.json({ ok: true, ...result });
    })
  );
}

router.post(
  '/subscribers/:tenantId/owner-password',
  superOnly,
  body('email').isString().bail().trim().isEmail().bail().normalizeEmail(),
  asyncHandler(async (req, res) => {
    if (!validationResult(req).isEmpty()) return res.status(422).json({ error: 'Enter a valid owner email.' });
    const { adminPassword, newPassword, verificationNote, ownerId, email } = req.body;
    if (typeof newPassword !== 'string' || checkPassword(newPassword) || Buffer.byteLength(newPassword) > 72) {
      return res.status(422).json({ error: 'Use at least 10 characters with letters and numbers, up to 72 bytes.' });
    }
    if (typeof adminPassword !== 'string' || !adminPassword || adminPassword === newPassword) {
      return res.status(422).json({ error: 'Enter your admin password and choose a different password for the owner.' });
    }
    const { rows: [admin] } = await pool.query(
      "SELECT password_hash FROM platform_admins WHERE id=$1 AND is_active AND role='super_admin'", [req.admin.id]);
    if (!admin || !(await bcrypt.compare(adminPassword, admin.password_hash))) {
      return res.status(422).json({ error: 'Your admin password is incorrect.' });
    }
    const result = await subscribers.resetOwnerPassword(req.params.tenantId, req.admin, {
      ownerId, email, verificationNote, hash: await bcrypt.hash(newPassword, 12),
    });
    res.locals.auditSummary = result.emailChanged ? 'Reset owner password and corrected email' : 'Reset owner password';
    res.json(result);
  })
);

router.post(
  '/subscribers/:tenantId/recovery-link',
  asyncHandler(async (req, res) => {
    const link = await subscribers.recoveryLink(req.params.tenantId, req.admin, req.body || {});
    res.locals.auditSummary = `Reset link for the owner of ${link.businessName} (${link.email}). Identity check: ${String(req.body.verificationNote).slice(0, 200)}`;
    res.json(link);
  })
);

router.get(
  '/subscribers/:tenantId/transfers',
  asyncHandler(async (req, res) => {
    res.json({ transfers: await transfers.listForTenant(req.params.tenantId) });
  })
);

router.post(
  '/subscribers/:tenantId/transfers',
  asyncHandler(async (req, res) => {
    const transfer = await transfers.requestTransfer(req.params.tenantId, req.admin, req.body || {});
    res.locals.auditSummary = `Ownership transfer requested to ${transfer.to.name || 'a staff member'}. Verification: ${String(req.body.verificationNote).slice(0, 200)}`;
    res.status(201).json({ transfer });
  })
);

router.post(
  '/transfers/:id/cancel',
  asyncHandler(async (req, res) => {
    const transfer = await transfers.cancelByAdmin(req.admin, req.params.id);
    res.locals.auditTenantId = transfer.tenantId;
    res.json({ transfer });
  })
);

// ── Support tickets ───────────────────────────────────────────────────────

router.get(
  '/support',
  asyncHandler(async (req, res) => {
    res.json(await support.listTicketsForAdmin(req.query, req.admin.id));
  })
);

router.get(
  '/support/attachments/:id',
  asyncHandler(async (req, res) => {
    const file = await support.getAttachment(req.params.id, { admin: true });
    if (!file) return notFound(res, 'Attachment');
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `inline; filename="${file.filename.replace(/[^\w.-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(file.data);
  })
);

router.get(
  '/support/:id',
  asyncHandler(async (req, res) => {
    const ticket = await support.getTicketForAdmin(req.params.id);
    if (!ticket) return notFound(res, 'Ticket');
    res.json(ticket);
  })
);

router.patch(
  '/support/:id',
  asyncHandler(async (req, res) => {
    const result = await support.updateTicketAsAdmin(req.params.id, req.admin, req.body || {});
    res.locals.auditSummary = result.changes?.length ? result.changes.join('; ') : null;
    res.locals.auditTenantId = result.ticket?.tenant_id || null;
    res.json(result);
  })
);

router.post(
  '/support/:id/messages',
  asyncHandler(async (req, res) => {
    const result = await support.addAdminMessage(req.params.id, req.admin, req.body || {});
    res.locals.auditSummary = req.body?.internal === true ? 'Internal note added' : 'Replied to the customer';
    res.locals.auditTenantId = result.ticket?.tenant_id || null;
    res.status(201).json({ messageId: result.messageId });
  })
);

// A one-time reset link for the account that sent the ticket, valid 24
// hours. The admin passes it on; the admin never sees or sets a password.
router.post(
  '/support/:id/reset-link',
  asyncHandler(async (req, res) => {
    const ticket = await pool.query('SELECT id, email, tenant_id, status, contact_phone FROM support_requests WHERE id = $1', [
      req.params.id,
    ]).catch(() => ({ rows: [] }));
    if (ticket.rows.length === 0) return notFound(res, 'Request');
    const user = await pool.query(
      'SELECT id, email, full_name FROM users WHERE email = $1 AND is_active = TRUE',
      [ticket.rows[0].email]
    );
    if (user.rows.length === 0) {
      return res.status(404).json({ error: 'No active account uses this email.' });
    }
    const { rawToken, expiresAt } = await createResetToken(user.rows[0].id, 24 * 60, pool, user.rows[0].email);
    await pool.query(
      `UPDATE support_requests SET status = 'in_progress', updated_at = NOW(), last_activity_at = NOW(),
         assigned_admin_id = COALESCE(assigned_admin_id, $2), assigned_at = COALESCE(assigned_at, NOW())
       WHERE id = $1 AND status IN ('open', 'assigned')`,
      [req.params.id, req.admin.id]
    );
    res.locals.auditSummary = `Reset link created for ${user.rows[0].email}`;
    res.locals.auditTenantId = ticket.rows[0].tenant_id;
    const base = { expiresAt: expiresAt.toISOString(), email: user.rows[0].email, name: user.rows[0].full_name };
    // An owner who chose to be called or texted gets the link by phone from
    // the admin, so it isn't emailed to an inbox they can't open.
    const mailed = ticket.rows[0].contact_phone
      ? { sent: false, reason: 'not_configured' }
      : await emailResetLink({
          to: user.rows[0].email, name: user.rows[0].full_name, rawToken, validFor: '24 hours', requestedBy: 'admin',
        });
    if (mailed.sent) {
      res.locals.auditSummary = `Reset link emailed to ${user.rows[0].email}`;
      return res.json({ ...base, sent: true });
    }
    res.json({
      ...base,
      sent: false,
      url: resetLink(rawToken),
      emailError: mailed.reason === 'not_configured' ? null : mailed.reason,
    });
  })
);

// ── Announcements ─────────────────────────────────────────────────────────

router.get(
  '/announcements',
  asyncHandler(async (_req, res) => {
    res.json({
      announcements: await announcements.listForAdmin(),
      types: announcements.TYPES,
    });
  })
);

router.get(
  '/announcements/:id/readers',
  asyncHandler(async (req, res) => {
    res.json({ readers: await announcements.readersOf(req.params.id) });
  })
);

router.post(
  '/announcements',
  asyncHandler(async (req, res) => {
    const a = await announcements.create(req.body || {}, req.admin.id);
    res.locals.auditSummary = `Announcement "${a.title}" for ${a.audience}`;
    res.status(201).json({ announcement: a });
  })
);

router.patch(
  '/announcements/:id',
  asyncHandler(async (req, res) => {
    const a = await announcements.update(req.params.id, req.body || {});
    res.locals.auditSummary = `Announcement "${a.title}" changed`;
    res.json({ announcement: a });
  })
);

router.post(
  '/announcements/:id/cancel',
  asyncHandler(async (req, res) => {
    const a = await announcements.end(req.params.id);
    res.locals.auditSummary = `Announcement "${a.title}" ended`;
    res.json({ announcement: a });
  })
);

// ── System health ─────────────────────────────────────────────────────────

router.get('/system/health', asyncHandler(async (_req, res) => res.json(await health.health())));
router.get('/system/sync', asyncHandler(async (req, res) => res.json(await health.syncStatus(req.query))));
router.get('/system/errors', asyncHandler(async (_req, res) => res.json(await health.recentErrors())));
router.get('/system/crashes', asyncHandler(async (req, res) => res.json(await crashReports.overview(req.query))));
router.get('/system/jobs', asyncHandler(async (_req, res) => res.json(await health.jobHistory())));
router.get('/system/interruptions', asyncHandler(async (_req, res) => res.json(await health.interruptions())));
router.get('/system/samples', asyncHandler(async (req, res) => res.json(await health.samples(req.query.hours))));

// ── Backup & recovery ─────────────────────────────────────────────────────

router.get('/backups', asyncHandler(async (_req, res) => res.json(await backups.overview())));

router.post(
  '/backups/verifications',
  superOnly,
  asyncHandler(async (req, res) => {
    const v = await backups.recordVerification(req.admin, req.body || {});
    res.locals.auditSummary = `Restore test of ${v.backup_ref}: ${v.result}`;
    res.status(201).json({ verification: v });
  })
);

router.post(
  '/recovery-requests/impact',
  superOnly,
  asyncHandler(async (req, res) => {
    const point = new Date(req.body?.recoveryPoint);
    if (Number.isNaN(point.getTime())) return res.status(422).json({ error: 'Choose a recovery point.' });
    const tenantId = req.body?.scope === 'store' ? req.body.tenantId : null;
    res.json({ impact: await backups.assessImpact(point, tenantId || null) });
  })
);

router.post(
  '/recovery-requests',
  superOnly,
  asyncHandler(async (req, res) => {
    const r = await backups.createRecoveryRequest(req.admin, req.body || {});
    res.locals.auditSummary = `Recovery requested from ${r.backup_ref} (${r.scope})`;
    res.locals.auditTenantId = r.tenant_id;
    res.status(201).json({ request: r });
  })
);

router.post(
  '/recovery-requests/:id/:action',
  superOnly,
  asyncHandler(async (req, res) => {
    const r = await backups.decide(req.admin, req.params.id, req.params.action, req.body || {});
    res.locals.auditSummary = `Recovery request ${req.params.action}: ${String(req.body?.note || '').slice(0, 200)}`;
    res.locals.auditTenantId = r.tenant_id;
    res.json({ request: r });
  })
);

// ── Admin accounts ────────────────────────────────────────────────────────

const ADMIN_ROLES = ['super_admin', 'support'];

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    res.json({ admin: { id: req.admin.id, email: req.admin.email, fullName: req.admin.full_name, role: req.admin.role || 'super_admin' } });
  })
);

router.get(
  '/accounts',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(
      `SELECT a.id, a.email, a.full_name, a.role, a.is_active, a.last_login_at, a.created_at,
              c.full_name AS created_by_name
       FROM platform_admins a LEFT JOIN platform_admins c ON c.id = a.created_by
       ORDER BY a.is_active DESC, a.role, a.full_name`
    );
    res.json({ accounts: result.rows, roles: ADMIN_ROLES });
  })
);

function checkPassword(password) {
  const p = String(password || '');
  if (p.length < 10 || !/[a-z]/i.test(p) || !/\d/.test(p)) {
    return 'Use at least 10 characters with letters and numbers.';
  }
  return null;
}

// A new admin gets a temporary password from the super admin who adds
// them, and should change it on first sign-in.
router.post(
  '/accounts',
  superOnly,
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
    const role = ADMIN_ROLES.includes(req.body?.role) ? req.body.role : null;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(422).json({ error: 'Enter a valid email.' });
    if (fullName.length < 2) return res.status(422).json({ error: 'Enter the full name.' });
    if (!role) return res.status(422).json({ error: 'Choose a role: super_admin or support.' });
    const problem = checkPassword(req.body?.password);
    if (problem) return res.status(422).json({ error: problem });
    const hash = await bcrypt.hash(String(req.body.password), 12);
    const result = await pool.query(
      `INSERT INTO platform_admins (email, password_hash, full_name, role, created_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, email, full_name, role, is_active, created_at`,
      [email, hash, fullName, role, req.admin.id]
    );
    res.locals.auditSummary = `Added ${role === 'support' ? 'support' : 'super'} admin ${email}`;
    res.status(201).json({ account: result.rows[0] });
  })
);

async function activeSuperAdmins(excludeId) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS n FROM platform_admins WHERE is_active AND role = 'super_admin' AND id <> $1`,
    [excludeId]
  );
  return r.rows[0].n;
}

router.patch(
  '/accounts/:id',
  superOnly,
  asyncHandler(async (req, res) => {
    const found = await pool.query('SELECT * FROM platform_admins WHERE id = $1', [req.params.id]).catch(() => ({ rows: [] }));
    const target = found.rows[0];
    if (!target) return notFound(res, 'Admin');
    const role = req.body?.role;
    const isActive = req.body?.isActive;
    if (role !== undefined && !ADMIN_ROLES.includes(role)) return res.status(422).json({ error: 'Role must be super_admin or support.' });
    if (isActive !== undefined && typeof isActive !== 'boolean') return res.status(422).json({ error: 'isActive must be true or false.' });
    if (target.id === req.admin.id && (isActive === false || role === 'support')) {
      return res.status(409).json({ error: 'You cannot turn off or lower your own account. Ask another super admin.' });
    }
    const losesSuper = target.role === 'super_admin' && target.is_active && (isActive === false || role === 'support');
    if (losesSuper && (await activeSuperAdmins(target.id)) === 0) {
      return res.status(409).json({ error: 'There must always be at least one active super admin.' });
    }
    const result = await pool.query(
      `UPDATE platform_admins SET role = COALESCE($2, role), is_active = COALESCE($3, is_active)
       WHERE id = $1 RETURNING id, email, full_name, role, is_active, last_login_at, created_at`,
      [target.id, role ?? null, isActive ?? null]
    );
    if (isActive === false) {
      await pool.query('DELETE FROM refresh_tokens WHERE admin_id = $1', [target.id]);
    }
    const parts = [];
    if (role !== undefined && role !== target.role) parts.push(`role ${target.role} → ${role}`);
    if (isActive !== undefined && isActive !== target.is_active) parts.push(isActive ? 'turned on' : 'turned off');
    res.locals.auditSummary = `${target.email}: ${parts.join(', ') || 'no change'}`;
    res.json({ account: result.rows[0] });
  })
);

router.post(
  '/me/password',
  asyncHandler(async (req, res) => {
    const found = await pool.query('SELECT password_hash FROM platform_admins WHERE id = $1', [req.admin.id]);
    const ok = await bcrypt.compare(String(req.body?.currentPassword || ''), found.rows[0].password_hash);
    // 422, not 401: a wrong current password must not sign the admin out.
    if (!ok) return res.status(422).json({ error: 'Your current password is wrong.' });
    const problem = checkPassword(req.body?.newPassword);
    if (problem) return res.status(422).json({ error: problem });
    await pool.query('UPDATE platform_admins SET password_hash = $2 WHERE id = $1', [
      req.admin.id,
      await bcrypt.hash(String(req.body.newPassword), 12),
    ]);
    // Other sessions end when their access token runs out.
    await pool.query('DELETE FROM refresh_tokens WHERE admin_id = $1', [req.admin.id]);
    res.locals.auditSummary = 'Changed own password';
    res.json({ ok: true });
  })
);

// ── Audit log ─────────────────────────────────────────────────────────────

router.get(
  '/audit',
  asyncHandler(async (req, res) => {
    res.json(await listAudit(req.query));
  })
);

module.exports = router;
