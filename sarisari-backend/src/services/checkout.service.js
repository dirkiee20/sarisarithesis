const crypto = require('node:crypto');
const pool = require('../config/database');
const { getPlan } = require('../config/plans');
const { getTaxSettings } = require('./tax.service');
const { getBillingSettings, PAYMENT_METHODS, submitPayment } = require('./billing.service');
const { logStatusEvent } = require('./enforcement.service');

const SESSION_TTL_MINUTES = 30;
const ONLINE_PAYMENT_METHODS = ['gcash', 'maya', 'bank transfer'];

function httpError(status, message, code) {
  const err = new Error(message);
  err.statusCode = status;
  if (code) err.code = code;
  return err;
}

async function computePricing(tier, months, client = pool) {
  const plan = getPlan(tier);
  if (!plan || plan.tier !== tier) {
    throw httpError(400, 'Selected subscription plan is invalid.', 'INVALID_PLAN');
  }
  const cleanMonths = Math.trunc(Number(months || 1));
  if (!Number.isFinite(cleanMonths) || cleanMonths < 1 || cleanMonths > 12) {
    throw httpError(400, 'Billing duration must be between 1 and 12 months.', 'INVALID_MONTHS');
  }

  const totalAmount = tier === 'free' ? 0 : Math.round(plan.monthlyPrice * cleanMonths * 100) / 100;
  const taxSettings = await getTaxSettings(client);
  const vatAmount =
    totalAmount > 0 && taxSettings.subscriptionPricesIncludeVat
      ? Math.round((totalAmount * taxSettings.vatRate * 100) / (100 + taxSettings.vatRate)) / 100
      : 0;
  const netAmount = Math.round((totalAmount - vatAmount) * 100) / 100;

  return {
    plan,
    months: cleanMonths,
    billingCycle: cleanMonths === 12 ? 'annual' : 'monthly',
    subtotal: totalAmount,
    vatAmount,
    netAmount,
    totalAmount,
    vatRate: taxSettings.vatRate,
    vatIncluded: taxSettings.subscriptionPricesIncludeVat,
  };
}

