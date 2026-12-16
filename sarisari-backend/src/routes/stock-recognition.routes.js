const express = require('express');
const pool = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { requireFeature, upgradeError } = require('../middleware/plan.middleware');
const { getLimit, getPlan } = require('../config/plans');
const { recognizeStockPhoto, identifyProductPhoto } = require('../services/stock-recognition.service');

const router = express.Router();
router.use(authenticate);

const FEATURE = 'photo_restock';

async function scansThisMonth(tenantId) {
  const result = await pool.query(
    `SELECT COALESCE(SUM(units), 0)::int AS used
     FROM ai_usage_events
     WHERE tenant_id = $1 AND feature = $2
       AND created_at >= date_trunc('month', NOW())`,
    [tenantId, FEATURE]
  );
  return result.rows[0].used;
}

/** Refuses the scan when this month's photo scans are used up. */
async function checkQuota(req, res) {
  const limit = getLimit(req.user.subscription_tier, 'photoScansPerMonth');
  const used = await scansThisMonth(req.tenantId);
  if (limit !== null && used >= limit) {
    upgradeError(res, {
      feature: FEATURE,
      tier: req.user.subscription_tier,
      message: `You have used all ${limit} photo scans included in the ${getPlan(req.user.subscription_tier).name} plan this month.`,
    });
    return null;
  }
  return { used, limit };
}

async function recordScan(req, metadata) {
  await pool.query(
    `INSERT INTO ai_usage_events (tenant_id, user_id, feature, units, metadata)
     VALUES ($1, $2, $3, 1, $4::jsonb)`,
    [req.tenantId, req.user.id, FEATURE, JSON.stringify(metadata)]
  );
}

// ── POST /api/stock-recognition ────────────────────────────────────────────
// Body: { image: base64, mediaType?: 'image/jpeg', catalog: [{ ref, name, category }] }
// Returns the catalog products found in the photo with unit counts. The app
// confirms them and adds the stock locally.
router.post(
  '/',
  require('../services/staff-access').permit('stock'),
  requireFeature(FEATURE),
  asyncHandler(async (req, res) => {
    const quota = await checkQuota(req, res);
    if (!quota) return;

    const result = await recognizeStockPhoto(req.body || {});
    await recordScan(req, {
      kind: 'restock',
      matched: result.items.length,
      unmatched: result.unmatched.length,
      units: result.items.reduce((sum, item) => sum + item.quantity, 0),
    });

    res.json({
      ...result,
      usage: { used: quota.used + 1, limit: quota.limit },
    });
  })
);

// ── POST /api/stock-recognition/product ────────────────────────────────────
// Body: { image: base64, mediaType?, categories: [string], catalog?: [{ ref, name }] }
// Reads a new product's packaging to fill in the Add product form: name,
// brand, size, category, description, barcode (if legible), the SRP when one
// is printed on the pack, and how many units are in the photo. Counts as one
// photo scan.
router.post(
  '/product',
  require('../services/staff-access').permit('products'),
  requireFeature(FEATURE),
  asyncHandler(async (req, res) => {
    const quota = await checkQuota(req, res);
    if (!quota) return;

    const result = await identifyProductPhoto(req.body || {});
    await recordScan(req, {
      kind: 'new_product',
      recognized: Boolean(result.product),
      existing: Boolean(result.existing),
      units: result.product?.quantity || 0,
    });

    res.json({
      ...result,
      usage: { used: quota.used + 1, limit: quota.limit },
    });
  })
);

// ── GET /api/stock-recognition/usage ───────────────────────────────────────
router.get(
  '/usage',
  asyncHandler(async (req, res) => {
    res.json({
      used: await scansThisMonth(req.tenantId),
      limit: getLimit(req.user.subscription_tier, 'photoScansPerMonth'),
      enabled: getPlan(req.user.subscription_tier).features[FEATURE],
    });
  })
);

module.exports = router;
module.exports.scansThisMonth = scansThisMonth;
