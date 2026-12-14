// Admins edit plan prices, limits and features and the store rules in the
// web dashboard. Edits take effect without a code change and each save is
// kept in the edit history with who made it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, sql, registerStore, adminToken, setPlan } = require('./helpers');

let server, api, admin;

// The test database is shared with the other test files, so start and end
// with the shipped plans and rules.
const resetSettings = () => sql("DELETE FROM platform_settings WHERE key IN ('plans', 'rules')");

test.before(async () => {
  await resetSettings().catch(() => {});
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(async () => {
  await server.stop();
  await resetSettings();
});

const plansOf = (data) => Object.fromEntries(data.plans.map((p) => [p.tier, p]));
const manilaDay = (offsetDays = 0) => {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};
const today = manilaDay(0);

test('the edit screen starts from the current plan values', async () => {
  const res = await api('GET', '/api/admin/settings/plans', { token: admin });
  assert.equal(res.status, 200);
  const plans = plansOf(res.data);
  assert.equal(plans.free.monthlyPrice, 0);
  assert.equal(plans.pro.monthlyPrice, 299);
  assert.equal(plans.enterprise.monthlyPrice, 999);
  assert.equal(plans.pro.limits.maxUsers, 5);
  assert.equal(plans.pro.features.ai_insights, true);
  assert.equal(res.data.defaults.pro.monthlyPrice, 299);
  assert.ok(res.data.categories.length > 0);
  assert.equal(typeof res.data.storeCounts.pro, 'number');
});

test('only admins can read or change plans and rules', async () => {
  const owner = await registerStore(api, 'NotAdmin');
  assert.equal((await api('GET', '/api/admin/settings/plans', { token: owner.token })).status, 403);
  assert.equal((await api('PUT', '/api/admin/settings/plans', { token: owner.token, body: {} })).status, 403);
  assert.equal((await api('PUT', '/api/admin/settings/rules', { token: owner.token, body: {} })).status, 403);
});

test('a new price and a feature change apply everywhere and are logged', async () => {
  const owner = await registerStore(api, 'PlanEdit');
  await setPlan(api, admin, owner.tenantId, 'pro');

  const saved = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: {
      plans: [
        { tier: 'pro', monthlyPrice: 349, limits: { maxUsers: 4 }, features: { ai_insights: false } },
      ],
      note: 'Price review',
      effectiveOn: today,
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.changes, [
    'Pro price: ₱299 → ₱349 a month',
    'Pro, User accounts (including the owner): 5 users → 4 users',
    'Pro, AI sales insights and restock forecasts: turned off',
  ]);
  assert.equal(plansOf(saved.data).pro.monthlyPrice, 349);

  // Public pricing and the store's own plan read the new values.
  const pub = await api('GET', '/api/public/plans');
  assert.equal(pub.data.plans.find((p) => p.tier === 'pro').monthlyPrice, 349);
  const sub = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(sub.status, 200);
  assert.equal(JSON.stringify(sub.data).includes('349'), true, 'the store sees the new price');

  // What a payment costs follows the new price (₱349 + 12% VAT).
  const check = await api('GET', '/api/subscription/change-check?tier=pro', { token: owner.token });
  assert.equal(check.data.price.total, 390.88);

  // The feature is now off for Pro stores.
  const insights = await api('GET', '/api/analytics/ai-insights', { token: owner.token });
  assert.ok([402, 403].includes(insights.status), `AI insights should be locked, got ${insights.status}`);

  const history = await api('GET', '/api/admin/settings/history?key=plans', { token: admin });
  assert.equal(history.status, 200);
  const [latest] = history.data.history;
  assert.equal(latest.key, 'plans');
  assert.equal(latest.note, 'Price review');
  assert.ok(latest.changed_by_name, 'the admin who saved is named');
  assert.equal(latest.changes.length, 3);

  // Saving the same values again changes nothing and logs nothing.
  const again = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', monthlyPrice: 349 }], effectiveOn: today },
  });
  assert.equal(again.data.message, 'Nothing changed');
  const after = await api('GET', '/api/admin/settings/history?key=plans', { token: admin });
  assert.equal(after.data.history.length, history.data.history.length);

  // Edits survive a restart: they are stored, not only in memory.
  const [stored] = await sql("SELECT value FROM platform_settings WHERE key = 'plans'");
  assert.equal(stored.value.plans.pro.monthlyPrice, 349);
  assert.equal(stored.value.plans.pro.features.ai_insights, false);
  const restarted = await startServer();
  try {
    const fresh = await client(restarted.base)('GET', '/api/public/plans');
    assert.equal(fresh.data.plans.find((p) => p.tier === 'pro').monthlyPrice, 349, 'a fresh server loads the edit');
  } finally {
    await restarted.stop();
  }
});

