// The admin web can do for a store what its owner can: add staff, add and
// change branches, change the store's details, see and close shifts, see and
// correct expenses, and read utang, sales and stock history. Every change is
// in the audit log and told to the owner; reading private records is logged.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan, login, startSelling } = require('./helpers');

let server, api, admin, owner;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
  owner = await registerStore(api, 'AdminStore');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
});
test.after(() => server.stop());

const base = () => `/api/admin/tenants/${owner.tenantId}`;
const as = (method, path, body) => api(method, `${base()}${path}`, { token: admin, body });

/** The newest audit row for this store with this action (the log is written after the answer). */
async function audited(action) {
  for (let i = 0; i < 20; i++) {
    const rows = await sql(
      'SELECT action, summary FROM admin_audit_log WHERE tenant_id = $1 AND action = $2 ORDER BY id DESC LIMIT 1',
      [owner.tenantId, action]
    );
    if (rows[0]) return rows[0];
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

async function storeNotice() {
  const all = (await api('GET', '/api/notifications', { token: owner.token })).data.notifications;
  return all.find((n) => n.kind === 'admin_store_change');
}

test('an admin adds a staff member, who sets their own password from a link', async () => {
  const email = `added-${unique()}@test.local`;
  const res = await as('POST', '/staff', { fullName: 'Lito Cashier', email, role: 'cashier' });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.user.role, 'cashier');
  assert.ok(res.data.user.branch_id, 'placed in the main branch');
  assert.equal(res.data.user.password_hash, undefined);

  const token = new URL(res.data.setupLink.url).searchParams.get('token');
  assert.equal((await api('POST', '/api/auth/reset-password', { body: { token, newPassword: 'mine1234' } })).status, 200);
  assert.equal((await login(api, email, 'mine1234')).status, 200);

  assert.equal((await as('POST', '/staff', { fullName: 'Again', email, role: 'cashier' })).status, 409);
  assert.equal((await as('POST', '/staff', { fullName: 'Boss', email: `x-${unique()}@test.local`, role: 'owner' })).status, 400);

  const notices = (await api('GET', '/api/notifications', { token: owner.token })).data.notifications;
  assert.match(notices.find((n) => n.kind === 'admin_staff_change').message, /Added Lito Cashier .* as a cashier/);
  assert.match((await audited('store.staff_added')).summary, new RegExp(email));

  // The plan's account limit still holds.
  const small = await registerStore(api, 'FreeAdminStore');
  const refused = await api('POST', `/api/admin/tenants/${small.tenantId}/staff`, {
    token: admin, body: { fullName: 'Nope', email: `n-${unique()}@test.local`, role: 'cashier' },
  });
  assert.equal(refused.status, 402);
});

test('an admin adds, renames and closes a branch, and changes the store details', async () => {
  const name = `North ${unique()}`;
  const added = await as('POST', '/branches', { name, address: 'Rizal St.' });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const branchId = added.data.branch.id;
  assert.equal((await as('POST', '/branches', { name })).status, 409, 'names are unique in a store');

  const renamed = await as('PATCH', `/branches/${branchId}`, { name: `${name} 2`, phone: '0917 000 0000' });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
  assert.equal(renamed.data.branch.name, `${name} 2`);
  assert.equal((await as('PATCH', `/branches/${branchId}`, { isActive: false })).data.branch.is_active, false);

  const main = (await api('GET', base(), { token: admin })).data.branches.find((b) => b.is_main);
  const keepMain = await as('PATCH', `/branches/${main.id}`, { isActive: false });
  assert.equal(keepMain.status, 409);
  assert.match(keepMain.data.error, /main branch/);

  const details = await as('PATCH', '/store', { businessName: `Renamed Store ${unique()}`, phone: '0918 111 2222' });
  assert.equal(details.status, 200, JSON.stringify(details.data));
  assert.equal(details.data.tenant.phone, '0918 111 2222');
  assert.equal((await as('PATCH', '/store', { businessName: '  ' })).status, 400);

  const notice = await storeNotice();
  assert.match(notice.message, new RegExp(`Added a branch: ${name}`));
  assert.match(notice.message, /Renamed the .* branch to/);
  assert.match(notice.message, /Closed the .* branch/);
  assert.match(notice.message, /Changed the store name from/);
  assert.ok(await audited('store.branch_added'));
  assert.ok(await audited('store.details_changed'));
});

test('an admin closes a shift left open, with the same lost-phone rule as the owner', async () => {
  const email = `shift-${unique()}@test.local`;
  await api('POST', '/api/users/invite', {
    token: owner.token, body: { email, fullName: 'Shift Cashier', password: 'secret123', role: 'cashier' },
  });
  const cashier = (await login(api, email, 'secret123')).data.accessToken;
  const seller = await startSelling(api, cashier);

  const list = await as('GET', '/shifts');
  assert.equal(list.status, 200);
  const open = list.data.shifts.find((s) => s.id === seller.shiftId);
  assert.equal(open.status, 'open');
  assert.equal(open.selling, true);

  assert.equal((await as('POST', `/shifts/${seller.shiftId}/close`, {})).status, 400, 'a reason is required');
  const blocked = await as('POST', `/shifts/${seller.shiftId}/close`, { reason: 'Cashier went home' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.code, 'SELLING_PHONE');

  const closed = await as('POST', `/shifts/${seller.shiftId}/close`, { reason: 'Owner says phone was stolen', phoneLost: true });
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  assert.equal(closed.data.shift.status, 'closed');
  assert.match(closed.data.shift.close_reason, /RetailPro team without the selling phone/);
  assert.equal(closed.data.shift.selling_device, undefined);
  assert.match((await storeNotice()).message, /Closed Shift Cashier's shift .* without its selling phone/);
  assert.ok(await audited('store.shift_closed'));
});

test('an admin records, corrects and deletes expenses; the owner sees who did it', async () => {
  const made = await as('POST', '/expenses', { title: 'Electric bill', amount: 1500, category: 'Utilities', expenseDate: '2026-12-01' });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const id = made.data.expense.id;
  assert.equal((await as('POST', '/expenses', { title: 'Bad', amount: 0 })).status, 400);

  const fixed = await as('PATCH', `/expenses/${id}`, { amount: 1450.5 });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.data));
  assert.equal(Number(fixed.data.expense.amount), 1450.5);

  const list = await as('GET', '/expenses?startDate=2026-12-01&endDate=2026-12-01');
  const row = list.data.expenses.find((e) => e.id === id);
  assert.equal(row.recorded_by_name, 'RetailPro team');
  assert.equal(row.by_admin, true);

  // The owner app's own list names the RetailPro team too.
  const ownerList = await api('GET', '/api/expenses?startDate=2026-12-01&endDate=2026-12-01', { token: owner.token });
  assert.equal(ownerList.data.expenses.find((e) => e.id === id).recorded_by_name, 'RetailPro team');

  assert.equal((await as('DELETE', `/expenses/${id}`)).status, 200);
  assert.equal((await as('DELETE', `/expenses/${id}`)).status, 404);

  const notice = await storeNotice();
  assert.match(notice.message, /Recorded an expense .*Electric bill/);
  assert.match(notice.message, /Corrected the expense "Electric bill" .*amount from ₱1,500\.00 to ₱1,450\.50/);
  assert.match(notice.message, /Deleted the expense "Electric bill"/);
  assert.ok(await audited('store.expense_deleted'));
});

test('an admin reads utang, sales and stock history, and each look is logged', async () => {
  const seller = await startSelling(api, owner.token);
  const customerId = crypto.randomUUID();
  const productId = crypto.randomUUID();
  const pushed = await api('POST', '/api/live/push', {
    token: owner.token,
    body: {
      items: [
        { kind: 'customer', id: customerId, name: 'Aling Rosa', creditLimit: 300 },
        { kind: 'creditEntry', id: crypto.randomUUID(), customerId, type: 'credit', ...seller, amount: 90, reference: 'TXN-U-1', occurredAt: new Date().toISOString() },
        { kind: 'product', id: productId, name: `Coffee ${unique()}`, category: 'Drinks', costPrice: 8, sellingPrice: 10, initialStock: 0 },
        { kind: 'movement', id: crypto.randomUUID(), productId, delta: 12, reason: 'restock', reference: 'Delivery 1', occurredAt: new Date(Date.now() - 60000).toISOString() },
        { kind: 'movement', id: crypto.randomUUID(), productId, delta: -2, reason: 'sale', ...seller, reference: 'TXN-M-1', occurredAt: new Date().toISOString() },
      ],
    },
  });
  assert.equal(pushed.status, 200, JSON.stringify(pushed.data));
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const synced = await api('POST', '/api/summaries/cashier', {
    token: owner.token,
    body: {
      summaryDate: today,
      deviceId: 'phone-1',
      sales: { transactionCount: 3, grossRevenue: 300, netRevenue: 300, totalCost: 210, grossProfit: 90 },
      paymentBreakdown: { cash: 300 },
    },
  });
  assert.ok([200, 201].includes(synced.status), JSON.stringify(synced.data));

  const utang = await as('GET', '/utang');
  assert.equal(utang.status, 200);
  const rosa = utang.data.customers.find((c) => c.id === customerId);
  assert.equal(rosa.balance, 90);
  const history = await as('GET', `/utang/${customerId}`);
  assert.equal(history.data.entries.length, 1);
  assert.equal(history.data.entries[0].unpaid, 90);

  const sales = await as('GET', `/sales?startDate=${today}&endDate=${today}`);
  assert.equal(sales.status, 200, JSON.stringify(sales.data));
  assert.ok(sales.data.totals.revenue >= 300);
  assert.ok(sales.data.sales.length >= 1);

  const moves = await as('GET', `/products/${productId}/movements`);
  assert.equal(moves.status, 200, JSON.stringify(moves.data));
  assert.deepEqual(moves.data.movements.map((m) => m.delta), [-2, 12]);
  assert.equal(moves.data.product.name.startsWith('Coffee'), true);

  assert.ok(await audited('store.utang_viewed'));
  assert.ok(await audited('store.utang_customer_viewed'));
  assert.ok(await audited('store.sales_viewed'));
  assert.ok(await audited('store.stock_history_viewed'));

  // Looking again soon after doesn't add another row.
  await as('GET', '/utang');
  const count = await sql(
    "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE tenant_id = $1 AND action = 'store.utang_viewed'",
    [owner.tenantId]
  );
  assert.equal(count[0].n, 1);
});

test('a support admin can read but not change a store; another store\'s records stay out of reach', async () => {
  const email = `support-${unique()}@test.local`;
  await api('POST', '/api/admin/accounts', {
    token: admin, body: { email, fullName: 'Sam Support', role: 'support', password: 'Support2026pass' },
  });
  const sup = (await api('POST', '/api/admin/auth/login', { body: { email, password: 'Support2026pass' } })).data.token;
  assert.equal((await api('GET', `${base()}/shifts`, { token: sup })).status, 200);
  const refused = await api('POST', `${base()}/branches`, { token: sup, body: { name: `S ${unique()}` } });
  assert.equal(refused.status, 403);
  assert.equal(refused.data.code, 'ADMIN_ROLE_REQUIRED');
  assert.equal((await api('GET', `${base()}/utang`)).status, 401);

  const other = await registerStore(api, 'OtherAdminStore');
  const mine = (await as('POST', '/expenses', { title: 'Mine', amount: 5 })).data.expense.id;
  assert.equal((await api('DELETE', `/api/admin/tenants/${other.tenantId}/expenses/${mine}`, { token: admin })).status, 404);
});
