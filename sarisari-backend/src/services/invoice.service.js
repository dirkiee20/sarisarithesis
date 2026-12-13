const pool = require('../config/database');
const { getPlan } = require('../config/plans');
const { describePurpose } = require('./billing.service');
const { getTaxSettings, round2 } = require('./tax.service');

function dateKey(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function invoiceNumber(paymentId) {
  return `SSP-${String(paymentId).slice(0, 8).toUpperCase()}`;
}

/**
 * The invoice for one confirmed subscription payment: who issued it, the
 * store it was issued to, what the payment was for and the VAT in it.
 * Pass tenantId to limit it to one store (the owner's own invoices).
 * Returns null when the payment does not exist.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function buildInvoice(paymentId, tenantId = null) {
  if (!UUID.test(String(paymentId))) return null;
  const params = [paymentId];
  let filter = '';
  if (tenantId) {
    params.push(tenantId);
    filter = 'AND p.tenant_id = $2';
  }
  const [result, settings] = await Promise.all([
    pool.query(
      `SELECT p.*, s.purpose, s.from_tier,
              t.business_name, t.owner_email, t.phone, t.address, t.tin, t.tax_type
       FROM subscription_payments p
       JOIN tenants t ON t.id = p.tenant_id
       LEFT JOIN payment_submissions s ON s.payment_id = p.id
       WHERE p.id = $1 ${filter}`,
      params
    ),
    getTaxSettings(),
  ]);
  const p = result.rows[0];
  if (!p) return null;

  const planName = getPlan(p.tier).name;
  const total = round2(p.amount);
  const vat = round2(p.vat_amount);
  const net = round2(p.net_amount);
  const vatRegistered = settings.platformTaxType !== 'non_vat';
  const purpose = p.purpose
    ? describePurpose({ purpose: p.purpose, tier: p.tier, from_tier: p.from_tier })
    : `${planName} subscription`;
  const months = Number(p.months) || 1;

  return {
    invoiceNumber: invoiceNumber(p.id),
    issuedAt: p.paid_at,
    issuer: {
      name: settings.platformBusinessName || 'Sarisari Pro',
      tin: settings.platformTin || null,
      address: settings.platformAddress || null,
      taxType: vatRegistered ? 'vat' : 'non_vat',
      taxTypeLabel: vatRegistered ? 'VAT-registered' : 'Non-VAT registered',
      vatRate: settings.vatRate,
      vatMode: vatRegistered ? settings.subscriptionVatMode : 'none',
      // Kept for older readers.
      vatIncluded: vatRegistered && settings.subscriptionVatMode === 'included',
    },
    customer: {
      name: p.business_name,
      tin: p.tin || null,
      address: p.address || null,
      email: p.owner_email || null,
      phone: p.phone || null,
      // Kept for older readers.
      business_name: p.business_name,
      owner_email: p.owner_email,
      tax_type: p.tax_type,
    },
    purpose: p.purpose || null,
    purposeText: purpose,
    plan: { tier: p.tier, name: planName },
    lines: [
      {
        description: `${planName} plan, ${months} month${months === 1 ? '' : 's'} (${dateKey(p.period_start)} to ${dateKey(p.period_end)})`,
        amount: net,
      },
    ],
    // Shown under the line: VATable sales, VAT and the total for a VAT
    // platform; the total alone for a Non-VAT one.
    vatableSales: vat > 0 ? net : 0,
    nonVatSales: vat > 0 ? 0 : net,
    vatRate: vat > 0 ? settings.vatRate : 0,
    vatAmount: vat,
    netAmount: net,
    totalAmount: total,
    method: p.method,
    reference: p.reference || null,
    periodStart: dateKey(p.period_start),
    periodEnd: dateKey(p.period_end),
    notes: vatRegistered ? [] : ['This document is not valid for claim of input tax.'],
    payment: p,
  };
}

module.exports = { buildInvoice, invoiceNumber };
