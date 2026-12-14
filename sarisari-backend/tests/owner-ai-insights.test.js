// The owner app's forecast and restock list (GET /api/analytics/ai-insights)
// must come from what stores actually send: daily summaries for revenue and
// live products and stock movements for restock advice.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, registerStore, adminToken, setPlan, login, startSelling } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

const day = (daysAgo) =>
  new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

async function proStore(name) {
  const owner = await registerStore(api, name);
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  return owner;
}

async function sendDay(owner, date, revenue) {
  const res = await api('POST', '/api/summaries/cashier', {
    token: owner.token,
    body: {
      summaryDate: date,
      deviceId: 'phone-1',
      sales: { transactionCount: 3, grossRevenue: revenue, netRevenue: revenue, totalCost: revenue * 0.7, grossProfit: revenue * 0.3 },
      paymentBreakdown: { cash: revenue },
    },
  });
  assert.ok([200, 201].includes(res.status), `summary answered ${res.status} ${JSON.stringify(res.data)}`);
}

async function push(token, items) {
  const res = await api('POST', '/api/live/push', { token, body: { items } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  for (const r of res.data.results) assert.equal(r.ok, true, JSON.stringify(r));
}

test('the forecast uses the daily summaries the store sends', async () => {
  const owner = await proStore('ForecastSummaries');
  for (let d = 1; d <= 21; d++) await sendDay(owner, day(d), 1000 + (d % 7) * 50);

  const res = await api('GET', '/api/analytics/ai-insights', { token: owner.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const { forecast } = res.data;
  assert.equal(forecast.modelVersion, 'adaptive-holt-v1');
  assert.ok(forecast.summary.predictedRevenue30d > 0, `forecast was ${forecast.summary.predictedRevenue30d}`);
  assert.equal(forecast.summary.populatedDays, 21);
  assert.ok(forecast.summary.actualRevenue7d > 0);
});

test('restock advice uses live products and stock movements', async () => {
  const owner = await proStore('ForecastRestock');
  const sardines = crypto.randomUUID();
  const noodles = crypto.randomUUID();
  await push(owner.token, [
    { kind: 'product', id: sardines, name: 'Ligo Sardines 155g', category: 'Canned', costPrice: 20, sellingPrice: 25, initialStock: 0 },
    { kind: 'product', id: noodles, name: 'Lucky Me Pancit Canton', category: 'Noodles', costPrice: 12, sellingPrice: 16, initialStock: 200 },
  ]);
  await push(owner.token, [
    { kind: 'movement', id: crypto.randomUUID(), productId: sardines, delta: 30, reason: 'restock', occurredAt: ago(14) },
  ]);
  const seller = await startSelling(api, owner.token);
  const sales = [];
  for (let d = 1; d <= 13; d++) {
    sales.push({ kind: 'movement', id: crypto.randomUUID(), productId: sardines, delta: -2, reason: 'sale', ...seller, reference: `TXN-S-${d}`, occurredAt: ago(d) });
  }
  await push(owner.token, sales);

  const res = await api('GET', '/api/analytics/ai-insights', { token: owner.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const { restock } = res.data;
  assert.equal(restock.summary.totalProducts, 2);
  const item = restock.recommendations.find((r) => r.productId === sardines);
  assert.ok(item, `no advice for the selling product: ${JSON.stringify(restock.recommendations)}`);
  assert.equal(item.currentStock, 4);
  assert.equal(item.actionType, 'restock_now');
  assert.ok(item.suggestedOrderQuantity > 0);
});

test('a store with nothing sent yet still gets an answer', async () => {
  const owner = await proStore('ForecastEmpty');
  const res = await api('GET', '/api/analytics/ai-insights', { token: owner.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.forecast.summary.predictedRevenue30d, 0);
  assert.equal(res.data.restock.recommendations.length, 0);
});

test('a chosen branch gets its own forecast, empty when it has no sales', async () => {
  const owner = await proStore('ForecastBranches');
  for (let d = 1; d <= 14; d++) await sendDay(owner, day(d), 800);
  const added = await api('POST', '/api/branches', { token: owner.token, body: { name: 'Second branch' } });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const branchId = added.data.branch.id;

  const all = await api('GET', '/api/analytics/ai-insights', { token: owner.token });
  assert.equal(all.status, 200, JSON.stringify(all.data));
  assert.equal(all.data.forecast.summary.hasHistory, true);
  assert.ok(all.data.forecast.summary.predictedRevenue30d > 0);

  const res = await api('GET', `/api/analytics/ai-insights?branchId=${branchId}`, { token: owner.token });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.forecast.summary.hasHistory, false);
  assert.equal(res.data.forecast.summary.predictedRevenue30d, 0);
  assert.equal(res.data.forecast.summary.populatedDays, 0);
  assert.equal(res.data.restock.recommendations.length, 0);
});
