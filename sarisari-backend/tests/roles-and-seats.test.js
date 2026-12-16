// Roles (owner, manager, cashier, inventory) and the plan's user limit (rule B4).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

async function invite(owner, role, extra = {}) {
  const email = `${role}-${unique()}@test.local`;
  const res = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: `Test ${role}`, password: 'secret123', role, ...extra },
  });
  return { ...res, email };
}

test('the database rejects the retired staff role', async () => {
  const owner = await registerStore(api, 'Roles');
  await assert.rejects(
    sql(`UPDATE users SET role = 'staff' WHERE id = $1`, [owner.userId]),
    (err) => err.code === '23514'
  );
});

test('Free plan cannot add staff', async () => {
  const owner = await registerStore(api, 'FreeStaff');
  const res = await invite(owner, 'cashier');
  assert.equal(res.status, 402);
  assert.equal(res.data.upgradeRequired, true);
});

test('Pro plan supports all three staff roles and rejects owner invitations', async () => {
  const owner = await registerStore(api, 'ProStaff');
  await setPlan(api, admin, owner.tenantId, 'pro');
  assert.equal((await invite(owner, 'manager')).status, 201);
  assert.equal((await invite(owner, 'cashier')).status, 201);
  assert.equal((await invite(owner, 'inventory')).status, 201);
  assert.equal((await invite(owner, 'staff')).status, 422);
  assert.equal((await invite(owner, 'owner')).status, 422);
});

test('a cashier cannot use owner-only actions', async () => {
  const owner = await registerStore(api, 'CashierLimits');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const cashier = await invite(owner, 'cashier');
  const session = await login(api, cashier.email, 'secret123');
  assert.equal(session.status, 200);
  const tok = session.data.accessToken;
  assert.equal((await invite({ token: tok }, 'cashier')).status, 403, 'cashier invited staff');
  const adjust = await api('POST', '/api/stock-adjustments', { token: tok, body: {} });
  assert.ok([403, 410].includes(adjust.status), `stock adjustment answered ${adjust.status}`);
});

test('Pro allows 5 accounts in total, owner included', async () => {
  const owner = await registerStore(api, 'Seats');
  await setPlan(api, admin, owner.tenantId, 'pro');
  for (let i = 0; i < 4; i++) assert.equal((await invite(owner, 'cashier')).status, 201);
  const sixth = await invite(owner, 'cashier');
  assert.equal(sixth.status, 402, 'sixth account was allowed');
  assert.equal(sixth.data.upgradeRequired, true);
});

test('dropping to Free pauses staff, keeps the owner, and upgrading restores them', async () => {
  const owner = await registerStore(api, 'Downgrade');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const first = await invite(owner, 'manager');
  const second = await invite(owner, 'cashier');
  const cashierSession = await login(api, second.email, 'secret123');
  assert.equal(cashierSession.status, 200);

  await setPlan(api, admin, owner.tenantId, 'free');

  // Free has room for the owner only, so both employees are paused.
  for (const person of [first, second]) {
    const res = await login(api, person.email, 'secret123');
    assert.equal(res.status, 403);
    assert.equal(res.data.code, 'PLAN_USER_LIMIT');
  }
  // A phone that was already signed in is stopped on its next request.
  const sync = await api('GET', '/api/live/changes?since=0', { token: cashierSession.data.accessToken });
  assert.equal(sync.status, 403);
  assert.equal(sync.data.code, 'PLAN_USER_LIMIT');

  const ownerLogin = await login(api, owner.email, owner.password);
  assert.equal(ownerLogin.status, 200);
  const staff = await api('GET', '/api/users', { token: ownerLogin.data.accessToken });
  assert.equal(staff.status, 200);
  const paused = staff.data.users.filter((u) => u.over_plan_limit).map((u) => u.email).sort();
  assert.deepEqual(paused, [first.email, second.email].sort());
  assert.ok(staff.data.pausedMessage, 'owner gets an explanation');

  await setPlan(api, admin, owner.tenantId, 'pro');
  assert.equal((await login(api, second.email, 'secret123')).status, 200);
});
