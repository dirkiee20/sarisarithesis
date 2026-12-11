const crypto = require('node:crypto');
const express = require('express');
const pool = require('../config/database');
const { authenticateForBilling } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');

const router = express.Router();

const APP_CATALOG = {
  cashier: {
    id: 'cashier',
    name: 'SariSari Pro — Cashier',
    version: '1.0.0',
    packageId: 'com.sarisari_pro.app',
    downloadPath: '/downloads/sarisari-cashier.apk',
  },
  owner: {
    id: 'owner',
    name: 'SariSari Pro — Owner',
    version: '1.0.0',
    packageId: 'com.sarisaripro.sarisari_owner',
    downloadPath: '/downloads/sarisari-owner.apk',
  },
};

function getSigningSecret() {
  const configured = process.env.DOWNLOAD_SIGNING_SECRET || process.env.JWT_SECRET;
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('DOWNLOAD_SIGNING_SECRET must be set in production');
  }
  return 'sarisari-dev-download-secret';
}

function signDownloadTicket(payload) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

async function resolveDownloadEntitlement(tenantId) {
  const [tenantRes, pendingSubRes] = await Promise.all([
    pool.query(
      `SELECT id, subscription_tier, subscription_status, suspension_reason
       FROM tenants WHERE id = $1`,
      [tenantId]
    ),
    pool.query(
      `SELECT id, tier, months, amount, method, reference, created_at
       FROM payment_submissions
       WHERE tenant_id = $1 AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`,
      [tenantId]
    ),
  ]);

  const tenant = tenantRes.rows[0];
  const pendingSubmission = pendingSubRes.rows[0] || null;

  if (!tenant) {
    return { eligible: false, state: 'no_account', reason: 'Store account not found.' };
  }
  if (tenant.subscription_status === 'cancelled') {
    return {
      eligible: false,
      state: 'cancelled',
      reason: 'This store account has been cancelled. Contact support to restore access.',
      pendingSubmission,
    };
  }
  if (tenant.subscription_status === 'suspended') {
    return {
      eligible: false,
      state: 'expired',
      reason:
        tenant.suspension_reason === 'non_payment'
          ? 'Your subscription is suspended for non-payment. Complete renewal to unlock downloads.'
          : 'Your store account is suspended. Contact support for assistance.',
      pendingSubmission,
    };
  }
  if (tenant.subscription_status === 'inactive') {
    if (pendingSubmission) {
      return {
        eligible: false,
        state: 'pending_payment',
        reason: 'Your payment submission is awaiting verification before software downloads unlock.',
        pendingSubmission,
      };
    }
    return {
      eligible: false,
      state: 'no_subscription',
      reason: 'Select a subscription plan (Free, Pro, or Enterprise) to unlock software downloads.',
      pendingSubmission: null,
    };
  }

  return {
    eligible: true,
    state: 'active',
    tier: tenant.subscription_tier,
    pendingSubmission,
  };
}

router.use(authenticateForBilling);

// ── GET /api/releases/entitlement ──────────────────────────────────────────
router.get(
  '/entitlement',
  asyncHandler(async (req, res) => {
    const entitlement = await resolveDownloadEntitlement(req.tenantId);
    res.json({ entitlement });
  })
);

// ── POST /api/releases/:appId/authorize ────────────────────────────────────
router.post(
  '/:appId/authorize',
  asyncHandler(async (req, res) => {
    const app = APP_CATALOG[req.params.appId];
    if (!app) {
      return res.status(404).json({ error: 'Unknown application build.' });
    }

    const entitlement = await resolveDownloadEntitlement(req.tenantId);
    if (!entitlement.eligible) {
      return res.status(403).json({
        error: entitlement.reason,
        state: entitlement.state,
        pendingSubmission: entitlement.pendingSubmission || null,
      });
    }

    const expiresAt = Math.floor(Date.now() / 1000) + 5 * 60; // 5-minute signed URL
    const ticket = signDownloadTicket({
      app: app.id,
      version: app.version,
      sub: req.user.id,
      tenantId: req.tenantId,
      tier: entitlement.tier,
      exp: expiresAt,
    });

    await pool.query(
      `INSERT INTO download_logs (tenant_id, user_id, app_id, version, tier, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        req.tenantId,
        req.user.id,
        app.id,
        app.version,
        entitlement.tier,
        String(req.ip || '').slice(0, 64),
        String(req.headers['user-agent'] || '').slice(0, 180),
      ]
    );

    res.json({
      app: app.id,
      version: app.version,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
      ticket,
      downloadUrl: `${app.downloadPath}?ticket=${encodeURIComponent(ticket)}`,
    });
  })
);

module.exports = router;
module.exports.signDownloadTicket = signDownloadTicket;
module.exports.resolveDownloadEntitlement = resolveDownloadEntitlement;
