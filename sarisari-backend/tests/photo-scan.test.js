// Photo scans: restock by photo and "Scan product" on the Add product form.
// The AI service is replaced by a local stand-in for OpenAI's chat completions
// endpoint, so these tests check the server's own rules (plan gate, monthly
// scan count, cleaning the answer) without calling a real AI service.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client, sql, registerStore, adminToken, setPlan } = require('./helpers');

// 1x1 white JPEG.
const PHOTO =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AN//Z';

let mock, mockUrl, lastRequest, nextAnswer;
let server, api, admin;

test.before(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      lastRequest = JSON.parse(body || '{}');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl_test',
        model: lastRequest.model,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(nextAnswer), refusal: null } }],
      }));
    });
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  mockUrl = `http://127.0.0.1:${mock.address().port}/v1`;

  server = await startServer({
    PHOTO_RESTOCK_ENABLED: 'true',
    RECOGNITION_PROVIDER: 'openai',
    OPENAI_API_KEY: 'test-key',
    OPENAI_BASE_URL: mockUrl,
    OPENAI_MODEL: 'test-vision-model',
  });
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => {
  server.stop();
  mock.close();
});

const scanProduct = (owner, body) =>
  api('POST', '/api/stock-recognition/product', { token: owner.token, body: { image: PHOTO, mediaType: 'image/jpeg', ...body } });

test('Scan product is a paid feature', async () => {
  const owner = await registerStore(api, 'Scan free');
  const res = await scanProduct(owner, { categories: ['Food & Beverages'] });
  assert.equal(res.status, 402);
  assert.equal(res.data.upgradeRequired, true);
});

