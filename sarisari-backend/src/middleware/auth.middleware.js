const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const { seatProblem } = require('../services/plan-seats');

/**
 * Middleware to verify JWT and attach user/tenant to req.
 * `allowSuspendedOwner`: lets the owner of a suspended store through, so the
 * billing screens still work and the store can pay its way back.
 */
const buildAuthenticate = ({ allowSuspendedOwner = false, allowInactiveOwner = false } = {}) => async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Fetch fresh user data
    const result = await pool.query(
      `SELECT u.id, u.session_version, u.tenant_id, u.email, u.full_name, u.role, u.position, u.feature_access, t.pos_settings, t.tax_type, u.is_active, u.created_at,
              u.branch_id, b.name AS branch_name, b.is_active AS branch_active,
              t.subscription_tier, t.subscription_status, t.business_name,
              t.suspension_reason, t.suspended_until, t.auto_renew,
              t.subscription_started_at, t.next_due_date, t.phone, t.address
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       LEFT JOIN branches b ON b.id = u.branch_id
       WHERE u.id = $1`,
      [decoded.userId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }

    const user = result.rows[0];
    if ((decoded.sessionVersion ?? 0) !== user.session_version) {
      return res.status(401).json({ error: 'Sign in again after account recovery.' });
    }
    delete user.session_version;
    // Lets the sync monitor tie a refused sync (suspended store) to its store.
    res.locals.authUser = { id: user.id, tenant_id: user.tenant_id, branch_id: user.branch_id };

    if (!user.is_active) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }

    if (user.role !== 'owner' && user.branch_id && user.branch_active === false) {
      return res.status(403).json({
        error: `The ${user.branch_name} branch is closed. Ask the owner to move your account to another branch.`,
        code: 'BRANCH_CLOSED',
      });
    }

    if (
      user.subscription_status === 'suspended' &&
      !(allowSuspendedOwner && user.role === 'owner')
    ) {
      const messages = {
        non_payment:
          'Your store is suspended because the subscription payment is overdue. Pay the balance to reactivate it right away. Sales recorded offline are kept.',
        free_ended:
          'Your free month has ended. The owner can choose Pro or Enterprise in the Owner app (Account → Plan & Upgrade) to keep using RetailPro. Sales recorded offline are kept.',
        violation: `Your store is suspended for violating the terms of use${
          user.suspended_until
            ? ` until ${new Date(user.suspended_until).toISOString().slice(0, 10)}`
            : ''
        }. Please contact support.`,
      };
      return res.status(403).json({
        error:
          messages[user.suspension_reason] ||
          'Your subscription has been suspended. Please contact support.',
        code: 'STORE_SUSPENDED',
        reason: user.suspension_reason || 'manual',
      });
    }

    if (user.subscription_status === 'cancelled') {
      return res.status(403).json({
        error: 'This store account has been closed. Please contact support.',
        code: 'STORE_CANCELLED',
      });
    }

    if (
      user.subscription_status === 'inactive' &&
      !(allowInactiveOwner && user.role === 'owner')
    ) {
      return res.status(402).json({
        error: 'Complete your subscription setup on the website to activate your store account.',
        code: 'SUBSCRIPTION_INACTIVE',
      });
    }

    // Rule B4: staff over the plan's user limit are paused.
    const seat = await seatProblem(user);
    if (seat) return res.status(403).json(seat);

    user.feature_access = require('../services/staff-access').access(user);
    req.user = user;
    req.tenantId = user.tenant_id;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
};

const authenticate = buildAuthenticate();
const authenticateForBilling = buildAuthenticate({
  allowSuspendedOwner: true,
  allowInactiveOwner: true,
});

/**
 * Middleware to verify platform admin JWT
 * Used on /admin/* routes (Software Owner Dashboard)
 */
const authenticateAdmin = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.type !== 'platform_admin') {
      return res.status(403).json({ error: 'Access denied: not a platform admin' });
    }

    const result = await pool.query(
      `SELECT id, email, full_name, is_active, role FROM platform_admins WHERE id = $1`,
      [decoded.adminId]
    );

    if (result.rows.length === 0 || !result.rows[0].is_active) {
      return res.status(401).json({ error: 'Admin not found or deactivated' });
    }

    req.admin = result.rows[0];
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired', code: 'TOKEN_EXPIRED' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
};

/**
 * Platform admin roles: super_admin may do everything; support may read
 * subscribers and work support tickets. Usage: requireAdminRole('super_admin')
 */
const requireAdminRole = (...roles) => (req, res, next) => {
  if (!req.admin) return res.status(401).json({ error: 'Authentication required' });
  if (!roles.includes(req.admin.role || 'super_admin')) {
    return res.status(403).json({
      error: 'Only a super admin can do this.',
      code: 'ADMIN_ROLE_REQUIRED',
    });
  }
  next();
};

// What a support admin may change: support tickets, an owner's recovery
// link (with an identity check written down), and their own password.
const SUPPORT_ROLE_CHANGES = [
  /^\/support(\/|$)/,
  /^\/subscribers\/[^/]+\/recovery-link$/,
  /^\/me\/password$/,
];

/**
 * Support admins can read everything in the admin web but change only the
 * things above; every other change needs a super admin.
 */
const limitSupportRole = (req, res, next) => {
  if (!req.admin) return res.status(401).json({ error: 'Authentication required' });
  if ((req.admin.role || 'super_admin') === 'super_admin') return next();
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (SUPPORT_ROLE_CHANGES.some((pattern) => pattern.test(req.path))) return next();
  return res.status(403).json({
    error: 'Only a super admin can do this.',
    code: 'ADMIN_ROLE_REQUIRED',
  });
};

/**
 * Role-based authorization factory
 * Usage: requireRole('owner', 'manager')
 */
const requireRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access denied. Required role(s): ${roles.join(', ')}`,
      });
    }
    next();
  };
};

/**
 * Subscription tier enforcement factory
 * Usage: requireTier('pro', 'enterprise')
 */
const requireTier = (...tiers) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!tiers.includes(req.user.subscription_tier)) {
      return res.status(402).json({
        error: `This feature requires a ${tiers.join(' or ')} subscription.`,
        currentTier: req.user.subscription_tier,
        upgradeRequired: true,
      });
    }
    next();
  };
};

module.exports = {
  authenticate,
  authenticateForBilling,
  authenticateAdmin,
  requireAdminRole,
  limitSupportRole,
  requireRole,
  requireTier,
};
