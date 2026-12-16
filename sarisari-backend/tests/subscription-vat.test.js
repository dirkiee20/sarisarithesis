// Tax on plan payments: a VAT-registered platform adds 12% VAT on top of the
// plan price, each confirmed payment has an invoice with the VAT broken out,
// and the admin gets sales and VAT by month. A Non-VAT platform charges none.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, unique, registerStore, adminToken, sql } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(async () => {
  // Leave the platform as the other tests expect it: VAT added on top.
  await api('PUT', '/api/admin/settings/tax', {
    token: admin,
    body: { platformTaxType: 'vat', subscriptionVatMode: 'added' },
  });
  server.stop();
});

const saveTax = (body) => api('PUT', '/api/admin/settings/tax', { token: admin, body });
const payAndConfirm = async (owner, tier, months = 1) => {
  const sent = await api('POST', '/api/subscription/payment-submissions', {
    token: owner.token,
    body: { tier, months, method: 'gcash', reference: `GC${unique()}` },
  });
  assert.equal(sent.status, 201);
  const confirmed = await api('POST', `/api/admin/payment-submissions/${sent.data.submission.id}/confirm`, { token: admin });
  assert.equal(confirmed.status, 200);
  return { sent, payment: confirmed.data.payment };
};

test('VAT is added on top of the plan price and shown on the invoice', async () => {
  const saved = await saveTax({
    platformTaxType: 'vat',
    subscriptionVatMode: 'added',
    platformBusinessName: 'RetailPro Inc.',
    platformTin: '123456789000',
    platformAddress: 'Cebu City',
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.settings.platformTin, '123-456-789-000');
  assert.equal(saved.data.settings.subscriptionPricesIncludeVat, false);
  assert.equal((await saveTax({ platformTaxType: 'exempt' })).status, 400);

  const owner = await registerStore(api, 'Vat');
  await api('PUT', '/api/users/me/tax', { token: owner.token, body: { tin: '987-654-321-000' } });

  const info = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(info.data.pricing.vatMode, 'added');
  assert.deepEqual(
    [info.data.pricing.plans.pro.net, info.data.pricing.plans.pro.vat, info.data.pricing.plans.pro.total],
    [299, 35.88, 334.88]
  );
  assert.equal(info.data.pricing.plans.enterprise.total, 1118.88);

  const plans = await api('GET', '/api/subscription/plans', { token: owner.token });
  assert.equal(plans.data.pricing.plans.pro.total, 334.88);

  const { sent, payment } = await payAndConfirm(owner, 'pro', 3);
  assert.equal(Number(sent.data.submission.amount), 1004.64, '3 x ₱299 plus 12% VAT');
  assert.equal(Number(payment.net_amount), 897);
  assert.equal(Number(payment.vat_amount), 107.64);

  const history = await api('GET', '/api/subscription/payments', { token: owner.token });
  assert.equal(history.data.payments[0].purpose, 'new');
  assert.match(history.data.payments[0].invoice_number, /^SSP-[0-9A-F]{8}$/);

  const res = await api('GET', `/api/subscription/invoices/${payment.id}`, { token: owner.token });
  assert.equal(res.status, 200);
  const invoice = res.data.invoice;
  assert.equal(invoice.issuer.name, 'RetailPro Inc.');
  assert.equal(invoice.issuer.tin, '123-456-789-000');
  assert.equal(invoice.issuer.taxType, 'vat');
  assert.equal(invoice.customer.tin, '987-654-321-000');
  assert.equal(invoice.purposeText, 'New Pro subscription');
  assert.equal(invoice.vatableSales, 897);
  assert.equal(invoice.vatAmount, 107.64);
  assert.equal(invoice.totalAmount, 1004.64);
  assert.match(invoice.lines[0].description, /Pro plan, 3 months/);

  const other = await registerStore(api, 'Other');
  assert.equal((await api('GET', `/api/subscription/invoices/${payment.id}`, { token: other.token })).status, 404, 'only the store’s own invoices');
  assert.equal((await api('GET', '/api/subscription/invoices/not-a-uuid', { token: owner.token })).status, 404);
  const adminInvoice = await api('GET', `/api/admin/payments/${payment.id}/invoice`, { token: admin });
  assert.equal(adminInvoice.status, 200);
  assert.equal(adminInvoice.data.invoice.invoiceNumber, invoice.invoiceNumber);

  const detail = await api('GET', `/api/admin/tenants/${owner.tenantId}`, { token: admin });
  assert.equal(detail.data.pricing.plans.pro.total, 334.88, 'admin Record payment form gets the price with VAT');

  // Match the report's database calendar even when UTC is still yesterday.
  const [{today}] = await sql('SELECT paid_at::date::text AS today FROM subscription_payments WHERE id=$1',[payment.id]);
  const report = await api('GET', `/api/admin/reports/subscription_vat?startDate=${today.slice(0, 8)}01&endDate=${today}&tenantId=${owner.tenantId}`, { token: admin });
  assert.equal(report.status, 200);
  assert.equal(report.data.rows.length, 1);
  assert.equal(report.data.rows[0].payments, 1);
  assert.equal(report.data.totals.vat_amount, 107.64);
  assert.equal(report.data.totals.net_amount, 897);
  assert.match(report.data.notes[0], /VAT-registered/);

  const revenue = await api('GET', `/api/admin/reports/subscriptions?startDate=${today.slice(0, 8)}01&endDate=${today}&tenantId=${owner.tenantId}`, { token: admin });
  assert.equal(revenue.data.rows[0].purpose, 'New Pro subscription');
  assert.equal(revenue.data.rows[0].store_tin, '987-654-321-000');
});

test('a Non-VAT platform charges the plan price with no VAT', async () => {
  assert.equal((await saveTax({ platformTaxType: 'non_vat' })).status, 200);
  const owner = await registerStore(api, 'NonVat');
  const info = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(info.data.pricing.vatMode, 'none');
  assert.equal(info.data.pricing.plans.pro.total, 299);

  const { sent, payment } = await payAndConfirm(owner, 'pro');
  assert.equal(Number(sent.data.submission.amount), 299);
  assert.equal(Number(payment.vat_amount), 0);

  const invoice = (await api('GET', `/api/subscription/invoices/${payment.id}`, { token: owner.token })).data.invoice;
  assert.equal(invoice.issuer.taxType, 'non_vat');
  assert.equal(invoice.vatAmount, 0);
  assert.equal(invoice.nonVatSales, 299);
  assert.match(invoice.notes[0], /not valid for claim of input tax/);

  assert.equal((await saveTax({ platformTaxType: 'vat', subscriptionVatMode: 'included' })).status, 200);
  const included = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(included.data.pricing.plans.pro.total, 299, 'VAT inside the price');
  assert.equal(included.data.pricing.plans.pro.vat, 32.04);
});

test('manual payments require the next unpaid month and exact subscription total', async () => {
  await saveTax({ platformTaxType: 'vat', subscriptionVatMode: 'added' });
  const owner = await registerStore(api, 'Manual');
  const path = `/api/admin/tenants/${owner.tenantId}`;
  const details = async () => (await api('GET', path, { token: admin })).data;
  const record = (body) => api('POST', path + '/payments', { token: admin, body });
  const billingMonth = (await details()).paymentStart.slice(0, 7);
  const body = { tier: 'pro', billingMonth, months: 1, amount: 334.88 };
  for (const amount of [0, 299, 334.879, 335, null]) {
    assert.equal((await record({ ...body, amount })).status, 400);
  }
  assert.equal((await record({ ...body, months: 1.5 })).status, 400);
  const responses = await Promise.all([record(body), record(body)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
  const next = await details();
  assert.equal(next.payments.length, 1);
  assert.notEqual(next.paymentStart.slice(0, 7), billingMonth);
  assert.equal((await record(body)).status, 409);
  const renewal = { ...body, billingMonth: next.paymentStart.slice(0, 7), months: 2, amount: 669.76 };
  assert.equal((await record({ ...renewal, tier: 'enterprise', amount: 2237.76 })).status, 400);
  assert.equal((await record({ ...renewal, billingMonth: '2099-01' })).status, 409);
  assert.equal((await record(renewal)).status, 201);
  // Moving the due date back must not allow a second payment for the same period.
  const adjusted = await api('PATCH', path + '/subscription', {
    token: admin, body: { tier: 'pro', nextDueDate: next.paymentStart },
  });
  assert.equal(adjusted.status, 200);
  assert.equal((await record(renewal)).status, 409);
  assert.equal((await details()).payments.length, 2);
});
