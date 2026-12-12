// Product pictures set from the owner app (PUT/GET/DELETE /api/live/products/:id/image).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, registerStore, adminToken, setPlan, login, unique } = require('./helpers');

let server, api;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
});
test.after(() => server.stop());

// A tiny valid PNG (1x1 pixel).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const pngUrl = `data:image/png;base64,${PNG.toString('base64')}`;

async function newProduct(owner, name = `Sardines ${unique()}`) {
  const res = await api('POST', '/api/live/products', {
    token: owner.token,
    body: { name, category: 'Canned Goods', costPrice: 20, sellingPrice: 25 },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.product;
}

async function getImage(token, id) {
  return fetch(`${server.base}/api/live/products/${id}/image`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

test('an owner can set, read and remove a product picture', async () => {
  const owner = await registerStore(api, 'Pictures');
  const product = await newProduct(owner);
  assert.equal(product.image_updated_at, null);
  assert.equal((await getImage(owner.token, product.id)).status, 404);

  const put = await api('PUT', `/api/live/products/${product.id}/image`, {
    token: owner.token,
    body: { image: pngUrl },
  });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.ok(put.data.product.image_updated_at, 'image_updated_at was not set');

  const res = await getImage(owner.token, product.id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);

  const list = await api('GET', '/api/live/stock', { token: owner.token });
  assert.ok(list.data.products.find((p) => p.id === product.id).image_updated_at);

  const del = await api('DELETE', `/api/live/products/${product.id}/image`, { token: owner.token });
  assert.equal(del.status, 200);
  assert.equal(del.data.product.image_updated_at, null);
  assert.equal((await getImage(owner.token, product.id)).status, 404);
});

test('only real JPG, PNG or WebP pictures are accepted', async () => {
  const owner = await registerStore(api, 'BadPictures');
  const product = await newProduct(owner);
  const put = (image) => api('PUT', `/api/live/products/${product.id}/image`, { token: owner.token, body: { image } });
  assert.equal((await put('not an image')).status, 422);
  assert.equal((await put('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).status, 422);
  // Says PNG but the bytes are not.
  assert.equal((await put(`data:image/png;base64,${Buffer.from('hello world').toString('base64')}`)).status, 422);
  const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
  assert.equal((await put(`data:image/png;base64,${big.toString('base64')}`)).status, 413);
});

test('another store cannot see or change the picture; cashiers can only see it', async () => {
  const owner = await registerStore(api, 'PictureOwner');
  const other = await registerStore(api, 'PictureOther');
  const product = await newProduct(owner);
  await api('PUT', `/api/live/products/${product.id}/image`, { token: owner.token, body: { image: pngUrl } });

  assert.equal((await getImage(other.token, product.id)).status, 404);
  const put = await api('PUT', `/api/live/products/${product.id}/image`, { token: other.token, body: { image: pngUrl } });
  assert.equal(put.status, 404);

  const admin = await adminToken(api);
  await setPlan(api, admin, owner.tenantId, 'pro');
  const email = `cashier-${unique()}@test.local`;
  const invite = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Test cashier', password: 'secret123', role: 'cashier' },
  });
  assert.equal(invite.status, 201);
  const cashier = (await login(api, email, 'secret123')).data.accessToken;
  assert.equal((await getImage(cashier, product.id)).status, 200);
  const cashierPut = await api('PUT', `/api/live/products/${product.id}/image`, { token: cashier, body: { image: pngUrl } });
  assert.equal(cashierPut.status, 403);
});
