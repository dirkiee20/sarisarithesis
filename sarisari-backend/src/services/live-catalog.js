const crypto = require('crypto');
const pool = require('../config/database');
const { httpError, isUuid } = require('./branch-scope');

/**
 * The shared product catalog (live_products) and each branch's stock
 * (branch_stock), as changed by the owner app and by platform admins.
 *
 * Every write bumps `seq` from live_change_seq, so cashier phones pick the
 * change up on their next pull (GET /api/live/changes) whoever made it.
 * Stock only ever moves by a recorded delta (stock_movements), never by
 * overwriting the number, so sales a phone made offline still add up when
 * they arrive later.
 */

const LOW_STOCK = 10;
// Reasons an owner, manager or admin can give for changing stock by hand.
const OWNER_STOCK_REASONS = ['restock', 'adjustment', 'damaged', 'expired', 'return'];
// How the owner app names a stock change or product edit an admin made.
const ADMIN_ACTOR_LABEL = 'RetailPro team';
const duplicateMessage = 'Another product already uses that name (in this category) or barcode.';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const text = (value, max = 200) => {
  if (value === undefined || value === null) return null;
  const s = String(value).trim().slice(0, max);
  return s || null;
};

async function canonicalProductId(db, tenantId, id) {
  if (!isUuid(id)) return null;
  const result = await db.query(
    `SELECT p.id FROM live_products p
     LEFT JOIN live_product_aliases a ON a.product_id = p.id AND a.alias_id = $1
     WHERE p.tenant_id = $2 AND (p.id = $1 OR a.alias_id = $1)
     LIMIT 1`,
    [id, tenantId]
  );
  return result.rows[0]?.id || null;
}

async function ensureStockRow(db, tenantId, branchId, productId, initialStock) {
  await db.query(
    `INSERT INTO branch_stock (branch_id, product_id, tenant_id, stock)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (branch_id, product_id) DO NOTHING`,
    [branchId, productId, tenantId, Math.max(0, Math.round(Number(initialStock) || 0))]
  );
}

/** The product form's fields, checked. `partial` keeps only the ones sent. */
function productInput(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('name')) {
    out.name = text(body.name, 120);
    if (!out.name) throw httpError(422, 'Product name is required.');
  }
  if (!partial || has('category')) out.category = text(body.category, 60) || 'General';
  if (!partial || has('barcode')) out.barcode = text(body.barcode, 64);
  if (!partial || has('description')) out.description = text(body.description, 500);
  for (const [key, label] of [['costPrice', 'Cost price'], ['sellingPrice', 'Selling price']]) {
    if (partial && !has(key)) continue;
    const n = Number(body[key]);
    if (!Number.isFinite(n) || n < 0) throw httpError(422, `${label} must be zero or more.`);
    out[key] = money(n);
  }
  if (out.costPrice !== undefined && out.sellingPrice !== undefined && out.sellingPrice < out.costPrice) {
    throw httpError(422, 'Selling price should not be lower than cost price.');
  }
  return out;
}

/**
 * Records a stock change and applies it to the branch's count.
 * `actor` is { tenantId, userId } for store staff or { tenantId, adminId }
 * for a platform admin.
 */
