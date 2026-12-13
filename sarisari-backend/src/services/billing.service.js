const pool = require('../config/database');
const { getPlan } = require('../config/plans');
const { recordPayment } = require('./enforcement.service');
const { assertCanMoveTo, paymentPurpose } = require('./plan-change.service');
const { getTaxSettings, subscriptionPrice } = require('./tax.service');

function httpError(status, message) {
  const error = new Error(message);
  error.statusCode = status;
  return error;
}

/** How stores pay the platform. Set by the admin in Settings. */
const DEFAULT_BILLING_SETTINGS = {
  gcashName: '',
  gcashNumber: '',
  bankName: '',
  bankAccountName: '',
  bankAccountNumber: '',
  instructions:
    'Pay the amount due, then send the reference number from your receipt. Your payment is confirmed within one business day.',
};

const TEXT_FIELDS = Object.keys(DEFAULT_BILLING_SETTINGS);
const PAYMENT_METHODS = ['gcash', 'maya', 'bank transfer', 'cash'];

async function getBillingSettings(db = pool) {
  const result = await db.query("SELECT value FROM platform_settings WHERE key = 'billing'");
  return { ...DEFAULT_BILLING_SETTINGS, ...(result.rows[0]?.value || {}) };
}

async function saveBillingSettings(input) {
  const next = await getBillingSettings();
  for (const key of TEXT_FIELDS) {
    if (input[key] !== undefined) {
      next[key] = String(input[key] || '').trim().slice(0, key === 'instructions' ? 600 : 120);
    }
  }
  await pool.query(
    `INSERT INTO platform_settings (key, value, updated_at)
     VALUES ('billing', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(next)]
  );
  return next;
}

const RECEIPT_TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

/**
 * A screenshot of the payment receipt, sent as a data URL
 * ("data:image/jpeg;base64,..."). Optional so older app versions still work.
 */
function parseReceiptImage(value) {
  if (value === undefined || value === null || value === '') return null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(value));
  if (!match) throw httpError(400, 'The screenshot must be a JPG, PNG or WebP image.');
  const data = Buffer.from(match[2], 'base64');
  if (data.length === 0) throw httpError(400, 'The screenshot is empty.');
  if (data.length > MAX_RECEIPT_BYTES) throw httpError(400, 'The screenshot is too large. Use an image under 4 MB.');
  const magic = RECEIPT_TYPES[match[1]];
  if (!magic.every((byte, i) => data[i] === byte)) {
    throw httpError(400, 'The screenshot file is not a valid image.');
  }
  return { mime: match[1], data };
}

const TIER_NAMES = { free: 'Free', pro: 'Pro', enterprise: 'Enterprise' };

/** "Upgrade from Pro to Enterprise", "Renewal of Pro", ... */
function describePurpose(sub) {
  const to = TIER_NAMES[sub.tier] || sub.tier;
  const from = TIER_NAMES[sub.from_tier] || sub.from_tier;
  switch (sub.purpose) {
    case 'renewal': return `Renewal of ${to}`;
    case 'upgrade': return from ? `Upgrade from ${from} to ${to}` : `Upgrade to ${to}`;
    case 'downgrade': return from ? `Downgrade from ${from} to ${to}` : `Downgrade to ${to}`;
    case 'new': return `New ${to} subscription`;
    default: return `${to} payment`;
  }
}

/** An owner reports a payment they made; the admin confirms it later. */
async function submitPayment(tenantId, userId, input) {
  const tier = String(input.tier || '');
  if (!['pro', 'enterprise'].includes(tier)) {
    throw httpError(400, 'Choose the Pro or Enterprise plan.');
  }
  const months = Math.trunc(Number(input.months || 1));
  if (!Number.isFinite(months) || months < 1 || months > 12) {
    throw httpError(400, 'Months must be between 1 and 12.');
  }
  const method = String(input.method || '').toLowerCase();
  if (!PAYMENT_METHODS.includes(method)) {
    throw httpError(400, `Payment method must be one of: ${PAYMENT_METHODS.join(', ')}.`);
  }
  const reference = String(input.reference || '').trim();
  if (reference.length < 4 || reference.length > 60) {
    throw httpError(400, 'Enter the reference number from your receipt.');
  }
  // The plan price plus VAT when the platform charges it on top.
  const price = subscriptionPrice(getPlan(tier).monthlyPrice * months, await getTaxSettings());
  const expected = price.total;
  const amount = input.amount === undefined || input.amount === '' ? expected : Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw httpError(400, 'Enter the amount you paid.');
  }
  const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(String(input.paidOn || '')) ? input.paidOn : null;
  const receipt = parseReceiptImage(input.receiptImage);

  const tenant = await pool.query('SELECT subscription_tier FROM tenants WHERE id = $1', [tenantId]);
  const fromTier = tenant.rows[0]?.subscription_tier || 'free';
  const purpose = paymentPurpose(fromTier, tier);
  // A downgrade is refused while the store uses more than the lower plan allows.
  await assertCanMoveTo(tenantId, fromTier, tier);

  const pending = await pool.query(
    "SELECT 1 FROM payment_submissions WHERE tenant_id = $1 AND status = 'pending'",
    [tenantId]
  );
  if (pending.rows.length > 0) {
    throw httpError(409, 'You already sent a payment that is waiting for confirmation.');
  }
  const duplicate = await pool.query(
    "SELECT 1 FROM payment_submissions WHERE tenant_id = $1 AND LOWER(reference) = LOWER($2) AND status <> 'rejected'",
    [tenantId, reference]
  );
  if (duplicate.rows.length > 0) {
    throw httpError(409, 'This reference number was already sent.');
  }

  const result = await pool.query(
    `INSERT INTO payment_submissions
       (tenant_id, tier, months, amount, method, reference, paid_on, note, submitted_by,
        purpose, from_tier)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [tenantId, tier, months, amount, method, reference, paidOn,
     input.note ? String(input.note).slice(0, 300) : null, userId,
     purpose, fromTier === 'free' ? null : fromTier]
  );
  const submission = result.rows[0];
  if (receipt) {
    await pool.query(
      'INSERT INTO payment_receipts (submission_id, mime, image) VALUES ($1, $2, $3)',
      [submission.id, receipt.mime, receipt.data]
    );
  }
  return { submission: { ...submission, has_receipt: Boolean(receipt) }, expectedAmount: expected, price };
}

