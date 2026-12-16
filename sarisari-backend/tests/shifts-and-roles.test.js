// What a cashier and a manager may do in the cashier app, and how their
// shifts share a branch: one cashier and one manager can be on shift at the
// same time; a manager sees and can end a cashier's shift.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let server, api, owner, manager, cashier, cashier2, productId;

async function staff(role, name) {
  const email = `${role}-${unique()}@test.local`;
  const res = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: name, password: 'secret123', role },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return (await login(api, email, 'secret123')).data.accessToken;
}

const push = (token, items) => api('POST', '/api/live/push', { token, body: { items } });

test.before(async () => {
  server = await startServer();
  api = client(server.base);
  const admin = await adminToken(api);
  owner = await registerStore(api, 'ShiftRoles');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  manager = await staff('manager', 'Mara Manager');
  cashier = await staff('cashier', 'Carlo Cashier');
  cashier2 = await staff('cashier', 'Cora Cashier');

  productId = crypto.randomUUID();
  const created = await push(manager, [{ kind: 'product', id: productId, name: `Coffee ${unique()}`,
    category: 'Drinks', costPrice: 8, sellingPrice: 10, initialStock: 20 }]);
  assert.equal(created.data.results[0].ok, true, JSON.stringify(created.data));
});
test.after(() => server.stop());

const movement = (delta, reason) => ({
  kind: 'movement', id: crypto.randomUUID(), productId, delta, reason,
  occurredAt: new Date(Date.now() - 1000).toISOString(),
});

test('a cashier cannot add or change products, but their sales are kept', async () => {
  const added = await push(cashier, [{ kind: 'product', id: crypto.randomUUID(), name: `Bread ${unique()}`,
    category: 'Bakery', costPrice: 5, sellingPrice: 7, initialStock: 3 }]);
  assert.equal(added.data.results[0].ok, false);
  assert.match(added.data.results[0].error, /maintenance access required/);
  assert.equal(added.data.results[0].retry, false);

  const restock = await push(cashier, [movement(5, 'restock')]);
  assert.equal(restock.data.results[0].ok, false);
  assert.match(restock.data.results[0].error, /maintenance access required/);

  const seller = await require('./helpers').startSelling(api, cashier);
  const sale = await push(cashier, [{ ...movement(-1, 'sale'), ...seller }]);
  await api('POST', '/api/live/shifts/' + seller.shiftId + '/end', { token: cashier, body: { ...seller, countedCash: 0 } });
  assert.equal(sale.data.results[0].ok, true, JSON.stringify(sale.data));

  const restockByManager = await push(manager, [movement(5, 'restock')]);
  assert.equal(restockByManager.data.results[0].ok, true);
});

test('a cashier cannot list or record expenses', async () => {
  assert.equal((await api('GET', '/api/expenses', { token: cashier })).status, 403);
  assert.equal((await api('GET', '/api/expenses/summary/period', { token: cashier })).status, 403);
  assert.equal((await api('GET', '/api/expenses', { token: manager })).status, 200);
  const paid = await api('POST', '/api/expenses', { token: cashier, body: { title: 'Ice', amount: 20 } });
  assert.equal(paid.status, 403);
  const byManager = await api('POST', '/api/expenses', { token: manager, body: { title: 'Ice', amount: 20 } });
  assert.equal(byManager.status, 201);
});

