const express = require('express');
const { authenticateForBilling, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const {
  cancelCheckoutSession,
  createCheckoutSession,
  getCheckoutSession,
  retryCheckoutSession,
  submitCheckoutSession,
  verifyPaymongoSignature,
} = require('../services/checkout.service');
const { recordPayment } = require('../services/enforcement.service');
const pool = require('../config/database');

const router = express.Router();

// ── POST /api/checkout/webhook/paymongo ────────────────────────────────────
// Webhook verification when PayMongo is configured via PAYMONGO_WEBHOOK_SECRET.
router.post(
  '/webhook/paymongo',
  asyncHandler(async (req, res) => {
    const secret = process.env.PAYMONGO_WEBHOOK_SECRET;
    if (!secret) {
      return res.status(501).json({ error: 'PayMongo webhook is not configured on this server.' });
    }
    const sig = req.headers['paymongo-signature'];
    const rawBody = req.rawBody || JSON.stringify(req.body || {});
    if (!verifyPaymongoSignature(rawBody, sig, secret)) {
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }

    const eventType = req.body?.data?.attributes?.type;
    const providerSessionId = req.body?.data?.attributes?.data?.id;
    if (eventType === 'checkout_session.payment.paid' && providerSessionId) {
      const sessionRes = await pool.query(
        'SELECT * FROM checkout_sessions WHERE provider_session_id = $1',
        [providerSessionId]
      );
      const cs = sessionRes.rows[0];
      if (cs && cs.status !== 'completed') {
        const result = await recordPayment(
          cs.tenant_id,
          {
            tier: cs.tier,
            months: cs.months,
            amount: Number(cs.total_amount),
            method: 'paymongo',
            reference: providerSessionId,
            notes: 'Verified via PayMongo webhook',
          },
          null
        );
        await pool.query(
          `UPDATE checkout_sessions
           SET status = 'completed', payment_id = $2, updated_at = NOW()
           WHERE id = $1`,
          [cs.id, result.payment.id]
        );
      }
    }

    res.json({ received: true });
  })
);

router.use(authenticateForBilling);

// ── POST /api/checkout/sessions ────────────────────────────────────────────
router.post(
  '/sessions',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const payload = await createCheckoutSession(req.tenantId, req.user.id, req.body || {});
    res.status(201).json(payload);
  })
);

// ── GET /api/checkout/sessions/:id ─────────────────────────────────────────
router.get(
  '/sessions/:id',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const payload = await getCheckoutSession(req.params.id, req.tenantId);
    res.json(payload);
  })
);

// ── POST /api/checkout/sessions/:id/submit ─────────────────────────────────
router.post(
  '/sessions/:id/submit',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const payload = await submitCheckoutSession(
      req.params.id,
      req.tenantId,
      req.user.id,
      req.body || {}
    );
    res.json(payload);
  })
);

// ── POST /api/checkout/sessions/:id/cancel ─────────────────────────────────
router.post(
  '/sessions/:id/cancel',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const payload = await cancelCheckoutSession(req.params.id, req.tenantId);
    res.json(payload);
  })
);

// ── POST /api/checkout/sessions/:id/retry ──────────────────────────────────
router.post(
  '/sessions/:id/retry',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const payload = await retryCheckoutSession(req.params.id, req.tenantId, req.user.id);
    res.status(201).json(payload);
  })
);

module.exports = router;
