const express = require('express');
const { seatProblem } = require('../services/plan-seats');
const { createResetToken, resetLink, emailResetLink } = require('../services/password-reset');
const emailService = require('../services/email.service');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { asyncHandler } = require('../middleware/error.middleware');
const { authenticateForBilling } = require('../middleware/auth.middleware');
const { TAX_TYPES } = require('../config/policies');

const router = express.Router();

// ── Helpers ────────────────────────────────────────────────────────────────

// Each token gets a unique ID (jti). Without it, two logins or refreshes for
// the same user within one second produce identical tokens, which collide on
// refresh_tokens.token_hash and make refresh-token rotation ineffective.
const generateTokens = (userId, tenantId, role, sessionVersion = 0) => {
  const accessToken = jwt.sign(
    { userId, tenantId, role, sessionVersion, type: 'user' },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '15m',
      jwtid: crypto.randomUUID(),
    }
  );
  const refreshToken = jwt.sign(
    { userId, tenantId, sessionVersion, type: 'refresh' },
    process.env.JWT_REFRESH_SECRET,
    {
      expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
      jwtid: crypto.randomUUID(),
    }
  );
  return { accessToken, refreshToken };
};

const storeRefreshToken = async (userId, token, req = null) => {
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const deviceLabel = req
    ? String(req.headers['user-agent'] || 'Web / Mobile Device').slice(0, 180)
    : null;
  const ipAddress = req ? String(req.ip || '').slice(0, 64) : null;
  await pool.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, device_label, ip_address, last_used_at)
     VALUES ($1, $2, $3, $4, $5, NOW())`,
    [userId, hash, expiresAt, deviceLabel, ipAddress]
  );
};

// ── POST /api/auth/register ────────────────────────────────────────────────
// Register a new business (creates tenant + owner user)
router.post(
  '/register',
  [
    body('businessName').trim().notEmpty().withMessage('Business name is required'),
    body('ownerName').trim().notEmpty().withMessage('Owner name is required'),
    body('email').isEmail().normalizeEmail().withMessage('Invalid email'),
    body('password')
      .isLength({ min: 6 })
      .withMessage('Password must be at least 6 characters'),
    body('subscriptionTier')
      .optional()
      .isIn(['free', 'pro', 'enterprise'])
      .withMessage('Invalid subscription tier'),
    // Picked in the owner app's sign-up; skipped or left out means Non-VAT.
    body('taxType')
      .optional({ values: 'null' })
      .isIn(Object.keys(TAX_TYPES))
      .withMessage(`Tax type must be one of: ${Object.keys(TAX_TYPES).join(', ')}`),
  ],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ errors: errors.array() });
    }

    const {
      businessName,
      ownerName,
      email,
      password,
      phone,
      address,
      subscriptionTier = 'free',
      taxType,
    } = req.body;
    const initialTaxType = TAX_TYPES[taxType] ? taxType : 'non_vat';
    // Every new store starts active on the Free plan, whether it signs up in
    // the owner app or on the website. A paid plan starts only when an admin
    // confirms the payment (GCash, Maya or bank reference), so nothing the
    // client sends can unlock a paid plan by itself.
    const requestedTier = ['free', 'pro', 'enterprise'].includes(subscriptionTier)
      ? subscriptionTier
      : 'free';
    const initialTier = 'free';
    const initialStatus = 'active';

    const registrationSettings = {
      registrationPayment: {
        mode: requestedTier === 'free' ? 'free_plan' : 'pay_after_signup',
        intendedTier: requestedTier,
        status: 'approved',
      },
    };

    // Check existing user
    const existing = await pool.query(
      'SELECT id FROM users WHERE email = $1', [email]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Email is already registered' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Create tenant
      const tenantResult = await client.query(
        `INSERT INTO tenants (
           business_name,
           owner_email,
           phone,
           address,
           subscription_tier,
           subscription_status,
           subscription_started_at,
           next_due_date,
           free_ends_on,
           settings,
           tax_type
         )
         VALUES ($1, $2, $3, $4, $5, $6,
                 CASE WHEN $6 = 'active' THEN NOW() ELSE NULL END,
                 CASE WHEN $5 = 'free' THEN NULL
                      ELSE (CURRENT_DATE + INTERVAL '1 month')::date END,
                 CASE WHEN $5 = 'free' THEN (CURRENT_DATE + INTERVAL '1 month')::date ELSE NULL END,
                 $7::jsonb,
                 $8)
         RETURNING *`,
        [
          businessName,
          email,
          phone || null,
          address || null,
          initialTier,
          initialStatus,
          JSON.stringify(registrationSettings),
          initialTaxType,
        ]
      );
      const tenant = tenantResult.rows[0];

      // Hash password
      const passwordHash = await bcrypt.hash(password, 12);

      // Create owner user
      const userResult = await client.query(
        `INSERT INTO users (tenant_id, email, password_hash, full_name, role)
         VALUES ($1, $2, $3, $4, 'owner') RETURNING id, email, full_name, role`,
        [tenant.id, email, passwordHash, ownerName]
      );
      const user = userResult.rows[0];

      // Every store starts with one branch; owners can add more later.
      await client.query(
        `INSERT INTO branches (tenant_id, name, address, phone, is_main)
         VALUES ($1, 'Main Branch', $2, $3, TRUE)`,
        [tenant.id, address || null, phone || null]
      );

      // Seed default categories for this tenant
      await client.query(
        `INSERT INTO categories (tenant_id, name) VALUES
         ($1, 'Beverages'), ($1, 'Snacks'), ($1, 'Canned Goods'),
         ($1, 'Personal Care'), ($1, 'Household'), ($1, 'Tobacco'),
         ($1, 'Condiments'), ($1, 'Frozen'), ($1, 'Others')`,
        [tenant.id]
      );

      await client.query('COMMIT');

      // Generate tokens
      const { accessToken, refreshToken } = generateTokens(user.id, tenant.id, user.role);
      await storeRefreshToken(user.id, refreshToken, req);

      res.status(201).json({
        message: 'Registration successful',
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
        },
        tenant: {
          id: tenant.id,
          businessName: tenant.business_name,
          subscriptionTier: tenant.subscription_tier,
          subscriptionStatus: tenant.subscription_status,
          paymentMode: registrationSettings.registrationPayment.mode,
          freeEndsOn: tenant.free_ends_on,
          taxType: tenant.tax_type,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// ── POST /api/auth/login ───────────────────────────────────────────────────
router.post(
  '/login',
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ errors: errors.array() });
    }

    const { email, password } = req.body;

    const result = await pool.query(
      `SELECT u.id, u.tenant_id, u.email, u.session_version, u.password_hash, u.full_name,
              u.role, u.position, u.feature_access, u.is_active, u.created_at, u.branch_id, b.name AS branch_name,
              t.business_name, t.subscription_tier, t.subscription_status
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       LEFT JOIN branches b ON b.id = u.branch_id
       WHERE u.email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Rule B4: staff over the plan's user limit cannot sign in.
    const seat = await seatProblem(user);
    if (seat) return res.status(403).json(seat);

    // Update last login
    await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

    const { accessToken, refreshToken } = generateTokens(user.id, user.tenant_id, user.role, user.session_version);
    await storeRefreshToken(user.id, refreshToken, req);

    res.json({
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        position: user.position,
        feature_access: require('../services/staff-access').access(user),
        branchId: user.branch_id,
        branchName: user.branch_name,
      },
      tenant: {
        id: user.tenant_id,
        businessName: user.business_name,
        subscriptionTier: user.subscription_tier,
        subscriptionStatus: user.subscription_status,
      },
    });
  })
);