test('bad plan values are refused', async () => {
  const bad = [
    [{ tier: 'pro', monthlyPrice: -5 }], 'monthly price',
    [{ tier: 'pro', monthlyPrice: 0 }], 'monthly price',
    [{ tier: 'pro', limits: { maxUsers: 0 } }], 'at least 1',
    [{ tier: 'free', limits: { maxProducts: 2.5 } }], 'whole number',
    [{ tier: 'pro', features: { staff_accounts: 'yes' } }], 'on or off',
    [{ tier: 'pro', description: '   ' }], 'empty',
  ];
  for (let i = 0; i < bad.length; i += 2) {
    const res = await api('PUT', '/api/admin/settings/plans', { token: admin, body: { plans: bad[i], effectiveOn: today } });
    assert.equal(res.status, 400, JSON.stringify(bad[i]));
    assert.match(res.data.error, new RegExp(bad[i + 1]));
  }
  // The Free plan stays free whatever is sent.
  const res = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'free', monthlyPrice: 50, limits: { maxProducts: 80 } }], effectiveOn: today },
  });
  assert.equal(res.status, 200);
  assert.equal(plansOf(res.data).free.monthlyPrice, 0);
  assert.equal(plansOf(res.data).free.limits.maxProducts, 80);
});

test('rule edits change the late-payment steps and violation rules', async () => {
  const before = await api('GET', '/api/admin/settings/rules', { token: admin });
  assert.equal(before.status, 200);
  assert.equal(before.data.billing.graceDays, 7);
  assert.equal(before.data.billing.steps.find((s) => s.code === 'B3').when, '8 to 30 days after the due date');

  const violations = before.data.violations.map((rule) =>
    rule.code === 'V1' ? { ...rule, penalties: ['warning', 'warning', 'suspend_7', 'terminate'] } : rule
  );
  violations.push({
    title: 'Fake receipts',
    description: 'Issuing receipts for sales that never happened.',
    severity: 'major',
    penalties: ['suspend_30', 'terminate'],
  });

  const saved = await api('PUT', '/api/admin/settings/rules', {
    token: admin,
    body: {
      billing: { graceDays: 5, downgradeAfterDays: 45 },
      penalties: { suspend_7: { label: '10-day suspension', suspendDays: 10 } },
      violations,
      windowMonths: 6,
      effectiveOn: today,
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.ok(saved.data.changes.includes('Grace period: 7 → 5 days (suspension from day 6)'));
  assert.ok(saved.data.changes.includes('Added rule V6: Fake receipts'));
  assert.ok(saved.data.changes.includes('Repeat window: 12 → 6 months'));

  const policies = await api('GET', '/api/admin/policies', { token: admin });
  const steps = Object.fromEntries(policies.data.billing.steps.map((s) => [s.code, s]));
  assert.equal(policies.data.billing.suspendAfterDays, 6);
  assert.equal(steps.B2.when, '1 to 5 days after the due date');
  assert.equal(steps.B3.when, '6 to 44 days after the due date');
  assert.equal(steps.B4.when, '45 or more days after the due date');
  assert.equal(policies.data.penalties.suspend_7.suspendDays, 10);
  assert.ok(policies.data.violations.find((r) => r.code === 'V6'));

  // The new rule can be recorded, and the edited penalty ladder applies.
  const owner = await registerStore(api, 'RuleEdit');
  const v6 = await api('POST', `/api/admin/tenants/${owner.tenantId}/violations`, {
    token: admin,
    body: { ruleCode: 'V6', applyAction: false },
  });
  assert.equal(v6.status, 201, JSON.stringify(v6.data));
  assert.equal(v6.data.violation.action, 'suspend_30');
  for (const expected of ['warning', 'warning', 'suspend_7']) {
    const v1 = await api('POST', `/api/admin/tenants/${owner.tenantId}/violations`, {
      token: admin,
      body: { ruleCode: 'V1', applyAction: false },
    });
    assert.equal(v1.data.violation.action, expected);
  }
});

test('rules on record cannot be deleted, only retired', async () => {
  const current = await api('GET', '/api/admin/settings/rules', { token: admin });
  const withoutV2 = current.data.violations.filter((rule) => rule.code !== 'V2');
  const removed = await api('PUT', '/api/admin/settings/rules', { token: admin, body: { violations: withoutV2 } });
  assert.equal(removed.status, 400);
  assert.match(removed.data.error, /Retire it instead/);

  const retired = current.data.violations.map((rule) => (rule.code === 'V2' ? { ...rule, active: false } : rule));
  const saved = await api('PUT', '/api/admin/settings/rules', { token: admin, body: { violations: retired, effectiveOn: today } });
  assert.equal(saved.status, 200);
  assert.ok(saved.data.changes.includes('V2 retired'));

  const owner = await registerStore(api, 'Retired');
  const res = await api('POST', `/api/admin/tenants/${owner.tenantId}/violations`, {
    token: admin,
    body: { ruleCode: 'V2', applyAction: false },
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /retired/);
});

test('the move to Free must come after the suspension', async () => {
  const res = await api('PUT', '/api/admin/settings/rules', {
    token: admin,
    body: { billing: { graceDays: 10, downgradeAfterDays: 11 } },
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /day 12 or later/);
});

const noticesOf = async (owner) =>
  (await api('GET', '/api/notifications', { token: owner.token })).data.notifications;

test('an immediate change tells the owners on that plan', async () => {
  const owner = await registerStore(api, 'NoticeNow');
  await setPlan(api, admin, owner.tenantId, 'enterprise');
  const res = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'enterprise', monthlyPrice: 1099 }], effectiveOn: today },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.startsNow, true);
  const [notice] = await noticesOf(owner);
  assert.equal(notice.kind, 'plan_change');
  assert.match(notice.title, /^Your Enterprise plan changed on [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
  assert.match(notice.message, /^Starting today, /);
  assert.match(notice.message, /Price: ₱999 → ₱1,099 a month \(plus VAT\)/);
  assert.match(notice.message, /Months you already paid for keep the price you paid/);
  assert.equal(notice.violation, null);
});

test('a change with a later start date waits, then applies on that day', async () => {
  const owner = await registerStore(api, 'Scheduled');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const freeOwner = await registerStore(api, 'ScheduledFree');
  const startDay = manilaDay(30);

  const preview = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', monthlyPrice: 399, features: { priority_support: true } }], effectiveOn: startDay, dryRun: true },
  });
  assert.equal(preview.data.dryRun, true);
  assert.equal(preview.data.startsNow, false);
  assert.ok(preview.data.storesNotified >= 1);

  const res = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', monthlyPrice: 399, features: { priority_support: true } }], effectiveOn: startDay, note: 'New year prices' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.startsNow, false);
  assert.equal(res.data.scheduled.effectiveOn, startDay);
  assert.equal(res.data.scheduled.plans.find((p) => p.tier === 'pro').monthlyPrice, 399);

  // Nothing changes for stores yet.
  const current = plansOf(res.data).pro.monthlyPrice;
  assert.notEqual(current, 399);
  const pub = await api('GET', '/api/public/plans');
  assert.equal(pub.data.plans.find((p) => p.tier === 'pro').monthlyPrice, current);
  const check = await api('GET', '/api/subscription/change-check?tier=pro', { token: owner.token });
  assert.equal(check.data.monthlyPrice, current, 'a payment made now pays the current price');

  // The Pro owner is told; the Free owner is not.
  const sub = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(sub.data.upcomingPlanChange.effectiveOn, startDay);
  assert.equal(sub.data.upcomingPlanChange.monthlyPrice, 399);
  const [notice] = await noticesOf(owner);
  assert.equal(notice.kind, 'plan_change');
  assert.match(notice.title, /^Your Pro plan changes on /);
  assert.match(notice.message, /on or after/);
  assert.match(notice.message, /Priority support: turned on/);
  assert.equal((await noticesOf(freeOwner)).filter((n) => n.kind === 'plan_change').length, 0);
  assert.equal((await api('GET', '/api/subscription', { token: freeOwner.token })).data.upcomingPlanChange, null);

  const history = await api('GET', '/api/admin/settings/history?key=plans', { token: admin });
  assert.equal(history.data.history[0].event, 'scheduled');

  // The start date comes: a server reading the settings applies it.
  await sql(
    `UPDATE platform_settings SET value = jsonb_set(value, '{scheduled,effectiveOn}', to_jsonb($1::text)) WHERE key = 'plans'`,
    [today]
  );
  const later = await startServer();
  try {
    const laterApi = client(later.base);
    const fresh = await laterApi('GET', '/api/public/plans');
    assert.equal(fresh.data.plans.find((p) => p.tier === 'pro').monthlyPrice, 399);
    const laterAdmin = await adminToken(laterApi);
    const settings = await laterApi('GET', '/api/admin/settings/plans', { token: laterAdmin });
    assert.equal(settings.data.scheduled, null);
    const log = await laterApi('GET', '/api/admin/settings/history?key=plans', { token: laterAdmin });
    assert.equal(log.data.history[0].event, 'took_effect');
    assert.equal(log.data.history[0].note, 'New year prices');
  } finally {
    await later.stop();
  }
});

test('a scheduled change can be cancelled, and owners are told', async () => {
  // This server still has the old value in memory; reload by restarting.
  await server.stop();
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);

  const owner = await registerStore(api, 'Cancel');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const startDay = manilaDay(10);
  const res = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', limits: { maxBranches: 2 } }], effectiveOn: startDay },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));

  const cancelled = await api('DELETE', '/api/admin/settings/plans/scheduled', { token: admin });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.scheduled, null);
  const [notice] = await noticesOf(owner);
  assert.equal(notice.kind, 'plan_change_cancelled');
  assert.match(notice.message, /will not happen/);
  assert.equal((await api('DELETE', '/api/admin/settings/plans/scheduled', { token: admin })).status, 404);
});

