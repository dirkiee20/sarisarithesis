const pool = require('../config/database');
const { DEFAULT_TAX_SETTINGS, TAX_TYPES } = require('../config/policies');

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

async function getTaxSettings(db = pool) {
  const result = await db.query(
    "SELECT value FROM platform_settings WHERE key = 'tax'"
  );
  return { ...DEFAULT_TAX_SETTINGS, ...(result.rows[0]?.value || {}) };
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
  if (input.platformTin) assertValidTin(next.platformTin);
  if (input.subscriptionPricesIncludeVat !== undefined) {
    next.subscriptionPricesIncludeVat = Boolean(input.subscriptionPricesIncludeVat);
  }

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

/**
 * Estimated tax for a store over a period, from its synced gross sales.
 * `salesBeforePeriodThisYear` is needed for the 8% option's ₱250,000
 * yearly exemption.
 */
function estimateTax({ taxType, grossSales, salesBeforePeriodThisYear = 0, settings }) {
  const sales = Number(grossSales) || 0;
  const type = TAX_TYPES[taxType] ? taxType : 'non_vat';
  const yearToDate = (Number(salesBeforePeriodThisYear) || 0) + sales;
  let estimatedTax = 0;
  let taxableBase = sales;
  let basis;

  if (type === 'vat') {
    taxableBase = sales / (1 + settings.vatRate / 100);
    estimatedTax = sales - taxableBase;
    basis = `${settings.vatRate}/${100 + settings.vatRate} of VAT-inclusive gross sales (output VAT, before input VAT credits)`;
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
  saveTaxSettings,
  normalizeTin,
  validateTaxProfile,
  estimateTax,
  round2,
};
