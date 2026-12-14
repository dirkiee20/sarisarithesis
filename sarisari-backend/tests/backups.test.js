// Backup & Recovery: backups read from Railway (a stand-in here), restore
// tests recorded by admins, and recovery requests that need a verified
// recovery point, an impact assessment and a second super admin.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client, sql, unique, registerStore, adminToken } = require('./helpers');

let server, api, admin, railway, railwayCalls;
const backupAt = new Date(Date.now() - 2 * 3600000).toISOString();

test.before(async () => {
  railwayCalls = [];
  railway = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      railwayCalls.push({ auth: req.headers.authorization, body: JSON.parse(body) });
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          data: {
            volumeInstanceBackupList: [
              { id: 'bk-older', name: 'Daily backup', createdAt: new Date(Date.now() - 26 * 3600000).toISOString(), expiresAt: null, externalId: 'x' },
              { id: 'bk-1', name: 'Daily backup', createdAt: backupAt, expiresAt: null, externalId: 'y' },
            ],
            volumeInstanceBackupScheduleList: [
              { id: 's1', kind: 'DAILY', cron: '0 2 * * *', name: 'Daily', retentionSeconds: 6 * 86400, createdAt: backupAt },
            ],
          },
        })
      );
    });
  });
  await new Promise((r) => railway.listen(0, '127.0.0.1', r));
  server = await startServer({
    RAILWAY_API_URL: `http://127.0.0.1:${railway.address().port}/graphql`,
    RAILWAY_API_TOKEN: 'test-railway-token',
    RAILWAY_BACKUP_VOLUME_INSTANCE_ID: 'volume-instance-test',
  });
  api = client(server.base);
  admin = await adminToken(api);
  // The test database outlives a run: start without earlier restore tests
  // and recovery requests so the checks below see a fresh platform.
  await sql('DELETE FROM recovery_requests');
  await sql('DELETE FROM backup_verifications');
});
test.after(async () => {
  await server.stop();
  railway.close();
});

test('backups come from Railway, newest first, with the schedule', async () => {
  const res = await api('GET', '/api/admin/backups', { token: admin });
  assert.equal(res.status, 200);
  assert.equal(res.data.railway.connected, true);
  assert.equal(res.data.latestBackup.id, 'bk-1');
  assert.equal(res.data.railway.schedules[0].retentionDays, 6);
  assert.equal(railwayCalls[0].auth, 'Bearer test-railway-token');
  assert.equal(railwayCalls[0].body.variables.volumeInstanceId, 'volume-instance-test');
  // No restore test yet: the page says so.
  assert.ok(res.data.alerts.some((a) => /restore test/i.test(a.message)));

  const health = await api('GET', '/api/admin/system/health', { token: admin });
  assert.equal(health.data.components.find((c) => c.key === 'backup').status, 'ok');
});

test('a restore test is recorded with what was checked', async () => {
  const missing = await api('POST', '/api/admin/backups/verifications', { token: admin, body: { backupRef: 'bk-1', result: 'passed' } });
  assert.equal(missing.status, 422);
  const ok = await api('POST', '/api/admin/backups/verifications', {
    token: admin,
    body: {
      backupRef: 'bk-1',
      backupTakenAt: backupAt,
      result: 'passed',
      method: 'Restored into a scratch database',
      notes: 'Row counts for tenants, users and sales matched production.',
    },
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  const res = await api('GET', '/api/admin/backups', { token: admin });
  assert.ok(res.data.lastVerifiedAt);
  assert.ok(!res.data.alerts.some((a) => /restore test has passed/i.test(a.message)));
});

test('a recovery needs a verified point, shows its impact, and a second super admin', async () => {
  const store = await registerStore(api, 'Recovery');
  const unverified = await api('POST', '/api/admin/recovery-requests', {
    token: admin,
    body: { scope: 'store', tenantId: store.tenantId, backupRef: 'made-up-backup', reason: 'Owner deleted products by mistake this morning.' },
  });
  assert.equal(unverified.status, 422);
  assert.match(unverified.data.error, /could not be verified/);

  const created = await api('POST', '/api/admin/recovery-requests', {
    token: admin,
    body: { scope: 'store', tenantId: store.tenantId, backupRef: 'bk-1', reason: 'Owner deleted products by mistake this morning.' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const request = created.data.request;
  assert.equal(request.status, 'pending');
  assert.equal(request.point_verified, true);
  assert.equal(request.impact.scope, 'store');
  // The store was made after the backup, so restoring would lose it.
  assert.ok(request.impact.tables.some((t) => t.table === 'tenants' || t.table === 'users'));

  // The one who asked can't approve their own request.
  const self = await api('POST', `/api/admin/recovery-requests/${request.id}/approve`, { token: admin, body: { note: 'Looks fine to me' } });
  assert.equal(self.status, 403);

  const email = `second-${unique()}@test.local`;
  await api('POST', '/api/admin/accounts', {
    token: admin,
    body: { email, fullName: 'Second Admin', role: 'super_admin', password: 'SecondAdmin2026' },
  });
  const second = (await api('POST', '/api/admin/auth/login', { body: { email, password: 'SecondAdmin2026' } })).data.token;
  const early = await api('POST', `/api/admin/recovery-requests/${request.id}/complete`, { token: second, body: { note: 'Restored in Railway already' } });
  assert.equal(early.status, 409);
  const approved = await api('POST', `/api/admin/recovery-requests/${request.id}/approve`, {
    token: second,
    body: { note: 'Checked the impact with the owner on a call.' },
  });
  assert.equal(approved.data.request.status, 'approved');
  const done = await api('POST', `/api/admin/recovery-requests/${request.id}/complete`, {
    token: admin,
    body: { note: 'Restored bk-1 into a copy and moved the store\'s products back.' },
  });
  assert.equal(done.data.request.status, 'completed');

  const log = await api('GET', '/api/admin/audit?action=recovery', { token: admin });
  const actions = log.data.entries.map((e) => e.action);
  assert.ok(actions.includes('recovery.requested'));
  assert.ok(actions.includes('recovery.request_approve'));
  assert.ok(actions.includes('recovery.request_complete'));
  assert.ok(actions.includes('recovery.request_approve.refused'));
});