test('manager sales require a connected cashier only while a cashier shift is open', async () => {
  const deviceId = crypto.randomUUID();
  const start = async (token, device) => {
    const res = await api('POST', '/api/live/shifts/start', { token, body: { deviceId: device } });
    assert.equal(res.status, 201);
    return { shiftId: res.data.shift.id, deviceId: device };
  };
  const claim = (token, grant, extra = {}) => api('POST', `/api/live/shifts/${grant.shiftId}/selling`,
    { token, body: { ...grant, ...extra } });
  const end = (token, grant) => api('POST', `/api/live/shifts/${grant.shiftId}/end`,
    { token, body: { ...grant, countedCash: 0 } });
  const m = { ...await start(manager, deviceId), onlineCheckout: true };
  const approve = (...items) => claim(manager, m, { saleIds: items.map(item => item.id) });
  const upload = async (token, grant, item) => (await push(token, [{ ...item, ...grant }])).data.results[0];
  const stock = async () => (await sql('SELECT stock FROM branch_stock WHERE product_id = $1', [productId]))[0].stock;
  const adaptive = { adaptiveCheckout: true };
  assert.equal((await claim(manager, m, adaptive)).data.managerOffline, true);
  const offlineSale = movement(-1, 'sale');
  const c = await start(cashier, crypto.randomUUID());
  assert.equal((await claim(cashier, c, adaptive)).data.waitingForManager, true);
  assert.equal((await upload(manager, m, offlineSale)).ok, true);
  assert.equal((await claim(manager, m, adaptive)).data.managerOffline, false);
  assert.equal((await upload(manager, m, movement(-1, 'sale'))).ok, false);
  assert.equal((await approve(movement(-1, 'sale'))).status, 409, 'cashier has not connected to checkout');
  assert.equal((await claim(cashier, c)).status, 200, 'cashier can join the manager');
  assert.equal((await claim(manager, m, { deviceId: crypto.randomUUID() })).status, 409);
  const before = await stock();
  const first = movement(-1, 'sale');
  assert.equal((await approve(first)).data.approved, true);
  const sales = await Promise.all([upload(manager, m, first), upload(cashier, c, movement(-2, 'sale'))]);
  assert.ok(sales.every(s => s.ok), JSON.stringify(sales));
  assert.equal(await stock(), before - 3);
  assert.equal((await upload(manager, m, first)).duplicate, true);

  const queued = movement(-1, 'sale');
  assert.equal((await approve(queued)).status, 200);
  await sql("UPDATE shifts SET checkout_seen_at = NOW() - INTERVAL '30 seconds' WHERE id = $1", [c.shiftId]);
  const heartbeat = async (device) => {
    const response = await fetch(server.base + '/api/live/changes?since=0', {
      headers: { Authorization: 'Bearer ' + cashier, 'X-Checkout-Device': device },
    });
    return (await response.json()).shift.checkout_online;
  };
  assert.equal(await heartbeat(crypto.randomUUID()), false, 'another phone cannot mark the cashier online');
  assert.equal((await claim(manager, m)).status, 409);
  const blocked = movement(-1, 'sale');
  assert.equal((await approve(blocked)).status, 409);
  assert.equal((await upload(manager, m, blocked)).ok, false);
  assert.equal((await upload(manager, m, queued)).ok, true, 'already approved sales still sync');
  assert.equal(await stock(), before - 4);
  assert.equal(await heartbeat(c.deviceId), true);
  assert.equal((await approve(blocked)).status, 200);
  assert.equal((await upload(manager, m, blocked)).ok, true);
  assert.equal((await end(cashier, c)).status, 200);
  const solo = movement(-1, 'sale');
  assert.equal((await approve(solo)).status, 200);
  assert.equal((await upload(manager, m, solo)).ok, true);
  assert.equal(await stock(), before - 6);
  assert.equal((await claim(manager, m, adaptive)).data.managerOffline, true);
  assert.equal((await upload(manager, m, movement(-1, 'sale'))).ok, true);
  assert.equal((await end(manager, m)).status, 200);
});

let cashierShift, managerShift;

test('a cashier and a manager can be on shift together, but not two cashiers', async () => {
  const a = await api('POST', '/api/live/shifts/start', { token: cashier, body: { deviceId: crypto.randomUUID(), openingCash: 500 } });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  cashierShift = a.data.shift;
  assert.equal(cashierShift.shift_kind, 'cashier');

  const m = await api('POST', '/api/live/shifts/start', { token: manager, body: { deviceId: crypto.randomUUID(), openingCash: 200 } });
  assert.equal(m.status, 201, JSON.stringify(m.data));
  managerShift = m.data.shift;
  assert.equal(managerShift.shift_kind, 'manager');

  const b = await api('POST', '/api/live/shifts/start', { token: cashier2, body: { deviceId: crypto.randomUUID(), openingCash: 100 } });
  assert.equal(b.status, 409);
  assert.equal(b.data.shift.id, cashierShift.id);

  // The owner selling counts as a manager.
  const o = await api('POST', '/api/live/shifts/start', { token: owner.token, body: { deviceId: crypto.randomUUID(), openingCash: 0 } });
  assert.equal(o.status, 409);
  assert.equal(o.data.shift.id, managerShift.id);

  const current = await api('GET', '/api/live/shifts/current', { token: cashier });
  assert.equal(current.data.shift.id, cashierShift.id);
  assert.equal(current.data.openShifts.length, 2);
});

