// A credit sale's products reach the server with its utang entry, so the
// owner and the cashier can see what a customer owes for. Older entries
// without saved products are rebuilt from the sale's stock movements.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let seller;
let server, api, owner, cashier, customerId, canton, coke;

const push = async (token, items) => {
  const res = await api('POST', '/api/live/push', { token, body: { items } });
  assert.equal(res.status, 200);
  for (const r of res.data.results) assert.equal(r.ok, true, JSON.stringify(r));
  return res.data.results;
};
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

test.before(async () => {
  server = await startServer();
  api = client(server.base);
  const admin = await adminToken(api);
  owner = await registerStore(api, 'Utang');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;

  const email = `cashier-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Cashier Ana', password: 'secret123', role: 'cashier' },
  });
  assert.equal(invited.status, 201);
  cashier = (await login(api, email, 'secret123')).data.accessToken;

  canton = crypto.randomUUID();
  coke = crypto.randomUUID();
  seller = await require('./helpers').startSelling(api, cashier);
  customerId = crypto.randomUUID();
  await push(owner.token, [
    { kind: 'product', id: canton, name: `Pancit Canton ${unique()}`, category: 'Noodles', costPrice: 12, sellingPrice: 16, initialStock: 50 },
    { kind: 'product', id: coke, name: `Coke 1.5L ${unique()}`, category: 'Drinks', costPrice: 60, sellingPrice: 75, initialStock: 20 },
  ]);
  await push(cashier, [{ kind: 'customer', id: customerId, name: 'Aling Nena' }]);
});
test.after(() => server.stop());

test('an old credit sale without saved products is rebuilt from its stock movements', async () => {
  // Sent by an app from before this change: movements plus a bare credit entry.
  await push(cashier, [
    { kind: 'movement', id: crypto.randomUUID(), productId: coke, delta: -1, reason: 'sale', ...seller, reference: 'TXN-OLD-1', occurredAt: ago(10) },
    { kind: 'creditEntry', id: crypto.randomUUID(), customerId, type: 'credit', ...seller, amount: 75, reference: 'TXN-OLD-1', occurredAt: ago(10) },
  ]);
});

test('a new credit sale sends its products with the utang entry', async () => {
  const entryId = crypto.randomUUID();
  const items = [{ productId: canton, name: 'Pancit Canton', quantity: 3, unitPrice: 15, subtotal: 45 }];
  await push(cashier, [
    { kind: 'movement', id: crypto.randomUUID(), productId: canton, delta: -3, reason: 'sale', ...seller, reference: 'TXN-NEW-1', occurredAt: ago(2) },
    { kind: 'creditEntry', id: entryId, customerId, type: 'credit', ...seller, amount: 45, reference: 'TXN-NEW-1', items, occurredAt: ago(2) },
  ]);
  // A retry of the same entry does not save the products twice.
  const [again] = await push(cashier, [
    { kind: 'creditEntry', id: entryId, customerId, type: 'credit', ...seller, amount: 45, reference: 'TXN-NEW-1', items, occurredAt: ago(2) },
  ]);
  assert.equal(again.duplicate, true);
});

test('a payment goes to the oldest utang, and the entries list what is still unpaid', async () => {
  await push(cashier, [{ kind: 'creditEntry', id: crypto.randomUUID(), customerId, type: 'payment', amount: 50, paymentMethod: 'cash', occurredAt: ago(1) }]);

  for (const token of [owner.token, cashier]) {
    const res = await api('GET', `/api/live/customers/${customerId}/entries`, { token });
    assert.equal(res.status, 200);
    assert.equal(res.data.customer.balance, 70);
    const credits = res.data.entries.filter((e) => e.entry_type === 'credit');
    const old = credits.find((e) => e.reference === 'TXN-OLD-1');
    const fresh = credits.find((e) => e.reference === 'TXN-NEW-1');

    assert.equal(old.unpaid, 25, 'the 50 payment went to the older 75 first');
    assert.equal(old.items.length, 1);
    assert.equal(old.items[0].quantity, 1);
    assert.equal(old.items[0].unit_price, 75);
    assert.equal(old.items[0].price_estimated, true);

    assert.equal(fresh.unpaid, 45);
    assert.deepEqual(
      fresh.items.map((i) => [i.product_id, i.product_name, i.quantity, i.unit_price, i.subtotal, i.price_estimated]),
      [[canton, 'Pancit Canton', 3, 15, 45, false]],
    );
  }
});

test('each utang product says whether it has a picture, so the apps can show it', async () => {
  const entries = async () => {
    const res = await api('GET', `/api/live/customers/${customerId}/entries`, { token: cashier });
    assert.equal(res.status, 200);
    return res.data.entries.filter((e) => e.entry_type === 'credit');
  };
  // No pictures yet.
  for (const entry of await entries()) {
    for (const item of entry.items) assert.equal(item.image_updated_at, null);
  }

  // The owner adds a picture to Pancit Canton (a saved line) and Coke (a rebuilt line).
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  for (const id of [canton, coke]) {
    const put = await api('PUT', `/api/live/products/${id}/image`, {
      token: owner.token,
      body: { image: `data:image/png;base64,${png.toString('base64')}` },
    });
    assert.equal(put.status, 200, JSON.stringify(put.data));
  }

  const credits = await entries();
  const fresh = credits.find((e) => e.reference === 'TXN-NEW-1');
  const old = credits.find((e) => e.reference === 'TXN-OLD-1');
  assert.ok(fresh.items[0].image_updated_at, 'saved line has no picture version');
  assert.ok(old.items[0].image_updated_at, 'rebuilt line has no picture version');
});
