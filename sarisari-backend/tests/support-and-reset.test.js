// Support inbox and password resets without an email service.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, unique, registerStore, adminToken, setPlan, login, sql } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

const openRequests = async () =>
  (await api('GET', '/api/admin/support?status=open', { token: admin })).data.requests;

test('the contact form reaches the admin inbox', async () => {
  const email = `visitor-${unique()}@test.local`;
  const res = await api('POST', '/api/public/support', {
    body: { name: 'Visitor', email, topic: 'billing', subject: 'Enterprise trial?', message: 'We have three branches.' },
  });
  assert.equal(res.status, 201);
  assert.ok((await openRequests()).some((r) => r.email === email && !r.has_account));
});

test('forgot password: the admin sends a one-time reset link', async () => {
  const owner = await registerStore(api, 'Reset');

  // Same reply whether or not the email exists, so it can't be used to probe accounts.
  const unknown = await api('POST', '/api/auth/forgot-password', { body: { email: `nobody-${unique()}@test.local` } });
  const known = await api('POST', '/api/auth/forgot-password', { body: { email: owner.email } });
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.data, known.data);

  // Asking twice still leaves one open request.
  await api('POST', '/api/auth/forgot-password', { body: { email: owner.email } });
  const mine = (await openRequests()).filter((r) => r.email === owner.email && r.topic === 'password_reset');
  assert.equal(mine.length, 1);

  const link = await api('POST', `/api/admin/support/${mine[0].id}/reset-link`, { token: admin });
  assert.equal(link.status, 200);
  assert.match(link.data.url, /^https:\/\/website\.test\/reset-password\?token=[0-9a-f]{64}$/);
  const token = new URL(link.data.url).searchParams.get('token');

  const reset = await api('POST', '/api/auth/reset-password', { body: { token, newPassword: 'newpass456' } });
  assert.equal(reset.status, 200);
  assert.equal((await api('POST', '/api/auth/reset-password', { body: { token, newPassword: 'again789' } })).status, 400, 'link reused');

  assert.equal((await login(api, owner.email, owner.password)).status, 401, 'old password still works');
  assert.equal((await login(api, owner.email, 'newpass456')).status, 200);

  // Resolving needs remarks on what was done.
  const noRemarks = await api('PATCH', `/api/admin/support/${mine[0].id}`, { token: admin, body: { status: 'resolved' } });
  assert.equal(noRemarks.status, 422);
  const resolved = await api('PATCH', `/api/admin/support/${mine[0].id}`, {
    token: admin,
    body: { status: 'resolved', resolutionRemarks: 'Sent a reset link; the owner signed in again.' },
  });
  assert.equal(resolved.data.ticket.status, 'resolved');
});

test('only admins can read the inbox', async () => {
  const owner = await registerStore(api, 'NotAdmin');
  assert.equal((await api('GET', '/api/admin/support', { token: owner.token })).status, 403);
  assert.equal((await api('GET', '/api/admin/support')).status, 401);
});

