// The admin panel's platform forecast and restock list across stores
// (GET /api/admin/ai/overview) and one store's insights
// (GET /api/admin/tenants/:id/ai-insights) come from real store data.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, registerStore, adminToken, startSelling } = require('./helpers');

let server, api, admin, owner, sardines;
const day = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

async function push(token, items) {
  const res = await api('POST', '/api/live/push', { token, body: { items } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  for (const r of res.data.results) assert.equal(r.ok, true, JSON.stringify(r));
}

test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
  owner = await registerStore(api, 'AdminInsights');
  for (let d = 1; d <= 21; d++) {
    const revenue = 800 + (d % 7) * 40;
    const res = await api('POST', '/api/summaries/cashier', {
      token: owner.token,
      body: {
        summaryDate: day(d),
        deviceId: 'phone-1',
        sales: { transactionCount: 2, grossRevenue: revenue, netRevenue: revenue, totalCost: revenue * 0.7, grossProfit: revenue * 0.3 },
        paymentBreakdown: { cash: revenue },
      },
    });
    assert.ok([200, 201].includes(res.status), JSON.stringify(res.data));
  }
  sardines = crypto.randomUUID();
  await push(owner.token, [
    { kind: 'product', id: sardines, name: 'Ligo Sardines 155g', category: 'Canned', costPrice: 20, sellingPrice: 25, initialStock: 0 },
  ]);
  await push(owner.token, [
    { kind: 'movement', id: crypto.randomUUID(), productId: sardines, delta: 30, reason: 'restock', occurredAt: ago(14) },
  ]);
  const seller = await startSelling(api, owner.token);
  const sales = [];
  for (let d = 1; d <= 13; d++) {
    sales.push({ kind: 'movement', id: crypto.randomUUID(), productId: sardines, delta: -2, reason: 'sale', ...seller, reference: `TXN-A-${d}`, occurredAt: ago(d) });
  }
  await push(owner.token, sales);
});
test.after(() => server.stop());

test('the platform forecast uses the Holt model over daily summaries', async () => {
  const res = await api('GET', '/api/admin/ai/overview', { token: admin });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const { forecast } = res.data;
  assert.equal(forecast.modelVersion, 'adaptive-holt-v1');
  assert.equal(forecast.forecastSeries.length, 30);
  assert.ok(forecast.summary.predictedRevenue30d > 0);
  assert.ok(Array.isArray(res.data.tenantSignals));
});

test('the restock list across stores names the store and product', async () => {
  const res = await api('GET', '/api/admin/ai/overview', { token: admin });
  const item = res.data.restock.recommendations.find((r) => r.productId === sardines);
  assert.ok(item, `missing from ${JSON.stringify(res.data.restock.recommendations.map((r) => r.productName))}`);
  assert.equal(item.tenantId, owner.tenantId);
  assert.ok(item.businessName);
  assert.equal(item.currentStock, 4);
  assert.ok(item.suggestedOrderQuantity > 0);
});

test("one store's insights in the admin panel use its real data", async () => {
  const res = await api('GET', `/api/admin/tenants/${owner.tenantId}/ai-insights`, { token: admin });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.tenant.id, owner.tenantId);
  assert.ok(res.data.forecast.summary.predictedRevenue30d > 0);
  assert.ok(res.data.restock.recommendations.some((r) => r.productId === sardines));
});
