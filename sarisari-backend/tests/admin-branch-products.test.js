// A platform admin opening a store's branch in the admin web and changing
// its products the way the owner app can (/api/admin/tenants/:id/...).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, registerStore, adminToken, sql, unique, startSelling } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

async function storeWithProduct(label = 'Admin edits') {
  const owner = await registerStore(api, label);
  const detail = await api('GET', `/api/admin/tenants/${owner.tenantId}`, { token: admin });
  const branchId = detail.data.branches[0].id;
  const created = await api('POST', '/api/live/products', {
    token: owner.token,
    body: {
      name: `Coke 1.5L ${unique()}`,
      category: 'Drinks',
      costPrice: 60,
      sellingPrice: 75,
      stock: [{ branchId, quantity: 20 }],
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  return { owner, branchId, product: created.data.product };
}

const base = (owner) => `/api/admin/tenants/${owner.tenantId}`;

test('an admin sees a branch’s products with that branch’s stock', async () => {
  const { owner, branchId, product } = await storeWithProduct();
  const res = await api('GET', `${base(owner)}/branches/${branchId}/products`, { token: admin });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.branch.id, branchId);
  const row = res.data.products.find((p) => p.id === product.id);
  assert.equal(row.stock, 20);
  assert.equal(row.selling_price, 75);
  assert.equal(row.last_changed.admin, false);
  assert.deepEqual(res.data.categories, ['Drinks']);

  const filtered = await api('GET', `${base(owner)}/branches/${branchId}/products?stock=out`, { token: admin });
  assert.equal(filtered.data.products.length, 0);
});

test('only a platform admin can use these routes', async () => {
  const { owner, branchId, product } = await storeWithProduct();
  const asOwner = await api('GET', `${base(owner)}/branches/${branchId}/products`, { token: owner.token });
  assert.equal(asOwner.status, 403);
  const noToken = await api('PUT', `${base(owner)}/products/${product.id}`, { body: { sellingPrice: 1 } });
  assert.equal(noToken.status, 401);

  const other = await registerStore(api, 'Other store');
  const wrongStore = await api('PUT', `${base(other)}/products/${product.id}`, {
    token: admin,
    body: { sellingPrice: 80 },
  });
  assert.equal(wrongStore.status, 404, 'a product of another store must not be editable');
  const wrongBranch = await api('GET', `${base(other)}/branches/${branchId}/products`, { token: admin });
  assert.equal(wrongBranch.status, 404);
});

test('an admin’s price change reaches the phones and the owner is told', async () => {
  const { owner, branchId, product } = await storeWithProduct();
  const before = await api('GET', `/api/live/changes?since=0&branchId=${branchId}`, { token: owner.token });
  const cursor = before.data.cursor;

  const res = await api('PUT', `${base(owner)}/products/${product.id}`, {
    token: admin,
    body: { sellingPrice: 80, costPrice: 62 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.product.selling_price, 80);

  // A phone that already synced gets the new price on its next pull.
  const pulled = await api('GET', `/api/live/changes?since=${cursor}&branchId=${branchId}`, { token: owner.token });
  const changed = pulled.data.products.find((p) => p.id === product.id);
  assert.ok(changed, 'the edit was not in the next pull');
  assert.equal(changed.selling_price, 80);
  assert.equal(changed.cost_price, 62);

  // The owner gets one notice that says what changed and that an admin did it.
  const notices = await api('GET', '/api/notifications', { token: owner.token });
  assert.equal(notices.status, 200, JSON.stringify(notices.data));
  const notice = notices.data.notifications.find((n) => n.kind === 'admin_product_change');
  assert.ok(notice, 'no notice for the owner');
  assert.equal(notice.read, false);
  assert.equal(notice.violation, null);
  assert.match(notice.message, /RetailPro team/);
  assert.match(notice.message, /selling price ₱75\.00 → ₱80\.00/);
  assert.match(notice.message, /cost price ₱60\.00 → ₱62\.00/);

  // A second change soon after joins the same unread notice.
  await api('PUT', `${base(owner)}/products/${product.id}`, { token: admin, body: { category: 'Softdrinks' } });
  const again = await api('GET', '/api/notifications', { token: owner.token });
  const adminNotices = again.data.notifications.filter((n) => n.kind === 'admin_product_change');
  assert.equal(adminNotices.length, 1);
  assert.match(adminNotices[0].title, /changed 2 products/);
  assert.match(adminNotices[0].message, /category Drinks → Softdrinks/);

  // Saving without changing anything records nothing.
  await api('PUT', `${base(owner)}/products/${product.id}`, { token: admin, body: { sellingPrice: 80 } });
  const rows = await sql('SELECT action FROM admin_product_changes WHERE product_id = $1', [product.id]);
  assert.equal(rows.length, 2);

  // The admin web shows who changed it last.
  const list = await api('GET', `${base(owner)}/branches/${branchId}/products`, { token: admin });
  const row = list.data.products.find((p) => p.id === product.id);
  assert.equal(row.last_changed.admin, true);
  assert.ok(row.last_changed.by);

  const detail = await api('GET', `${base(owner)}/products/${product.id}?branchId=${branchId}`, { token: admin });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.adminChanges.length, 2);
  assert.match(detail.data.adminChanges[1].summary, /selling price ₱75\.00 → ₱80\.00/);
});

test('admin edits follow the owner app’s rules', async () => {
  const { owner, product } = await storeWithProduct();
  const below = await api('PUT', `${base(owner)}/products/${product.id}`, {
    token: admin,
    body: { sellingPrice: 10 },
  });
  assert.equal(below.status, 422);
  assert.match(below.data.error, /lower than cost/);

  const blank = await api('PUT', `${base(owner)}/products/${product.id}`, { token: admin, body: { name: ' ' } });
  assert.equal(blank.status, 422);
});

test('an admin’s stock change is a recorded movement, so offline sales still add up', async () => {
  const { owner, branchId, product } = await storeWithProduct();
  const { shiftId, deviceId } = await startSelling(api, owner.token, branchId);

  // Counted 30 on the shelf.
  const counted = await api('POST', `${base(owner)}/products/${product.id}/stock`, {
    token: admin,
    body: { branchId, count: 30 },
  });
  assert.equal(counted.status, 200, JSON.stringify(counted.data));
  assert.equal(counted.data.stock, 30);
  assert.equal(counted.data.delta, 10);

  // A sale the phone made offline arrives afterwards: it still comes off.
  const sale = await api('POST', '/api/live/push', {
    token: owner.token,
    body: {
      branchId,
      items: [{
        kind: 'movement', id: crypto.randomUUID(), productId: product.id, delta: -3, reason: 'sale',
        shiftId, deviceId, occurredAt: new Date(Date.now() - 60000).toISOString(),
      }],
    },
  });
  assert.equal(sale.data.results[0].ok, true, JSON.stringify(sale.data));
  assert.equal(sale.data.results[0].stock, 27);

  const damaged = await api('POST', `${base(owner)}/products/${product.id}/stock`, {
    token: admin,
    body: { branchId, delta: -2, reason: 'damaged', note: 'Dented' },
  });
  assert.equal(damaged.data.stock, 25);

  // The owner app's history names the admin team for the admin's changes.
  const moves = await api('GET', `/api/live/stock/${product.id}/movements?branchId=${branchId}`, { token: owner.token });
  const byAdmin = moves.data.movements.filter((m) => m.user_name === 'RetailPro team');
  assert.equal(byAdmin.length, 2);
  assert.ok(moves.data.movements.some((m) => m.reason === 'sale' && m.user_name === 'Test Owner'));

  const notices = await api('GET', '/api/notifications', { token: owner.token });
  const notice = notices.data.notifications.find((n) => n.kind === 'admin_product_change');
  assert.match(notice.message, /stock in .* 20 → 30/);
  assert.match(notice.message, /27 → 25 \(damaged\)/);

  const zero = await api('POST', `${base(owner)}/products/${product.id}/stock`, {
    token: admin,
    body: { branchId, delta: 0 },
  });
  assert.equal(zero.status, 422);
});

test('a closed branch’s stock cannot be changed', async () => {
  const { owner, branchId, product } = await storeWithProduct();
  await sql('UPDATE branches SET is_active = FALSE WHERE id = $1', [branchId]);
  const res = await api('POST', `${base(owner)}/products/${product.id}/stock`, {
    token: admin,
    body: { branchId, count: 5 },
  });
  assert.equal(res.status, 403);
  const list = await api('GET', `${base(owner)}/branches/${branchId}/products`, { token: admin });
  assert.equal(list.status, 200, 'a closed branch can still be viewed');
  assert.equal(list.data.branch.isActive, false);
});

test('an admin can add a product, change its picture and remove it', async () => {
  const { owner, branchId } = await storeWithProduct();
  const name = `Sardines ${unique()}`;
  const added = await api('POST', `${base(owner)}/branches/${branchId}/products`, {
    token: admin,
    body: { name, category: 'Canned Goods', costPrice: 20, sellingPrice: 25, stock: 12 },
  });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const id = added.data.product.id;
  assert.equal(added.data.product.stock, 12);

  const dup = await api('POST', `${base(owner)}/branches/${branchId}/products`, {
    token: admin,
    body: { name, category: 'Canned Goods', costPrice: 20, sellingPrice: 25 },
  });
  assert.equal(dup.status, 409);

  const pic = await api('PUT', `${base(owner)}/products/${id}/image`, {
    token: admin,
    body: { image: `data:image/png;base64,${PNG.toString('base64')}` },
  });
  assert.equal(pic.status, 200, JSON.stringify(pic.data));
  assert.ok(pic.data.product.image_updated_at);
  const bytes = await fetch(`${server.base}${base(owner)}/products/${id}/image`, {
    headers: { Authorization: `Bearer ${admin}` },
  });
  assert.equal(bytes.status, 200);
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), PNG);
  // The owner app reads the same picture.
  const ownerBytes = await fetch(`${server.base}/api/live/products/${id}/image`, {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  assert.equal(ownerBytes.status, 200);

  const unpic = await api('DELETE', `${base(owner)}/products/${id}/image`, { token: admin });
  assert.equal(unpic.data.product.image_updated_at, null);

  const removed = await api('DELETE', `${base(owner)}/products/${id}`, { token: admin });
  assert.equal(removed.status, 200);
  const stock = await api('GET', '/api/live/stock', { token: owner.token });
  assert.ok(!stock.data.products.some((p) => p.id === id), 'removed product still listed');

  const actions = await sql(
    'SELECT action FROM admin_product_changes WHERE product_id = $1 ORDER BY created_at',
    [id]
  );
  assert.deepEqual(actions.map((a) => a.action), ['created', 'image_set', 'image_removed', 'deleted']);
});

test('adding a product respects the store’s plan limit', async () => {
  const { owner, branchId } = await storeWithProduct('Limit');
  const rows = [];
  for (let i = 0; i < 49; i++) rows.push(`('${crypto.randomUUID()}', '${owner.tenantId}', 'Item ${i}', 'Bulk')`);
  await sql(`INSERT INTO live_products (id, tenant_id, name, category) VALUES ${rows.join(',')}`);
  const res = await api('POST', `${base(owner)}/branches/${branchId}/products`, {
    token: admin,
    body: { name: 'One too many', category: 'Bulk', costPrice: 1, sellingPrice: 2 },
  });
  assert.equal(res.status, 402);
  assert.match(res.data.error, /up to 50 products/);
});

test('branch lists exclude untracked products and Products opens the correct live record', async () => {
  const { owner, branchId, product } = await storeWithProduct();
  const [other] = await sql("INSERT INTO branches (tenant_id, name) VALUES ($1, 'Surigao') RETURNING id", [owner.tenantId]);
  const get = async (path) => {
    const res = await api('GET', base(owner) + path, { token: admin });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data;
  };
  const empty = await get(`/branches/${other.id}/products`);
  assert.deepEqual(empty.products, []);
  assert.deepEqual(empty.categories, []);
  assert.equal(empty.totals.outOfStock, 0);
  assert.deepEqual((await get(`/products?branchId=${other.id}`)).products, []);

  const added = await api('POST', `${base(owner)}/branches/${other.id}/products`, {
    token: admin, body: { name: 'Tea', category: 'Drinks', costPrice: 10, sellingPrice: 20, stock: 0 },
  });
  assert.equal(added.status, 201);
  const tea = added.data.product;
  const soldOut = await get(`/branches/${other.id}/products`);
  assert.deepEqual(soldOut.products.map(p => p.id), [tea.id]);
  assert.equal(soldOut.totals.outOfStock, 1);
  const all = await get('/products');
  assert.equal(all.totals.productCount, 2);
  assert.equal(all.products.find(p => p.id === product.id).branch_id, branchId);
  const row = all.products.find(p => p.id === tea.id);
  assert.equal(row.branch_id, other.id);
  const detail = await get(`/products/${row.id}?branchId=${row.branch_id}`);
  assert.equal(detail.product.name, 'Tea');
  const filtered = await get(`/products?branchId=${other.id}&stock=out&search=tea`);
  assert.deepEqual(filtered.products.map(p => p.id), [tea.id]);
});

test('deleting the last product keeps the live catalog empty even after an offline edit', async () => {
  const { owner, branchId, product } = await storeWithProduct('Deleted catalog');
  const token = owner.token;
  const summary = await api('POST', '/api/summaries/cashier', {
    token,
    body: {
      branchId, summaryDate: new Date().toISOString().slice(0, 10), deviceId: 'phone-1',
      sales: { transactionCount: 1, grossRevenue: 75, netRevenue: 75 },
      productSummaries: [{ productName: product.name, category: 'Drinks', unitsSold: 1, salesRevenue: 75 }],
    },
  });
  assert.equal(summary.status, 201, JSON.stringify(summary.data));
  const removed = await api('DELETE', `${base(owner)}/products/${product.id}`, { token: admin });
  assert.equal(removed.status, 200);
  const stale = await api('POST', '/api/live/push', {
    token, body: { branchId, items: [{ kind: 'product', id: product.id, name: product.name, category: 'Drinks' }] },
  });
  assert.equal(stale.data.results[0].ok, false);
  assert.equal(stale.data.results[0].retry, false);
  for (const suffix of ['', `?branchId=${branchId}`]) {
    const stock = await api('GET', '/api/live/stock' + suffix, { token });
    assert.equal(stock.data.hasLiveCatalog, true);
    assert.deepEqual(stock.data.products, []);
  }
  const history = await api('GET', '/api/summaries/products?period=all', { token });
  assert.equal(history.data.products[0].product_name, product.name);
  assert.equal(history.data.products[0].units_sold, 1);

  const legacy = await registerStore(api, 'No catalog');
  const empty = await api('GET', '/api/live/stock', { token: legacy.token });
  assert.equal(empty.data.hasLiveCatalog, false);
});

test('branch removal syncs only there, preserves history and allows explicit reassignment', async () => {
  const { owner, branchId, product } = await storeWithProduct();
  const [other] = await sql("INSERT INTO branches (tenant_id, name) VALUES ($1, 'Surigao') RETURNING id", [owner.tenantId]);
  const path = base(owner) + '/products/' + product.id;
  const remove = (id) => api('DELETE', base(owner) + '/branches/' + id + '/products/' + product.id, { token: admin });
  const count = (id, n) => api('POST', path + '/stock', { token: admin, body: { branchId: id, count: n } });
  const pull = (since) => api('GET', '/api/live/changes?branchId=' + branchId + '&since=' + since, { token: owner.token });
  assert.equal((await remove(other.id)).status, 404);
  assert.equal((await count(other.id, 7)).status, 200);
  const { shiftId, deviceId } = await startSelling(api, owner.token, branchId);
  const cursor = (await pull(0)).data.cursor;
  const removed = await remove(branchId);
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  assert.equal((await remove(branchId)).status, 404);
  const change = (await pull(cursor)).data.products.find(p => p.id === product.id);
  assert.equal(change.is_deleted, true);
  assert.equal(change.tracked, false);
  const late = await api('POST', '/api/live/push', { token: owner.token, body: { branchId, items: [{
    kind: 'movement', id: crypto.randomUUID(), productId: product.id, delta: -1, reason: 'sale',
    shiftId, deviceId, occurredAt: new Date(Date.now() - 60000).toISOString(),
  }] } });
  assert.equal(late.data.results[0].ok, true);
  const detail = (await api('GET', path, { token: admin })).data;
  assert.match(detail.adminChanges[0].summary, /only\./);
  assert.ok(detail.movements.some(m => m.reason === 'sale'));
  assert.ok(detail.movements.some(m => m.delta === -20));
  assert.deepEqual(detail.product.branches.map(b => b.branchId), [other.id]);
  assert.equal(detail.product.stock, 7);
  for (const suffix of ['/branches/' + branchId + '/products', '/products?branchId=' + branchId]) {
    assert.deepEqual((await api('GET', base(owner) + suffix, { token: admin })).data.products, []);
  }
  assert.deepEqual((await api('GET', '/api/live/stock?branchId=' + branchId, { token: owner.token })).data.products, []);
  const all = (await api('GET', base(owner) + '/products', { token: admin })).data.products;
  assert.equal(all[0].branch_id, other.id);
  assert.equal(all[0].stock_on_hand, 7);
  assert.equal((await count(branchId, 0)).status, 200);
  assert.equal((await pull(change.seq)).data.products[0].is_deleted, false);
  assert.equal((await remove(branchId)).status, 200, 'zero stock is still a branch assignment');
  assert.equal((await remove(other.id)).status, 200);
  assert.deepEqual((await api('GET', path, { token: admin })).data.product.branches, []);
});