/** Admin confirms a submission: records the payment and reactivates the store if needed. */
async function confirmSubmission(submissionId, adminId) {
  const claimed = await pool.query(
    `UPDATE payment_submissions
     SET status = 'confirmed', reviewed_by = $2, reviewed_at = NOW()
     WHERE id = $1 AND status = 'pending'
     RETURNING *`,
    [submissionId, adminId]
  );
  if (claimed.rows.length === 0) {
    throw httpError(409, 'This payment was already reviewed or does not exist.');
  }
  const sub = claimed.rows[0];
  try {
    // The store may have added products, staff or branches since it asked
    // to move to a smaller plan.
    const current = await pool.query('SELECT subscription_tier FROM tenants WHERE id = $1', [sub.tenant_id]);
    await assertCanMoveTo(sub.tenant_id, current.rows[0]?.subscription_tier || 'free', sub.tier);
    const result = await recordPayment(sub.tenant_id, {
      tier: sub.tier,
      months: sub.months,
      amount: Number(sub.amount),
      method: sub.method,
      reference: sub.reference,
      notes: `${describePurpose(sub)}. Submitted by the store owner`,
      paidAt: sub.paid_on || undefined,
    }, adminId);
    await pool.query('UPDATE payment_submissions SET payment_id = $2 WHERE id = $1', [sub.id, result.payment.id]);
    await pool.query(
      `UPDATE checkout_sessions
       SET status = 'completed', payment_id = $2, updated_at = NOW()
       WHERE payment_submission_id = $1`,
      [sub.id, result.payment.id]
    );
    return { submission: { ...sub, payment_id: result.payment.id }, ...result };
  } catch (err) {
    await pool.query(
      "UPDATE payment_submissions SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL WHERE id = $1",
      [sub.id]
    );
    throw err;
  }
}

async function rejectSubmission(submissionId, adminId, reason) {
  const text = String(reason || '').trim();
  if (!text) throw httpError(400, 'Tell the owner why the payment was not accepted.');
  const result = await pool.query(
    `UPDATE payment_submissions
     SET status = 'rejected', review_note = $3, reviewed_by = $2, reviewed_at = NOW()
     WHERE id = $1 AND status = 'pending'
     RETURNING *`,
    [submissionId, adminId, text.slice(0, 300)]
  );
  if (result.rows.length === 0) {
    throw httpError(409, 'This payment was already reviewed or does not exist.');
  }
  await pool.query(
    `UPDATE checkout_sessions
     SET status = 'failed', failure_reason = $2, updated_at = NOW()
     WHERE payment_submission_id = $1`,
    [submissionId, text.slice(0, 300)]
  );
  return result.rows[0];
}

module.exports = {
  PAYMENT_METHODS,
  describePurpose,
  confirmSubmission,
  getBillingSettings,
  rejectSubmission,
  saveBillingSettings,
  submitPayment,
};