test('an owner who chooses phone gets called or texted instead of an email', async () => {
  const owner = await registerStore(api, 'PhoneReset');
  await sql('UPDATE tenants SET phone = $2 WHERE id = $1', [owner.tenantId, '0917 123 4567']);
  const ask = (email, extra) =>
    api('POST', '/api/auth/forgot-password', {
      body: { email, method: 'phone', phone: '+63 917 123 4567', storeName: 'My Store', ...extra },
    });

  assert.equal((await ask(owner.email, { phone: 'call me' })).status, 422);
  assert.equal((await ask(owner.email, { phone: '' })).status, 422, 'phone is needed when they choose phone');
  assert.equal((await ask(owner.email, { method: 'pigeon' })).status, 422);
  const unknown = await ask(`nobody-${unique()}@test.local`);
  const known = await ask(owner.email);
  assert.equal(known.status, 200);
  assert.equal(known.data.delivery, 'phone');
  assert.deepEqual(unknown.data, known.data);

  // A second request updates the same ticket with the newest number.
  await ask(owner.email, { phone: '0918 765 4321' });
  const mine = (await openRequests()).filter((r) => r.email === owner.email && r.topic === 'password_reset');
  assert.equal(mine.length, 1);

  const detail = (await api('GET', `/api/admin/support/${mine[0].id}`, { token: admin })).data;
  assert.equal(detail.ticket.contact_phone, '0918 765 4321');
  assert.equal(detail.ticket.store_phone, '0917 123 4567');
  assert.equal(detail.ticket.account_role, 'owner');
  assert.match(detail.ticket.message, /Phone to call or text: 0918 765 4321/);
  assert.match(detail.ticket.message, /different number/);
  assert.match(detail.ticket.message, /chose to be called or texted/);

  const link = await api('POST', `/api/admin/support/${mine[0].id}/reset-link`, { token: admin });
  const token = new URL(link.data.url).searchParams.get('token');
  assert.equal((await api('POST', '/api/auth/reset-password', { body: { token, newPassword: 'phone456' } })).status, 200);
  assert.equal((await login(api, owner.email, 'phone456')).status, 200);
});

test('the default is email: a phone number alone never asks for a call', async () => {
  // Owner apps from before this change always sent a phone number with no
  // method. Email isn't set up on this test server, so the request goes to
  // the Support inbox, but not as a phone callback.
  const owner = await registerStore(api, 'OldApp');
  const r = await api('POST', '/api/auth/forgot-password', {
    body: { email: owner.email, phone: '0917 555 0000', storeName: 'Old App Store' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.delivery, 'support', 'email is off here');
  const plain = await api('POST', '/api/auth/forgot-password', { body: { email: owner.email, method: 'email' } });
  assert.deepEqual(plain.data, r.data);

  const mine = (await openRequests()).filter((x) => x.email === owner.email && x.topic === 'password_reset');
  assert.equal(mine.length, 1);
  const detail = (await api('GET', `/api/admin/support/${mine[0].id}`, { token: admin })).data;
  assert.equal(detail.ticket.contact_phone, null);
  assert.doesNotMatch(detail.ticket.message, /phone/i);
  assert.match(detail.ticket.message, /Email is not set up/);

  const health = await api('GET', '/api/admin/system/health', { token: admin });
  assert.equal(health.status, 200);
  const emailRow = health.data.components.find((c) => c.key === 'email');
  assert.match(emailRow.detail, /BREVO_API_KEY/);
});

test('the owner resets a cashier password from the owner app', async () => {
  const admin2 = await adminToken(api);
  const owner = await registerStore(api, 'StaffReset');
  await setPlan(api, admin2, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  const invite = async (role) => {
    const email = `${role}-${unique()}@test.local`;
    const res = await api('POST', '/api/users/invite', {
      token: owner.token,
      body: { email, fullName: `Test ${role}`, password: 'secret123', role },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return { id: res.data.user.id, email };
  };
  const cashier = await invite('cashier');
  const manager = await invite('manager');
  const reset = (token, id, password) => api('POST', `/api/users/${id}/password`, { token, body: { password } });

  const managerToken = (await login(api, manager.email, 'secret123')).data.accessToken;
  assert.equal((await reset(managerToken, cashier.id, 'newpass1')).status, 403, 'only the owner');
  assert.equal((await reset(owner.token, cashier.id, '123')).status, 422);
  assert.equal((await reset(owner.token, owner.userId, 'newpass1')).status, 400);

  const other = await registerStore(api, 'OtherStore');
  assert.equal((await reset(other.token, cashier.id, 'newpass1')).status, 404, "another store's cashier");

  const done = await reset(owner.token, cashier.id, 'newpass1');
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal((await login(api, cashier.email, 'secret123')).status, 401);
  assert.equal((await login(api, cashier.email, 'newpass1')).status, 200);
});