async function createCheckoutSession(tenantId, userId, input = {}) {
  const tier = String(input.tier || 'pro').toLowerCase();
  const months = tier === 'free' ? 1 : Number(input.months || 1);
  const paymentMethod = input.paymentMethod
    ? String(input.paymentMethod).toLowerCase().trim()
    : 'gcash';
  const idempotencyKey = input.idempotencyKey
    ? String(input.idempotencyKey).trim().slice(0, 120)
    : null;

  if (tier !== 'free' && !ONLINE_PAYMENT_METHODS.includes(paymentMethod) && paymentMethod !== 'paymongo') {
    throw httpError(
      400,
      `Payment method must be one of: ${ONLINE_PAYMENT_METHODS.join(', ')}.`,
      'INVALID_METHOD'
    );
  }

  if (idempotencyKey) {
    const existing = await pool.query(
      `SELECT * FROM checkout_sessions
       WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, idempotencyKey]
    );
    if (existing.rows.length > 0) {
      return getCheckoutSession(existing.rows[0].id, tenantId);
    }
  }

  const pricing = await computePricing(tier, months);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MINUTES * 60 * 1000);
  const provider =
    tier === 'free'
      ? 'free_activation'
      : paymentMethod === 'paymongo' && process.env.PAYMONGO_SECRET_KEY
        ? 'paymongo'
        : 'manual_reference';

  const result = await pool.query(
    `INSERT INTO checkout_sessions (
       tenant_id, user_id, tier, months, billing_cycle,
       subtotal, vat_amount, net_amount, total_amount,
       payment_method, status, idempotency_key, provider, expires_at, metadata
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'open', $11, $12, $13, $14::jsonb)
     RETURNING *`,
    [
      tenantId,
      userId,
      tier,
      pricing.months,
      pricing.billingCycle,
      pricing.subtotal,
      pricing.vatAmount,
      pricing.netAmount,
      pricing.totalAmount,
      tier === 'free' ? 'free' : paymentMethod,
      idempotencyKey,
      provider,
      expiresAt,
      JSON.stringify({ vatRate: pricing.vatRate, vatIncluded: pricing.vatIncluded }),
    ]
  );

  return getCheckoutSession(result.rows[0].id, tenantId);
}

async function expireSessionIfNeeded(session) {
  if (
    session.status === 'open' &&
    session.expires_at &&
    new Date(session.expires_at).getTime() <= Date.now()
  ) {
    const updated = await pool.query(
      `UPDATE checkout_sessions
       SET status = 'expired', updated_at = NOW()
       WHERE id = $1 AND status = 'open'
       RETURNING *`,
      [session.id]
    );
    return updated.rows[0] || session;
  }
  return session;
}

async function getCheckoutSession(sessionId, tenantId) {
  const result = await pool.query(
    `SELECT cs.*,
            ps.status AS submission_status,
            ps.reference AS submission_reference,
            ps.review_note AS submission_review_note,
            sp.id AS receipt_id,
            sp.paid_at AS receipt_paid_at,
            sp.period_start AS receipt_period_start,
            sp.period_end AS receipt_period_end
     FROM checkout_sessions cs
     LEFT JOIN payment_submissions ps ON ps.id = cs.payment_submission_id
     LEFT JOIN subscription_payments sp ON sp.id = cs.payment_id
     WHERE cs.id = $1 AND cs.tenant_id = $2`,
    [sessionId, tenantId]
  );

  if (result.rows.length === 0) {
    throw httpError(404, 'Checkout session not found.', 'SESSION_NOT_FOUND');
  }

  const row = await expireSessionIfNeeded(result.rows[0]);
  const howToPay = await getBillingSettings();
  const plan = getPlan(row.tier);

  return {
    session: {
      id: row.id,
      tier: row.tier,
      planName: plan.name,
      months: row.months,
      billingCycle: row.billing_cycle,
      subtotal: Number(row.subtotal),
      vatAmount: Number(row.vat_amount),
      netAmount: Number(row.net_amount),
      totalAmount: Number(row.total_amount),
      paymentMethod: row.payment_method,
      status: row.status,
      provider: row.provider,
      failureReason: row.failure_reason,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      submissionStatus: row.submission_status,
      submissionReference: row.submission_reference,
      submissionReviewNote: row.submission_review_note,
      receipt: row.receipt_id
        ? {
            id: row.receipt_id,
            paidAt: row.receipt_paid_at,
            periodStart: row.receipt_period_start,
            periodEnd: row.receipt_period_end,
          }
        : null,
    },
    howToPay: {
      ...howToPay,
      methods: PAYMENT_METHODS.filter((m) => m !== 'cash'),
    },
  };
}

async function submitCheckoutSession(sessionId, tenantId, userId, input = {}) {
  const current = await getCheckoutSession(sessionId, tenantId);
  const session = current.session;

  if (session.status === 'completed' || session.status === 'pending_verification') {
    return current;
  }
  if (session.status === 'expired') {
    throw httpError(410, 'This checkout session has expired. Start a new attempt.', 'SESSION_EXPIRED');
  }
  if (session.status === 'cancelled') {
    throw httpError(409, 'This checkout session was cancelled.', 'SESSION_CANCELLED');
  }

  // Free plan activation happens atomically on the server without payment.
  if (session.tier === 'free') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const tenantRes = await client.query(
        'SELECT subscription_tier, subscription_status FROM tenants WHERE id = $1 FOR UPDATE',
        [tenantId]
      );
      const t = tenantRes.rows[0];
      if (!t) throw httpError(404, 'Store not found');

      if (t.subscription_status === 'suspended' || t.subscription_status === 'cancelled') {
        throw httpError(403, 'Account cannot activate Free plan while suspended or closed.');
      }

      await client.query(
        `UPDATE tenants
         SET subscription_tier = 'free',
             subscription_status = 'active',
             subscription_started_at = COALESCE(subscription_started_at, NOW()),
             next_due_date = NULL,
             -- The free month is given once per store.
             free_ends_on = COALESCE(free_ends_on, (CURRENT_DATE + INTERVAL '1 month')::date),
             updated_at = NOW()
         WHERE id = $1`,
        [tenantId]
      );

      await client.query(
        `UPDATE checkout_sessions
         SET status = 'completed', payment_method = 'free', updated_at = NOW()
         WHERE id = $1`,
        [sessionId]
      );

      await logStatusEvent(client, {
        tenantId,
        eventType: 'free_plan_activated',
        fromTier: t.subscription_tier,
        toTier: 'free',
        fromStatus: t.subscription_status,
        toStatus: 'active',
        reason: 'Activated Free plan from website checkout.',
        actor: 'owner',
      });

      await client.query('COMMIT');
      return getCheckoutSession(sessionId, tenantId);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const method = String(input.paymentMethod || session.paymentMethod || 'gcash')
    .toLowerCase()
    .trim();
  if (!ONLINE_PAYMENT_METHODS.includes(method)) {
    throw httpError(400, `Payment method must be one of: ${ONLINE_PAYMENT_METHODS.join(', ')}.`);
  }

  // Authoritative total always comes from the server-created checkout session.
  const { submission } = await submitPayment(tenantId, userId, {
    tier: session.tier,
    months: session.months,
    amount: session.totalAmount,
    method,
    reference: input.reference,
    paidOn: input.paidOn,
    receiptImage: input.receiptImage,
    note: input.note || `Website checkout session ${sessionId}`,
  });

  await pool.query(
    `UPDATE checkout_sessions
     SET status = 'pending_verification',
         payment_method = $2,
         payment_submission_id = $3,
         updated_at = NOW()
     WHERE id = $1`,
    [sessionId, method, submission.id]
  );

  return getCheckoutSession(sessionId, tenantId);
}

async function cancelCheckoutSession(sessionId, tenantId) {
  const result = await pool.query(
    `UPDATE checkout_sessions
     SET status = 'cancelled', updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2 AND status = 'open'
     RETURNING id`,
    [sessionId, tenantId]
  );
  if (result.rows.length === 0) {
    throw httpError(409, 'Only open checkout sessions can be cancelled.');
  }
  return getCheckoutSession(sessionId, tenantId);
}

async function retryCheckoutSession(sessionId, tenantId, userId) {
  const prev = await getCheckoutSession(sessionId, tenantId);
  return createCheckoutSession(tenantId, userId, {
    tier: prev.session.tier,
    months: prev.session.months,
    paymentMethod: prev.session.paymentMethod,
    idempotencyKey: `retry-${sessionId}-${crypto.randomUUID()}`,
  });
}

function verifyPaymongoSignature(rawBody, signatureHeader, webhookSecret) {
  if (!signatureHeader || !webhookSecret || !rawBody) return false;
  const parts = Object.fromEntries(
    String(signatureHeader)
      .split(',')
      .map((item) => item.split('=').map((s) => s.trim()))
      .filter((pair) => pair.length === 2)
  );
  const timestamp = parts.t;
  const testSig = parts.te;
  const liveSig = parts.li;
  if (!timestamp || (!testSig && !liveSig)) return false;

  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  const candidate = process.env.NODE_ENV === 'production' ? liveSig || testSig : testSig || liveSig;
  if (!candidate || candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(expected));
}

module.exports = {
  computePricing,
  createCheckoutSession,
  getCheckoutSession,
  submitCheckoutSession,
  cancelCheckoutSession,
  retryCheckoutSession,
  verifyPaymongoSignature,
};
