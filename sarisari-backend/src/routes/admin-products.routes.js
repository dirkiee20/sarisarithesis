const express = require('express');
const pool = require('../config/database');
const { getLimit, getPlan } = require('../config/plans');
const { authenticateAdmin } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { findBranch, httpError, isUuid } = require('../services/branch-scope');
const {
  LOW_STOCK,
  canonicalProductId,
  changeStock,
  createProduct,
  deleteProduct,
  ownerProduct,
  parseProductImage,
  productInput,
  removeProductImage,
  saveProductImage,
  stockMovements,
  updateProduct,
} = require('../services/live-catalog');
const {
  adminChangesFor,
  diffProduct,
  recordAdminProductChange,
} = require('../services/admin-product-changes.service');

/**
 * A store's products, opened from one of its branches in the admin web.
 *
 * A platform admin can do here what the owner app does: add, edit and remove
 * products, set prices, change pictures and set or adjust a branch's stock.
 * The writes go through the same code as the owner app's (live-catalog), so
 * cashier phones get them on their next pull, and stock moves only by
 * recorded amounts, which keeps offline sales adding up. Every change is
 * kept with the admin's name and told to the owner as a notice.
 *
 * Prices, names and pictures are shared by every branch of the store; stock
 * is per branch.
 */
const router = express.Router();

/** Loads the store (req.store) or answers 404. */
async function loadStore(req, _res, next) {
  try {
    if (!isUuid(req.params.tenantId)) throw httpError(404, 'Store not found');
    const result = await pool.query(
      'SELECT id, business_name, subscription_tier, subscription_status FROM tenants WHERE id = $1',
      [req.params.tenantId]
    );
    if (!result.rows[0]) throw httpError(404, 'Store not found');
    req.store = result.rows[0];
    next();
  } catch (err) {
    next(err);
  }
}

async function branchOf(req, branchId, { mustBeOpen = false } = {}) {
  if (!isUuid(branchId)) throw httpError(404, 'Branch not found');
  const branch = await findBranch(req.store.id, branchId);
  if (!branch) throw httpError(404, 'Branch not found');
  if (mustBeOpen && !branch.is_active) throw httpError(403, 'This branch is closed. Reopen it before changing its stock.');
  return branch;
}

async function productOf(req) {
  const productId = await canonicalProductId(pool, req.store.id, req.params.productId);
  const product = productId && (await ownerProduct(req.store.id, productId));
  if (!product || product.is_deleted) throw httpError(404, 'Product not found');
  return product;
}

// Every route: a signed-in platform admin, and a store that exists.
const guard = [authenticateAdmin, loadStore];

const record = (req, fields) =>
  recordAdminProductChange({ tenantId: req.store.id, admin: req.admin, ...fields });

/**
 * GET /api/admin/tenants/:tenantId/branches/:branchId/products?search=&category=&stock=low|out
 * The store's products with this branch's stock and sales.
 */