async function moveStock(db, actor, { branchId, productId, delta, reason, reference }) {
  if (!delta) return null;
  await ensureStockRow(db, actor.tenantId, branchId, productId, 0);
  await db.query(
    `INSERT INTO stock_movements
       (id, tenant_id, branch_id, product_id, delta, reason, reference, user_id, admin_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
    [crypto.randomUUID(), actor.tenantId, branchId, productId, delta, reason, reference || null,
      actor.userId || null, actor.adminId || null]
  );
  const result = await db.query(
    `UPDATE branch_stock SET stock = stock + $3, updated_at = NOW(), seq = nextval('live_change_seq')
     WHERE branch_id = $1 AND product_id = $2 RETURNING stock`,
    [branchId, productId, delta]
  );
  return result.rows[0].stock;
}

/**
 * Sets a branch's stock to a counted number ({ count }) or adds/removes units
 * ({ delta, reason }). Both are recorded as one stock movement. Returns
 * { stock, delta, reason }. Runs in its own transaction.
 */
async function changeStock(actor, branchId, productId, body = {}, { remove = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (!remove) await ensureStockRow(client, actor.tenantId, branchId, productId, 0);
    const current = await client.query(
      'SELECT stock, is_removed FROM branch_stock WHERE branch_id = $1 AND product_id = $2 AND tenant_id = $3 FOR UPDATE',
      [branchId, productId, actor.tenantId]
    );
    if (!current.rowCount || (remove && current.rows[0].is_removed)) {
      throw httpError(404, 'This branch does not carry the product.');
    }
    let delta;
    let reason;
    if (remove) {
      delta = -current.rows[0].stock;
      reason = 'adjustment';
    } else if (body.count !== undefined && body.count !== null && body.count !== '') {
      const count = Math.round(Number(body.count));
      if (!Number.isFinite(count) || count < 0) throw httpError(422, 'Count must be zero or more.');
      delta = count - current.rows[0].stock;
      reason = 'adjustment';
    } else {
      delta = Math.round(Number(body.delta));
      if (!Number.isFinite(delta) || delta === 0) throw httpError(422, 'Enter how many units to add or remove.');
      reason = OWNER_STOCK_REASONS.includes(body.reason) ? body.reason : delta > 0 ? 'restock' : 'adjustment';
    }
    const stock = delta
      ? await moveStock(client, actor, { branchId, productId, delta, reason, reference: text(body.note, 80) })
      : current.rows[0].stock;
    // Explicit stock changes can reassign a product. Queued device movements
    // use a separate path and cannot undo a removal.
    if (remove || current.rows[0].is_removed) {
      await client.query(
        `UPDATE branch_stock SET is_removed = $3, updated_at = NOW(), seq = nextval('live_change_seq')
         WHERE branch_id = $1 AND product_id = $2`,
        [branchId, productId, remove]
      );
    }
    await client.query('COMMIT');
    return { stock, delta, reason, before: current.rows[0].stock };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Adds a product to the store's catalog with its starting stock in each
 * branch listed (lines: [{ branchId, quantity }]). Returns the new id.
 */
async function createProduct(actor, input, lines) {
  const id = crypto.randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO live_products
         (id, tenant_id, name, category, barcode, description, cost_price, selling_price, is_deleted, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, $9)`,
      [id, actor.tenantId, input.name, input.category, input.barcode, input.description,
        input.costPrice, input.sellingPrice, actor.userId || null]
    );
    for (const { branchId, quantity } of lines) {
      await ensureStockRow(client, actor.tenantId, branchId, id, 0);
      await moveStock(client, actor, { branchId, productId: id, delta: quantity, reason: 'initial' });
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') throw httpError(409, duplicateMessage);
    throw err;
  } finally {
    client.release();
  }
  return id;
}

/** One product with each branch's stock. */
async function ownerProduct(tenantId, productId) {
  const result = await pool.query(
    `SELECT p.id, p.name, p.category, p.barcode, p.description, p.is_deleted,
            p.cost_price::float, p.selling_price::float,
            p.image_updated_at,
            COALESCE(SUM(bs.stock), 0)::int AS stock,
            COALESCE(JSON_AGG(JSON_BUILD_OBJECT('branchId', b.id, 'branchName', b.name, 'isActive', b.is_active, 'stock', bs.stock)
              ORDER BY b.is_main DESC, b.name) FILTER (WHERE bs.branch_id IS NOT NULL), '[]') AS branches
     FROM live_products p
     LEFT JOIN branch_stock bs ON bs.product_id = p.id AND NOT bs.is_removed
     LEFT JOIN branches b ON b.id = bs.branch_id
     WHERE p.id = $1 AND p.tenant_id = $2
     GROUP BY p.id`,
    [productId, tenantId]
  );
  return result.rows[0] || null;
}

/**
 * Why a product's stock moved, newest first: in one branch, or all when
 * branchId is empty. A change an admin made shows as ADMIN_ACTOR_LABEL.
 */
async function stockMovements(productId, branchId = null, { limit = 100 } = {}) {
  const params = [productId, ADMIN_ACTOR_LABEL, limit];
  let branchFilter = '';
  if (branchId) {
    params.push(branchId);
    branchFilter = `AND m.branch_id = $${params.length}`;
  }
  const result = await pool.query(
    `SELECT m.id, m.delta, m.reason, m.reference, m.occurred_at, b.name AS branch_name,
            COALESCE(u.full_name, CASE WHEN m.admin_id IS NOT NULL THEN $2 END) AS user_name,
            m.admin_id IS NOT NULL AS by_admin
     FROM stock_movements m
     JOIN branches b ON b.id = m.branch_id
     LEFT JOIN users u ON u.id = m.user_id
     WHERE m.product_id = $1 ${branchFilter}
     ORDER BY m.occurred_at DESC
     LIMIT $3`,
    params
  );
  return result.rows;
}

