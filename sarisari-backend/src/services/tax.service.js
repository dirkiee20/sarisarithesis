const pool = require('../config/database');
const { DEFAULT_TAX_SETTINGS, TAX_TYPES } = require('../config/policies');
const { getPlan } = require('../config/plans');

const NUMERIC_SETTINGS = [
  'vatRate',
  'percentageTaxRate',
  'eightPercentRate',
  'eightPercentExemption',
  'vatThreshold',
];

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

const PLATFORM_TAX_TYPES = ['vat', 'non_vat'];
const SUBSCRIPTION_VAT_MODES = ['added', 'included'];

async function getTaxSettings(db = pool) {
  const result = await db.query(
    "SELECT value FROM platform_settings WHERE key = 'tax'"
  );
  const settings = { ...DEFAULT_TAX_SETTINGS, ...(result.rows[0]?.value || {}) };
  if (!PLATFORM_TAX_TYPES.includes(settings.platformTaxType)) settings.platformTaxType = 'vat';
  if (!SUBSCRIPTION_VAT_MODES.includes(settings.subscriptionVatMode)) {
    settings.subscriptionVatMode = DEFAULT_TAX_SETTINGS.subscriptionVatMode;
  }
  settings.subscriptionPricesIncludeVat = subscriptionVat(settings).mode === 'included';
  return settings;
}

/**
 * How VAT applies to plan prices: 'none' when the platform is Non-VAT,
 * otherwise 'added' (on top of the price) or 'included' (inside it).
 */
function subscriptionVat(settings) {
  const rate = Number(settings.vatRate) || 0;
  if (settings.platformTaxType === 'non_vat' || rate <= 0) {
    return { mode: 'none', rate: 0 };
  }
  return {
    mode: settings.subscriptionVatMode === 'included' ? 'included' : 'added',
    rate,
  };
}

/**
 * What a store pays for a plan price (already multiplied by the months):
 * the price before VAT, the VAT and the total.
 */
function subscriptionPrice(planPrice, settings) {
  const price = round2(planPrice);
  const { mode, rate } = subscriptionVat(settings);
  if (mode === 'added') {
    const vat = round2((price * rate) / 100);
    return { mode, vatRate: rate, net: price, vat, total: round2(price + vat) };
  }
  if (mode === 'included') {
    const vat = round2((price * rate) / (100 + rate));
    return { mode, vatRate: rate, net: round2(price - vat), vat, total: price };
  }
  return { mode, vatRate: 0, net: price, vat: 0, total: price };
}

/** What one month of each paid plan costs, with any VAT. */
function planPricing(settings) {
  const { mode, rate } = subscriptionVat(settings);
  return {
    vatMode: mode,
    vatRate: rate,
    plans: Object.fromEntries(
      ['pro', 'enterprise'].map((tier) => [tier, subscriptionPrice(getPlan(tier).monthlyPrice, settings)])
    ),
  };
}

/**
 * Splits an amount a store actually paid into the part before VAT and the
 * VAT in it. The paid amount always includes VAT, whichever way it was charged.
 */
function splitPaidAmount(amount, settings) {
  const total = round2(amount);
  const { mode, rate } = subscriptionVat(settings);
  if (mode === 'none') return { mode, vatRate: 0, net: total, vat: 0, total };
  const vat = round2((total * rate) / (100 + rate));
  return { mode, vatRate: rate, net: round2(total - vat), vat, total };
}

