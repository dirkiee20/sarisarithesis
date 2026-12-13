// The store assistant's lookups, run through POST /api/assistant/ask with a
// scripted model (NODE_ENV=test only), so these tests check the real tools,
// role limits and branch scope without calling an AI service.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

const LIMIT = 12;
let seller;
let server, api, owner, cashier, freeOwner, customerId, sardines;

const push = async (token, items) => {
  const res = await api('POST', '/api/live/push', { token, body: { items } });
  assert.equal(res.status, 200);
  for (const r of res.data.results) assert.equal(r.ok, true, JSON.stringify(r));
};
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
const ask = (token, calls, extra = {}) =>
  api('POST', '/api/assistant/ask', { token, body: { question: JSON.stringify({ calls, answer: 'ok' }), ...extra } });

test.before(async () => {
  server = await startServer({ ASSISTANT_PROVIDER: 'scripted', ASSISTANT_DAILY_LIMIT: String(LIMIT) });
  api = client(server.base);
  const admin = await adminToken(api);
  owner = await registerStore(api, 'Assistant');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  freeOwner = await registerStore(api, 'Assistant Free');

  const email = `cashier-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Cashier Ben', password: 'secret123', role: 'cashier' },
  });
  assert.equal(invited.status, 201);
  cashier = (await login(api, email, 'secret123')).data.accessToken;

  sardines = crypto.randomUUID();
  const noodles = crypto.randomUUID();
  seller = await require('./helpers').startSelling(api, cashier);
  customerId = crypto.randomUUID();
  await push(owner.token, [
    { kind: 'product', id: sardines, name: 'Ligo Sardines 155g', category: 'Canned', costPrice: 20, sellingPrice: 25, initialStock: 0 },
    { kind: 'product', id: noodles, name: 'Lucky Me Pancit Canton', category: 'Noodles', costPrice: 12, sellingPrice: 16, initialStock: 100 },
  ]);
  // Sardines sell 2 a day and are now sold out.
  const sales = [];
  for (let d = 1; d <= 7; d++) {
    sales.push({ kind: 'movement', id: crypto.randomUUID(), productId: sardines, delta: -2, reason: 'sale', ...seller, reference: `TXN-S-${d}`, occurredAt: ago(d) });
  }
  // Restocking is for the owner or a manager; the cashier sells.
  await push(owner.token, [
    { kind: 'movement', id: crypto.randomUUID(), productId: sardines, delta: 14, reason: 'restock', occurredAt: ago(8) },
  ]);
  await push(cashier, [
    ...sales,
    { kind: 'customer', id: customerId, name: 'Aling Nena Cruz', creditLimit: 100 },
    { kind: 'movement', id: crypto.randomUUID(), productId: noodles, delta: -5, reason: 'sale', ...seller, reference: 'TXN-N-1', occurredAt: ago(3) },
    {
      kind: 'creditEntry', id: crypto.randomUUID(), customerId, type: 'credit', ...seller, amount: 80, reference: 'TXN-N-1',
      items: [{ productId: noodles, name: 'Lucky Me Pancit Canton', quantity: 5, unitPrice: 16, subtotal: 80 }], occurredAt: ago(3),
    },
    {
      kind: 'creditEntry', id: crypto.randomUUID(), customerId, type: 'credit', ...seller, amount: 50, reference: 'TXN-S-1',
      items: [{ productId: sardines, name: 'Ligo Sardines 155g', quantity: 2, unitPrice: 25, subtotal: 50 }], occurredAt: ago(1),
    },
    { kind: 'creditEntry', id: crypto.randomUUID(), customerId, type: 'payment', amount: 30, paymentMethod: 'cash', occurredAt: ago(0.5) },
  ]);
});
test.after(() => server.stop());

test('stores without the AI plan get an upgrade message', async () => {
  const res = await ask(freeOwner.token, []);
  assert.equal(res.status, 402);
  assert.equal(res.data.upgradeRequired, true);
});

test('"magkano utang ni Nena at ano ang kinuha niya" finds the customer and lists unpaid products', async () => {
  const found = await ask(cashier, [{ tool: 'find_customers', input: { name: 'nena' } }]);
  assert.equal(found.status, 200, JSON.stringify(found.data));
  const match = found.data.outputs[0].matches[0];
  assert.equal(match.customer_id, customerId);
  assert.equal(match.balance, 100);

  const res = await ask(cashier, [{ tool: 'get_customer_utang', input: { customer_id: customerId } }]);
  assert.equal(res.status, 200);
  const utang = res.data.outputs[0];
  assert.equal(utang.balance, 100);
  assert.equal(utang.credit_limit, 100);
  // The 30 payment went to the older noodles utang first.
  assert.deepEqual(utang.unpaid_utang.map((u) => [u.reference, u.still_owed, u.items.map((i) => `${i.quantity} ${i.product}`)]), [
    ['TXN-N-1', 50, ['5 Lucky Me Pancit Canton']],
    ['TXN-S-1', 50, ['2 Ligo Sardines 155g']],
  ]);
  assert.equal(res.data.cards[0].type, 'customer_utang');
  assert.equal(res.data.cards[0].balance, 100);
});

test('a spelling mistake still finds the customer', async () => {
  const res = await ask(owner.token, [{ tool: 'find_customers', input: { name: 'Nina Crus' } }]);
  assert.equal(res.data.outputs[0].matches[0]?.customer_id, customerId);
});

const manilaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const sendSummary = async (token, deviceId, revenue, profit, product) => {
  const res = await api('POST', '/api/summaries/cashier', {
    token,
    body: {
      summaryDate: manilaToday(),
      deviceId,
      sales: { transactionCount: 2, grossRevenue: revenue, netRevenue: revenue, totalCost: revenue - profit, grossProfit: profit },
      paymentBreakdown: { cash: revenue },
      productSummaries: [{ productName: product, category: 'Snacks', unitsSold: 2, salesRevenue: revenue, grossProfit: profit, sellingPrice: revenue / 2 }],
    },
  });
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.data));
};

test('a cashier gets only their own sales for today, with no profit, costs or expenses', async () => {
  await sendSummary(cashier, 'cashier-phone', 300, 90, 'Cashier Chips');
  await sendSummary(owner.token, 'owner-phone', 1000, 400, 'Owner Soda');
  // The owner also has a shift, which the cashier must not see.
  await api('POST', '/api/live/shifts/start', { token: owner.token, body: { deviceId: crypto.randomUUID(), openingCash: 0 } });

  const res = await ask(cashier, [
    { tool: 'get_sales_summary', input: { period: 'today' } },
    { tool: 'get_sales_summary', input: { period: 'this_week' } },
    { tool: 'get_payment_mix', input: {} },
    { tool: 'top_products', input: {} },
    { tool: 'top_products', input: { period: 'this_month' } },
    { tool: 'get_shift_cash', input: {} },
    { tool: 'get_expenses', input: {} },
    { tool: 'get_stock_history', input: { name: 'Ligo' } },
    { tool: 'compare_branches', input: {} },
    { tool: 'get_product_stock', input: { name: 'Ligo' } },
  ]);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const [today, week, payments, top, topMonth, shifts, expenses, history, branches, stock] = res.data.outputs;

  assert.equal(today.revenue, 300, JSON.stringify(today));
  assert.equal('gross_profit' in today, false);
  assert.equal('compared_with' in today, false);
  assert.match(week.error, /only see today/);

  assert.ok(!JSON.stringify(payments).includes('1000'), JSON.stringify(payments));
  assert.ok(!JSON.stringify(payments).includes('1300'), JSON.stringify(payments));

  const names = JSON.stringify(top);
  assert.ok(names.includes('Cashier Chips'), names);
  assert.ok(!names.includes('Owner Soda'), names);
  assert.ok(!/profit/i.test(names), names);
  assert.match(topMonth.error, /only see today/);

  assert.ok(shifts.shifts.length >= 1, JSON.stringify(shifts));
  for (const s of shifts.shifts) assert.equal(s.cashier, 'Cashier Ben');

  assert.match(expenses.error, /not available/);
  assert.match(history.error, /not available/);
  assert.match(branches.error, /not available/);
  assert.ok(!/cost/i.test(JSON.stringify(stock)), JSON.stringify(stock));

  const other = await ask(cashier, [], { branchId: crypto.randomUUID() });
  assert.equal(other.status, 403);

  const ownerSales = await ask(owner.token, [{ tool: 'get_sales_summary', input: { period: 'this_week' } }]);
  assert.equal(typeof ownerSales.data.outputs[0].gross_profit, 'number');
  assert.equal(ownerSales.data.outputs[0].revenue, 1300);
});

test('the cashier briefing shows only their own sales today', async () => {
  const res = await api('GET', '/api/assistant/briefing', { token: cashier });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.match(res.data.summary, /Your sales today/);
  assert.ok(!res.data.summary.includes('1,300') && !res.data.summary.includes('1300'), res.data.summary);
});

test('the restock forecast finds the product about to run out', async () => {
  const res = await ask(owner.token, [{ tool: 'restock_forecast', input: {} }]);
  const row = res.data.outputs[0].restock.find((r) => r.product === 'Ligo Sardines 155g');
  assert.ok(row, JSON.stringify(res.data.outputs[0]));
  assert.equal(row.stock, 0);
  assert.equal(row.status, 'out_of_stock');
  assert.ok(row.suggested_order > 0);
});

test('a payment is only prepared, never saved', async () => {
  const res = await ask(cashier, [{ tool: 'prepare_record_payment', input: { customer_id: customerId, amount: 40 } }]);
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.actions[0], {
    type: 'record_payment',
    label: 'Record ₱40.00 payment from Aling Nena Cruz',
    customerId,
    customerName: 'Aling Nena Cruz',
    amount: 40,
    method: 'cash',
  });
  const after = await api('GET', `/api/live/customers/${customerId}/entries`, { token: cashier });
  assert.equal(after.data.customer.balance, 100);
});

test('the briefing lists the stock and utang alerts', async () => {
  const res = await api('GET', '/api/assistant/briefing', { token: owner.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const types = res.data.alerts.map((a) => a.type);
  assert.ok(types.includes('restock'), JSON.stringify(res.data.alerts));
  assert.equal(res.data.utang.totalOutstanding, 100);
  assert.equal(typeof res.data.summary, 'string');
});

test('each store has a daily limit', async () => {
  let status = 200;
  for (let i = 0; i < LIMIT + 1 && status === 200; i++) status = (await ask(owner.token, [])).status;
  assert.equal(status, 429);
});
