// Moving between plans: an upgrade pays the full new price, a downgrade is
// refused while the store uses more than the lower plan allows, and every
// payment records what it is for so the admin can tell.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

const pay = (owner, body) =>
  api('POST', '/api/subscription/payment-submissions', {
    token: owner.token,
    body: { method: 'gcash', reference: `GC${unique()}`, ...body },
  });
const check = (owner, tier) => api('GET', `/api/subscription/change-check?tier=${tier}`, { token: owner.token });
const invite = (owner) =>
  api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email: `cashier-${unique()}@test.local`, fullName: 'Test cashier', password: 'secret123', role: 'cashier' },
  });

test('a first payment is a new subscription, then renewals and upgrades are named', async () => {
  const owner = await registerStore(api, 'Purpose');
  const first = await pay(owner, { tier: 'pro' });
  assert.equal(first.status, 201);
  assert.equal(first.data.submission.purpose, 'new');
  assert.equal(first.data.submission.from_tier, null);

  const listed = await api('GET', '/api/admin/payment-submissions', { token: admin });
  const row = listed.data.submissions.find((s) => s.id === first.data.submission.id);
  assert.equal(row.purpose, 'new', 'admin list shows the purpose');

  assert.equal((await api('POST', `/api/admin/payment-submissions/${first.data.submission.id}/confirm`, { token: admin })).status, 200);
  const [payment] = await sql('SELECT notes FROM subscription_payments WHERE tenant_id = $1', [owner.tenantId]);
  assert.match(payment.notes, /New Pro subscription/);

  const renewal = await pay(owner, { tier: 'pro' });
  assert.equal(renewal.data.submission.purpose, 'renewal');
  assert.equal(renewal.data.submission.from_tier, 'pro');
  await api('POST', `/api/admin/payment-submissions/${renewal.data.submission.id}/confirm`, { token: admin });

  const upgrade = await pay(owner, { tier: 'enterprise' });
  assert.equal(upgrade.status, 201);
  assert.equal(upgrade.data.submission.purpose, 'upgrade');
  assert.equal(Number(upgrade.data.submission.amount), 1118.88, 'an upgrade pays the full Enterprise price plus VAT');
});

test('an upgrade starts a full Enterprise month when confirmed', async () => {
  const owner = await registerStore(api, 'Upgrade');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const info = await check(owner, 'enterprise');
  assert.equal(info.status, 200);
  assert.equal(info.data.purpose, 'upgrade');
  assert.equal(info.data.allowed, true);
  assert.equal(info.data.monthlyPrice, 999);
  assert.equal(info.data.price.total, 1118.88);

  const sent = await pay(owner, { tier: 'enterprise' });
  await api('POST', `/api/admin/payment-submissions/${sent.data.submission.id}/confirm`, { token: admin });
  const [tenant] = await sql(
    "SELECT subscription_tier, next_due_date = (CURRENT_DATE + INTERVAL '1 month')::date AS month_from_today FROM tenants WHERE id = $1",
    [owner.tenantId]
  );
  assert.equal(tenant.subscription_tier, 'enterprise');
  assert.equal(tenant.month_from_today, true);
});

test('a downgrade is refused while the store has more users than the lower plan allows', async () => {
  const owner = await registerStore(api, 'Downgrade');
  await setPlan(api, admin, owner.tenantId, 'enterprise');
  for (let i = 0; i < 5; i += 1) assert.equal((await invite(owner)).status, 201);

  const info = await check(owner, 'pro');
  assert.equal(info.data.purpose, 'downgrade');
  assert.equal(info.data.allowed, false);
  const users = info.data.problems.find((p) => p.resource === 'users');
  assert.deepEqual([users.used, users.limit, users.reduceBy], [6, 5, 1]);
  assert.match(users.message, /Deactivate 1 staff account\./);

  const refused = await pay(owner, { tier: 'pro' });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, 'DOWNGRADE_OVER_LIMIT');
  assert.match(refused.data.error, /can't switch to Pro yet/);

  // One staff account deactivated: now it fits.
  await sql(
    `UPDATE users SET is_active = FALSE
     WHERE id = (SELECT id FROM users WHERE tenant_id = $1 AND role <> 'owner' ORDER BY created_at DESC LIMIT 1)`,
    [owner.tenantId]
  );
  assert.equal((await check(owner, 'pro')).data.allowed, true);
  const sent = await pay(owner, { tier: 'pro' });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.submission.purpose, 'downgrade');
  assert.equal(sent.data.submission.from_tier, 'enterprise');

  // A staff account turned back on before the admin confirms blocks it again.
  await sql(`UPDATE users SET is_active = TRUE WHERE tenant_id = $1`, [owner.tenantId]);
  const confirm = await api('POST', `/api/admin/payment-submissions/${sent.data.submission.id}/confirm`, { token: admin });
  assert.equal(confirm.status, 409);
  const [still] = await sql('SELECT status FROM payment_submissions WHERE id = $1', [sent.data.submission.id]);
  assert.equal(still.status, 'pending', 'the payment stays waiting');
});

test('moving straight to Free is refused over the Free limits', async () => {
  const owner = await registerStore(api, 'ToFree');
  await setPlan(api, admin, owner.tenantId, 'pro');
  assert.equal((await invite(owner)).status, 201);
  const res = await api('POST', '/api/subscription/cancel', { token: owner.token, body: { immediate: true } });
  assert.equal(res.status, 409);
  assert.equal(res.data.problems[0].resource, 'users');
  const [tenant] = await sql('SELECT subscription_tier FROM tenants WHERE id = $1', [owner.tenantId]);
  assert.equal(tenant.subscription_tier, 'pro');
});
