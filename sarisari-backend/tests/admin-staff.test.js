// The admin web manages a store's staff the way the owner does, and the
// owner hears about every change.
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

test('an admin deactivates, changes and resets a store\'s staff; the owner gets a notice', async () => {
  const owner = await registerStore(api, 'AdminStaff');
  await setPlan(api, admin, owner.tenantId, 'enterprise');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  const email = `cashier-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Ana Cashier', password: 'secret123', role: 'cashier' },
  });
  assert.equal(invited.status, 201, JSON.stringify(invited.data));
  const staffId = invited.data.user.id;
  const branch = await api('POST', '/api/branches', { token: owner.token, body: { name: `Second ${unique()}` } });
  assert.equal(branch.status, 201, JSON.stringify(branch.data));
  const branchId = (branch.data.branch || branch.data).id;

  const path = `/api/admin/tenants/${owner.tenantId}/staff/${staffId}`;
  const store = (await api('GET', `/api/admin/tenants/${owner.tenantId}`, { token: admin })).data;
  assert.ok(store.users.find((u) => u.id === staffId).branch_id, 'store page lists each staff branch');

  // The owner's own account is not changed here.
  const ownerPath = `/api/admin/tenants/${owner.tenantId}/staff/${owner.userId}`;
  assert.equal((await api('PATCH', ownerPath, { token: admin, body: { isActive: false } })).status, 403);
  assert.equal((await api('PATCH', path, { token: admin, body: { role: 'owner' } })).status, 400);

  const off = await api('PATCH', path, { token: admin, body: { isActive: false } });
  assert.equal(off.status, 200, JSON.stringify(off.data));
  assert.equal(off.data.user.is_active, false);
  assert.equal((await login(api, email, 'secret123')).status, 403);

  const on = await api('PATCH', path, { token: admin, body: { isActive: true, role: 'manager', branchId } });
  assert.equal(on.data.user.is_active, true);
  assert.equal(on.data.user.role, 'manager');
  assert.equal(on.data.user.branch_id, branchId);

  const link = await api('POST', `${path}/reset-link`, { token: admin });
  assert.equal(link.status, 200, JSON.stringify(link.data));
  const token = new URL(link.data.url).searchParams.get('token');
  assert.equal((await api('POST', '/api/auth/reset-password', { body: { token, newPassword: 'fresh789' } })).status, 200);
  assert.equal((await login(api, email, 'fresh789')).status, 200);

  // One notice, with a line for each change.
  const notices = (await api('GET', '/api/notifications', { token: owner.token })).data.notifications
    .filter((n) => n.kind === 'admin_staff_change');
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /Ana Cashier can no longer sign in/);
  assert.match(notices[0].message, /Ana Cashier can sign in again/);
  assert.match(notices[0].message, /now a manager/);
  assert.match(notices[0].message, /now works at Second/);
  assert.match(notices[0].message, /password reset link/);

  // Another store's admin path can't reach this account.
  const other = await registerStore(api, 'OtherAdminStaff');
  assert.equal((await api('PATCH', `/api/admin/tenants/${other.tenantId}/staff/${staffId}`, { token: admin, body: { isActive: false } })).status, 404);
  assert.equal((await api('PATCH', path, { body: { isActive: false } })).status, 401);
});

test('a support admin can read staff but not change them', async () => {
  const email = `support-${unique()}@test.local`;
  await api('POST', '/api/admin/accounts', {
    token: admin,
    body: { email, fullName: 'Sam Support', role: 'support', password: 'Support2026pass' },
  });
  const sup = (await api('POST', '/api/admin/auth/login', { body: { email, password: 'Support2026pass' } })).data.token;
  const owner = await registerStore(api, 'SupportStaff');
  const res = await api('PATCH', `/api/admin/tenants/${owner.tenantId}/staff/${owner.userId}`, { token: sup, body: { isActive: false } });
  assert.equal(res.status, 403);
  assert.equal(res.data.code, 'ADMIN_ROLE_REQUIRED');
});