async function saveTaxSettings(input) {
  const current = await getTaxSettings();
  const next = { ...current };

  for (const key of NUMERIC_SETTINGS) {
    if (input[key] === undefined) continue;
    const value = Number(input[key]);
    if (!Number.isFinite(value) || value < 0) {
      const error = new Error(`${key} must be a non-negative number`);
      error.statusCode = 400;
      throw error;
    }
    next[key] = value;
  }
  for (const key of ['platformBusinessName', 'platformTin', 'platformAddress']) {
    if (input[key] !== undefined) next[key] = String(input[key] || '').trim().slice(0, 200);
  }
  if (input.platformTin) {
    assertValidTin(next.platformTin);
    // Store the TIN the way it is printed on invoices (123-456-789-000).
    next.platformTin = normalizeTin(next.platformTin);
  }
  if (input.platformTaxType !== undefined) {
    if (!PLATFORM_TAX_TYPES.includes(input.platformTaxType)) {
      const error = new Error('platformTaxType must be vat or non_vat');
      error.statusCode = 400;
      throw error;
    }
    next.platformTaxType = input.platformTaxType;
  }
  if (input.subscriptionVatMode !== undefined) {
    if (!SUBSCRIPTION_VAT_MODES.includes(input.subscriptionVatMode)) {
      const error = new Error('subscriptionVatMode must be added or included');
      error.statusCode = 400;
      throw error;
    }
    next.subscriptionVatMode = input.subscriptionVatMode;
  } else if (input.subscriptionPricesIncludeVat !== undefined && input.platformTaxType === undefined) {
    // Older clients only send the checkbox.
    next.subscriptionVatMode = input.subscriptionPricesIncludeVat ? 'included' : 'added';
  }
  next.subscriptionPricesIncludeVat = subscriptionVat(next).mode === 'included';

  await pool.query(
    `INSERT INTO platform_settings (key, value, updated_at)
     VALUES ('tax', $1::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [JSON.stringify(next)]
  );
  return next;
}

/**
 * Philippine TIN: 9 digits plus an optional 3 to 5 digit branch code,
 * e.g. 123-456-789 or 123-456-789-000.
 */
function normalizeTin(value) {
  if (!value) return null;
  const digits = String(value).replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 14) return undefined;
  const groups = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)];
  if (digits.length > 9) groups.push(digits.slice(9));
  return groups.join('-');
}

function assertValidTin(value) {
  if (value && normalizeTin(value) === undefined) {
    const error = new Error('TIN must be 9 digits plus an optional 3 to 5 digit branch code (e.g. 123-456-789-000).');
    error.statusCode = 400;
    throw error;
  }
}

function validateTaxProfile(input) {
  const profile = {};
  if (input.tin !== undefined) {
    assertValidTin(input.tin);
    profile.tin = normalizeTin(input.tin);
  }
  if (input.taxType !== undefined) {
    if (!TAX_TYPES[input.taxType]) {
      const error = new Error(`taxType must be one of: ${Object.keys(TAX_TYPES).join(', ')}`);
      error.statusCode = 400;
      throw error;
    }
    profile.tax_type = input.taxType;
  }
  for (const [inputKey, column] of [
    ['rdoCode', 'rdo_code'],
    ['birCorNumber', 'bir_cor_number'],
    ['businessPermitNumber', 'business_permit_number'],
  ]) {
    if (input[inputKey] !== undefined) {
      profile[column] = String(input[inputKey] || '').trim().slice(0, 60) || null;
    }
  }
  return profile;
}

// The BIR details a store needs on file. Tax type always has a value
// (Non-VAT by default), so it is not part of this list.
const REQUIRED_TAX_DETAILS = [
  ['tin', 'TIN'],
  ['rdo_code', 'RDO code'],
  ['bir_cor_number', 'BIR Certificate of Registration number'],
  ['business_permit_number', "Mayor's or business permit number"],
];

const TAX_PROFILE_COLUMNS =
  'id, business_name, tin, tax_type, rdo_code, bir_cor_number, business_permit_number';

/**
 * A store's tax profile as the apps see it, from a tenants row.
 * `complete` stays false until every BIR detail is filled in, and
 * `missing` names what is left.
 */
function describeTaxProfile(tenant) {
  const type = TAX_TYPES[tenant.tax_type] ? tenant.tax_type : 'non_vat';
  const missing = REQUIRED_TAX_DETAILS
    .filter(([column]) => !tenant[column])
    .map(([, label]) => label);
  return {
    taxType: type,
    taxTypeLabel: TAX_TYPES[type].label,
    form: TAX_TYPES[type].form,
    tin: tenant.tin || null,
    rdoCode: tenant.rdo_code || null,
    birCorNumber: tenant.bir_cor_number || null,
    businessPermitNumber: tenant.business_permit_number || null,
    complete: missing.length === 0,
    missing,
  };
}

/**
 * Saves the tax details given for one store, after validateTaxProfile.
 * Returns the updated tenants row, or null when the store does not exist.
 * Throws a 400 error when nothing was given.
 */
async function saveTaxProfile(tenantId, input, db = pool) {
  const profile = validateTaxProfile(input || {});
  const columns = Object.keys(profile);
  if (columns.length === 0) {
    const error = new Error('No tax details provided');
    error.statusCode = 400;
    throw error;
  }
  const assignments = columns.map((column, i) => `${column} = $${i + 2}`);
  const result = await db.query(
    `UPDATE tenants SET ${assignments.join(', ')}, updated_at = NOW()
     WHERE id = $1
     RETURNING ${TAX_PROFILE_COLUMNS}`,
    [tenantId, ...columns.map((column) => profile[column])]
  );
  return result.rows[0] || null;
}

/**
 * Estimated tax for a store over a period, from its synced gross sales.
 * `salesBeforePeriodThisYear` is needed for the 8% option's ₱250,000
 * yearly exemption.
 */
function estimateTax({ taxType, grossSales, vatExcluded = 0, salesBeforePeriodThisYear = 0, settings }) {
  const sales = Number(grossSales) || 0;
  const type = TAX_TYPES[taxType] ? taxType : 'non_vat';
  const yearToDate = (Number(salesBeforePeriodThisYear) || 0) + sales;
  let estimatedTax = 0;
  let taxableBase = sales;
  let basis;

  if (type === 'vat') {
    const taxable = Math.max(0, sales - vatExcluded);
    taxableBase = taxable / (1 + settings.vatRate / 100);
    estimatedTax = taxable - taxableBase;
    basis = `${settings.vatRate}/${100 + settings.vatRate} of VAT-inclusive taxable sales (output VAT, before input VAT credits)`;
  } else if (type === 'eight_percent') {
    const exemption = settings.eightPercentExemption;
    const taxableBefore = Math.max(0, (Number(salesBeforePeriodThisYear) || 0) - exemption);
    const taxableAfter = Math.max(0, yearToDate - exemption);
    taxableBase = taxableAfter - taxableBefore;
    estimatedTax = (taxableBase * settings.eightPercentRate) / 100;
    basis = `${settings.eightPercentRate}% of gross sales above ₱${exemption.toLocaleString('en-PH')} for the year`;
  } else {
    estimatedTax = (sales * settings.percentageTaxRate) / 100;
    basis = `${settings.percentageTaxRate}% percentage tax on gross sales`;
  }

  const warnings = [];
  if (type !== 'vat' && yearToDate > settings.vatThreshold) {
    warnings.push(
      `Year-to-date sales of ₱${round2(yearToDate).toLocaleString('en-PH')} are above the ₱${settings.vatThreshold.toLocaleString('en-PH')} VAT threshold. The store must register for VAT.`
    );
  }

  return {
    taxType: type,
    taxTypeLabel: TAX_TYPES[type].label,
    form: TAX_TYPES[type].form,
    grossSales: round2(sales),
    taxableBase: round2(taxableBase),
    estimatedTax: round2(estimatedTax),
    basis,
    yearToDateSales: round2(yearToDate),
    warnings,
  };
}

module.exports = {
  getTaxSettings,
  subscriptionVat,
  subscriptionPrice,
  splitPaidAmount,
  planPricing,
  saveTaxSettings,
  normalizeTin,
  validateTaxProfile,
  describeTaxProfile,
  saveTaxProfile,
  estimateTax,
  round2,
};
