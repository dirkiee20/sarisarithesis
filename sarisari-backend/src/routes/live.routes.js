const express = require('express');
const pool = require('../config/database');
const { getLimit, getPlan } = require('../config/plans');
const { upgradeError } = require('../middleware/plan.middleware');
const { authenticate, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const {
  findBranch,
  getMainBranchId,
  httpError,
  isUuid,
  resolveBranchScope,
} = require('../services/branch-scope');
const { saveCreditItems } = require('../services/utang-items');
const {
  customerHistory,
  customerRows,
  forceCloseShift,
  receivables,
  shiftHistory,
} = require('../services/store-records.service');
const {
  LOW_STOCK,
  branchChanges,
  canonicalProductId,
  changeStock,
  changeStockIn,
  createProduct,
  deleteProduct,
  ensureStockRow,
  money,
  ownerProduct,
  parseProductImage,
  productInput,
  removeFromBranch,
  removeProductImage,
  resetBranchPrices,
  saveProductImage,
  setBranchPrice,
  stockMovements,
  text,
  updateProduct,
} = require('../services/live-catalog');

/**
 * Live branch data shared by the phones in a branch: products and stock,
 * utang customers and entries, and cashier shifts.
 *
 * Phones push changes (POST /push) as soon as they happen and pull
 * everything changed since their last cursor (GET /changes) every few
 * seconds. Every pushed item carries an id the phone generated, so a retry
 * after a dropped connection is harmless.
 */
const router = express.Router();
const { permit, allowed, record, auditRequests } = require('../services/staff-access');
router.use(authenticate);
router.post('/classify', permit('products'),
  require('express-rate-limit')({windowMs:60000, limit:30, keyGenerator:req=>req.user.id}),
  asyncHandler(async (req,res) => {
    const category = await require('../services/product-category').classifyProduct(req.body);
    res.json({category});
  }));
router.use(auditRequests);
router.use(['/shifts','/customers','/receivables'], (req,res,next) =>
  req.user.role === 'inventory' ? res.status(403).json({error:'Sales access required.'}) : next());
router.use('/products', (req,res,next) => {
  if (req.method !== 'GET' && req.user.role !== 'owner' &&
      (req.body?.taxMode !== undefined || req.body?.benefitEligible !== undefined))
    return res.status(403).json({error:'Only the owner can change tax and discount rules.'});
  next();
});

// Rows are numbered when written but become visible when their transaction
// commits, so a pull re-reads a little behind its cursor. Applying a row twice
// is harmless.
const PULL_OVERLAP = 100;
const ENTRY_TYPES = ['credit', 'payment'];
const STOCK_REASONS = ['sale', 'restock', 'adjustment', 'initial', 'return', 'damaged', 'expired', 'transfer'];

const when = (value) => {
  const d = value ? new Date(value) : new Date();
  return Number.isNaN(d.getTime()) || d.getTime() > Date.now() + 5 * 60 * 1000 ? new Date() : d;
};

/**
 * The branch a phone works in: staff always their own branch, an owner the
 * branch the phone is set to (branchId), else the main branch.
 */
async function resolveLiveBranch(req, _res, next) {
  try {
    let branchId;
    if (req.user.role !== 'owner') {
      branchId = req.user.branch_id || (await getMainBranchId(req.tenantId));
    } else {
      const requested = req.body?.branchId || req.query.branchId;
      branchId = requested ? String(requested) : await getMainBranchId(req.tenantId);
    }
    const branch = await findBranch(req.tenantId, branchId);
    if (!branch) throw httpError(404, 'Branch not found');
    if (!branch.is_active) throw httpError(403, 'This branch is closed.');
    req.liveBranch = branch;
    next();
  } catch (err) {
    next(err);
  }
}

async function shiftIdFor(db, tenantId, value) {
  if (!isUuid(value)) return null;
  const result = await db.query('SELECT id FROM shifts WHERE id = $1 AND tenant_id = $2', [value, tenantId]);
  return result.rows[0]?.id || null;
}

// ── Push items ──────────────────────────────────────────────────────────────

/** Cashiers sell; managers and the owner change products, prices and stock. */
const canManage = user => allowed(user, 'products');
// The only stock change a cashier's phone makes: selling.
const CASHIER_STOCK_REASONS = ['sale'];

async function applyProduct(db, req, item) {
  if (!canManage(req.user)) {
    throw httpError(403, 'Product maintenance access required.');
  }
  const tenantId = req.tenantId;
  const branchId = req.liveBranch.id;
  if (!isUuid(item.id)) throw httpError(400, 'Product id must be a UUID');
  const name = text(item.name, 120);
  if (!name) throw httpError(400, 'Product name is required');
  const category = text(item.category, 60) || 'General';
  const barcode = text(item.barcode, 64);
  const fields = [
    name,
    category,
    barcode,
    text(item.description, 500),
    money(item.costPrice),
    money(item.sellingPrice),
    Boolean(item.isDeleted),
    req.user.id,
  ];

  const existingId = await canonicalProductId(db, tenantId, item.id);
  if (existingId) {
    const actor = { tenantId, userId: req.user.id };
    // Only the owner deletes a product from every branch. A manager's delete
    // (also from an older app) takes it off their own branch only.
    if (item.isDeleted && req.user.role !== 'owner') {
      await removeIfCarried(db, actor, branchId, existingId);
      return { id: item.id, productId: existingId, removedFromBranch: true };
    }
    const current = await db.query(
      `SELECT p.selling_price::float AS store_price, bs.selling_price::float AS branch_price
       FROM live_products p
       LEFT JOIN branch_stock bs ON bs.product_id = p.id AND bs.branch_id = $2 AND NOT bs.is_removed
       WHERE p.id = $1`,
      [existingId, branchId]
    );
    const { store_price: storePrice, branch_price: branchPrice } = current.rows[0] || {};
    const sent = fields[5];
    // priceScope says where a new price applies. Without it (older apps, or
    // the price was not touched) an unchanged branch price stays as it is
    // and a changed price is the store's, as before.
    let nextStorePrice = storePrice ?? sent;
    let nextBranchPrice;
    let resetBranches = false;
    if (item.priceScope === 'branch') {
      nextBranchPrice = sent;
    } else if (item.priceScope === 'store') {
      nextStorePrice = sent;
      resetBranches = true;
    } else if (branchPrice !== null && branchPrice !== undefined && money(branchPrice) === sent) {
      // The phone shows the branch price; nothing changed.
    } else if (storePrice === undefined || money(storePrice) !== sent) {
      nextStorePrice = sent;
      resetBranches = true;
    }
    fields[5] = nextStorePrice;
    // A queued edit from an offline phone must not undo a catalog deletion.
    const updated = await db.query(
      `UPDATE live_products SET
         name = $3, category = $4, barcode = COALESCE($5, barcode), description = $6,
         cost_price = $7, selling_price = $8, is_deleted = $9, updated_by = $10,
         updated_at = NOW(), seq = nextval('live_change_seq')
       WHERE id = $1 AND tenant_id = $2 AND NOT is_deleted`,
      [existingId, tenantId, ...fields]
    );
    if (!updated.rowCount && !item.isDeleted) throw httpError(409, 'This product was deleted.');
    if (item.isDeleted) return { id: item.id, productId: existingId };
    if (resetBranches) await resetBranchPrices(db, actor, existingId, nextStorePrice);
    await ensureStockRow(db, tenantId, branchId, existingId, item.initialStock);
    if (nextBranchPrice !== undefined) await setBranchPrice(db, actor, branchId, existingId, nextBranchPrice);
    return { id: item.id, productId: existingId };
  }

  // Same product created on another phone first? Keep that one.
  const match = await db.query(
    `SELECT id, name, barcode FROM live_products
     WHERE tenant_id = $1 AND NOT is_deleted
       AND (($2::text IS NOT NULL AND barcode = $2)
            OR (LOWER(name) = LOWER($3) AND LOWER(category) = LOWER($4)))
     ORDER BY (barcode = $2) DESC NULLS LAST, created_at
     LIMIT 1`,
    [tenantId, barcode, name, category]
  );
  if (match.rows[0]) {
    if (barcode && match.rows[0].barcode === barcode && match.rows[0].name.toLowerCase() !== name.toLowerCase()) {
      throw httpError(409, 'Another product already uses that barcode.');
    }
    const productId = match.rows[0].id;
    await db.query(
      `INSERT INTO live_product_aliases (alias_id, product_id) VALUES ($1, $2)
       ON CONFLICT (alias_id) DO NOTHING`,
      [item.id, productId]
    );
    const carried = await db.query(
      'SELECT is_removed FROM branch_stock WHERE branch_id = $1 AND product_id = $2',
      [branchId, productId]
    );
    if (carried.rows[0]?.is_removed) {
      // Added again in a branch that had removed it: it is carried there again.
      await changeStockIn(db, { tenantId, userId: req.user.id }, branchId, productId,
        { count: Math.max(0, Math.round(Number(item.initialStock) || 0)), note: 'Added back to branch' });
    } else {
      await ensureStockRow(db, tenantId, branchId, productId, item.initialStock);
    }
    // Make phones that already have it pull the alias.
    await db.query(`UPDATE live_products SET seq = nextval('live_change_seq') WHERE id = $1`, [productId]);
    return { id: item.id, productId };
  }

  if (item.isDeleted) return { id: item.id, productId: null };
  fields[2] ||= require('../services/internal-barcode')();
  await db.query(
    `INSERT INTO live_products
       (id, tenant_id, name, category, barcode, description, cost_price, selling_price, is_deleted, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [item.id, tenantId, ...fields]
  );
  await ensureStockRow(db, tenantId, branchId, item.id, item.initialStock);
  return { id: item.id, productId: item.id };
}

/** Removes a product from a branch unless it is already gone there. */
async function removeIfCarried(db, actor, branchId, productId) {
  const row = await db.query(
    'SELECT is_removed FROM branch_stock WHERE branch_id = $1 AND product_id = $2',
    [branchId, productId]
  );
  if (!row.rowCount || row.rows[0].is_removed) return false;
  await removeFromBranch(db, actor, branchId, productId);
  return true;
}

/**
 * { kind: 'branchRemoval', id, productId }: stop selling a product in this
 * phone's branch only. Other branches, the catalog and past sales stay.
 */
async function applyBranchRemoval(db, req, item) {
  if (!canManage(req.user)) {
    throw httpError(403, 'Only a manager or the owner can remove products.');
  }
  const productId = await canonicalProductId(db, req.tenantId, item.productId);
  if (!productId) return { id: item.id, productId: null, duplicate: true };
  const removed = await removeIfCarried(db, { tenantId: req.tenantId, userId: req.user.id }, req.liveBranch.id, productId);
  return { id: item.id, productId, duplicate: !removed };
}

// Hold the shift row through the sale commit. Never discard a queued sale
// when the phone needs to reconnect under the correct shift.
async function requireSeller(db, req, item) {
  if (!allowed(req.user,'checkout')) throw httpError(403,'Checkout access required.');
  if (item.discount && !allowed(req.user,'discounts')) throw httpError(403,'Discount access required.');
  const match = await db.query(
    `SELECT id, online_checkout FROM shifts
     WHERE id = $1 AND branch_id = $2 AND user_id = $3
       AND ((status = 'open' AND (selling_device = $4 OR (legacy_sales AND $4 IS NULL)))
         -- A lost phone back online: its shift was closed without it.
         OR (status = 'closed' AND lost_device IS NOT NULL AND lost_device = $4))
     FOR SHARE`,
    [isUuid(item.shiftId) ? item.shiftId : null, req.liveBranch.id, req.user.id,
      isUuid(item.deviceId) ? item.deviceId : null]
  );
  // An approved sale may arrive after a disconnect. Consume each event ID
  // in the same transaction as its stock movement or credit entry.
  if (match.rows[0]?.online_checkout) {
    const approval = await db.query(
      `DELETE FROM shift_sale_approvals WHERE shift_id = $1 AND device_id = $2 AND item_id = $3`,
      [item.shiftId, item.deviceId, item.id]
    );
    if (!approval.rowCount) throw httpError(409, 'Get online approval before recording a manager sale.');
  }
  if (!match.rowCount) {
    const error = httpError(409, 'Sync from the selling device on its original shift.');
    error.retry = true;
    throw error;
  }
}

async function applyMovement(db, req, item) {
  if (!isUuid(item.id)) throw httpError(400, 'Movement id must be a UUID');
  const productId = await canonicalProductId(db, req.tenantId, item.productId);
  if (!productId) throw httpError(404, 'Unknown product');
  const delta = Math.round(Number(item.delta));
  if (!Number.isFinite(delta) || delta === 0) throw httpError(400, 'delta must be a non-zero whole number');
  const reason = STOCK_REASONS.includes(item.reason) ? item.reason : 'adjustment';
  if (reason === 'sale' && (delta >= 0 || !allowed(req.user,'checkout'))) throw httpError(403,'Checkout is not allowed.');
  if (!allowed(req.user, 'stock') && !CASHIER_STOCK_REASONS.includes(reason)) {
    throw httpError(403, 'Stock maintenance access required.');
  }

  const inserted = await db.query(
    `INSERT INTO stock_movements
       (id, tenant_id, branch_id, product_id, delta, reason, reference, user_id, shift_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      item.id, req.tenantId, req.liveBranch.id, productId, delta, reason,
      text(item.reference, 80), req.user.id,
      await shiftIdFor(db, req.tenantId, item.shiftId), when(item.occurredAt),
    ]
  );
  if (inserted.rowCount === 0) return { id: item.id, duplicate: true };

  if (reason === 'sale') await requireSeller(db, req, item);
  await ensureStockRow(db, req.tenantId, req.liveBranch.id, productId, 0);
  const stock = await db.query(
    `UPDATE branch_stock
     SET stock = CASE WHEN is_removed THEN 0 ELSE stock + $3 END, updated_at = NOW(), seq = nextval('live_change_seq')
     WHERE branch_id = $1 AND product_id = $2
     RETURNING stock`,
    [req.liveBranch.id, productId, delta]
  );
  return { id: item.id, productId, stock: stock.rows[0].stock };
}

async function applyCustomer(db, req, item) {
  if (!isUuid(item.id)) throw httpError(400, 'Customer id must be a UUID');
  const name = text(item.name, 80);
  if (!name) throw httpError(400, 'Customer name is required');
  const limit = item.creditLimit === null || item.creditLimit === undefined || item.creditLimit === ''
    ? null
    : money(item.creditLimit);
  const result = await db.query(
    `INSERT INTO credit_customers
       (id, tenant_id, branch_id, name, contact, note, credit_limit, is_archived, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, contact = EXCLUDED.contact, note = EXCLUDED.note,
       credit_limit = EXCLUDED.credit_limit, is_archived = EXCLUDED.is_archived,
       updated_at = NOW(), seq = nextval('live_change_seq')
     WHERE credit_customers.tenant_id = EXCLUDED.tenant_id
     RETURNING id`,
    [item.id, req.tenantId, req.liveBranch.id, name, text(item.contact, 40), text(item.note, 300),
      limit, Boolean(item.isArchived), req.user.id]
  );
  if (result.rowCount === 0) throw httpError(404, 'Unknown customer');
  return { id: item.id };
}

async function applyCreditEntry(db, req, item) {
  if (!isUuid(item.id)) throw httpError(400, 'Entry id must be a UUID');
  const customer = await db.query(
    'SELECT id, branch_id FROM credit_customers WHERE id = $1 AND tenant_id = $2',
    [item.customerId, req.tenantId]
  );
  if (!customer.rows[0]) throw httpError(404, 'Unknown customer');
  const type = ENTRY_TYPES.includes(item.type) ? item.type : null;
  if (!type) throw httpError(400, 'type must be credit or payment');
  const amount = money(item.amount);
  if (!(amount > 0)) throw httpError(400, 'amount must be more than zero');

  const inserted = await db.query(
    `INSERT INTO credit_entries
       (id, tenant_id, branch_id, customer_id, entry_type, amount, payment_method, reference, note,
        user_id, cashier_name, shift_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      item.id, req.tenantId, customer.rows[0].branch_id, item.customerId, type, amount,
      text(item.paymentMethod, 20), text(item.reference, 80), text(item.note, 300),
      req.user.id, req.user.full_name || null,
      await shiftIdFor(db, req.tenantId, item.shiftId), when(item.occurredAt),
    ]
  );
  if (inserted.rowCount && type === 'credit') {
    if (customer.rows[0].branch_id !== req.liveBranch.id) throw httpError(403, 'Customer belongs to another branch.');
    await requireSeller(db, req, item);
    // What the customer took on credit, so the store can list it later.
    await saveCreditItems(db, req.tenantId, item.id, item.items, canonicalProductId);
  }
  if (inserted.rowCount) {
    // The balance changed; phones re-pull the customer.
    await db.query(
      `UPDATE credit_customers SET updated_at = NOW(), seq = nextval('live_change_seq') WHERE id = $1`,
      [item.customerId]
    );
  }
  return { id: item.id, duplicate: inserted.rowCount === 0 };
}

const APPLY = {
  product: applyProduct,
  branchRemoval: applyBranchRemoval,
  customer: applyCustomer,
  movement: applyMovement,
  creditEntry: applyCreditEntry,
};

/**
 * POST /api/live/push
 * { branchId?, items: [{ kind: product|customer|movement|creditEntry, ...data }] }
 * Items apply in order, each on its own. Returns one result per item; a
 * rejected item has `error` and should not be retried as-is.
 */
router.post(
  '/push',
  resolveLiveBranch,
  asyncHandler(async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 500) : [];
    const results = [];
    const client = await pool.connect();
    try {
      for (const item of items) {
        const apply = APPLY[item?.kind];
        if (!apply) {
          results.push({ id: item?.id, ok: false, error: 'Unknown kind' });
          continue;
        }
        try {
          await client.query('BEGIN');
          if (req.user.role === 'inventory' && ['customer','creditEntry'].includes(item.kind))
            throw httpError(403,'Sales access required.');
          const result = await apply(client, req, item);
          if (!result.duplicate) {
            const action = item.kind === 'movement' ? item.reason || 'adjustment'
              : item.kind === 'product' ? (item.isDeleted ? 'Removed product' : 'Saved product')
              : item.kind === 'creditEntry' ? 'Credit ' + item.type : item.kind;
            let detail = item.kind === 'product' ? item.name : item.id;
            if (item.kind === 'movement') {
              const product = await client.query('SELECT name FROM live_products WHERE tenant_id=$1 AND id=$2',
                [req.tenantId, result.productId]);
              detail = [product.rows[0]?.name, item.delta + ' units', text(item.reference,80), text(item.discount,60)].filter(Boolean).join(' · ');
            }
            await record(client,req,action,detail);
          }
          await client.query('COMMIT');
          results.push({ ...result, ok: true });
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          const status = err.statusCode || (err.code === '23505' ? 409 : 500);
          if (status >= 500) console.error('live push item failed', item?.kind, err);
          results.push({
            id: item?.id,
            ok: false,
            retry: status >= 500 || err.retry === true,
            error: err.code === '23505' ? 'Another product already uses that name or barcode.' : err.message,
          });
        }
      }
    } finally {
      client.release();
    }
    res.json({ results });
  })
);

// ── Pull ────────────────────────────────────────────────────────────────────

/** A cashier's shift, or a manager's (the owner selling counts as a manager). */
const shiftKindFor = (user) => (['owner', 'manager'].includes(user.role) ? 'manager' : 'cashier');

// The cashier phone pulls every 10 seconds. Allow two missed check-ins
// plus network jitter. Presence never transfers a device's checkout.
const CHECKOUT_ONLINE = `(selling_device IS NOT NULL AND
  COALESCE(checkout_seen_at >= clock_timestamp() - INTERVAL '25 seconds', FALSE))`;
const OPEN_SHIFT_FIELDS = `id, branch_id, user_id, cashier_name, shift_kind, opening_cash::float, started_at, status, online_checkout, selling_device IS NOT NULL AS selling, ${CHECKOUT_ONLINE} AS checkout_online`;

/** Every open shift in the branch: at most one cashier's and one manager's. */
async function openShifts(branchId) {
  const result = await pool.query(
    `SELECT ${OPEN_SHIFT_FIELDS} FROM shifts
     WHERE branch_id = $1 AND status = 'open'
     ORDER BY shift_kind, started_at`,
    [branchId]
  );
  return result.rows;
}

/**
 * The open shift that matters to this user: their own, else the one holding
 * the drawer they would use (another cashier's for a cashier, another
 * manager's for a manager or the owner). Null when they can start one.
 */
async function openShift(branchId, user) {
  const open = await openShifts(branchId);
  return open.find((s) => s.user_id === user.id)
    || open.find((s) => s.shift_kind === shiftKindFor(user))
    || null;
}

/**
 * GET /api/live/changes?since=N&branchId=
 * Everything in this branch changed after `since`, and the new cursor.
 */
router.get(
  '/changes',
  resolveLiveBranch,
  asyncHandler(async (req, res) => {
    const since = Math.max(0, parseInt(req.query.since, 10) || 0);
    const from = Math.max(0, since - PULL_OVERLAP);
    const branchId = req.liveBranch.id;
    const t = req.tenantId;

    const device = req.get('X-Checkout-Device');
    if (isUuid(device) && shiftKindFor(req.user) === 'cashier') {
      await pool.query(
        `UPDATE shifts SET checkout_seen_at = clock_timestamp()
         WHERE branch_id = $1 AND user_id = $2 AND status = 'open'
           AND shift_kind = 'cashier' AND selling_device = $3`,
        [branchId, req.user.id, device]
      );
    }

    const [products, aliases, customers, entries, open, initialized] = await Promise.all([
      pool.query(
        `SELECT p.id, p.name, p.category, p.barcode, p.description,
                p.tax_mode, p.benefit_eligible, p.cost_price::float, COALESCE(bs.selling_price, p.selling_price)::float AS selling_price,
                p.selling_price::float AS store_price, bs.selling_price::float AS branch_price,
                (p.is_deleted OR COALESCE(bs.is_removed, FALSE)) AS is_deleted,
                p.image_updated_at,
                COALESCE(bs.stock, 0)::int AS stock, bs.stock IS NOT NULL AND NOT bs.is_removed AS tracked,
                GREATEST(p.seq, COALESCE(bs.seq, 0)) AS seq
         FROM live_products p
         LEFT JOIN branch_stock bs ON bs.product_id = p.id AND bs.branch_id = $2
         WHERE p.tenant_id = $1 AND (p.seq > $3 OR bs.seq > $3)
         ORDER BY seq`,
        [t, branchId, from]
      ),
      pool.query(
        `SELECT a.alias_id, a.product_id FROM live_product_aliases a
         JOIN live_products p ON p.id = a.product_id
         WHERE p.tenant_id = $1 AND p.seq > $2`,
        [t, from]
      ),
      customerRows('c.branch_id = $1 AND c.seq > $2', [branchId, from]),
      pool.query(
        `SELECT id, customer_id, entry_type, amount::float, payment_method, reference, note,
                cashier_name, shift_id, occurred_at, seq
         FROM credit_entries
         WHERE branch_id = $1 AND seq > $2
           AND ($2 > 0 OR occurred_at > NOW() - INTERVAL '180 days')
         ORDER BY seq`,
        [branchId, from]
      ),
      openShifts(branchId),
      pool.query('SELECT EXISTS (SELECT 1 FROM branch_stock WHERE branch_id = $1) AS yes', [branchId]),
    ]);

    const maxSeq = [products.rows, customers, entries.rows]
      .flat()
      .reduce((m, row) => Math.max(m, Number(row.seq)), since);

    res.json({
      branch: { id: branchId, name: req.liveBranch.name, stockInitialized: initialized.rows[0].yes },
      feature_access: req.user.feature_access,
      userId: req.user.id, role: req.user.role,
      pos: { ...req.user.pos_settings,
        // Older registers interpret an unknown promotion as a storewide percentage.
        discounts: (req.user.pos_settings?.discounts || []).filter(r =>
          (req.query.pricingVersion === '2' || (!r.barcode && r.type !== 'bogo')) &&
          (!['senior','pwd'].includes(r.type) || r.value === 20)),
        taxType: req.user.tax_type,
        vatRate: (await require('../services/tax.service').getTaxSettings()).vatRate },
      cursor: maxSeq,
      products: products.rows,
      aliases: aliases.rows,
      customers: req.user.role==='inventory' ? [] : customers,
      creditEntries: req.user.role==='inventory' ? [] : entries.rows,
      // The user's own open shift, else the one holding their drawer.
      shift: req.user.role==='inventory' ? null : open.find((x) => x.user_id === req.user.id)
        || open.find((x) => x.shift_kind === shiftKindFor(req.user))
        || null,
      openShifts: req.user.role==='inventory' ? [] : open,
      serverTime: new Date().toISOString(),
    });
  })
);

// ── Shifts ──────────────────────────────────────────────────────────────────

router.get(
  '/shifts/current',
  resolveLiveBranch,
  asyncHandler(async (req, res) => {
    res.json({
      shift: await openShift(req.liveBranch.id, req.user),
      openShifts: await openShifts(req.liveBranch.id),
    });
  })
);

/**
 * POST /api/live/shifts/start { branchId?, openingCash, deviceId? }
 * Per branch, one cashier and one manager can be on shift at the same time,
 * each with their own drawer and phone. If another cashier (or, for a
 * manager, another manager) is on shift: 409 with who and since when.
 * Starting again on your own open shift resumes it.
 */
router.post(
  '/shifts/start',
  permit('checkout'),
  resolveLiveBranch,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.body?.deviceId)) {
      throw httpError(409, 'Update the cashier app before starting a new shift.');
    }
    const current = await openShift(req.liveBranch.id, req.user);
    if (current) {
      if (current.user_id === req.user.id) return res.json({ shift: current, resumed: true });
      return res.status(409).json({
        code: 'SHIFT_TAKEN',
        error: `${current.cashier_name} is still on shift. They need to end their shift first, or a manager or the owner can close it.`,
        shift: current,
      });
    }
    const openingCash = money(req.body?.openingCash);
    if (openingCash < 0) throw httpError(400, 'Opening cash cannot be negative');
    try {
      const result = await pool.query(
        `INSERT INTO shifts (tenant_id, branch_id, user_id, cashier_name, device_id, opening_cash, shift_kind)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING ${OPEN_SHIFT_FIELDS}`,
        [req.tenantId, req.liveBranch.id, req.user.id, req.user.full_name || 'Cashier',
          text(req.body?.deviceId, 120), openingCash, shiftKindFor(req.user)]
      );
      res.status(201).json({ shift: result.rows[0], resumed: false });
    } catch (err) {
      if (err.code !== '23505') throw err;
      const taken = await openShift(req.liveBranch.id, req.user);
      res.status(409).json({
        code: 'SHIFT_TAKEN',
        error: `${taken?.cashier_name || 'Someone'} just started a shift in this branch.`,
        shift: taken,
      });
    }
  })
);

const SHIFT_MONEY = ['opening_cash', 'sales_total', 'cash_sales', 'gcash_sales', 'credit_sales',
  'credit_collected_cash', 'cash_expenses', 'expected_cash', 'counted_cash', 'cash_difference'];
/** Shift row with money as numbers (Postgres returns NUMERIC as text). */
function shiftOut(row) {
  if (!row) return row;
  const out = { ...row };
  delete out.selling_device;
  delete out.lost_device;
  for (const key of SHIFT_MONEY) if (out[key] !== null && out[key] !== undefined) out[key] = Number(out[key]);
  return out;
}

async function loadShift(req) {
  if (!isUuid(req.params.id)) throw httpError(404, 'Shift not found');
  const result = await pool.query('SELECT * FROM shifts WHERE id = $1 AND tenant_id = $2', [req.params.id, req.tenantId]);
  const shift = result.rows[0];
  if (!shift) throw httpError(404, 'Shift not found');
  if (req.user.role !== 'owner') {
    const ownBranch = req.user.branch_id || (await getMainBranchId(req.tenantId));
    if (shift.branch_id !== ownBranch) throw httpError(403, 'That shift is in another branch.');
  }
  return shift;
}

// One selling phone per shift. The cashier retains offline checkout.
// A returning phone can safely repeat a claim after losing the response.
router.post('/shifts/:id/selling', resolveLiveBranch, asyncHandler(async (req, res) => {
  const shift = await loadShift(req);
  const { deviceId, release, saleIds, onlineCheckout } = req.body || {};
  // Only an explicit request by the manager phone after syncing may
  // surrender solo checkout. A missed heartbeat cannot revoke it.
  const adaptive = req.body?.adaptiveCheckout === true && saleIds === undefined;
  let managerOffline = false;
  if (saleIds !== undefined && (release || onlineCheckout !== true || shift.shift_kind !== 'manager'
      || !Array.isArray(saleIds) || !saleIds.length || !saleIds.every(isUuid))) {
    throw httpError(400, 'Provide the manager sale event IDs.');
  }
  if (!isUuid(deviceId)) throw httpError(400, 'A selling device is required.');
  if (shift.user_id !== req.user.id || shift.branch_id !== req.liveBranch.id) {
    throw httpError(403, 'Use your own shift in this branch.');
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT id FROM branches WHERE id = $1 FOR UPDATE', [shift.branch_id]);
    const { rows } = await db.query(
      `SELECT id, shift_kind, selling_device, online_checkout, legacy_sales, ${CHECKOUT_ONLINE} AS checkout_online
       FROM shifts WHERE branch_id = $1 AND status = 'open' ORDER BY id FOR UPDATE`, [shift.branch_id]);
    const mine = rows.find(s => s.id === shift.id);
    if (!mine) throw httpError(409, 'This shift has ended.');
    const cashier = rows.find(s => s.shift_kind === 'cashier');
    const manager = rows.find(s => s.shift_kind === 'manager');
    if (release === true) {
      if (mine.selling_device && mine.selling_device !== deviceId) {
        throw httpError(409, 'Only the selling device can hand over checkout.');
      }
      await db.query('UPDATE shifts SET selling_device = NULL, checkout_seen_at = NULL, online_checkout = FALSE WHERE id = $1', [mine.id]);
      await db.query('DELETE FROM shift_sale_approvals WHERE shift_id = $1', [mine.id]);
    } else {
      if (mine.selling_device && mine.selling_device !== deviceId) {
        throw httpError(409, 'This shift has checkout on another device. Wait for handover.');
      }
      if (rows.some(s => s.legacy_sales && s.id !== mine.id)) {
        throw httpError(409, 'Sync and end the other pre-update shift first.');
      }
      const onlineManager = mine.shift_kind === 'manager' && (adaptive ? !!cashier : onlineCheckout === true);
      managerOffline = mine.shift_kind === 'manager' && !onlineManager;
      if (mine.shift_kind === 'cashier' && manager?.selling_device && !manager.online_checkout) {
        if (adaptive) {
          await db.query('COMMIT');
          return res.json({ selling: false, waitingForManager: true });
        }
        throw httpError(409, 'Wait for the manager to sync and hand over offline checkout.');
      }
      if (mine.shift_kind === 'manager' && cashier) {
        if (!onlineManager) throw httpError(409, 'Update the app to sell alongside a cashier.');
        if (!adaptive && !cashier.checkout_online) {
          throw httpError(409, 'The cashier is offline or has not taken checkout. Wait for them to reconnect or end their shift.');
        }
      }
      if (saleIds && mine.selling_device !== deviceId) {
        throw httpError(409, 'Take checkout on this device first.');
      }
      await db.query(
        `UPDATE shifts SET selling_device = $2, legacy_sales = FALSE,
           online_checkout = $3, checkout_seen_at = clock_timestamp() WHERE id = $1`,
        [mine.id, deviceId, onlineManager]
      );
      if (saleIds) {
        await db.query(
          `INSERT INTO shift_sale_approvals (shift_id, device_id, item_id)
           SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING`,
          [mine.id, deviceId, saleIds]
        );
      }
    }
    await db.query('COMMIT');
    res.json({ selling: release !== true, approved: !!saleIds, managerOffline });
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}));

/** A shift's totals as sent by the phone on shift, cleaned up. */
function shiftTotals(shift, totals = {}) {
  const cashSales = money(totals.cashSales);
  const collected = money(totals.creditCollectedCash);
  const cashExpenses = money(totals.cashExpenses);
  return {
    transactionCount: Math.max(0, parseInt(totals.transactionCount, 10) || 0),
    salesTotal: money(totals.salesTotal),
    cashSales,
    gcashSales: money(totals.gcashSales),
    creditSales: money(totals.creditSales),
    collected,
    cashExpenses,
    expected: money(Number(shift.opening_cash) + cashSales + collected - cashExpenses),
  };
}

/** The last totals the phone on shift reported (see /progress). */
function storedTotals(shift) {
  return {
    transactionCount: shift.transaction_count,
    salesTotal: shift.sales_total,
    cashSales: shift.cash_sales,
    gcashSales: shift.gcash_sales,
    creditSales: shift.credit_sales,
    creditCollectedCash: shift.credit_collected_cash,
    cashExpenses: shift.cash_expenses,
  };
}

/**
 * POST /api/live/shifts/:id/progress { totals }
 * The phone on shift reports its running totals after sales, so a manager
 * or the owner sees the open shift's sales, and can end it for the cashier
 * if needed. Only the person on the shift can report.
 */
router.post(
  '/shifts/:id/progress',
  asyncHandler(async (req, res) => {
    const shift = await loadShift(req);
    if (shift.user_id !== req.user.id) throw httpError(403, 'Only the person on this shift can report its sales.');
    if (shift.status !== 'open') throw httpError(409, 'This shift has already ended.');
    const t = shiftTotals(shift, req.body?.totals);
    await pool.query(
      `UPDATE shifts SET
         transaction_count = $2, sales_total = $3, cash_sales = $4, gcash_sales = $5,
         credit_sales = $6, credit_collected_cash = $7, cash_expenses = $8, expected_cash = $9,
         totals_updated_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND status = 'open'`,
      [shift.id, t.transactionCount, t.salesTotal, t.cashSales, t.gcashSales, t.creditSales,
        t.collected, t.cashExpenses, t.expected]
    );
    res.json({ ok: true, expectedCash: t.expected });
  })
);

/**
 * POST /api/live/shifts/:id/end
 * { countedCash, totals: { transactionCount, salesTotal, cashSales, gcashSales,
 *   creditSales, creditCollectedCash, cashExpenses }, notes }
 * The phone on shift sends its totals; expected cash = opening cash + cash
 * sales + utang collected in cash - expenses paid from the drawer. A manager
 * or the owner ending someone else's shift counts the drawer, and the last
 * totals that person's phone reported are used.
 */
router.post(
  '/shifts/:id/end',
  asyncHandler(async (req, res) => {
    const shift = await loadShift(req);
    const isBoss = ['owner', 'manager'].includes(req.user.role);
    const ownShift = shift.user_id === req.user.id;
    if (!ownShift && !isBoss) throw httpError(403, 'Only the person on shift can end it.');
    if (!ownShift && req.user.role === 'manager' && shift.shift_kind === 'manager') {
      throw httpError(403, 'Only the owner can end another manager\'s shift.');
    }
    if (shift.status !== 'open') throw httpError(409, 'This shift has already ended.');
    const sellingDevice = ownShift && isUuid(req.body?.deviceId) ? req.body.deviceId : null;
    if (shift.selling_device && shift.selling_device !== sellingDevice) {
      throw httpError(409, 'Sync and end this shift on its selling device first.');
    }
    const totals = ownShift ? (req.body?.totals || {}) : storedTotals(shift);
    const counted = req.body?.countedCash;
    if (counted === undefined || counted === null || counted === '' || Number(counted) < 0) {
      throw httpError(400, 'Count the cash in the drawer and enter the amount.');
    }
    const t = shiftTotals(shift, totals);
    const expected = t.expected;
    const notes = text(req.body?.notes, 500);
    const result = await pool.query(
      `UPDATE shifts SET
         status = 'closed', ended_at = NOW(), closed_by = $2,
         transaction_count = $3, sales_total = $4, cash_sales = $5, gcash_sales = $6,
         credit_sales = $7, credit_collected_cash = $8, cash_expenses = $9,
         expected_cash = $10, counted_cash = $11, cash_difference = $12, notes = $13,
         updated_at = NOW(), seq = nextval('live_change_seq')
       WHERE id = $1 AND status = 'open' AND (selling_device IS NULL OR selling_device = $14)
       RETURNING *`,
      [
        shift.id, req.user.id, t.transactionCount, t.salesTotal,
        t.cashSales, t.gcashSales, t.creditSales, t.collected, t.cashExpenses,
        expected, money(counted), money(Number(counted) - expected),
        ownShift ? notes : [`Ended by ${req.user.full_name || 'a manager'}`, notes].filter(Boolean).join('. '), sellingDevice,
      ]
    );
    if (!result.rows[0]) throw httpError(409, 'This shift has already ended.');
    res.json({ shift: shiftOut(result.rows[0]) });
  })
);

/**
 * Owner or manager closes a shift a cashier left open (went home, forgot).
 * While a phone still has checkout the shift must be ended on that phone,
 * unless the owner says the phone is lost or not working (phoneLost: true):
 * then the shift closes anyway and that phone's unsent sales are still taken
 * if it comes back online.
 */
router.post(
  '/shifts/:id/force-close',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const shift = await loadShift(req);
    if (shift.status !== 'open') throw httpError(409, 'This shift has already ended.');
    if (req.user.role === 'manager' && shift.shift_kind === 'manager' && shift.user_id !== req.user.id) {
      throw httpError(403, 'Only the owner can close another manager\'s shift.');
    }
    const phoneLost = req.body?.phoneLost === true;
    if (phoneLost && req.user.role !== 'owner') {
      throw httpError(403, 'Only the owner can close a shift without its selling phone.');
    }
    const closer = req.user.role === 'owner' ? 'the owner' : (req.user.full_name || 'the manager');
    const row = await forceCloseShift(shift, {
      closedBy: req.user.id,
      closer,
      reason: text(req.body?.reason, 300),
      phoneLost,
    });
    res.json({ shift: shiftOut(row) });
  })
);

/** GET /api/live/shifts?branchId=&startDate=&endDate= — shift history for the owner. */
router.get(
  '/shifts',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    // Dates are Philippine dates; the default is the last 14 days.
    res.json(await shiftHistory(req.tenantId, req.branchScope, req.query));
  })
);

// ── Owner views ─────────────────────────────────────────────────────────────

/**
 * GET /api/live/stock?branchId= — current stock as the cashiers see it.
 * All branches: summed, with each branch's count.
 */
router.get(
  '/stock',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const params = [req.tenantId];
    let branchFilter = '';
    if (req.branchScope) {
      params.push(req.branchScope);
      branchFilter = `AND bs.branch_id = $${params.length}`;
    }
    const result = await pool.query(
      `SELECT p.id, p.name, p.category, p.barcode, p.description,
              ${req.branchScope ? 'COALESCE(MAX(bs.selling_price), p.selling_price)' : 'p.selling_price'}::float AS selling_price,
              p.selling_price::float AS store_price,
              COUNT(bs.selling_price)::int AS branch_price_count,
              p.cost_price::float,
              p.image_updated_at,
              COALESCE(SUM(bs.stock), 0)::int AS stock,
              MAX(bs.updated_at) AS stock_updated_at,
              COALESCE(JSON_AGG(JSON_BUILD_OBJECT('branchId', b.id, 'branchName', b.name, 'stock', bs.stock,
                  'sellingPrice', bs.selling_price::float, 'price', COALESCE(bs.selling_price, p.selling_price)::float)
                ORDER BY b.is_main DESC, b.name) FILTER (WHERE bs.branch_id IS NOT NULL), '[]') AS branches
       FROM live_products p
       LEFT JOIN branch_stock bs ON bs.product_id = p.id AND NOT bs.is_removed ${branchFilter}
       LEFT JOIN branches b ON b.id = bs.branch_id
       WHERE p.tenant_id = $1 AND NOT p.is_deleted
       GROUP BY p.id
       HAVING ${req.branchScope ? 'COUNT(bs.branch_id) > 0' : 'TRUE'}
       ORDER BY p.name`,
      params
    );
    const products = result.rows;
    // Even a deleted row establishes that this store uses live inventory.
    // An empty branch must not fall back to historical cashier summaries.
    const hasLiveCatalog = products.length > 0 || (await pool.query(
      'SELECT 1 FROM live_products WHERE tenant_id = $1 LIMIT 1', [req.tenantId]
    )).rowCount > 0;
    res.json({
      products,
      hasLiveCatalog,
      totals: {
        products: products.length,
        units: products.reduce((s, p) => s + p.stock, 0),
        lowStock: products.filter((p) => p.stock > 0 && p.stock <= LOW_STOCK).length,
        outOfStock: products.filter((p) => p.stock <= 0).length,
        retailValue: money(products.reduce((s, p) => s + Math.max(p.stock, 0) * p.selling_price, 0)),
      },
      lowStockThreshold: LOW_STOCK,
      live: products.length > 0,
    });
  })
);

// ── Owner product management ────────────────────────────────────────────────
// The owner app edits the shared catalog directly; cashier phones pick the
// change up on their next pull like any other phone's edit.

/** Who a stock movement is recorded against. */
const actorOf = (req) => ({ tenantId: req.tenantId, userId: req.user.id });

/** The branch an owner/manager may write stock for (managers: their own). */
async function writableBranch(req, branchId, ownBranchOnly = 'You can only change stock in your own branch.') {
  const id = branchId ? String(branchId) : await getMainBranchId(req.tenantId);
  if (req.user.role !== 'owner') {
    const own = req.user.branch_id || (await getMainBranchId(req.tenantId));
    if (id !== own) throw httpError(403, ownBranchOnly);
  }
  const branch = await findBranch(req.tenantId, id);
  if (!branch) throw httpError(404, 'Branch not found');
  if (!branch.is_active) throw httpError(403, 'This branch is closed.');
  return branch;
}

/**
 * POST /api/live/products
 * { name, category, barcode?, description?, costPrice, sellingPrice,
 *   stock?: [{ branchId, quantity }] }
 */
router.post(
  '/products',
  requireRole('owner', 'manager'),
  permit('products'),
  asyncHandler(async (req, res) => {
    const input = productInput(req.body || {});
    const stockLines = Array.isArray(req.body?.stock) ? req.body.stock.slice(0, 50) : [];
    const lines = [];
    for (const line of stockLines) {
      const quantity = Math.round(Number(line?.quantity));
      if (!Number.isFinite(quantity) || quantity < 0) throw httpError(422, 'Stock must be zero or more.');
      lines.push({ branch: await writableBranch(req, line.branchId), quantity });
    }
    if (lines.length === 0) lines.push({ branch: await writableBranch(req, null), quantity: 0 });

    const limit = getLimit(req.user.subscription_tier, 'maxProducts');
    if (limit !== null && limit !== undefined) {
      const count = await pool.query(
        'SELECT COUNT(*)::int AS n FROM live_products WHERE tenant_id = $1 AND NOT is_deleted',
        [req.tenantId]
      );
      if (count.rows[0].n >= limit) {
        const plan = getPlan(req.user.subscription_tier);
        return upgradeError(res, {
          feature: null,
          tier: req.user.subscription_tier,
          message: `The ${plan.name} plan allows up to ${limit} products. Upgrade to add more.`,
        });
      }
    }

    const id = await createProduct(actorOf(req), input,
      lines.map(({ branch, quantity }) => ({ branchId: branch.id, quantity })));
    res.status(201).json({ product: await ownerProduct(req.tenantId, id) });
  })
);

/**
 * GET /api/live/products/:id — one product with each branch's stock and
 * price, and its branch-only price changes and removals (branchChanges).
 */
router.get(
  '/products/:id',
  requireRole('owner', 'manager'),
  permit('products'),
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    const product = productId && (await ownerProduct(req.tenantId, productId));
    if (!product || product.is_deleted) throw httpError(404, 'Product not found');
    res.json({ product, branchChanges: await branchChanges(req.tenantId, productId) });
  })
);

/**
 * PUT /api/live/products/:id/branches/:branchId/price { sellingPrice }
 * The price in one branch only (managers: their own branch). sellingPrice
 * null, or the store price, puts that branch back on the store price.
 */
router.put(
  '/products/:id/branches/:branchId/price',
  requireRole('owner', 'manager'),
  permit('products'),
  asyncHandler(async (req, res) => {
    const productId = await liveProductId(req);
    const branch = await writableBranch(req, req.params.branchId, 'You can only change prices in your own branch.');
    const db = await pool.connect();
    let result;
    try {
      await db.query('BEGIN');
      result = await setBranchPrice(db, actorOf(req), branch.id, productId, req.body?.sellingPrice ?? null);
      await db.query('COMMIT');
    } catch (err) {
      await db.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      db.release();
    }
    res.json({ branchId: branch.id, ...result, product: await ownerProduct(req.tenantId, productId) });
  })
);

/**
 * DELETE /api/live/products/:id/branches/:branchId — stop selling the product
 * in one branch only (managers: their own). Other branches, the catalog and
 * past sales stay; setting stock there again adds it back.
 */
router.delete(
  '/products/:id/branches/:branchId',
  requireRole('owner', 'manager'),
  permit('products'),
  asyncHandler(async (req, res) => {
    const productId = await liveProductId(req);
    const branch = await writableBranch(req, req.params.branchId, 'You can only remove products from your own branch.');
    await changeStock(actorOf(req), branch.id, productId, { note: 'Removed from branch' }, { remove: true });
    res.json({ removed: true, branchId: branch.id, product: await ownerProduct(req.tenantId, productId) });
  })
);

/** PUT /api/live/products/:id — change name, category, barcode, prices. */
router.put(
  '/products/:id',
  requireRole('owner', 'manager'),
  permit('products'),
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    if (!productId) throw httpError(404, 'Product not found');
    const { after } = await updateProduct(req.tenantId, productId, req.body, { userId: req.user.id });
    res.json({ product: after });
  })
);

/** DELETE /api/live/products/:id — removes it from every branch's phones. */
router.delete(
  '/products/:id',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    if (!productId) throw httpError(404, 'Product not found');
    await deleteProduct(req.tenantId, productId, { userId: req.user.id });
    res.json({ deleted: true });
  })
);

/**
 * POST /api/live/products/:id/stock
 * { branchId, count } sets the counted stock, or { branchId, delta, reason }
 * adds/removes units. Recorded as a stock movement either way.
 */
router.post(
  '/products/:id/stock',
  requireRole('owner', 'manager'),
  permit('stock'),
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    if (!productId) throw httpError(404, 'Product not found');
    const branch = await writableBranch(req, req.body?.branchId);
    const { stock, delta } = await changeStock(actorOf(req), branch.id, productId, req.body || {});
    res.json({ branchId: branch.id, stock, delta });
  })
);

async function liveProductId(req) {
  const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
  if (!productId) throw httpError(404, 'Product not found');
  const found = await pool.query(
    'SELECT 1 FROM live_products WHERE id = $1 AND tenant_id = $2 AND NOT is_deleted',
    [productId, req.tenantId]
  );
  if (found.rowCount === 0) throw httpError(404, 'Product not found');
  return productId;
}

/** PUT /api/live/products/:id/image { image: "data:image/jpeg;base64,..." } */
router.put(
  '/products/:id/image',
  permit('products'),
  asyncHandler(async (req, res) => {
    const productId = await liveProductId(req);
    await saveProductImage(req.tenantId, productId, parseProductImage(req.body?.image), { userId: req.user.id });
    res.json({ product: await ownerProduct(req.tenantId, productId) });
  })
);

/** DELETE /api/live/products/:id/image — removes the picture. */
router.delete(
  '/products/:id/image',
  permit('products'),
  asyncHandler(async (req, res) => {
    const productId = await liveProductId(req);
    await removeProductImage(req.tenantId, productId, { userId: req.user.id });
    res.json({ product: await ownerProduct(req.tenantId, productId) });
  })
);

/** GET /api/live/products/:id/image — the picture's bytes, for anyone in the store. */
router.get(
  '/products/:id/image',
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    if (!productId) throw httpError(404, 'Product not found');
    const result = await pool.query(
      'SELECT mime, image FROM live_product_images WHERE product_id = $1 AND tenant_id = $2',
      [productId, req.tenantId]
    );
    if (result.rows.length === 0) throw httpError(404, 'This product has no picture.');
    res.set('Content-Type', result.rows[0].mime);
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(result.rows[0].image);
  })
);

/** GET /api/live/stock/:productId/movements?branchId= — why a product's stock moved. */
router.get(
  '/stock/:productId/movements',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.productId);
    if (!productId) throw httpError(404, 'Product not found');
    res.json({ movements: await stockMovements(productId, req.branchScope) });
  })
);

/** GET /api/live/receivables?branchId= — who owes the store, and how much. */
router.get(
  '/receivables',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    res.json(await receivables(req.tenantId, req.branchScope));
  })
);

/** GET /api/live/customers/:id/entries — one customer's utang history. */
router.get(
  '/customers/:id/entries',
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) throw httpError(404, 'Customer not found');
    const rows = await customerRows('c.id = $1 AND c.tenant_id = $2', [req.params.id, req.tenantId]);
    const customer = rows[0];
    if (!customer) throw httpError(404, 'Customer not found');
    if (req.user.role !== 'owner') {
      const own = req.user.branch_id || (await getMainBranchId(req.tenantId));
      if (customer.branch_id !== own) throw httpError(403, 'That customer is in another branch.');
    }
    res.json(await customerHistory(req.tenantId, customer));
  })
);

module.exports = router;
