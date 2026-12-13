// Support inbox and password resets without an email service.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, unique, registerStore, adminToken, login } = require('./helpers');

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
