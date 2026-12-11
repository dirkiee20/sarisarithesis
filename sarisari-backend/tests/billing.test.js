// Paying for a plan: the owner sends a GCash or bank reference, an admin
// confirms or rejects it, and the billing rules act on late payments
// (grace 1-7 days, suspended 8-30 days, back to Free after 30).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
  const saved = await api('PUT', '/api/admin/settings/billing', {
    token: admin,
    body: { gcashName: 'Sarisari Pro Inc.', gcashNumber: '0917 123 4567', bankName: 'BPI',
      bankAccountName: 'Sarisari Pro Inc.', bankAccountNumber: '1234-5678-90' },
  });
  assert.equal(saved.status, 200);
});
test.after(() => server.stop());

const pay = (owner, body) => api('POST', '/api/subscription/payment-submissions', { token: owner.token, body });

test('signing up for a paid plan starts on Free until a payment is confirmed', async () => {
  const id = unique();
  for (const extra of [{}, { paymentSimulation: { enabled: true, status: 'approved', reference: 'SIM-1' } }, { websiteFlow: true }]) {
    const res = await api('POST', '/api/auth/register', {
      body: { businessName: `Paid signup ${id}${Object.keys(extra).join('')}`, ownerName: 'Test Owner',
        email: `paid-${id}-${Object.keys(extra).length ? Object.keys(extra)[0] : 'plain'}@test.local`,
        password: 'secret123', subscriptionTier: 'enterprise', ...extra },
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.tenant.subscriptionTier, 'free', `no free upgrade via ${JSON.stringify(extra)}`);
    assert.equal(res.data.tenant.paymentMode, 'pay_after_signup');
    assert.equal(res.data.tenant.subscriptionStatus, 'active');
    const info = await api('GET', '/api/subscription', { token: res.data.accessToken });
    assert.equal(info.data.plan.tier, 'free');
  }
});

test('upgrading from Free to Pro with a GCash reference', async () => {
  const owner = await registerStore(api, 'Upgrade');
  const ref = `GC${unique()}`;

  const info = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(info.data.howToPay.gcashNumber, '0917 123 4567');

  assert.equal((await pay(owner, { tier: 'pro', method: 'bitcoin', reference: 'ABCDEFG' })).status, 400);
  assert.equal((await pay(owner, { tier: 'pro', method: 'gcash', reference: '12' })).status, 400);

  const sent = await pay(owner, { tier: 'pro', months: 1, method: 'gcash', reference: ref });
  assert.equal(sent.status, 201);
  assert.equal(Number(sent.data.submission.amount), 299);
  assert.equal(sent.data.submission.status, 'pending');
  assert.equal((await pay(owner, { tier: 'pro', method: 'gcash', reference: `${ref}x` })).status, 409, 'second while pending');

  const stillFree = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(stillFree.data.plan.tier, 'free', 'plan changes only after the admin confirms');

  const confirmed = await api('POST', `/api/admin/payment-submissions/${sent.data.submission.id}/confirm`, { token: admin });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.tenant.subscription_tier, 'pro');
  assert.equal((await api('POST', `/api/admin/payment-submissions/${sent.data.submission.id}/confirm`, { token: admin })).status, 409);

  const now = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(now.data.plan.tier, 'pro');
  assert.equal(now.data.billing.state, 'current');

  const history = await api('GET', '/api/subscription/payments', { token: owner.token });
  assert.equal(history.data.payments.length, 1);
  assert.equal(Number(history.data.payments[0].vat_amount), 32.04, 'VAT inside ₱299 at 12%');

  assert.equal((await pay(owner, { tier: 'pro', method: 'gcash', reference: ref })).status, 409, 'reference reused');
});

test('a payment the admin cannot find is rejected with a reason', async () => {
  const owner = await registerStore(api, 'Reject');
  const sent = await pay(owner, { tier: 'pro', months: 2, method: 'bank transfer', reference: `BPI${unique()}` });
  assert.equal(Number(sent.data.submission.amount), 598);
  const url = `/api/admin/payment-submissions/${sent.data.submission.id}/reject`;
  assert.equal((await api('POST', url, { token: admin, body: {} })).status, 400, 'reason required');
  assert.equal((await api('POST', url, { token: admin, body: { reason: 'No matching deposit in BPI.' } })).status, 200);
  const history = await api('GET', '/api/subscription/payments', { token: owner.token });
  assert.equal(history.data.submissions[0].status, 'rejected');
  assert.match(history.data.submissions[0].review_note, /No matching deposit/);
});

test('late payment: grace, then suspended, then back to Free', async () => {
  const owner = await registerStore(api, 'Late');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const run = () => api('POST', '/api/admin/enforcement/run', { token: admin });

  // 3 days late: grace period, still working.
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 3 WHERE id = $1', [owner.tenantId]);
  await run();
  const grace = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(grace.data.billing.state, 'grace');
  assert.equal((await api('GET', '/api/summaries/store', { token: owner.token })).status, 200);

  // 10 days late: suspended. Store data is blocked, billing still opens.
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 10 WHERE id = $1', [owner.tenantId]);
  const suspended = await run();
  assert.ok(suspended.data.suspended.some((t) => t.id === owner.tenantId));
  const blocked = await api('GET', '/api/summaries/store', { token: owner.token });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'STORE_SUSPENDED');
  const billing = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(billing.status, 200);
  assert.equal(billing.data.suspensionReason, 'non_payment');

  // 31 days late: moved to Free and active again.
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 31 WHERE id = $1', [owner.tenantId]);
  await run();
  const ended = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(ended.data.plan.tier, 'free');
  assert.ok(ended.data.planEnded, 'owner is told the paid plan ended');
  assert.equal((await api('GET', '/api/summaries/store', { token: owner.token })).status, 200);
});

test('a suspended owner can pay and the store opens again', async () => {
  const owner = await registerStore(api, 'Recover');
  await setPlan(api, admin, owner.tenantId, 'pro');
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 10 WHERE id = $1', [owner.tenantId]);
  await api('POST', '/api/admin/enforcement/run', { token: admin });
  const sent = await pay(owner, { tier: 'pro', method: 'gcash', reference: `GC${unique()}` });
  assert.equal(sent.status, 201);
  const confirmed = await api('POST', `/api/admin/payment-submissions/${sent.data.submission.id}/confirm`, { token: admin });
  assert.equal(confirmed.data.tenant.subscription_status, 'active');
  assert.equal((await api('GET', '/api/summaries/store', { token: owner.token })).status, 200);
});

test('staff cannot send payments', async () => {
  const owner = await registerStore(api, 'StaffPay');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const email = `cashier-${unique()}@test.local`;
  await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Cashier', password: 'secret123', role: 'cashier' },
  });
  const cashier = await login(api, email, 'secret123');
  const res = await api('POST', '/api/subscription/payment-submissions', {
    token: cashier.data.accessToken,
    body: { tier: 'pro', method: 'gcash', reference: 'CASHIER123' },
  });
  assert.equal(res.status, 403);
});
