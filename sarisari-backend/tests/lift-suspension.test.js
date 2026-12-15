// A store suspended for an unpaid bill opens again when its due date is
// moved so it is no longer late enough for rule B3 (suspended from day 8),
// whether the admin moves it in Change plan or the hourly run notices.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, sql, registerStore, adminToken, setPlan } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

/** YYYY-MM-DD for today plus `days`, by the database's own date. */
const dbDay = async (days) =>
  (await sql('SELECT (CURRENT_DATE + $1::int)::text AS day', [days]))[0].day;

const runEnforcement = () => api('POST', '/api/admin/enforcement/run', { token: admin });

/** A Pro store that the hourly run suspended for a bill 10 days late. */
async function suspendedStore(label) {
  const owner = await registerStore(api, label);
  await setPlan(api, admin, owner.tenantId, 'pro');
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 10 WHERE id = $1', [owner.tenantId]);
  const run = await runEnforcement();
  assert.ok(run.data.suspended.some((t) => t.id === owner.tenantId), 'set up as suspended');
  return owner;
}

const changePlan = (owner, body) =>
  api('PATCH', `/api/admin/tenants/${owner.tenantId}/subscription`, {
    token: admin,
    body: { tier: 'pro', notifyOwner: false, ...body },
  });

const tenantRow = async (owner) =>
  (await sql('SELECT subscription_status, suspension_reason FROM tenants WHERE id = $1', [owner.tenantId]))[0];

test('moving the due date ahead lifts a suspension for non-payment', async () => {
  const owner = await suspendedStore('LiftAhead');
  // The Change plan screen sends the current status back unchanged.
  const res = await changePlan(owner, { status: 'suspended', nextDueDate: await dbDay(30) });
  assert.equal(res.status, 200);
  assert.equal(res.data.liftedSuspension, true);
  assert.equal(res.data.tenant.subscription_status, 'active');

  const row = await tenantRow(owner);
  assert.equal(row.subscription_status, 'active');
  assert.equal(row.suspension_reason, null);

  const billing = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(billing.data.billing.state, 'current');
  assert.equal((await api('GET', '/api/summaries/store', { token: owner.token })).status, 200, 'store data opens again');

  const [event] = await sql(
    `SELECT event_type, from_status, to_status, reason FROM tenant_status_events
     WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [owner.tenantId]
  );
  assert.equal(event.event_type, 'manual_change');
  assert.equal(event.from_status, 'suspended');
  assert.equal(event.to_status, 'active');
  assert.match(event.reason, /active again/);

  // The next hourly run leaves it open.
  await runEnforcement();
  assert.equal((await tenantRow(owner)).subscription_status, 'active');
});

test('a due date still in the grace period lifts it too, with no status sent', async () => {
  const owner = await suspendedStore('LiftGrace');
  const res = await changePlan(owner, { nextDueDate: await dbDay(-3) });
  assert.equal(res.status, 200);
  assert.equal((await tenantRow(owner)).subscription_status, 'active');
  const billing = await api('GET', '/api/subscription', { token: owner.token });
  assert.equal(billing.data.billing.state, 'grace');
});

test('a due date still 8 or more days late keeps the store suspended', async () => {
  const owner = await suspendedStore('StillLate');
  const res = await changePlan(owner, { status: 'suspended', nextDueDate: await dbDay(-8) });
  assert.equal(res.status, 200);
  assert.equal(res.data.liftedSuspension, false);
  const row = await tenantRow(owner);
  assert.equal(row.subscription_status, 'suspended');
  assert.equal(row.suspension_reason, 'non_payment');
});

test('a status the admin picks wins over the new due date', async () => {
  const owner = await suspendedStore('AdminPick');
  const res = await changePlan(owner, { status: 'inactive', nextDueDate: await dbDay(30) });
  assert.equal(res.status, 200);
  assert.equal((await tenantRow(owner)).subscription_status, 'inactive');
});

test('a manual suspension is not lifted by moving the due date', async () => {
  const owner = await registerStore(api, 'ManualHold');
  await setPlan(api, admin, owner.tenantId, 'pro', 'suspended');
  assert.equal((await tenantRow(owner)).suspension_reason, 'manual');
  await changePlan(owner, { status: 'suspended', nextDueDate: await dbDay(30) });
  await runEnforcement();
  const row = await tenantRow(owner);
  assert.equal(row.subscription_status, 'suspended');
  assert.equal(row.suspension_reason, 'manual');
});

test('the hourly run lifts it when the due date is no longer late enough', async () => {
  const owner = await suspendedStore('LiftByRun');
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 2 WHERE id = $1', [owner.tenantId]);
  const run = await runEnforcement();
  assert.ok(run.data.reactivated.some((t) => t.id === owner.tenantId));
  const row = await tenantRow(owner);
  assert.equal(row.subscription_status, 'active');
  assert.equal(row.suspension_reason, null);
  const [event] = await sql(
    `SELECT event_type, reason FROM tenant_status_events
     WHERE tenant_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
    [owner.tenantId]
  );
  assert.equal(event.event_type, 'suspension_ended');
  assert.match(event.reason, /no longer late enough/);
});