test('Scan product fills in the form from the packaging', async () => {
  const owner = await registerStore(api, 'Scan pro');
  await setPlan(api, admin, owner.tenantId, 'pro');

  nextAnswer = {
    name: '  Lucky Me Pancit Canton Chilimansi 60g ',
    brand: 'Lucky Me',
    size: '60g',
    category: 'food & beverages',
    description: 'Instant fried noodles with chili and calamansi flavor.',
    barcode: '4807770 270291',
    quantity: 3,
    existing_ref: null,
    srp: null,
    confidence: 'high',
    photo_issue: null,
  };
  const res = await scanProduct(owner, {
    categories: ['Food & Beverages', 'Personal Care', 'Others'],
    catalog: [{ ref: 'p1', name: 'Ligo Sardines 155g', category: 'Food & Beverages' }],
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.product, {
    name: 'Lucky Me Pancit Canton Chilimansi 60g',
    brand: 'Lucky Me',
    size: '60g',
    category: 'Food & Beverages', // matched to the store's own spelling
    suggestedCategory: null,
    description: 'Instant fried noodles with chili and calamansi flavor.',
    barcode: '4807770270291',
    quantity: 3,
    srp: null,
    confidence: 'high',
  });
  assert.equal(res.data.existing, null);
  assert.equal(res.data.photoIssue, null);
  assert.deepEqual(res.data.usage, { used: 1, limit: 100 });

  // What was sent to the AI service: the photo, the categories, the catalog.
  assert.equal(lastRequest.model, 'test-vision-model');
  assert.equal(lastRequest.response_format.json_schema.name, 'new_product_scan');
  const userText = lastRequest.messages[1].content.find((b) => b.type === 'text').text;
  assert.match(userText, /Personal Care/);
  assert.match(userText, /p1 \| Ligo Sardines 155g/);
  // The AI is told to read a printed SRP only, never to estimate a price.
  assert.ok(lastRequest.response_format.json_schema.schema.required.includes('srp'));
  assert.match(lastRequest.messages[0].content, /Never estimate, calculate or guess a price/);
  assert.match(lastRequest.messages[1].content[0].image_url.url, /^data:image\/jpeg;base64,/);
});

test('Scan product flags a product the store already has and drops unknown values', async () => {
  const owner = await registerStore(api, 'Scan dup');
  await setPlan(api, admin, owner.tenantId, 'pro');

  nextAnswer = {
    name: 'Ligo Sardines in Tomato Sauce 155g',
    brand: 'Ligo',
    size: '155g',
    category: 'Canned Food',
    description: null,
    barcode: '12', // too short to be a real barcode
    quantity: 2,
    existing_ref: 'p1',
    srp: null,
    confidence: 'medium',
    photo_issue: null,
  };
  const res = await scanProduct(owner, {
    categories: ['Food & Beverages'],
    catalog: [{ ref: 'p1', name: 'Ligo Sardines 155g' }],
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.product.category, null);
  assert.equal(res.data.product.suggestedCategory, 'Canned Food');
  assert.equal(res.data.product.barcode, null);
  assert.deepEqual(res.data.existing, { ref: 'p1', name: 'Ligo Sardines 155g' });

  // A ref that is not in the catalog is never passed on.
  nextAnswer = { ...nextAnswer, existing_ref: 'made-up' };
  const again = await scanProduct(owner, { categories: [], catalog: [{ ref: 'p1', name: 'Ligo Sardines 155g' }] });
  assert.equal(again.data.existing, null);
});

test('Scan product passes on an SRP printed on the pack and drops bad amounts', async () => {
  const owner = await registerStore(api, 'Scan srp');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const base = {
    name: 'Bear Brand Fortified 33g',
    brand: 'Bear Brand',
    size: '33g',
    category: 'Food & Beverages',
    description: null,
    barcode: null,
    quantity: 1,
    existing_ref: null,
    confidence: 'high',
    photo_issue: null,
  };

  nextAnswer = { ...base, srp: 14.504 };
  let res = await scanProduct(owner, { categories: ['Food & Beverages'] });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.product.srp, 14.5);

  for (const srp of [0, -5, 250000, null]) {
    nextAnswer = { ...base, srp };
    res = await scanProduct(owner, { categories: ['Food & Beverages'] });
    assert.equal(res.data.product.srp, null, `srp ${srp} should be dropped`);
  }
});

test('a photo with no product returns a photo issue instead of a product', async () => {
  const owner = await registerStore(api, 'Scan empty');
  await setPlan(api, admin, owner.tenantId, 'pro');
  nextAnswer = {
    name: '', brand: null, size: null, category: '', description: null, barcode: null,
    quantity: 0, existing_ref: null, srp: null, confidence: 'low', photo_issue: 'The photo is too dark to read the packaging.',
  };
  const res = await scanProduct(owner, { categories: ['Others'] });
  assert.equal(res.status, 200);
  assert.equal(res.data.product, null);
  assert.equal(res.data.photoIssue, 'The photo is too dark to read the packaging.');

  const missing = await api('POST', '/api/stock-recognition/product', { token: owner.token, body: { categories: [] } });
  assert.equal(missing.status, 400);
});

test('product scans and restock scans share the monthly limit', async () => {
  const owner = await registerStore(api, 'Scan quota');
  await setPlan(api, admin, owner.tenantId, 'pro');
  await sql(
    `INSERT INTO ai_usage_events (tenant_id, user_id, feature, units, metadata)
     SELECT $1, $2, 'photo_restock', 1, '{}'::jsonb FROM generate_series(1, 99)`,
    [owner.tenantId, owner.userId]
  );

  nextAnswer = {
    name: 'Bear Brand Milk 33g', brand: 'Bear Brand', size: '33g', category: 'Others', description: null,
    barcode: null, quantity: 1, existing_ref: null, srp: null, confidence: 'high', photo_issue: null,
  };
  const last = await scanProduct(owner, { categories: ['Others'] });
  assert.equal(last.status, 200);
  assert.deepEqual(last.data.usage, { used: 100, limit: 100 });

  const over = await scanProduct(owner, { categories: ['Others'] });
  assert.equal(over.status, 402);
  assert.match(over.data.error, /100 photo scans/);

  const restock = await api('POST', '/api/stock-recognition', {
    token: owner.token,
    body: { image: PHOTO, mediaType: 'image/jpeg', catalog: [] },
  });
  assert.equal(restock.status, 402);

  const usage = await api('GET', '/api/stock-recognition/usage', { token: owner.token });
  assert.equal(usage.data.used, 100);
});

test('restock by photo still works through the shared AI call', async () => {
  const owner = await registerStore(api, 'Scan restock');
  await setPlan(api, admin, owner.tenantId, 'pro');
  nextAnswer = {
    items: [
      { catalog_ref: 'p1', label: 'Ligo Sardines 155g', quantity: 2, confidence: 'high', note: null },
      { catalog_ref: null, label: 'Bear Brand 33g', quantity: 5, confidence: 'high', note: null },
    ],
    photo_issue: null,
  };
  const res = await api('POST', '/api/stock-recognition', {
    token: owner.token,
    body: { image: PHOTO, mediaType: 'image/jpeg', catalog: [{ ref: 'p1', name: 'Ligo Sardines 155g' }] },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(lastRequest.response_format.json_schema.name, 'stock_photo_count');
  assert.equal(res.data.items[0].quantity, 2);
  assert.equal(res.data.unmatched[0].label, 'Bear Brand 33g');
});