// ── POST /api/auth/refresh ─────────────────────────────────────────────────
router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token required' });
    }

    let decoded;
    try {
      decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    // Validate against DB
    const crypto = require('crypto');
    const hash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    const tokenResult = await pool.query(
      `SELECT * FROM refresh_tokens WHERE token_hash = $1 AND expires_at > NOW()`,
      [hash]
    );

    if (tokenResult.rows.length === 0) {
      return res.status(401).json({ error: 'Refresh token not found or expired' });
    }

    // Get user info
    const userResult = await pool.query(
      'SELECT id, tenant_id, role, session_version FROM users WHERE id = $1',
      [decoded.userId]
    );
    if (userResult.rows.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }

    const user = userResult.rows[0];

    if ((decoded.sessionVersion ?? 0) !== user.session_version) {
      return res.status(401).json({ error: 'Sign in again after account recovery.' });
    }

    // Rotate: delete old, issue new
    await pool.query('DELETE FROM refresh_tokens WHERE token_hash = $1', [hash]);
    const { accessToken, refreshToken: newRefreshToken } = generateTokens(
      user.id, user.tenant_id, user.role, user.session_version
    );
    await storeRefreshToken(user.id, newRefreshToken, req);

    res.json({ accessToken, refreshToken: newRefreshToken });
  })
);