test('a start date in the past is refused', async () => {
  const res = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', monthlyPrice: 500 }], effectiveOn: manilaDay(-1) },
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /has passed/);
  const missing = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', monthlyPrice: 500 }] },
  });
  assert.equal(missing.status, 400);
});

test('a rule change starts on its date and every store is told', async () => {
  const proOwner = await registerStore(api, 'RulesPro');
  await setPlan(api, admin, proOwner.tenantId, 'pro');
  const freeOwner = await registerStore(api, 'RulesFree');
  const startDay = manilaDay(14);
  const current = await api('GET', '/api/admin/settings/rules', { token: admin });
  const months = current.data.windowMonths;

  const missing = await api('PUT', '/api/admin/settings/rules', { token: admin, body: { windowMonths: months + 3 } });
  assert.equal(missing.status, 400, 'a rule change needs a start date');

  const preview = await api('PUT', '/api/admin/settings/rules', {
    token: admin,
    body: { windowMonths: months + 3, effectiveOn: startDay, dryRun: true },
  });
  assert.equal(preview.data.dryRun, true);
  assert.equal(preview.data.startsNow, false);
  assert.ok(preview.data.storesNotified >= 2);

  const res = await api('PUT', '/api/admin/settings/rules', {
    token: admin,
    body: { windowMonths: months + 3, effectiveOn: startDay, note: 'Longer window' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.startsNow, false);
  assert.equal(res.data.windowMonths, months, 'the current rules stay until the start date');
  assert.equal(res.data.scheduled.effectiveOn, startDay);
  assert.equal(res.data.scheduled.rules.windowMonths, months + 3);

  for (const owner of [proOwner, freeOwner]) {
    const notice = (await noticesOf(owner)).find((n) => n.kind === 'rule_change');
    assert.ok(notice, 'every open store is told');
    assert.match(notice.title, /^Store rules change on /);
    assert.match(notice.message, new RegExp(`Repeat violations now count over ${months + 3} months \\(was ${months}\\)`));
    assert.match(notice.message, /keep the penalty they were given/);
  }
  const policies = await api('GET', '/api/subscription/policies', { token: proOwner.token });
  assert.equal(policies.data.upcomingRuleChange.effectiveOn, startDay);

  await sql(
    `UPDATE platform_settings SET value = jsonb_set(value, '{scheduled,effectiveOn}', to_jsonb($1::text)) WHERE key = 'rules'`,
    [today]
  );
  const later = await startServer();
  try {
    const laterApi = client(later.base);
    const laterAdmin = await adminToken(laterApi);
    const settings = await laterApi('GET', '/api/admin/settings/rules', { token: laterAdmin });
    assert.equal(settings.data.windowMonths, months + 3);
    assert.equal(settings.data.scheduled, null);
    const log = await laterApi('GET', '/api/admin/settings/history?key=rules', { token: laterAdmin });
    assert.equal(log.data.history[0].event, 'took_effect');
    assert.equal(log.data.history[0].note, 'Longer window');
  } finally {
    await later.stop();
  }
});

test('a scheduled rule change can be cancelled, and every store is told', async () => {
  await server.stop();
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);

  const owner = await registerStore(api, 'RulesCancel');
  const current = await api('GET', '/api/admin/settings/rules', { token: admin });
  const res = await api('PUT', '/api/admin/settings/rules', {
    token: admin,
    body: { billing: { graceDays: current.data.billing.graceDays + 1 }, effectiveOn: manilaDay(20) },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const [announced] = await noticesOf(owner);
  assert.match(announced.message, /days of grace after the due date/);

  const cancelled = await api('DELETE', '/api/admin/settings/rules/scheduled', { token: admin });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.data.scheduled, null);
  const [notice] = await noticesOf(owner);
  assert.equal(notice.kind, 'rule_change_cancelled');
  assert.match(notice.message, /will not happen/);
  assert.equal((await api('DELETE', '/api/admin/settings/rules/scheduled', { token: admin })).status, 404);
});

test('owners get one reminder a few days before a change starts', async () => {
  const owner = await registerStore(api, 'Reminder');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const first = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', monthlyPrice: 449 }], effectiveOn: manilaDay(40) },
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));

  // A second edit replaces the first; the notice says so.
  const second = await api('PUT', '/api/admin/settings/plans', {
    token: admin,
    body: { plans: [{ tier: 'pro', monthlyPrice: 459 }], effectiveOn: manilaDay(30) },
  });
  assert.equal(second.status, 200, JSON.stringify(second.data));
  const [replacing] = await noticesOf(owner);
  assert.match(replacing.message, /This replaces the change announced earlier for /);

  // Nothing is sent while the start date is still far off.
  const quiet = await startServer();
  await quiet.stop();
  assert.equal((await noticesOf(owner)).filter((n) => n.kind === 'plan_change_reminder').length, 0);

  // Two days before the start date, a server sends the reminder once.
  await sql(
    `UPDATE platform_settings
     SET value = jsonb_set(jsonb_set(value, '{scheduled,effectiveOn}', to_jsonb($1::text)), '{scheduled,announcedOn}', to_jsonb($2::text))
     WHERE key = 'plans'`,
    [manilaDay(2), manilaDay(-20)]
  );
  for (let i = 0; i < 2; i += 1) {
    const later = await startServer();
    await later.stop();
  }
  const reminders = (await noticesOf(owner)).filter((n) => n.kind === 'plan_change_reminder');
  assert.equal(reminders.length, 1);
  assert.match(reminders[0].title, /^Reminder: Your Pro plan changes on /);
  assert.match(reminders[0].message, /Price: ₱\d[\d,]* → ₱459 a month/);
});

