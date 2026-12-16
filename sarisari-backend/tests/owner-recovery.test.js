const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, sql, unique, registerStore, adminToken, login, ADMIN } = require('./helpers');

test('manual recovery corrects both emails, revokes old credentials and keeps passwords out of history', async t => {
  const server = await startServer();
  t.after(() => server.stop());
  const api = client(server.base);
  const token = await adminToken(api);
  const owner = await registerStore(api, 'Recovery');
  const other = await registerStore(api, 'Other');
  const old = (await login(api, owner.email, owner.password)).data;
  const base = '/api/admin/subscribers/' + owner.tenantId;
  const input = {
    ownerId: owner.userId, email: unique() + '@test.local', adminPassword: ADMIN.password,
    newPassword: 'NewOwnerPass2026', verificationNote: 'Matched business permit and payment reference.',
  };
  const post = changes => api('POST', base + '/owner-password', { token, body: { ...input, ...changes } });
  const link = await api('POST', base + '/recovery-link', { token, body: { verificationNote: input.verificationNote } });
  assert.equal(link.status, 200);
  for (const change of [{ email: 'bad' }, { verificationNote: '' }, { newPassword: 'short' }, { adminPassword: 'wrong' }]) {
    assert.equal((await post(change)).status, 422);
  }
  assert.equal((await post({ ownerId: other.userId })).status, 409);
  assert.equal((await post({ email: other.email })).status, 409);
  const me = access => api('GET', '/api/auth/me', { token: access });
  assert.equal((await me(old.accessToken)).status, 200);
  const result = await post({});
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.deepEqual(result.data, { email: input.email, emailChanged: true });
  assert.equal((await me(old.accessToken)).status, 401);
  assert.equal((await me(other.token)).status, 200);
  assert.equal((await api('POST','/api/auth/refresh',{body:{refreshToken:old.refreshToken}})).status,401);
  assert.equal((await login(api, owner.email, owner.password)).status, 401);
  assert.equal((await login(api, input.email, owner.password)).status, 401);
  const fresh = await login(api, input.email, input.newPassword);
  assert.equal(fresh.status, 200);
  assert.equal((await me(fresh.data.accessToken)).status, 200);
  assert.equal((await api('POST','/api/auth/refresh',{body:{refreshToken:fresh.data.refreshToken}})).status,200);
  assert.equal((await sql('SELECT owner_email FROM tenants WHERE id=$1',[owner.tenantId]))[0].owner_email, input.email);
  assert.equal((await sql('SELECT id FROM password_reset_tokens WHERE user_id=$1 AND used_at IS NULL',[owner.userId])).length,0);
  const audit = await sql('SELECT action,details,summary FROM admin_audit_log WHERE tenant_id=$1',[owner.tenantId]);
  assert.ok(audit.some(r => r.action === 'subscriber.owner_password_reset'));
  for (const value of [input.newPassword, ADMIN.password]) assert.ok(!JSON.stringify(audit).includes(value));
  assert.equal((await post({newPassword:'AnotherOwnerPass2026'})).data.emailChanged,false);
});
