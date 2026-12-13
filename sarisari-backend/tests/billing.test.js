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
  assert.equal(Number(sent.data.submission.amount), 334.88, '₱299 plus 12% VAT');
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
  assert.equal(Number(history.data.payments[0].vat_amount), 35.88, '12% VAT added on top of ₱299');
  assert.equal(Number(history.data.payments[0].net_amount), 299);

  assert.equal((await pay(owner, { tier: 'pro', method: 'gcash', reference: ref })).status, 409, 'reference reused');
});

test('a payment the admin cannot find is rejected with a reason', async () => {
  const owner = await registerStore(api, 'Reject');
  const sent = await pay(owner, { tier: 'pro', months: 2, method: 'bank transfer', reference: `BPI${unique()}` });
  assert.equal(Number(sent.data.submission.amount), 669.76, 'two months of Pro plus VAT');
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

  // 31 days late: moved to Free. Its free month is used up, so it stays paused until it pays.
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 31 WHERE id = $1', [owner.tenantId]);
  await run();
  const ended = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(ended.data.plan.tier, 'free');
  assert.ok(ended.data.planEnded, 'owner is told the paid plan ended');
  assert.equal(ended.data.suspensionReason, 'free_ended');
  assert.equal(ended.data.billing.state, 'free_ended');
  const still = await api('GET', '/api/summaries/store', { token: owner.token });
  assert.equal(still.status, 403);
});

test('Free lasts one month, then the store pauses until it pays', async () => {
  const owner = await registerStore(api, 'FreeMonth');
  const start = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(start.data.billing.state, 'free');
  const expected = new Date();
  expected.setMonth(expected.getMonth() + 1);
  assert.equal(start.data.billing.freeEndsOn.slice(0, 7), expected.toISOString().slice(0, 7), 'free for one month');
  assert.ok(start.data.billing.daysLeft >= 27 && start.data.billing.daysLeft <= 31);

  // Last free day: still open.
  await sql('UPDATE tenants SET free_ends_on = CURRENT_DATE WHERE id = $1', [owner.tenantId]);
  await api('POST', '/api/admin/enforcement/run', { token: admin });
  assert.equal((await api('GET', '/api/summaries/store', { token: owner.token })).status, 200);

  // The day after: paused. Staff and store data are blocked; billing still opens.
  await sql('UPDATE tenants SET free_ends_on = CURRENT_DATE - 1 WHERE id = $1', [owner.tenantId]);
  const run = await api('POST', '/api/admin/enforcement/run', { token: admin });
  assert.ok(run.data.freeEnded.some((t) => t.id === owner.tenantId));
  const blocked = await api('GET', '/api/summaries/store', { token: owner.token });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.reason, 'free_ended');
  const billing = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(billing.status, 200);
  assert.equal(billing.data.billing.state, 'free_ended');

  // Paying opens the store on the paid plan.
  const sent = await pay(owner, { tier: 'pro', method: 'gcash', reference: `GC${unique()}` });
  assert.equal(sent.status, 201);
  const confirmed = await api('POST', `/api/admin/payment-submissions/${sent.data.submission.id}/confirm`, { token: admin });
  assert.equal(confirmed.data.tenant.subscription_status, 'active');
  assert.equal(confirmed.data.tenant.subscription_tier, 'pro');
  assert.equal((await api('GET', '/api/summaries/store', { token: owner.token })).status, 200);
});

// 1x1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

test('a payment can carry a receipt screenshot the admin can open', async () => {
  const owner = await registerStore(api, 'Receipt');
  const bad = await pay(owner, { tier: 'pro', method: 'gcash', reference: `GC${unique()}`, receiptImage: 'data:text/html;base64,PGgxPg==' });
  assert.equal(bad.status, 400);
  const fake = await pay(owner, { tier: 'pro', method: 'gcash', reference: `GC${unique()}`, receiptImage: 'data:image/png;base64,aGVsbG8gd29ybGQ=' });
  assert.equal(fake.status, 400, 'bytes must really be an image');

  const sent = await pay(owner, { tier: 'pro', method: 'gcash', reference: `GC${unique()}`, receiptImage: PNG });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.submission.has_receipt, true);

  const list = await api('GET', '/api/admin/payment-submissions?status=pending', { token: admin });
  const row = list.data.submissions.find((x) => x.id === sent.data.submission.id);
  assert.equal(row.has_receipt, true);
  assert.equal(row.image, undefined, 'lists do not carry the image');

  const res = await fetch(`${server.base}/api/admin/payment-submissions/${row.id}/receipt`, { headers: { Authorization: `Bearer ${admin}` } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await res.arrayBuffer()).length, 70);

  const asOwner = await fetch(`${server.base}/api/admin/payment-submissions/${row.id}/receipt`, { headers: { Authorization: `Bearer ${owner.token}` } });
  assert.ok([401, 403].includes(asOwner.status), 'owners cannot use the admin route');
});

test('admin plan changes set the paid-until and free-until dates', async () => {
  const owner = await registerStore(api, 'AdminPlan');
  const patch = (body) => api('PATCH', `/api/admin/tenants/${owner.tenantId}/subscription`, { token: admin, body });

  assert.equal((await patch({ tier: 'pro', nextDueDate: 'soon' })).status, 400);
  const pro = await patch({ tier: 'pro', nextDueDate: '2030-01-15' });
  assert.equal(pro.status, 200);
  assert.equal(pro.data.tenant.subscription_tier, 'pro');
  assert.match(JSON.stringify(pro.data.tenant.next_due_date), /2030-01-1[45]/);

  const free = await patch({ tier: 'free' });
  assert.equal(free.status, 200);
  assert.equal(free.data.tenant.next_due_date, null);
  const info = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(info.data.billing.state, 'free');
  assert.ok(info.data.billing.daysLeft >= 27, 'moving a paid store to Free starts a new free month');

  // A store paused after its free month opens again when given a paid plan.
  await sql('UPDATE tenants SET free_ends_on = CURRENT_DATE - 1 WHERE id = $1', [owner.tenantId]);
  await api('POST', '/api/admin/enforcement/run', { token: admin });
  const paused = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(paused.data.suspensionReason, 'free_ended');
  const opened = await patch({ tier: 'enterprise' });
  assert.equal(opened.data.tenant.subscription_status, 'active');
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