router.get(
  '/tenants/:tenantId/branches/:branchId/products',
  guard,
  asyncHandler(async (req, res) => {
    const branch = await branchOf(req, req.params.branchId);
    const result = await pool.query(
      `SELECT p.id, p.name, p.category, p.barcode, p.description,
              p.cost_price::float, COALESCE(bs.selling_price, p.selling_price)::float AS selling_price,
              p.selling_price::float AS store_price, bs.selling_price IS NOT NULL AS branch_price,
              p.image_updated_at, p.updated_at,
              COALESCE(bs.stock, 0)::int AS stock, bs.stock IS NOT NULL AS tracked,
              COALESCE(sold.units, 0)::int AS units_sold_30d,
              sold.last_sold_at,
              u.full_name AS updated_by_name,
              last_admin.admin_name AS admin_changed_by,
              last_admin.created_at AS admin_changed_at
       FROM live_products p
       JOIN branch_stock bs ON bs.product_id = p.id AND NOT bs.is_removed AND bs.branch_id = $2
       LEFT JOIN users u ON u.id = p.updated_by
       LEFT JOIN LATERAL (
         SELECT -SUM(m.delta) AS units, MAX(m.occurred_at) AS last_sold_at
         FROM stock_movements m
         WHERE m.branch_id = $2 AND m.product_id = p.id AND m.reason = 'sale'
           AND m.occurred_at >= NOW() - INTERVAL '30 days'
       ) sold ON TRUE
       LEFT JOIN LATERAL (
         SELECT c.admin_name, c.created_at FROM admin_product_changes c
         WHERE c.product_id = p.id ORDER BY c.created_at DESC LIMIT 1
       ) last_admin ON TRUE
       WHERE p.tenant_id = $1 AND NOT p.is_deleted
       ORDER BY LOWER(p.name)`,
      [req.store.id, branch.id]
    );

    const all = result.rows.map((p) => ({
      ...p,
      stock_status: p.stock <= 0 ? 'out' : p.stock <= LOW_STOCK ? 'low' : 'ok',
      // The newest edit: an admin's, or else whoever in the store saved it last.
      last_changed:
        p.admin_changed_at && new Date(p.admin_changed_at) >= new Date(p.updated_at) - 2000
          ? { by: p.admin_changed_by, admin: true, at: p.admin_changed_at }
          : { by: p.updated_by_name, admin: false, at: p.updated_at },
    }));
    const { search, category, stock } = req.query;
    const needle = String(search || '').trim().toLowerCase();
    const products = all.filter((p) =>
      (!needle || p.name.toLowerCase().includes(needle) || (p.barcode || '').toLowerCase().includes(needle))
      && (!category || p.category === category)
      && (stock !== 'low' || p.stock_status === 'low')
      && (stock !== 'out' || p.stock_status === 'out'));

    const limit = getLimit(req.store.subscription_tier, 'maxProducts');
    res.json({
      store: { id: req.store.id, name: req.store.business_name, tier: req.store.subscription_tier },
      branch: { id: branch.id, name: branch.name, isActive: branch.is_active, isMain: branch.is_main },
      products,
      categories: [...new Set(all.map((p) => p.category))].sort(),
      totals: {
        products: all.length,
        units: all.reduce((s, p) => s + Math.max(p.stock, 0), 0),
        lowStock: all.filter((p) => p.stock_status === 'low').length,
        outOfStock: all.filter((p) => p.stock_status === 'out').length,
        retailValue: Math.round(all.reduce((s, p) => s + Math.max(p.stock, 0) * p.selling_price, 0) * 100) / 100,
        unitsSold30d: all.reduce((s, p) => s + p.units_sold_30d, 0),
      },
      lowStockThreshold: LOW_STOCK,
      productLimit: limit ?? null,
    });
  })
);

/**
 * POST /api/admin/tenants/:tenantId/branches/:branchId/products
 * { name, category, barcode?, description?, costPrice, sellingPrice, stock? }
 * Adds a product to the store, with its starting stock in this branch.
 */
router.post(
  '/tenants/:tenantId/branches/:branchId/products',
  guard,
  asyncHandler(async (req, res) => {
    const branch = await branchOf(req, req.params.branchId, { mustBeOpen: true });
    const input = productInput(req.body || {});
    const quantity = Math.round(Number(req.body?.stock ?? 0));
    if (!Number.isFinite(quantity) || quantity < 0) throw httpError(422, 'Stock must be zero or more.');

    const limit = getLimit(req.store.subscription_tier, 'maxProducts');
    if (limit !== null && limit !== undefined) {
      const count = await pool.query(
        'SELECT COUNT(*)::int AS n FROM live_products WHERE tenant_id = $1 AND NOT is_deleted',
        [req.store.id]
      );
      if (count.rows[0].n >= limit) {
        const plan = getPlan(req.store.subscription_tier);
        throw httpError(402, `This store is on the ${plan.name} plan, which allows up to ${limit} products. Change its plan to add more.`);
      }
    }

    const id = await createProduct({ tenantId: req.store.id, adminId: req.admin.id }, input,
      [{ branchId: branch.id, quantity }]);
    await record(req, { productId: id, branchId: branch.id, branchName: branch.name, productName: input.name, action: 'created' });
    res.status(201).json({ product: await ownerProduct(req.store.id, id) });
  })
);

/**
 * GET /api/admin/tenants/:tenantId/products/:productId?branchId=
 * One product with each branch's stock, the branch's stock history and the
 * changes admins made to it.
 */
router.get(
  '/tenants/:tenantId/products/:productId',
  guard,
  asyncHandler(async (req, res) => {
    const product = await productOf(req);
    const branchId = req.query.branchId ? (await branchOf(req, req.query.branchId)).id : null;
    const [movements, adminChanges] = await Promise.all([
      stockMovements(product.id, branchId, { limit: 30 }),
      adminChangesFor(req.store.id, product.id),
    ]);
    res.json({ product, movements, adminChanges });
  })
);

