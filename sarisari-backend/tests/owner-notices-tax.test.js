// The owner app's Notifications screen (violations the admin records) and
// its Estimated tax screen (the same figures the admin web shows).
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

async function recordViolation(tenantId, body) {
  const res = await api('POST', `/api/admin/tenants/${tenantId}/violations`, { token: admin, body });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.violation;
}

async function invite(owner, role) {
  const email = `${role}-${unique()}@test.local`;
  const res = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: `Test ${role}`, password: 'secret123', role },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return email;
}

test('a new store has no notices', async () => {
  const owner = await registerStore(api, 'NoNotices');
  const res = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.notifications, []);
  assert.equal(res.data.unreadCount, 0);
});

test('a recorded violation reaches the owner as an unread notice', async () => {
  const owner = await registerStore(api, 'Warned');
  await recordViolation(owner.tenantId, { ruleCode: 'V1', details: 'Two phones used one login.' });

  const count = await api('GET', '/api/notifications/unread-count', { token: owner.token });
  assert.equal(count.data.unreadCount, 1);

  const res = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(res.status, 200);
  assert.equal(res.data.unreadCount, 1);
  const [notice] = res.data.notifications;
  assert.equal(notice.kind, 'violation_recorded');
  assert.equal(notice.read, false);
  assert.equal(notice.title, 'Violation recorded: Account sharing');
  assert.match(notice.message, /offense #1/);
  assert.match(notice.message, /Penalty: Written warning\./);
  assert.match(notice.message, /What happened: Two phones used one login\./);
  assert.equal(notice.violation.ruleCode, 'V1');
  assert.equal(notice.violation.penaltyLabel, 'Written warning');
  assert.equal(notice.violation.status, 'open');
});

test('another store does not see the notice', async () => {
  const owner = await registerStore(api, 'Offender');
  const other = await registerStore(api, 'Bystander');
  await recordViolation(owner.tenantId, { ruleCode: 'V2' });
  const res = await api('GET', '/api/notifications', { token: other.token });
  assert.equal(res.data.notifications.length, 0);

  const mine = await api('GET', '/api/notifications', { token: owner.token });
  const read = await api('POST', `/api/notifications/${mine.data.notifications[0].id}/read`, {
    token: other.token,
  });
  assert.equal(read.status, 404, 'cannot mark another store\'s notice');
  assert.equal((await api('POST', '/api/notifications/not-an-id/read', { token: owner.token })).status, 404);
});

test('the owner marks a notice read, and the admin sees when', async () => {
  const owner = await registerStore(api, 'Reader');
  await recordViolation(owner.tenantId, { ruleCode: 'V1' });
  const list = await api('GET', '/api/notifications', { token: owner.token });
  const id = list.data.notifications[0].id;

  const before = await api('GET', `/api/admin/tenants/${owner.tenantId}`, { token: admin });
  assert.equal(before.data.violations[0].owner_seen_at, null);

  const read = await api('POST', `/api/notifications/${id}/read`, { token: owner.token });
  assert.equal(read.status, 200);
  assert.equal(read.data.notification.read, true);
  assert.equal(read.data.unreadCount, 0);

  const after = await api('GET', `/api/admin/tenants/${owner.tenantId}`, { token: admin });
  assert.ok(after.data.violations[0].owner_seen_at, 'admin sees the owner read it');
});

test('a suspension notice reaches a suspended owner, and so does its resolution', async () => {
  const owner = await registerStore(api, 'Suspended');
  const violation = await recordViolation(owner.tenantId, { ruleCode: 'V3', details: 'Edited sales totals.' });

  // The store is suspended, but its owner can still read why.
  assert.equal((await api('GET', '/api/summaries/store', { token: owner.token })).status, 403);
  const res = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(res.status, 200);
  assert.match(res.data.notifications[0].message, /Penalty: 7-day suspension\. Your store is suspended until \d{4}-\d{2}-\d{2}\./);

  const resolved = await api('PATCH', `/api/admin/violations/${violation.id}`, {
    token: admin,
    body: { resolutionNotes: 'Totals were a sync mistake.', liftSuspension: true },
  });
  assert.equal(resolved.status, 200);
  // Resolving it again does not send a second notice.
  await api('PATCH', `/api/admin/violations/${violation.id}`, { token: admin, body: {} });

  const after = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(after.data.notifications.length, 2);
  const [latest, first] = after.data.notifications;
  assert.equal(latest.kind, 'violation_resolved');
  assert.match(latest.message, /penalty was lifted/);
  assert.match(latest.message, /Note: Totals were a sync mistake\./);
  assert.equal(first.violation.status, 'resolved');
  assert.equal(after.data.unreadCount, 2);

  const all = await api('POST', '/api/notifications/read-all', { token: owner.token });
  assert.equal(all.data.marked, 2);
  assert.equal((await api('GET', '/api/notifications/unread-count', { token: owner.token })).data.unreadCount, 0);
});

test('a penalty not applied says so', async () => {
  const owner = await registerStore(api, 'NotApplied');
  await recordViolation(owner.tenantId, { ruleCode: 'V4', applyAction: false });
  const res = await api('GET', '/api/notifications', { token: owner.token });
  assert.match(res.data.notifications[0].message, /Penalty: 30-day suspension, not applied for now\./);
});

test('staff cannot read the owner\'s notices or tax estimate', async () => {
  const owner = await registerStore(api, 'StaffBlocked');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const email = await invite(owner, 'manager');
  const session = await login(api, email, 'secret123');
  const tok = session.data.accessToken;
  assert.equal((await api('GET', '/api/notifications', { token: tok })).status, 403);
  assert.equal((await api('GET', '/api/users/me/tax-summary', { token: tok })).status, 403);
});

const day = (daysAgo) =>
  new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function sendDay(owner, date, revenue) {
  const res = await api('POST', '/api/summaries/cashier', {
    token: owner.token,
    body: {
      summaryDate: date,
      deviceId: 'phone-1',
      sales: { transactionCount: 3, grossRevenue: revenue, netRevenue: revenue, totalCost: revenue * 0.8, grossProfit: revenue * 0.2 },
      paymentBreakdown: { cash: revenue },
    },
  });
  assert.ok([200, 201].includes(res.status), `summary answered ${res.status} ${JSON.stringify(res.data)}`);
}

test('the owner\'s estimated tax matches what the admin web shows', async () => {
  const owner = await registerStore(api, 'TaxEstimate');
  // Both days in the same calendar year as the period asked for.
  const end = day(0);
  const start = day(1) < `${end.slice(0, 4)}-01-01` ? end : day(1);
  await sendDay(owner, start, 1000);
  if (start !== end) await sendDay(owner, end, 500);
  const sales = start === end ? 1000 : 1500;

  const q = `startDate=${start}&endDate=${end}`;
  const mine = await api('GET', `/api/users/me/tax-summary?${q}`, { token: owner.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  assert.equal(mine.data.taxType, 'non_vat');
  assert.equal(mine.data.grossSales, sales);
  assert.equal(mine.data.estimatedTax, sales * 0.03);
  assert.deepEqual(mine.data.period, { startDate: start, endDate: end });
  assert.equal(mine.data.settings, undefined, 'platform settings stay out');
  assert.equal(mine.data.rates.percentageTaxRate, 3);

  const adminView = await api('GET', `/api/admin/tenants/${owner.tenantId}/tax-summary?${q}`, { token: admin });
  assert.equal(adminView.status, 200);
  for (const key of ['grossSales', 'taxableBase', 'estimatedTax', 'basis', 'yearToDateSales', 'taxType', 'form']) {
    assert.deepEqual(mine.data[key], adminView.data[key], key);
  }

  // A change of tax type changes the estimate the same way for both.
  await api('PUT', '/api/users/me/tax', { token: owner.token, body: { taxType: 'vat' } });
  const vat = await api('GET', `/api/users/me/tax-summary?${q}`, { token: owner.token });
  assert.equal(vat.data.taxType, 'vat');
  assert.equal(vat.data.estimatedTax, Math.round((sales - sales / 1.12) * 100) / 100);
});

test('the tax estimate defaults to this month and checks its dates', async () => {
  const owner = await registerStore(api, 'TaxDates');
  const res = await api('GET', '/api/users/me/tax-summary', { token: owner.token });
  assert.equal(res.status, 200);
  assert.match(res.data.period.startDate, /^\d{4}-\d{2}-01$/);
  assert.equal(res.data.grossSales, 0);
  assert.equal(res.data.estimatedTax, 0);

  for (const q of ['startDate=yesterday', 'startDate=2026-12-10&endDate=2026-12-01', 'startDate=2025-12-01&endDate=2026-01-31']) {
    assert.equal((await api('GET', `/api/users/me/tax-summary?${q}`, { token: owner.token })).status, 400, q);
  }
});

test('an admin plan change reaches the owner as a notice', async () => {
  const owner = await registerStore(api, 'PlanNotice');
  await setPlan(api, admin, owner.tenantId, 'enterprise');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  const none = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(none.data.notifications.length, 0, 'a change marked notifyOwner: false leaves no notice');

  const changed = await api('PATCH', `/api/admin/tenants/${owner.tenantId}/subscription`, {
    token: admin,
    body: { tier: 'pro' },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));

  const res = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(res.data.notifications.length, 1, JSON.stringify(res.data));
  const notice = res.data.notifications[0];
  assert.equal(notice.kind, 'subscription_changed');
  assert.equal(notice.title, 'Your plan changed to Pro');
  assert.match(notice.message, /from the Enterprise plan to the Pro plan, starting today/);
  assert.match(notice.message, /Paid until /);
  assert.equal(notice.read, false);
  assert.equal((await api('GET', '/api/notifications/unread-count', { token: owner.token })).data.unreadCount, 1);

  // Saving again with nothing changed sends nothing new.
  await api('PATCH', `/api/admin/tenants/${owner.tenantId}/subscription`, { token: admin, body: { tier: 'pro' } });
  const again = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(again.data.notifications.length, 1);
});
