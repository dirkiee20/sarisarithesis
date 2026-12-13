/**
 * Store (tenant) rules and guidelines: what happens when a store fails to pay
 * its monthly subscription or violates the terms of use.
 *
 * The same definitions are shown to admins in the web dashboard and applied
 * automatically by services/enforcement.service.js, so the published rules
 * and the system's behaviour cannot drift apart.
 */

const BILLING_POLICY = {
  graceDays: 7,
  suspendAfterDays: 8,
  downgradeAfterDays: 31,
  steps: [
    {
      code: 'B1',
      title: 'Monthly billing',
      when: 'Every month on the due date',
      rule:
        'Pro and Enterprise subscriptions are billed monthly in advance. The due date is the same day each month as the first paid month. Prices already include 12% VAT.',
      action: 'Invoice issued; no change to the account.',
    },
    {
      code: 'B2',
      title: 'Grace period',
      when: '1 to 7 days after the due date',
      rule:
        'The store keeps full access while the payment is late. The owner is shown a reminder to pay.',
      action: 'Account flagged as past due.',
    },
    {
      code: 'B3',
      title: 'Suspension for non-payment',
      when: '8 to 30 days after the due date',
      rule:
        'Cloud features are locked: owner app, sales sync and AI insights. The cashier app keeps recording sales offline so no sales are lost. Paying the balance reactivates the store immediately.',
      action: 'Status set to suspended (non-payment).',
    },
    {
      code: 'B4',
      title: 'Downgrade to Free',
      when: '31 or more days after the due date',
      rule:
        'The subscription ends and the store is moved to the Free plan. Store data is kept, but paid features and extra staff accounts stop working. The owner may upgrade again at any time.',
      action: 'Plan changed to Free and the store reactivated on the Free plan.',
    },
  ],
};

/**
 * Penalty ladder actions, in increasing severity.
 */
const PENALTY_ACTIONS = {
  warning: { label: 'Written warning', suspendDays: 0, terminate: false },
  suspend_7: { label: '7-day suspension', suspendDays: 7, terminate: false },
  suspend_30: { label: '30-day suspension', suspendDays: 30, terminate: false },
  terminate: { label: 'Account termination', suspendDays: 0, terminate: true },
};

/**
 * Each violation's penalties apply by offense number within a 12-month
 * window: the first offense gets penalties[0], the second penalties[1], and so
 * on. Offenses past the end of the list get the last penalty.
 */
const VIOLATION_RULES = [
  {
    code: 'V1',
    title: 'Account sharing',
    severity: 'minor',
    description:
      'Sharing one login among several people, or using more user accounts than the plan allows.',
    penalties: ['warning', 'suspend_7', 'terminate'],
  },
  {
    code: 'V2',
    title: 'False business or tax information',
    severity: 'minor',
    description:
      'Registering with a fake business name, TIN, permit number or owner identity, or refusing to correct it when asked.',
    penalties: ['warning', 'suspend_30', 'terminate'],
  },
  {
    code: 'V3',
    title: 'Tampered or falsified sales data',
    severity: 'major',
    description:
      'Deliberately sending fake or manipulated sales, stock or expense data to the platform.',
    penalties: ['suspend_7', 'suspend_30', 'terminate'],
  },
  {
    code: 'V4',
    title: 'Selling prohibited or illegal goods',
    severity: 'major',
    description:
      'Using the system to sell illegal, counterfeit or regulated goods unlawfully, such as selling tobacco or alcohol to minors.',
    penalties: ['suspend_30', 'terminate'],
  },
  {
    code: 'V5',
    title: 'Abuse of the platform',
    severity: 'critical',
    description:
      'Attempting to hack, overload, reverse-engineer or bypass plan limits, or harassing support staff.',
    penalties: ['terminate'],
  },
];

const VIOLATION_WINDOW_MONTHS = 12;

/**
 * Default tax settings (Philippines). Admins can change these in the web
 * dashboard; stored values override these defaults.
 */
const DEFAULT_TAX_SETTINGS = {
  platformBusinessName: 'Sarisari Pro',
  platformTin: '',
  platformAddress: '',
  // How the platform itself is registered with the BIR: 'vat' or 'non_vat'.
  platformTaxType: 'vat',
  // For a VAT-registered platform: 'added' charges VAT on top of the plan
  // price (₱299 + ₱35.88 VAT = ₱334.88); 'included' keeps VAT inside it.
  subscriptionVatMode: 'added',
  // Kept for older readers: true only when VAT is inside the plan price.
  subscriptionPricesIncludeVat: false,
  vatRate: 12,
  percentageTaxRate: 3,
  eightPercentRate: 8,
  eightPercentExemption: 250000,
  vatThreshold: 3000000,
};

const TAX_TYPES = {
  non_vat: {
    label: 'Non-VAT (3% percentage tax)',
    form: 'BIR Form 2551Q (quarterly)',
    description:
      'For stores with yearly gross sales of ₱3,000,000 or less that are not VAT-registered. Percentage tax is computed on gross sales.',
  },
  eight_percent: {
    label: '8% income tax option',
    form: 'BIR Form 1701Q (quarterly) / 1701A (annual)',
    description:
      'Optional for self-employed individuals with gross sales of ₱3,000,000 or less. 8% of gross sales above ₱250,000 for the year, in place of both graduated income tax and percentage tax.',
  },
  vat: {
    label: 'VAT-registered (12%)',
    form: 'BIR Form 2550Q (quarterly)',
    description:
      'Required once yearly gross sales go above ₱3,000,000. Output VAT is 12/112 of VAT-inclusive sales.',
  },
};

function getViolationRule(code) {
  return VIOLATION_RULES.find((rule) => rule.code === code) || null;
}

function penaltyForOffense(rule, offenseNumber) {
  const index = Math.min(Math.max(offenseNumber, 1), rule.penalties.length) - 1;
  return rule.penalties[index];
}

module.exports = {
  BILLING_POLICY,
  PENALTY_ACTIONS,
  VIOLATION_RULES,
  VIOLATION_WINDOW_MONTHS,
  DEFAULT_TAX_SETTINGS,
  TAX_TYPES,
  getViolationRule,
  penaltyForOffense,
};