const IMAGE_TYPES = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/webp': [0x52, 0x49, 0x46, 0x46],
};
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** A product picture sent as a data URL ("data:image/jpeg;base64,..."). */
function parseProductImage(value) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(value || ''));
  if (!match) throw httpError(422, 'The picture must be a JPG, PNG or WebP image.');
  const data = Buffer.from(match[2], 'base64');
  if (data.length === 0) throw httpError(422, 'The picture is empty.');
  if (data.length > MAX_IMAGE_BYTES) throw httpError(413, 'The picture is too large. Use one under 2 MB.');
  if (!IMAGE_TYPES[match[1]].every((byte, i) => data[i] === byte)) {
    throw httpError(422, 'The picture file is not a valid image.');
  }
  return { mime: match[1], data };
}

/** Saves a product's picture and tells phones to fetch it again. */
async function saveProductImage(tenantId, productId, { mime, data }, { userId = null } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO live_product_images (product_id, tenant_id, mime, image, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (product_id) DO UPDATE SET mime = EXCLUDED.mime, image = EXCLUDED.image, updated_at = NOW()`,
      [productId, tenantId, mime, data]
    );
    await client.query(
      `UPDATE live_products SET image_updated_at = NOW(), updated_by = $3, updated_at = NOW(),
              seq = nextval('live_change_seq')
       WHERE id = $1 AND tenant_id = $2`,
      [productId, tenantId, userId]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function removeProductImage(tenantId, productId, { userId = null } = {}) {
  await pool.query('DELETE FROM live_product_images WHERE product_id = $1 AND tenant_id = $2', [productId, tenantId]);
  await pool.query(
    `UPDATE live_products SET image_updated_at = NULL, updated_by = $3, updated_at = NOW(),
            seq = nextval('live_change_seq')
     WHERE id = $1 AND tenant_id = $2`,
    [productId, tenantId, userId]
  );
}

/**
 * Changes a product's name, category, barcode, description or prices.
 * Fields left out keep their value. Returns { before, after } (the product
 * rows), or throws 404/409/422.
 */
async function updateProduct(tenantId, productId, body, { userId = null } = {}) {
  const current = await ownerProduct(tenantId, productId);
  if (!current || current.is_deleted) throw httpError(404, 'Product not found');
  const input = productInput(body || {}, { partial: true });
  const merged = {
    name: input.name ?? current.name,
    category: input.category ?? current.category,
    barcode: input.barcode !== undefined ? input.barcode : current.barcode,
    description: input.description !== undefined ? input.description : current.description,
    costPrice: input.costPrice ?? current.cost_price,
    sellingPrice: input.sellingPrice ?? current.selling_price,
  };
  if (merged.sellingPrice < merged.costPrice) {
    throw httpError(422, 'Selling price should not be lower than cost price.');
  }
  try {
    await pool.query(
      `UPDATE live_products SET
         name = $3, category = $4, barcode = $5, description = $6,
         cost_price = $7, selling_price = $8, updated_by = $9,
         updated_at = NOW(), seq = nextval('live_change_seq')
       WHERE id = $1 AND tenant_id = $2`,
      [productId, tenantId, merged.name, merged.category, merged.barcode, merged.description,
        merged.costPrice, merged.sellingPrice, userId]
    );
  } catch (err) {
    if (err.code === '23505') throw httpError(409, duplicateMessage);
    throw err;
  }
  return { before: current, after: await ownerProduct(tenantId, productId) };
}

/** Removes a product from every branch's phones (kept for past sales). */
async function deleteProduct(tenantId, productId, { userId = null } = {}) {
  await pool.query(
    `UPDATE live_products SET is_deleted = TRUE, updated_by = $3, updated_at = NOW(),
            seq = nextval('live_change_seq')
     WHERE id = $1 AND tenant_id = $2`,
    [productId, tenantId, userId]
  );
}

module.exports = {
  ADMIN_ACTOR_LABEL,
  LOW_STOCK,
  OWNER_STOCK_REASONS,
  canonicalProductId,
  changeStock,
  createProduct,
  deleteProduct,
  duplicateMessage,
  ensureStockRow,
  money,
  moveStock,
  ownerProduct,
  parseProductImage,
  productInput,
  removeProductImage,
  saveProductImage,
  stockMovements,
  text,
  updateProduct,
};
