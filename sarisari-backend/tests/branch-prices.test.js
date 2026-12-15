// A price or a removal that applies to one branch only: the owner (owner app
// or cashier app) for any branch, a manager for their own branch. The other
// branches, the store price and past sales stay as they are.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  startServer, client, registerStore, adminToken, setPlan, login, sql, unique, startSelling,
} = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

const push = (token, branchId, items) => api('POST', '/api/live/push', { token, body: { branchId, items } });
const pull = (token, branchId, since = 0) =>
  api('GET', `/api/live/changes?since=${since}&branchId=${branchId}`, { token });

/** A Pro store with two branches, a product carried in both and a manager in the second. */
async function twoBranchStore() {
  const owner = await registerStore(api, 'Branch prices');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  const [main] = await sql('SELECT id FROM branches WHERE tenant_id = $1 AND is_main', [owner.tenantId]);
  const [second] = await sql("INSERT INTO branches (tenant_id, name) VALUES ($1, 'Surigao') RETURNING id", [owner.tenantId]);
  const created = await api('POST', '/api/live/products', {
    token: owner.token,
    body: {
      name: `Mismo ${unique()}`, category: 'Drinks', costPrice: 15, sellingPrice: 20,
      stock: [{ branchId: main.id, quantity: 10 }, { branchId: second.id, quantity: 8 }],
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const email = `manager-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Mara Manager', password: 'secret123', role: 'manager', branchId: second.id },
  });
  assert.equal(invited.status, 201, JSON.stringify(invited.data));
  const manager = (await login(api, email, 'secret123')).data.accessToken;
  return { owner, manager, main: main.id, second: second.id, product: created.data.product };
}

const priceIn = async (token, branchId, productId) =>
  (await pull(token, branchId)).data.products.find((p) => p.id === productId);

test('the owner sets a price for one branch; other branches keep the store price', async () => {
  const { owner, main, second, product } = await twoBranchStore();
  const res = await api('PUT', `/api/live/products/${product.id}/branches/${second}/price`, {
    token: owner.token, body: { sellingPrice: 22 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.branchPrice, 22);
  assert.equal(res.data.storePrice, 20);

  const there = await priceIn(owner.token, second, product.id);
  assert.equal(there.selling_price, 22);
  assert.equal(there.store_price, 20);
  assert.equal(there.branch_price, 22);
  const here = await priceIn(owner.token, main, product.id);
  assert.equal(here.selling_price, 20);
  assert.equal(here.branch_price, null);

  const detail = await api('GET', `/api/live/products/${product.id}`, { token: owner.token });
  const lines = Object.fromEntries(detail.data.product.branches.map((b) => [b.branchId, b]));
  assert.equal(lines[second].sellingPrice, 22);
  assert.equal(lines[second].price, 22);
  assert.equal(lines[main].sellingPrice, null);
  assert.equal(detail.data.branchChanges[0].action, 'price_set');
  assert.equal(detail.data.branchChanges[0].price_before, 20);
  assert.equal(detail.data.branchChanges[0].price_after, 22);
  assert.equal(detail.data.branchChanges[0].user_name, 'Test Owner');

  const stock = await api('GET', `/api/live/stock?branchId=${second}`, { token: owner.token });
  assert.equal(stock.data.products.find((p) => p.id === product.id).selling_price, 22);
  const all = await api('GET', '/api/live/stock', { token: owner.token });
  const row = all.data.products.find((p) => p.id === product.id);
  assert.equal(row.selling_price, 20);
  assert.equal(row.branch_price_count, 1);

  // Below cost is refused; the store price (or null) puts it back.
  const low = await api('PUT', `/api/live/products/${product.id}/branches/${second}/price`, {
    token: owner.token, body: { sellingPrice: 10 },
  });
  assert.equal(low.status, 422);
  const back = await api('PUT', `/api/live/products/${product.id}/branches/${second}/price`, {
    token: owner.token, body: { sellingPrice: 20 },
  });
  assert.equal(back.data.branchPrice, null);
  assert.equal((await priceIn(owner.token, second, product.id)).branch_price, null);
});

test('a manager changes the price and removes products in their own branch only', async () => {
  const { owner, manager, main, second, product } = await twoBranchStore();
  const other = await api('PUT', `/api/live/products/${product.id}/branches/${main}/price`, {
    token: manager, body: { sellingPrice: 25 },
  });
  assert.equal(other.status, 403);
  const own = await api('PUT', `/api/live/products/${product.id}/branches/${second}/price`, {
    token: manager, body: { sellingPrice: 24 },
  });
  assert.equal(own.status, 200, JSON.stringify(own.data));
  const detail = await api('GET', `/api/live/products/${product.id}`, { token: owner.token });
  assert.equal(detail.data.branchChanges[0].user_name, 'Mara Manager');

  assert.equal((await api('DELETE', `/api/live/products/${product.id}/branches/${main}`, { token: manager })).status, 403);
  assert.equal((await api('DELETE', `/api/live/products/${product.id}`, { token: manager })).status, 403);
  const removed = await api('DELETE', `/api/live/products/${product.id}/branches/${second}`, { token: manager });
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  assert.deepEqual(removed.data.product.branches.map((b) => b.branchId), [main]);
  assert.deepEqual(removed.data.product.removed_branches.map((b) => b.branchId), [second]);
  assert.equal((await priceIn(owner.token, second, product.id)).is_deleted, true);
  assert.equal((await priceIn(owner.token, main, product.id)).is_deleted, false);
});

test('phones: branch-only price, store-wide price and removal sync offline-safe', async () => {
  const { owner, manager, main, second, product } = await twoBranchStore();
  const fields = { id: product.id, name: product.name, category: 'Drinks', costPrice: 15 };

  // A manager's phone sets this branch's price.
  const branchOnly = await push(manager, second, [{ kind: 'product', ...fields, sellingPrice: 23, priceScope: 'branch' }]);
  assert.equal(branchOnly.data.results[0].ok, true, JSON.stringify(branchOnly.data));
  assert.equal((await priceIn(owner.token, second, product.id)).selling_price, 23);
  assert.equal((await priceIn(owner.token, main, product.id)).selling_price, 20);

  // An edit that leaves the price alone (an older app sends the price it shows) keeps both prices.
  const rename = await push(manager, second, [{ kind: 'product', ...fields, name: `${product.name} 350ml`, sellingPrice: 23 }]);
  assert.equal(rename.data.results[0].ok, true);
  assert.equal((await priceIn(owner.token, second, product.id)).selling_price, 23);
  assert.equal((await priceIn(owner.token, main, product.id)).selling_price, 20);
  assert.equal((await priceIn(owner.token, main, product.id)).name, `${product.name} 350ml`);

  // "All branches" from the owner's phone: one price everywhere, the branch price goes.
  const cursor = (await pull(owner.token, second)).data.cursor;
  const everywhere = await push(owner.token, main, [{ kind: 'product', ...fields, sellingPrice: 21, priceScope: 'store' }]);
  assert.equal(everywhere.data.results[0].ok, true);
  const changed = (await pull(owner.token, second, cursor)).data.products.find((p) => p.id === product.id);
  assert.equal(changed.selling_price, 21, 'the other branch hears of the reset');
  assert.equal(changed.branch_price, null);
  const detail = await api('GET', `/api/live/products/${product.id}`, { token: owner.token });
  assert.equal(detail.data.branchChanges[0].action, 'price_reset');

  // A manager's delete (also from an older app) only leaves their branch.
  const { shiftId, deviceId } = await startSelling(api, owner.token, main);
  const del = await push(manager, second, [{ kind: 'product', ...fields, sellingPrice: 21, isDeleted: true }]);
  assert.equal(del.data.results[0].ok, true, JSON.stringify(del.data));
  assert.equal(del.data.results[0].removedFromBranch, true);
  assert.equal((await priceIn(owner.token, second, product.id)).is_deleted, true);
  assert.equal((await priceIn(owner.token, main, product.id)).is_deleted, false);

  // Sales in the other branch keep going.
  const sale = await push(owner.token, main, [{
    kind: 'movement', id: crypto.randomUUID(), productId: product.id, delta: -1, reason: 'sale', shiftId, deviceId,
  }]);
  assert.equal(sale.data.results[0].ok, true, JSON.stringify(sale.data));

  // The removal push is safe to repeat, and a cashier cannot send it.
  const again = await push(manager, second, [{ kind: 'branchRemoval', id: crypto.randomUUID(), productId: product.id }]);
  assert.equal(again.data.results[0].ok, true);
  assert.equal(again.data.results[0].duplicate, true);

  // Adding the same product again in that branch carries it there again.
  const readd = await push(manager, second, [{
    kind: 'product', id: crypto.randomUUID(), name: product.name, category: 'Drinks',
    costPrice: 15, sellingPrice: 21, initialStock: 6,
  }]);
  assert.equal(readd.data.results[0].ok, true, JSON.stringify(readd.data));
  const back = await priceIn(owner.token, second, product.id);
  assert.equal(back.is_deleted, false);
  assert.equal(back.stock, 6);
  const log = (await api('GET', `/api/live/products/${product.id}`, { token: owner.token })).data.branchChanges;
  assert.deepEqual(log.slice(0, 2).map((c) => c.action), ['restored', 'removed']);
});

test('the owner removes one branch from a phone; a cashier cannot', async () => {
  const { owner, main, second, product } = await twoBranchStore();
  const email = `cashier-${unique()}@test.local`;
  await api('POST', '/api/users/invite', {
    token: owner.token, body: { email, fullName: 'Carlo', password: 'secret123', role: 'cashier', branchId: main },
  });
  const cashier = (await login(api, email, 'secret123')).data.accessToken;
  const refused = await push(cashier, main, [{ kind: 'branchRemoval', id: crypto.randomUUID(), productId: product.id }]);
  assert.equal(refused.data.results[0].ok, false);

  const res = await push(owner.token, main, [{ kind: 'branchRemoval', id: crypto.randomUUID(), productId: product.id }]);
  assert.equal(res.data.results[0].ok, true, JSON.stringify(res.data));
  assert.equal((await priceIn(owner.token, main, product.id)).is_deleted, true);
  assert.equal((await priceIn(owner.token, second, product.id)).is_deleted, false);
});

test('a new store price from the owner app replaces branch prices; a name edit does not', async () => {
  const { owner, second, product } = await twoBranchStore();
  await api('PUT', `/api/live/products/${product.id}/branches/${second}/price`, { token: owner.token, body: { sellingPrice: 22 } });
  await api('PUT', `/api/live/products/${product.id}`, { token: owner.token, body: { name: `${product.name} can` } });
  assert.equal((await priceIn(owner.token, second, product.id)).selling_price, 22);

  // Cost above a branch's own price is refused until that price changes.
  const cost = await api('PUT', `/api/live/products/${product.id}`, { token: owner.token, body: { costPrice: 23, sellingPrice: 25, resetBranchPrices: false } });
  assert.equal(cost.status, 200, 'a new store price resets the branch price, so the cost is fine');
  assert.equal((await priceIn(owner.token, second, product.id)).selling_price, 25);

  await api('PUT', `/api/live/products/${product.id}/branches/${second}/price`, { token: owner.token, body: { sellingPrice: 24 } });
  const tooHigh = await api('PUT', `/api/live/products/${product.id}`, { token: owner.token, body: { costPrice: 24.5 } });
  assert.equal(tooHigh.status, 422);
  assert.match(tooHigh.data.error || tooHigh.data.message, /Surigao/);
});