test('only the person on shift reports its sales so far', async () => {
  const totals = { transactionCount: 3, salesTotal: 300, cashSales: 250, gcashSales: 50, cashExpenses: 20 };
  const bad = await api('POST', `/api/live/shifts/${cashierShift.id}/progress`, { token: manager, body: { totals } });
  assert.equal(bad.status, 403);
  const ok = await api('POST', `/api/live/shifts/${cashierShift.id}/progress`, { token: cashier, body: { totals } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.expectedCash, 730);
});

test('a manager cannot end another manager\'s shift, a cashier cannot end anyone\'s', async () => {
  const otherManager = await staff('manager', 'Max Manager');
  const res = await api('POST', `/api/live/shifts/${managerShift.id}/end`, { token: otherManager, body: { countedCash: 200 } });
  assert.equal(res.status, 403);
  const byCashier = await api('POST', `/api/live/shifts/${managerShift.id}/end`, { token: cashier2, body: { countedCash: 200 } });
  assert.equal(byCashier.status, 403);
});

test('a manager ends a cashier\'s shift with the totals the cashier\'s phone reported', async () => {
  const res = await api('POST', `/api/live/shifts/${cashierShift.id}/end`, {
    token: manager,
    body: { countedCash: 700, notes: 'Carlo went home sick', totals: { salesTotal: 999999 } },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const s = res.data.shift;
  assert.equal(s.sales_total, 300, 'stored totals, not ones sent by the manager');
  assert.equal(s.expected_cash, 730);
  assert.equal(s.cash_difference, -30);
  assert.match(s.notes, /^Ended by Mara Manager\. Carlo went home sick$/);

  const history = await api('GET', '/api/live/shifts', { token: manager });
  assert.equal(history.status, 200);
  const rows = history.data.shifts || history.data;
  const kinds = rows.filter((r) => [cashierShift.id, managerShift.id].includes(r.id)).map((r) => r.shift_kind).sort();
  assert.deepEqual(kinds, ['cashier', 'manager']);

  // The drawer is free again for another cashier.
  const next = await api('POST', '/api/live/shifts/start', { token: cashier2, body: { deviceId: crypto.randomUUID(), openingCash: 100 } });
  assert.equal(next.status, 201);
});

test('web analytics limits cashiers to their sales today and gives managers branch totals', async () => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  for (const [token, summaryDate, revenue] of [
    [cashier, yesterday, 10], [cashier2, today, 30], [cashier, today, 20],
  ]) {
    const result = await api('POST', '/api/summaries/cashier', { token, body: {
      summaryDate, sales: { transactionCount: 1, netRevenue: revenue, grossRevenue: revenue, grossProfit: 5 },
      paymentBreakdown: { cash: revenue },
      productSummaries: [{ productName: 'Coffee', unitsSold: revenue / 10, salesRevenue: revenue }],
    } });
    assert.ok([200, 201].includes(result.status), JSON.stringify(result.data));
  }
  const mine = await api('GET', `/api/summaries/my-sales-today?startDate=${yesterday}`, { token: cashier });
  assert.equal(mine.status, 200, JSON.stringify(mine.data));
  assert.deepEqual(mine.data.totals, { transactions: 1, revenue: 20 });
  assert.deepEqual(mine.data.daily, [{ date: today, transactions: 1, revenue: 20 }]);
  assert.deepEqual(mine.data.topProducts, [{ product_name: 'Coffee', units_sold: 2 }]);
  assert.equal(mine.data.payments.find(p => p.method === 'cash').amount, 20);
  const url = `/api/summaries/report?view=pos&startDate=${yesterday}&endDate=${today}`;
  assert.equal((await api('GET', url, { token: cashier })).status, 403);
  for (const token of [manager, owner.token]) {
    const report = await api('GET', url, { token });
    assert.equal(report.status, 200, JSON.stringify(report.data));
    assert.equal(report.data.totals.revenue, 60);
    assert.equal(report.data.totals.grossProfit, 15);
  }
});