/** PUT /api/admin/tenants/:tenantId/products/:productId — name, category, barcode, description, prices. */
router.put(
  '/tenants/:tenantId/products/:productId',
  guard,
  asyncHandler(async (req, res) => {
    const product = await productOf(req);
    const { before, after } = await updateProduct(req.store.id, product.id, req.body || {}, { adminId: req.admin.id });
    await record(req, {
      productId: product.id,
      productName: after.name,
      action: 'updated',
      changes: diffProduct(before, after),
    });
    res.json({ product: after });
  })
);

// Keep the store-wide catalog entry, other branches and historical sales.
router.delete(
  '/tenants/:tenantId/branches/:branchId/products/:productId',
  guard,
  asyncHandler(async (req, res) => {
    const branch = await branchOf(req, req.params.branchId, { mustBeOpen: true });
    const product = await productOf(req);
    const { before } = await changeStock(
      { tenantId: req.store.id, adminId: req.admin.id }, branch.id, product.id,
      { note: 'Removed from branch' }, { remove: true }
    );
    await record(req, {
      productId: product.id, productName: product.name, action: 'branch_removed',
      branchId: branch.id, branchName: branch.name,
      changes: [{ field: 'stock', from: before, to: 0 }],
    });
    res.json({ removed: true, branchId: branch.id });
  })
);

/** DELETE /api/admin/tenants/:tenantId/products/:productId — removes it from every branch. */
router.delete(
  '/tenants/:tenantId/products/:productId',
  guard,
  asyncHandler(async (req, res) => {
    const product = await productOf(req);
    await deleteProduct(req.store.id, product.id);
    await record(req, { productId: product.id, productName: product.name, action: 'deleted' });
    res.json({ deleted: true });
  })
);

/**
 * POST /api/admin/tenants/:tenantId/products/:productId/stock
 * { branchId, count } sets the counted stock, or { branchId, delta, reason, note? }
 * adds or removes units. Recorded as a stock movement either way.
 */
router.post(
  '/tenants/:tenantId/products/:productId/stock',
  guard,
  asyncHandler(async (req, res) => {
    const product = await productOf(req);
    const branch = await branchOf(req, req.body?.branchId, { mustBeOpen: true });
    const result = await changeStock({ tenantId: req.store.id, adminId: req.admin.id }, branch.id, product.id, req.body || {});
    if (result.delta) {
      await record(req, {
        productId: product.id,
        branchId: branch.id,
        branchName: branch.name,
        productName: product.name,
        action: 'stock',
        changes: [{ field: 'stock', label: 'stock', from: result.before, to: result.stock, reason: result.reason }],
      });
    }
    res.json({ branchId: branch.id, stock: result.stock, delta: result.delta });
  })
);

/** PUT /api/admin/tenants/:tenantId/products/:productId/image { image: "data:image/...;base64,..." } */
router.put(
  '/tenants/:tenantId/products/:productId/image',
  guard,
  asyncHandler(async (req, res) => {
    const product = await productOf(req);
    await saveProductImage(req.store.id, product.id, parseProductImage(req.body?.image));
    await record(req, { productId: product.id, productName: product.name, action: 'image_set' });
    res.json({ product: await ownerProduct(req.store.id, product.id) });
  })
);

/** DELETE /api/admin/tenants/:tenantId/products/:productId/image */
router.delete(
  '/tenants/:tenantId/products/:productId/image',
  guard,
  asyncHandler(async (req, res) => {
    const product = await productOf(req);
    if (!product.image_updated_at) return res.json({ product });
    await removeProductImage(req.store.id, product.id);
    await record(req, { productId: product.id, productName: product.name, action: 'image_removed' });
    res.json({ product: await ownerProduct(req.store.id, product.id) });
  })
);

/** GET /api/admin/tenants/:tenantId/products/:productId/image — the picture's bytes. */
router.get(
  '/tenants/:tenantId/products/:productId/image',
  guard,
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.store.id, req.params.productId);
    if (!productId) throw httpError(404, 'Product not found');
    const result = await pool.query(
      'SELECT mime, image FROM live_product_images WHERE product_id = $1 AND tenant_id = $2',
      [productId, req.store.id]
    );
    if (result.rows.length === 0) throw httpError(404, 'This product has no picture.');
    res.set('Content-Type', result.rows[0].mime);
    res.set('Cache-Control', 'private, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(result.rows[0].image);
  })
);

module.exports = router;
