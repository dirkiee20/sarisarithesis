// A cashier's selling phone is lost or dead: the owner can still close the
// shift, and the phone's unsent sales are taken if it comes back online.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login, startSelling } = require('./helpers');

let server, api;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
});
test.after(() => server.stop());

async function staff(owner, role) {
  const email = `${role}-${unique()}@test.local`;
  const res = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: `Test ${role}`, password: 'secret123', role },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return (await login(api, email, 'secret123')).data.accessToken;
}

test('the owner closes a shift whose phone is lost; its late sales still count', async () => {
  const admin = await adminToken(api);
  const owner = await registerStore(api, 'LostPhone');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  const cashier = await staff(owner, 'cashier');
  const manager = await staff(owner, 'manager');

  const productId = crypto.randomUUID();
  const made = await api('POST', '/api/live/push', {
    token: owner.token,
    body: { items: [{ kind: 'product', id: productId, name: `Sardines ${unique()}`, category: 'Canned', costPrice: 20, sellingPrice: 25, initialStock: 5 }] },
  });
  assert.equal(made.data.results[0].ok, true, JSON.stringify(made.data));
  const stock = async () =>
    (await api('GET', '/api/live/changes?since=0', { token: owner.token })).data.products.find((p) => p.id === productId).stock;

  const seller = await startSelling(api, cashier);
  const close = (token, body) => api('POST', `/api/live/shifts/${seller.shiftId}/force-close`, { token, body });

  const list = await api('GET', '/api/live/shifts', { token: owner.token });
  assert.equal(list.data.shifts.find((s) => s.id === seller.shiftId).selling, true);

  const blocked = await close(owner.token, {});
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.code, 'SELLING_PHONE');
  assert.match(blocked.data.error, /still has checkout/);
  assert.equal((await close(manager, { phoneLost: true })).status, 403, 'only the owner');

  const closed = await close(owner.token, { phoneLost: true, reason: 'Phone fell in water' });
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  assert.equal(closed.data.shift.status, 'closed');
  assert.match(closed.data.shift.close_reason, /without the selling phone \(lost or not working\): Phone fell in water/);
  assert.equal(closed.data.shift.lost_device, undefined);

  // The phone comes back online and sends the sale it made before.
  const sale = (extra) => ({
    kind: 'movement', id: crypto.randomUUID(), productId, delta: -1, reason: 'sale',
    occurredAt: new Date(Date.now() - 60_000).toISOString(), ...seller, ...extra,
  });
  const late = await api('POST', '/api/live/push', { token: cashier, body: { items: [sale()] } });
  assert.equal(late.data.results[0].ok, true, JSON.stringify(late.data));
  assert.equal(await stock(), 4);

  // Another device can't sell on the closed shift.
  const other = await api('POST', '/api/live/push', { token: cashier, body: { items: [sale({ deviceId: crypto.randomUUID() })] } });
  assert.notEqual(other.data.results[0].ok, true);

  // The next cashier can take checkout in the branch.
  const next = await startSelling(api, await staff(owner, 'cashier'));
  assert.ok(next.shiftId);
});
