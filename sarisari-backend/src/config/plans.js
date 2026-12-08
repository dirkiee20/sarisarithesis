/**
 * Subscription plans and the actions each plan allows.
 *
 * This is the single source of truth for "what can a Free / Pro / Enterprise
 * store do". The admin web renders it as the plan matrix, the API enforces it
 * (see middleware/plan.middleware.js) and the mobile apps read it through
 * GET /api/subscription.
 */

const UNLIMITED = null;

/**
 * Restock by photo (image recognition) is switched off for now, on the
 * thesis panel's recommendation. The code stays in place; set
 * PHOTO_RESTOCK_ENABLED=true to bring the feature back.
 */
const PHOTO_RESTOCK_ENABLED = process.env.PHOTO_RESTOCK_ENABLED === 'true';

const PLANS = {
  free: {
    tier: 'free',
    name: 'Free',
    monthlyPrice: 0,
    description: 'Start with the basics while setting up your store.',
    limits: {
      maxProducts: 50,
      maxUsers: 1, // the owner only
      maxBranches: 1,
      reportHistoryDays: 30,
      photoScansPerMonth: 0,
    },
    features: {
      offline_pos: true,
      summary_sync: true,
      owner_dashboard: true,
      expense_tracking: true,
      staff_accounts: false,
      ai_insights: false,
      photo_restock: false,
      priority_support: false,
    },
  },
  pro: {
    tier: 'pro',
    name: 'Pro',
    monthlyPrice: 299,
    description: 'Best for active sari-sari stores using AI insights.',
    limits: {
      maxProducts: UNLIMITED,
      maxUsers: 5,
      maxBranches: 3,
      reportHistoryDays: 365,
      photoScansPerMonth: 100,
    },
    features: {
      offline_pos: true,
      summary_sync: true,
      owner_dashboard: true,
      expense_tracking: true,
      staff_accounts: true,
      ai_insights: true,
      photo_restock: true,
      priority_support: false,
    },
  },
  enterprise: {
    tier: 'enterprise',
    name: 'Enterprise',
    monthlyPrice: 999,
    description: 'For larger stores and teams that need priority support.',
    limits: {
      maxProducts: UNLIMITED,
      maxUsers: UNLIMITED,
      maxBranches: UNLIMITED,
      reportHistoryDays: UNLIMITED,
      photoScansPerMonth: UNLIMITED,
    },
    features: {
      offline_pos: true,
      summary_sync: true,
      owner_dashboard: true,
      expense_tracking: true,
      staff_accounts: true,
      ai_insights: true,
      photo_restock: true,
      priority_support: true,
    },
  },
};

const TIERS = Object.keys(PLANS);

if (!PHOTO_RESTOCK_ENABLED) {
  for (const plan of Object.values(PLANS)) {
    plan.features.photo_restock = false;
    plan.limits.photoScansPerMonth = 0;
  }
}

const PHOTO_RESTOCK_KEYS = new Set(['photo_restock', 'photoScansPerMonth']);

/**
 * Every action a store can take, grouped by area, with the plan rule that
 * governs it. `feature` rows are on/off per plan; `limit` rows carry a number
 * (null = unlimited).
 */
const ACTION_CATALOG = [
  {
    category: 'Selling',
    actions: [
      { key: 'offline_pos', type: 'feature', label: 'Record sales at the counter (works offline)' },
      { key: 'maxProducts', type: 'limit', label: 'Products in the catalog', unit: 'products' },
      { key: 'photo_restock', type: 'feature', label: 'Restock by photo (image recognition)' },
      { key: 'photoScansPerMonth', type: 'limit', label: 'Photo restock scans per month', unit: 'scans' },
    ],
  },
  {
    category: 'Store management',
    actions: [
      { key: 'summary_sync', type: 'feature', label: 'Sync daily sales summaries to the cloud' },
      { key: 'owner_dashboard', type: 'feature', label: 'Owner app dashboard' },
      { key: 'expense_tracking', type: 'feature', label: 'Record operating expenses' },
      { key: 'maxBranches', type: 'limit', label: 'Branches', unit: 'branches' },
      { key: 'staff_accounts', type: 'feature', label: 'Add staff and cashier accounts' },
      { key: 'maxUsers', type: 'limit', label: 'User accounts (including the owner)', unit: 'users' },
    ],
  },
  {
    category: 'Reports and insights',
    actions: [
      { key: 'reportHistoryDays', type: 'limit', label: 'Sales report history', unit: 'days' },
      { key: 'ai_insights', type: 'feature', label: 'AI sales insights and restock forecasts' },
    ],
  },
  {
    category: 'Support',
    actions: [
      { key: 'priority_support', type: 'feature', label: 'Priority support' },
    ],
  },
];

function getPlan(tier) {
  return PLANS[tier] || PLANS.free;
}

function hasFeature(tier, featureKey) {
  return Boolean(getPlan(tier).features[featureKey]);
}

function getLimit(tier, limitKey) {
  const value = getPlan(tier).limits[limitKey];
  return value === undefined ? UNLIMITED : value;
}

/** Cheapest plan that unlocks a feature, for "upgrade to X" messages. */
function minimumTierFor(featureKey) {
  return TIERS.find((tier) => PLANS[tier].features[featureKey]) || null;
}

function planMatrix() {
  return {
    plans: TIERS.map((tier) => {
      const { limits, features, ...rest } = PLANS[tier];
      return rest;
    }),
    categories: ACTION_CATALOG.map((group) => ({
      category: group.category,
      actions: group.actions
        .filter((action) => PHOTO_RESTOCK_ENABLED || !PHOTO_RESTOCK_KEYS.has(action.key))
        .map((action) => ({
          ...action,
          values: Object.fromEntries(
            TIERS.map((tier) => [
              tier,
              action.type === 'feature'
                ? hasFeature(tier, action.key)
                : getLimit(tier, action.key),
            ])
          ),
        })),
    })),
  };
}

module.exports = {
  PHOTO_RESTOCK_ENABLED,
  PLANS,
  TIERS,
  ACTION_CATALOG,
  getPlan,
  hasFeature,
  getLimit,
  minimumTierFor,
  planMatrix,
};
