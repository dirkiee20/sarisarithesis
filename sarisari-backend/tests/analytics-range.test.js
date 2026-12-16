// Owner analytics for a picked day or date range (the "Custom" period).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, registerStore } = require('./helpers');

let server, api;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
});
test.after(() => server.stop());

const day = (daysAgo) =>
  new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function sendDay(owner, date, revenue, profit) {
  const res = await api('POST', '/api/summaries/cashier', {
    token: owner.token,
    body: {
      summaryDate: date,
      deviceId: 'phone-1',
      sales: { transactionCount: 2, grossRevenue: revenue, netRevenue: revenue, totalCost: revenue - profit, grossProfit: profit },
      paymentBreakdown: { cash: revenue },
    },
  });
  assert.ok([200, 201].includes(res.status), `summary answered ${res.status} ${JSON.stringify(res.data)}`);
}

test('one picked day shows only that day', async () => {
  const owner = await registerStore(api, 'CustomDay');
  await sendDay(owner, day(5), 500, 120);
  await sendDay(owner, day(3), 300, 80);

  const q = `period=custom&startDate=${day(5)}&endDate=${day(5)}`;
  const overview = await api('GET', `/api/analytics/overview?${q}`, { token: owner.token });
  assert.equal(overview.status, 200);
  assert.equal(overview.data.kpis.revenue, 500);
  assert.equal(overview.data.kpis.grossProfit, 120);
  assert.equal(overview.data.kpis.transactionCount, 2);
  assert.deepEqual(overview.data.range, { startDate: day(5), endDate: day(5), limitedByPlan: false });

  const trend = await api('GET', `/api/analytics/sales-trend?${q}`, { token: owner.token });
  assert.equal(trend.status, 200);
  assert.equal(trend.data.trend.length, 1);
});

test('a picked range adds up its days and charts each day', async () => {
  const owner = await registerStore(api, 'CustomRange');
  await sendDay(owner, day(6), 100, 20);
  await sendDay(owner, day(5), 500, 120);
  await sendDay(owner, day(3), 300, 80);

  const q = `period=custom&startDate=${day(5)}&endDate=${day(3)}`;
  const overview = await api('GET', `/api/analytics/overview?${q}`, { token: owner.token });
  assert.equal(overview.data.kpis.revenue, 800);
  const trend = await api('GET', `/api/analytics/sales-trend?${q}`, { token: owner.token });
  assert.equal(trend.data.trend.length, 2);
});

test('a range older than the plan allows starts at the plan limit and says so', async () => {
  const owner = await registerStore(api, 'CustomLimit');
  await sendDay(owner, day(3), 300, 80);
  const q = `period=custom&startDate=${day(90)}&endDate=${day(1)}`;
  const overview = await api('GET', `/api/analytics/overview?${q}`, { token: owner.token });
  assert.equal(overview.status, 200);
  assert.equal(overview.data.range.limitedByPlan, true);
  assert.ok(overview.data.range.startDate > day(90), 'start was not moved');
  assert.equal(overview.data.kpis.revenue, 300);
});

test('a browser reload preserves earlier sales and retries replace only the same tab', async () => {
  const owner = await registerStore(api, 'BrowserSessions');
  for (const [deviceId, revenue] of [['web:first', 30], ['web:second', 10], ['web:second', 15]]) {
    const response = await api('POST', '/api/summaries/cashier', {
      token: owner.token, body: {
        deviceId, summaryDate: day(0),
        sales: { transactionCount: 1, grossRevenue: revenue, netRevenue: revenue },
      },
    });
    assert.ok([200, 201].includes(response.status));
  }
  const result = await api('GET', '/api/summaries/cashiers', { token: owner.token });
  assert.equal(result.data.cashiers.length, 1);
  assert.equal(result.data.cashiers[0].total_revenue, 45);
  assert.equal(result.data.cashiers[0].transaction_count, 2);
});
