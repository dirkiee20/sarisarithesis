// The admin System health page (system monitoring): measured components,
// background jobs, and each store's sync state kept apart from platform
// problems.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

test('system health reports the API, database, sync and subscription jobs', async () => {
  const run = await api('POST', '/api/admin/enforcement/run', { token: admin });
  assert.equal(run.status, 200);
  const health = await api('GET', '/api/admin/system/health', { token: admin });
  assert.equal(health.status, 200, JSON.stringify(health.data));
  const keys = health.data.components.map((c) => c.key);
  for (const k of ['api', 'database', 'sync', 'enforcement']) assert.ok(keys.includes(k), k);
  assert.equal(health.data.components.find((c) => c.key === 'database').status, 'ok');
  assert.equal(health.data.components.find((c) => c.key === 'enforcement').status, 'ok');
  assert.ok(health.data.uptime);

  const jobs = await api('GET', '/api/admin/system/jobs', { token: admin });
  assert.ok(jobs.data.runs.some((j) => j.job === 'subscription_enforcement' && j.trigger === 'manual' && j.ok));
});

test('sync state tells a syncing store from a suspended one', async () => {
  const owner = await registerStore(api, 'Syncing');
  const push = await api('POST', '/api/live/push', {
    token: owner.token,
    body: { items: [{ kind: 'product', id: crypto.randomUUID(), name: `Soap ${unique()}`, category: 'Home', costPrice: 10, sellingPrice: 12, initialStock: 5 }] },
  });
  assert.equal(push.status, 200);
  const blocked = await registerStore(api, 'Blocked');
  await setPlan(api, admin, blocked.tenantId, 'free', 'suspended');
  await api('POST', '/api/live/push', { token: blocked.token, body: { items: [] } });
  await new Promise((r) => setTimeout(r, 300));

  const sync = await api('GET', '/api/admin/system/sync', { token: admin });
  assert.equal(sync.status, 200);
  assert.equal(sync.data.stores.find((s) => s.tenant_id === owner.tenantId).state, 'ok');
  assert.equal(sync.data.stores.find((s) => s.tenant_id === blocked.tenantId).state, 'restricted');
  assert.equal(sync.data.platformOutage.outage, false);
  const rows = await sql('SELECT ok FROM sync_events WHERE tenant_id = $1', [owner.tenantId]);
  assert.ok(rows.some((r) => r.ok));
});

test('errors, interruptions and samples answer, and a server start is logged', async () => {
  for (const path of ['errors', 'interruptions', 'samples']) {
    assert.equal((await api('GET', `/api/admin/system/${path}`, { token: admin })).status, 200, path);
  }
  const events = await api('GET', '/api/admin/system/interruptions', { token: admin });
  assert.ok(events.data.events.some((e) => e.kind === 'server_start'));
  assert.equal((await api('GET', '/api/admin/system/health')).status, 401);
});