// ── POST /api/auth/logout ──────────────────────────────────────────────────
router.post(
  '/logout',
  authenticateForBilling,
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body;
    if (refreshToken) {
      const hash = crypto.createHash('sha256').update(refreshToken).digest('hex');
      await pool.query('DELETE FROM refresh_tokens WHERE token_hash = $1', [hash]);
    }
    res.json({ message: 'Logged out successfully' });
  })
);

// ── GET /api/auth/me ───────────────────────────────────────────────────────
router.get(
  '/me',
  authenticateForBilling,
  asyncHandler(async (req, res) => {
    res.json({ user: req.user });
  })
);

// ── POST /api/auth/forgot-password ─────────────────────────────────────────
// Body: { email, method?, phone?, storeName? }.
// method 'email' (the default): the reset link is emailed to the account's
// own address. If email isn't set up on the server or the send fails, the
// request goes to the admin Support inbox and an admin sends a link.
// method 'phone': the owner chose to have the RetailPro team call or text
// them instead; nothing is emailed and the request goes to the Support inbox
// with their number, for the admin to confirm it's them first.
// Apps from before this change send a phone number with no method; they are
// treated as 'email', so nobody is called unless they chose it.
// The reply is the same whether or not an account matches, and /api/auth is
// rate-limited. `delivery` says only whether email is set up on the server.
const PHONE = /^\+?[0-9][0-9 ()-]{5,22}[0-9]$/;
router.post(
  '/forgot-password',
  [
    body('email').isEmail().normalizeEmail().withMessage('Valid email is required'),
    body('method').optional({ values: 'falsy' }).isIn(['email', 'phone']).withMessage('method is email or phone'),
    body('phone')
      .if((value, { req }) => req.body.method === 'phone')
      .trim()
      .matches(PHONE)
      .withMessage('Enter a phone number we can call or text, like 0917 123 4567.'),
    body('storeName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  ],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ errors: errors.array() });
    }

    const { email } = req.body;
    const byPhone = req.body.method === 'phone';
    const phone = byPhone ? String(req.body.phone).trim() : null;
    const storeName = req.body.storeName ? String(req.body.storeName).trim() : null;
    const emailOn = emailService.configured();
    const userResult = await pool.query(
      `SELECT u.id, u.email, u.full_name, u.is_active, u.role, t.business_name, t.phone AS store_phone
       FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id
       WHERE u.email = $1`,
      [email]
    );

    if (userResult.rows.length > 0 && userResult.rows[0].is_active) {
      const user = userResult.rows[0];

      let mailed = { sent: false, reason: 'phone_chosen' };
      if (!byPhone) {
        const { rawToken } = await createResetToken(user.id, 30, pool, user.email);
        mailed = await emailResetLink({ to: user.email, name: user.full_name, rawToken, validFor: '30 minutes' });
        if (process.env.NODE_ENV !== 'production') {
          console.log(`[Password Reset] ${user.email}: ${resetLink(rawToken)}`);
        }
      }

      // If they chose phone, or the email could not go, the request lands in
      // the admin Support inbox and the admin sends a fresh link from there.
      // One open request per account; a newer one updates it.
      if (!mailed.sent) {
        const digits = (value) => String(value || '').replace(/\D/g, '').slice(-10);
        const lines = byPhone
          ? [
              'Requested from Forgot password in the owner app. The owner chose to be called or texted instead of getting an email.',
              `Phone to call or text: ${phone}`,
              `Store name they gave: ${storeName || '(none)'}`,
              `Store on file: ${user.business_name || '(none)'}`,
              user.store_phone
                ? `Store phone on file: ${user.store_phone}${digits(user.store_phone) === digits(phone) ? ' (matches)' : ' (different number)'}`
                : 'Store phone on file: (none)',
              user.role === 'owner'
                ? 'Call or text them to check it is really the owner, then send the reset link to that number.'
                : `This is a ${user.role} account. Their store owner can reset it in the owner app.`,
            ]
          : [
              mailed.reason === 'not_configured'
                ? 'Requested from Forgot password. Email is not set up on the server, so the reset link could not be emailed.'
                : `Requested from Forgot password. The reset email could not be sent (${mailed.reason || 'unknown error'}).`,
              'Send a reset link to the email on the account.',
            ];
        const message = lines.join('\n');
        const updated = await pool.query(
          `UPDATE support_requests
              SET message = $2, contact_phone = $3,
                  updated_at = NOW(), last_activity_at = NOW()
            WHERE user_id = $1 AND topic = 'password_reset' AND status NOT IN ('resolved', 'closed')`,
          [user.id, message, phone]
        );
        if (!updated.rowCount) await pool.query(
          `INSERT INTO support_requests (tenant_id, user_id, name, email, topic, category, source, subject, message, contact_phone)
           SELECT u.tenant_id, u.id, u.full_name, u.email, 'password_reset', 'account', 'forgot_password',
                  'Password reset requested', $2, $3
           FROM users u
           WHERE u.id = $1
             AND NOT EXISTS (
               SELECT 1 FROM support_requests s
               WHERE s.user_id = u.id AND s.topic = 'password_reset' AND s.status NOT IN ('resolved', 'closed')
             )`,
          [user.id, message, phone]
        );
      }
    }

    const delivery = byPhone ? 'phone' : emailOn ? 'email' : 'support';
    res.json({
      delivery,
      message:
        delivery === 'email'
          ? 'If an account uses that email, a link to choose a new password is on its way there.'
          : delivery === 'phone'
            ? 'If an account uses that email, the RetailPro team will call or text that number.'
            : 'If an account uses that email, the RetailPro team will send a link to choose a new password.',
    });
  })
);

