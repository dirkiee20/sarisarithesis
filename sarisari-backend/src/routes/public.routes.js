const express = require('express');
const { categoryFor } = require('../services/support.service');
const { body, validationResult } = require('express-validator');
const pool = require('../config/database');
const { asyncHandler } = require('../middleware/error.middleware');
const { PLANS, TIERS, planMatrix } = require('../config/plans');
const { getTaxSettings, subscriptionPrice, subscriptionVat } = require('../services/tax.service');
const {
  BILLING_POLICY,
  DEFAULT_TAX_SETTINGS,
  PENALTY_ACTIONS,
  TAX_TYPES,
  VIOLATION_RULES,
} = require('../config/policies');

const router = express.Router();

const ALLOWED_ANALYTICS_EVENTS = new Set([
  'page_view',
  'product_explore',
  'pricing_view',
  'plan_selected',
  'register_started',
  'checkout_initiated',
  'checkout_submitted',
  'checkout_completed',
  'checkout_failed',
  'checkout_abandoned',
  'download_authorized',
  'subscription_renewed',
  'subscription_cancelled',
]);

const CHANGELOG_RELEASES = [
  {
    version: '1.0.0',
    releaseDate: '2026-12-10',
    channel: 'stable',
    apps: [
      {
        id: 'cashier',
        name: 'SariSari Pro — Cashier',
        packageId: 'com.sarisari_pro.app',
        platform: 'Android APK',
        minAndroid: 'Android 7.0+ (API 24+)',
        highlights: [
          'Offline-first POS checkout with cart, GCash, cash, and utang recording',
          'Camera barcode scanner and product catalog management',
          'Stock management with low-stock alerts and branch-aware sync',
          'Shift tracking, operating expenses, and built-in AI Cashier Assistant',
          'Summary-only cloud synchronization with automatic offline queueing',
        ],
      },
      {
        id: 'owner',
        name: 'SariSari Pro — Owner',
        packageId: 'com.sarisaripro.sarisari_owner',
        platform: 'Android APK',
        minAndroid: 'Android 7.0+ (API 24+)',
        highlights: [
          'Live store and multi-branch revenue, profit, and transaction dashboard',
          'Product management (add, edit, delete) and branch stock adjustments',
          'Staff accounts, role assignment, shifts, and utang receivables tracking',
          'Operating expenses, analytics reports, and AI Owner Assistant',
          'Website-connected subscription status and billing standing sync',
        ],
      },
    ],
  },
];

// ── GET /api/public/plans ──────────────────────────────────────────────────
router.get(
  '/plans',
  asyncHandler(async (_req, res) => {
    const matrix = planMatrix();
    const settings = await getTaxSettings();
    const { mode, rate } = subscriptionVat(settings);
    const detailedPlans = TIERS.map((tier) => {
      const price = subscriptionPrice(PLANS[tier].monthlyPrice, settings);
      return {
        ...PLANS[tier],
        annualTotal: PLANS[tier].monthlyPrice * 12,
        // One month with VAT: what the store pays.
        monthlyVat: price.vat,
        monthlyTotal: price.total,
        vatMode: mode,
        vatIncluded: mode === 'included',
        vatRate: rate,
      };
    });

    res.json({
      currency: 'PHP',
      vatMode: mode,
      vatIncluded: mode === 'included',
      vatRate: rate,
      plans: detailedPlans,
      categories: matrix.categories,
      billingPolicy: BILLING_POLICY,
    });
  })
);

// ── GET /api/public/policies ───────────────────────────────────────────────
router.get('/policies', (_req, res) => {
  res.json({
    billing: BILLING_POLICY,
    // Retired rules stay on old records but no longer apply.
    violations: VIOLATION_RULES.filter((rule) => rule.active !== false).map((rule) => ({
      ...rule,
      penalties: rule.penalties.map((key) => PENALTY_ACTIONS[key].label),
    })),
    taxTypes: TAX_TYPES,
    taxDefaults: {
      subscriptionPricesIncludeVat: DEFAULT_TAX_SETTINGS.subscriptionPricesIncludeVat,
      subscriptionVatMode: DEFAULT_TAX_SETTINGS.subscriptionVatMode,
      vatRate: DEFAULT_TAX_SETTINGS.vatRate,
    },
  });
});

// ── GET /api/public/changelog ──────────────────────────────────────────────
router.get('/changelog', (_req, res) => {
  res.json({ releases: CHANGELOG_RELEASES });
});

// ── POST /api/public/support ───────────────────────────────────────────────
router.post(
  '/support',
  [
    body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Name is required'),
    body('email').isEmail().normalizeEmail().withMessage('Valid email is required'),
    body('topic').optional().trim().isLength({ max: 60 }),
    body('subject').trim().isLength({ min: 3, max: 140 }).withMessage('Subject is required'),
    body('message').trim().isLength({ min: 10, max: 2000 }).withMessage('Message must be at least 10 characters'),
  ],
  asyncHandler(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ errors: errors.array() });
    }

    const { name, email, topic = 'general', subject, message } = req.body;
    const result = await pool.query(
      `INSERT INTO support_requests (name, email, topic, category, source, subject, message, last_activity_at)
       VALUES ($1, $2, $3, $4, 'website', $5, $6, NOW())
       RETURNING id, ticket_no, topic, subject, status, created_at`,
      [name, email, topic, categoryFor(topic), subject, message]
    );

    res.status(201).json({
      ticket: result.rows[0],
      message: 'Support request received. Our team will reply via email.',
    });
  })
);

// ── POST /api/public/analytics ─────────────────────────────────────────────
router.post(
  '/analytics',
  asyncHandler(async (req, res) => {
    const { eventName, pagePath, sessionId, properties } = req.body || {};
    if (!ALLOWED_ANALYTICS_EVENTS.has(String(eventName || ''))) {
      return res.status(400).json({ error: 'Unsupported analytics event' });
    }

    // Strip any accidental sensitive keys before persisting
    const safeProps = {};
    if (properties && typeof properties === 'object' && !Array.isArray(properties)) {
      for (const [k, v] of Object.entries(properties)) {
        if (/password|token|secret|card|cvv|pin|auth/i.test(k)) continue;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          safeProps[k.slice(0, 40)] = typeof v === 'string' ? v.slice(0, 120) : v;
        }
      }
    }

    await pool.query(
      `INSERT INTO product_analytics_events (event_name, page_path, session_id, properties)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [
        String(eventName),
        pagePath ? String(pagePath).slice(0, 180) : null,
        sessionId ? String(sessionId).slice(0, 80) : null,
        JSON.stringify(safeProps),
      ]
    );

    res.status(204).end();
  })
);

module.exports = router;
module.exports.CHANGELOG_RELEASES = CHANGELOG_RELEASES;
