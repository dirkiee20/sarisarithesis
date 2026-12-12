// Owners set their own store's tax type and BIR details from the owner app;
// admins can still check and correct them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

const FULL_DETAILS = {
  tin: '123456789000',
  rdoCode: '081',
  birCorNumber: 'OCN-2303-0001',
  businessPermitNumber: 'BP-2026-0042',
};

test('a new store starts Non-VAT with its BIR details missing', async () => {
  const owner = await registerStore(api, 'TaxDefault');
  const res = await api('GET', '/api/users/me/tax', { token: owner.token });
  assert.equal(res.status, 200);
  assert.equal(res.data.tax.taxType, 'non_vat');
  assert.equal(res.data.tax.complete, false);
  assert.equal(res.data.tax.missing.length, 4);
  assert.ok(res.data.taxTypes.vat, 'tax types to choose from');
});

test('sign-up can pick the tax type, and a wrong one is refused', async () => {
  const id = unique();
  const ok = await api('POST', '/api/auth/register', {
    body: {
      businessName: `TaxSignup ${id}`,
      ownerName: 'Test Owner',
      email: `owner-${id}@test.local`,
      password: 'secret123',
      taxType: 'eight_percent',
    },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.tenant.taxType, 'eight_percent');

  const id2 = unique();
  const bad = await api('POST', '/api/auth/register', {
    body: {
      businessName: `TaxSignup ${id2}`,
      ownerName: 'Test Owner',
      email: `owner-${id2}@test.local`,
      password: 'secret123',
      taxType: 'zero_rated',
    },
  });
  assert.equal(bad.status, 422);
});

test('the owner saves their tax details and the dashboard sees them as complete', async () => {
  const owner = await registerStore(api, 'TaxSave');
  const partial = await api('PUT', '/api/users/me/tax', {
    token: owner.token,
    body: { taxType: 'vat', tin: '123-456-789' },
  });
  assert.equal(partial.status, 200);
  assert.equal(partial.data.tax.taxType, 'vat');
  assert.equal(partial.data.tax.tin, '123-456-789');
  assert.equal(partial.data.tax.complete, false);
  assert.deepEqual(partial.data.tax.missing, [
    'RDO code',
    'BIR Certificate of Registration number',
    "Mayor's or business permit number",
  ]);

  const full = await api('PUT', '/api/users/me/tax', { token: owner.token, body: FULL_DETAILS });
  assert.equal(full.status, 200);
  assert.equal(full.data.tax.taxType, 'vat', 'fields not sent stay as they were');
  assert.equal(full.data.tax.tin, '123-456-789-000');
  assert.equal(full.data.tax.complete, true);

  const subscription = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(subscription.status, 200);
  assert.equal(subscription.data.tax.complete, true);
  assert.equal(subscription.data.tax.rdoCode, '081');
});

test('a wrong TIN, a wrong tax type and an empty save are refused', async () => {
  const owner = await registerStore(api, 'TaxBad');
  const tin = await api('PUT', '/api/users/me/tax', { token: owner.token, body: { tin: '12345' } });
  assert.equal(tin.status, 400);
  const type = await api('PUT', '/api/users/me/tax', { token: owner.token, body: { taxType: 'zero' } });
  assert.equal(type.status, 400);
  const empty = await api('PUT', '/api/users/me/tax', { token: owner.token, body: {} });
  assert.equal(empty.status, 400);
});

test('only the owner can see or change the tax details', async () => {
  const owner = await registerStore(api, 'TaxRoles');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const email = `cashier-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Test cashier', password: 'secret123', role: 'cashier' },
  });
  assert.equal(invited.status, 201);
  const cashier = (await login(api, email, 'secret123')).data.accessToken;
  assert.equal((await api('GET', '/api/users/me/tax', { token: cashier })).status, 403);
  assert.equal(
    (await api('PUT', '/api/users/me/tax', { token: cashier, body: { taxType: 'vat' } })).status,
    403
  );
  assert.equal((await api('GET', '/api/users/me/tax')).status, 401);
});

test('an admin sees what the owner entered and can correct it', async () => {
  const owner = await registerStore(api, 'TaxAdmin');
  await api('PUT', '/api/users/me/tax', { token: owner.token, body: { ...FULL_DETAILS, rdoCode: '81' } });

  const fix = await api('PATCH', `/api/admin/tenants/${owner.tenantId}/tax`, {
    token: admin,
    body: { rdoCode: '081' },
  });
  assert.equal(fix.status, 200);
  assert.equal(fix.data.tenant.rdo_code, '081');
  assert.equal(fix.data.tenant.bir_cor_number, FULL_DETAILS.birCorNumber);

  const mine = await api('GET', '/api/users/me/tax', { token: owner.token });
  assert.equal(mine.data.tax.rdoCode, '081');
  assert.equal(mine.data.tax.complete, true);
});

test('a cashier gets the store name and TIN for receipts, not the tax settings', async () => {
  const owner = await registerStore(api, 'TaxReceipt');
  await setPlan(api, admin, owner.tenantId, 'pro');
  await api('PUT', '/api/users/me/tax', { token: owner.token, body: { taxType: 'vat', tin: '123456789000' } });
  await api('PUT', '/api/users/me/store', {
    token: owner.token,
    body: { address: '12 Rizal St, Cebu City', phone: '0917 000 0000' },
  });
  const email = `cashier-${unique()}@test.local`;
  await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Receipt cashier', password: 'secret123', role: 'cashier' },
  });
  const cashier = (await login(api, email, 'secret123')).data.accessToken;

  const res = await api('GET', '/api/subscription', { token: cashier });
  assert.equal(res.status, 200);
  assert.match(res.data.store.name, /^TaxReceipt /);
  assert.equal(res.data.store.address, '12 Rizal St, Cebu City');
  assert.equal(res.data.store.phone, '0917 000 0000');
  assert.equal(res.data.tax.tin, '123-456-789-000');
  assert.equal(res.data.tax.taxType, 'vat');
});