// ── POST /api/auth/reset-password ──────────────────────────────────────────
router.post(
  '/reset-password',
  [
    body('token').trim().notEmpty().withMessage('Reset token is required'),
    body('newPassword')
      .isLength({ min: 6 })
      .withMessage('Password must be at least 6 characters'),
  ],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ errors: errors.array() });
    }

    const { token, newPassword } = req.body;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const resetResult = await client.query(
        `SELECT id, user_id
         FROM password_reset_tokens
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
         FOR UPDATE`,
        [tokenHash]
      );

      if (resetResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Reset token is invalid or has expired.' });
      }

      const row = resetResult.rows[0];
      const passwordHash = await bcrypt.hash(newPassword, 12);

      await client.query(
        'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
        [passwordHash, row.user_id]
      );
      await client.query(
        'UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1',
        [row.id]
      );
      // Invalidate existing refresh tokens after a password reset.
      await client.query('DELETE FROM refresh_tokens WHERE user_id = $1', [row.user_id]);
      await client.query('COMMIT');

      res.json({ message: 'Your password has been reset. You can now sign in.' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// ── GET /api/auth/sessions ─────────────────────────────────────────────────
router.get(
  '/sessions',
  authenticateForBilling,
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT id, device_label, ip_address, last_used_at, created_at, expires_at
       FROM refresh_tokens
       WHERE user_id = $1 AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 20`,
      [req.user.id]
    );
    res.json({ sessions: result.rows });
  })
);

// ── DELETE /api/auth/sessions/:id ──────────────────────────────────────────
router.delete(
  '/sessions/:id',
  authenticateForBilling,
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      'DELETE FROM refresh_tokens WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }
    res.json({ message: 'Session revoked' });
  })
);

module.exports = router;
