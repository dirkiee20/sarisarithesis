/**
 * Subscription plans and the actions each plan allows.
 *
 * This is the single source of truth for "what can a Free / Pro / Enterprise
 * store do". The values below are the starting values; admins can edit them
 * in the web dashboard (see applyPlanValues). The admin web renders the plan
 * matrix, the API enforces it
 * (see middleware/plan.middleware.js) and the mobile apps read it through
 * GET /api/subscription.
 */

const UNLIMITED = null;

/**
 * Restock by photo (image recognition) is on unless
 * PHOTO_RESTOCK_ENABLED=false, which hides it from every plan and the API.
 */
const PHOTO_RESTOCK_ENABLED = process.env.PHOTO_RESTOCK_ENABLED !== 'false';

const PLANS = {
  free: {
    tier: 'free',
    name: 'Free',
    monthlyPrice: 0,
    freeMonths: 1,
    description: 'Your first month free while you set up your store.',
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

/**
 * The values above, as shipped. Admins can change a plan's price,
 * description, limits and features in the web dashboard; the stored values
 * (platform_settings key 'plans', see services/plan-settings.service.js) are
 * laid over these defaults and written into PLANS in place, so every module
 * that imported PLANS or calls getPlan() sees the edited plan.
 */
const DEFAULT_PLANS = JSON.parse(JSON.stringify(PLANS));

/** Fields an admin may edit on each plan. */
const EDITABLE_PLAN_FIELDS = ['monthlyPrice', 'description'];

function applyPhotoRestockSwitch() {
  if (PHOTO_RESTOCK_ENABLED) return;
  for (const plan of Object.values(PLANS)) {
    plan.features.photo_restock = false;
    plan.limits.photoScansPerMonth = 0;
  }
}

applyPhotoRestockSwitch();

/**
 * Replaces the live plans with the defaults overlaid by `stored`
 * ({ free: { monthlyPrice, description, limits, features }, ... }).
 * Unknown tiers and keys are ignored. Passing nothing restores the defaults.
 */
function applyPlanValues(stored = {}) {
  for (const tier of TIERS) {
    const base = DEFAULT_PLANS[tier];
    const edit = (stored && stored[tier]) || {};
    const next = JSON.parse(JSON.stringify(base));
    for (const field of EDITABLE_PLAN_FIELDS) {
      if (edit[field] !== undefined) next[field] = edit[field];
    }
    for (const key of Object.keys(base.limits)) {
      if (edit.limits && edit.limits[key] !== undefined) next.limits[key] = edit.limits[key];
    }
    for (const key of Object.keys(base.features)) {
      if (edit.features && edit.features[key] !== undefined) next.features[key] = Boolean(edit.features[key]);
    }
    if (tier === 'free') next.monthlyPrice = 0;
    Object.assign(PLANS[tier], next);
  }
  applyPhotoRestockSwitch();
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
      { key: 'photo_restock', type: 'feature', label: 'Photo scan: restock and add products (image recognition)' },
      { key: 'photoScansPerMonth', type: 'limit', label: 'Photo scans per month', unit: 'scans' },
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
  PHOTO_RESTOCK_KEYS,
  PLANS,
  DEFAULT_PLANS,
  TIERS,
  ACTION_CATALOG,
  applyPlanValues,
  getPlan,
  hasFeature,
  getLimit,
  minimumTierFor,
  planMatrix,
};
