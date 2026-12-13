// Two phones in the same branch sell the last item while both are offline.
// Sales are stored as stock movements that add up, so neither sale is lost:
// stock goes to -1 and the owner can see the shop oversold by one.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let server, api, owner, phoneA, phoneB, managerPhone, productId;

test.before(async () => {
  server = await startServer();
  api = client(server.base);
  const admin = await adminToken(api);
  owner = await registerStore(api, 'Offline');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const ownerSession = await login(api, owner.email, owner.password);
  owner.token = ownerSession.data.accessToken;

  const cashiers = [];
  for (let i = 0; i < 2; i++) {
    const email = `cashier-${unique()}@test.local`;
    const res = await api('POST', '/api/users/invite', {
      token: owner.token,
      body: { email, fullName: `Cashier ${i + 1}`, password: 'secret123', role: 'cashier' },
    });
    assert.equal(res.status, 201);
    cashiers.push((await login(api, email, 'secret123')).data.accessToken);
  }
  [phoneA, phoneB] = cashiers;

  // Adding products is for a manager or the owner.
  const managerEmail = `manager-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email: managerEmail, fullName: 'Manager', password: 'secret123', role: 'manager' },
  });
  assert.equal(invited.status, 201);
  managerPhone = (await login(api, managerEmail, 'secret123')).data.accessToken;

  productId = crypto.randomUUID();
  const created = await api('POST', '/api/live/push', {
    token: owner.token,
    body: {
      items: [{ kind: 'product', id: productId, name: `Last Sardines ${unique()}`, category: 'Canned',
        costPrice: 20, sellingPrice: 25, initialStock: 1 }],
    },
  });
  assert.equal(created.data.results[0].ok, true, JSON.stringify(created.data));
});
test.after(() => server.stop());

const stockOf = async (token) => {
  const res = await api('GET', '/api/live/changes?since=0', { token });
  assert.equal(res.status, 200);
  return res.data.products.find((p) => p.id === productId).stock;
};

const sale = () => ({
  kind: 'movement',
  id: crypto.randomUUID(),
  productId,
  delta: -1,
  reason: 'sale',
  occurredAt: new Date(Date.now() - 60_000).toISOString(),
});

test('both phones start with one item in stock', async () => {
  assert.equal(await stockOf(phoneA), 1);
  assert.equal(await stockOf(phoneB), 1);
});

test('both offline sales are kept when the phones reconnect', async () => {
  const saleA = sale();
  const saleB = sale();
  const [a, b] = await Promise.all([
    api('POST', '/api/live/push', { token: phoneA, body: { items: [saleA] } }),
    api('POST', '/api/live/push', { token: phoneB, body: { items: [saleB] } }),
  ]);
  assert.equal(a.data.results[0].ok, true);
  assert.equal(b.data.results[0].ok, true);
  assert.equal(await stockOf(owner.token), -1, 'oversold by one, and visible');

  // A phone that lost the reply and sends the same sale again is not counted twice.
  const retry = await api('POST', '/api/live/push', { token: phoneA, body: { items: [saleA] } });
  assert.equal(retry.data.results[0].duplicate, true);
  assert.equal(await stockOf(phoneB), -1);
});

test('restocking fixes the count for every phone', async () => {
  const restock = { ...sale(), delta: 5, reason: 'restock' };
  const res = await api('POST', '/api/live/push', { token: owner.token, body: { items: [restock] } });
  assert.equal(res.data.results[0].ok, true);
  assert.equal(await stockOf(phoneA), 4);
  assert.equal(await stockOf(phoneB), 4);
});

test('the same product added on two phones offline becomes one product', async () => {
  const name = `Coke 1L ${unique()}`;
  const idA = crypto.randomUUID();
  const idB = crypto.randomUUID();
  const item = (id) => ({ kind: 'product', id, name, category: 'Drinks', costPrice: 50, sellingPrice: 65, initialStock: 0 });
  const first = await api('POST', '/api/live/push', { token: managerPhone, body: { items: [item(idA)] } });
  const second = await api('POST', '/api/live/push', { token: owner.token, body: { items: [item(idB)] } });
  assert.equal(first.data.results[0].productId, idA);
  assert.equal(second.data.results[0].productId, idA, 'second phone should map to the first product');
  const all = await api('GET', '/api/live/changes?since=0', { token: owner.token });
  assert.equal(all.data.products.filter((p) => p.name === name).length, 1);
});
