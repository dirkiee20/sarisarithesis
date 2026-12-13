const crypto = require('crypto');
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
const { itemsForEntries, openCredits, saveCreditItems } = require('../services/utang-items');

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
router.use(authenticate);

// Rows are numbered when written but become visible when their transaction
// commits, so a pull re-reads a little behind its cursor. Applying a row twice
// is harmless.
const PULL_OVERLAP = 100;
const LOW_STOCK = 10;
const ENTRY_TYPES = ['credit', 'payment'];
const STOCK_REASONS = ['sale', 'restock', 'adjustment', 'initial', 'return', 'damaged', 'expired', 'transfer'];

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const text = (value, max = 200) => {
  if (value === undefined || value === null) return null;
  const s = String(value).trim().slice(0, max);
  return s || null;
};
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

// ── Push items ──────────────────────────────────────────────────────────────

/** Cashiers sell; managers and the owner change products, prices and stock. */
const canManage = (user) => ['owner', 'manager'].includes(user.role);
// The only stock change a cashier's phone makes: selling.
const CASHIER_STOCK_REASONS = ['sale'];

async function applyProduct(db, req, item) {
  if (!canManage(req.user)) {
    throw httpError(403, 'Only a manager or the owner can add or change products and prices.');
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
    await db.query(
      `UPDATE live_products SET
         name = $3, category = $4, barcode = $5, description = $6,
         cost_price = $7, selling_price = $8, is_deleted = $9, updated_by = $10,
         updated_at = NOW(), seq = nextval('live_change_seq')
       WHERE id = $1 AND tenant_id = $2`,
      [existingId, tenantId, ...fields]
    );
    if (!item.isDeleted) await ensureStockRow(db, tenantId, branchId, existingId, item.initialStock);
    return { id: item.id, productId: existingId };
  }

  // Same product created on another phone first? Keep that one.
  const match = await db.query(
    `SELECT id FROM live_products
     WHERE tenant_id = $1 AND NOT is_deleted
       AND (($2::text IS NOT NULL AND barcode = $2)
            OR (LOWER(name) = LOWER($3) AND LOWER(category) = LOWER($4)))
     ORDER BY (barcode = $2) DESC NULLS LAST, created_at
     LIMIT 1`,
    [tenantId, barcode, name, category]
  );
  if (match.rows[0]) {
    const productId = match.rows[0].id;
    await db.query(
      `INSERT INTO live_product_aliases (alias_id, product_id) VALUES ($1, $2)
       ON CONFLICT (alias_id) DO NOTHING`,
      [item.id, productId]
    );
    await ensureStockRow(db, tenantId, branchId, productId, item.initialStock);
    // Make phones that already have it pull the alias.
    await db.query(`UPDATE live_products SET seq = nextval('live_change_seq') WHERE id = $1`, [productId]);
    return { id: item.id, productId };
  }

  if (item.isDeleted) return { id: item.id, productId: null };
  await db.query(
    `INSERT INTO live_products
       (id, tenant_id, name, category, barcode, description, cost_price, selling_price, is_deleted, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [item.id, tenantId, ...fields]
  );
  await ensureStockRow(db, tenantId, branchId, item.id, item.initialStock);
  return { id: item.id, productId: item.id };
}

// Hold the shift row through the sale commit. Never discard a queued sale
// when the phone needs to reconnect under the correct shift.
async function requireSeller(db, req, item) {
  const match = await db.query(
    `SELECT id FROM shifts
     WHERE id = $1 AND branch_id = $2 AND user_id = $3 AND status = 'open'
       AND (selling_device = $4 OR (legacy_sales AND $4 IS NULL))
     FOR SHARE`,
    [isUuid(item.shiftId) ? item.shiftId : null, req.liveBranch.id, req.user.id,
      isUuid(item.deviceId) ? item.deviceId : null]
  );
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
  if (!canManage(req.user) && !CASHIER_STOCK_REASONS.includes(reason)) {
    throw httpError(403, 'Only a manager or the owner can restock or adjust stock.');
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
     SET stock = stock + $3, updated_at = NOW(), seq = nextval('live_change_seq')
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
          const result = await apply(client, req, item);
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

async function customerRows(where, params) {
  const result = await pool.query(
    `SELECT c.id, c.branch_id, c.name, c.contact, c.note, c.credit_limit::float, c.is_archived,
            c.created_at, c.updated_at, c.seq,
            COALESCE(SUM(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END), 0)::float AS balance,
            MAX(e.occurred_at) AS last_activity_at,
            MAX(e.occurred_at) FILTER (WHERE e.entry_type = 'payment') AS last_payment_at
     FROM credit_customers c
     LEFT JOIN credit_entries e ON e.customer_id = c.id
     WHERE ${where}
     GROUP BY c.id`,
    params
  );
  return result.rows;
}

/** A cashier's shift, or a manager's (the owner selling counts as a manager). */
const shiftKindFor = (user) => (['owner', 'manager'].includes(user.role) ? 'manager' : 'cashier');

const OPEN_SHIFT_FIELDS = `id, branch_id, user_id, cashier_name, shift_kind, opening_cash::float, started_at, status, selling_device IS NOT NULL AS selling`;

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

    const [products, aliases, customers, entries, open, initialized] = await Promise.all([
      pool.query(
        `SELECT p.id, p.name, p.category, p.barcode, p.description,
                p.cost_price::float, p.selling_price::float, p.is_deleted,
                p.image_updated_at,
                COALESCE(bs.stock, 0)::int AS stock, bs.stock IS NOT NULL AS tracked,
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
      cursor: maxSeq,
      products: products.rows,
      aliases: aliases.rows,
      customers,
      creditEntries: entries.rows,
      // The user's own open shift, else the one holding their drawer.
      shift: open.find((x) => x.user_id === req.user.id)
        || open.find((x) => x.shift_kind === shiftKindFor(req.user))
        || null,
      openShifts: open,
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

// One selling phone per branch. No timeout: the holder may be offline.
// A returning phone can safely repeat a claim after losing the response.
router.post('/shifts/:id/selling', resolveLiveBranch, asyncHandler(async (req, res) => {
  const shift = await loadShift(req);
  const { deviceId, release } = req.body || {};
  if (!isUuid(deviceId)) throw httpError(400, 'A selling device is required.');
  if (shift.user_id !== req.user.id || shift.branch_id !== req.liveBranch.id) {
    throw httpError(403, 'Use your own shift in this branch.');
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT id FROM branches WHERE id = $1 FOR UPDATE', [shift.branch_id]);
    const { rows } = await db.query(
      `SELECT id, shift_kind, selling_device, cashier_name, legacy_sales
       FROM shifts WHERE branch_id = $1 AND status = 'open' ORDER BY id FOR UPDATE`, [shift.branch_id]);
    const mine = rows.find(s => s.id === shift.id);
    if (!mine) throw httpError(409, 'This shift has ended.');
    const holder = rows.find(s => s.selling_device);
    if (release === true) {
      if (mine.selling_device && mine.selling_device !== deviceId) {
        throw httpError(409, 'Only the selling device can hand over checkout.');
      }
      await db.query('UPDATE shifts SET selling_device = NULL WHERE id = $1', [mine.id]);
    } else {
      if (holder && (holder.id !== mine.id || holder.selling_device !== deviceId)) {
        throw httpError(409, holder.cashier_name + ' has checkout on another device. Wait for handover.');
      }
      if (rows.some(s => s.legacy_sales && s.id !== mine.id)) {
        throw httpError(409, 'Sync and end the other pre-update shift first.');
      }
      if (mine.shift_kind === 'manager' && rows.some(s => s.shift_kind === 'cashier')) {
        throw httpError(409, 'The cashier is on duty. Checkout is reserved for the cashier until their shift ends.');
      }
      await db.query('UPDATE shifts SET selling_device = $2, legacy_sales = FALSE WHERE id = $1',
        [mine.id, deviceId]);
    }
    await db.query('COMMIT');
    res.json({ selling: release !== true });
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

/** Owner or manager closes a shift a cashier left open (lost phone, went home). */
router.post(
  '/shifts/:id/force-close',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const shift = await loadShift(req);
    if (shift.status !== 'open') throw httpError(409, 'This shift has already ended.');
    if (req.user.role === 'manager' && shift.shift_kind === 'manager' && shift.user_id !== req.user.id) {
      throw httpError(403, 'Only the owner can close another manager\'s shift.');
    }
    const reason = text(req.body?.reason, 300)
      || (req.user.role === 'owner' ? 'Closed by the owner' : `Closed by ${req.user.full_name || 'the manager'}`);
    const result = await pool.query(
      `UPDATE shifts SET status = 'closed', ended_at = NOW(), closed_by = $2, close_reason = $3,
              updated_at = NOW(), seq = nextval('live_change_seq')
       WHERE id = $1 AND status = 'open' AND selling_device IS NULL RETURNING *`,
      [shift.id, req.user.id, reason]
    );
    if (!result.rowCount) throw httpError(409, 'Sync and end this shift on its selling device first.');
    res.json({ shift: shiftOut(result.rows[0]) });
  })
);

/** GET /api/live/shifts?branchId=&startDate=&endDate= — shift history for the owner. */
router.get(
  '/shifts',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    // Dates are Philippine dates; the default is the last 14 days.
    const manilaToday = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const end = req.query.endDate ? String(req.query.endDate).slice(0, 10) : manilaToday;
    const start = req.query.startDate
      ? String(req.query.startDate).slice(0, 10)
      : new Date(Date.parse(`${end}T00:00:00Z`) - 13 * 86400000).toISOString().slice(0, 10);
    const params = [req.tenantId, start, end];
    let branchFilter = '';
    if (req.branchScope) {
      params.push(req.branchScope);
      branchFilter = `AND s.branch_id = $${params.length}`;
    }
    const result = await pool.query(
      `SELECT s.id, s.branch_id, b.name AS branch_name, s.user_id, s.cashier_name, s.status,
              s.opening_cash::float, s.started_at, s.ended_at, s.transaction_count,
              s.sales_total::float, s.cash_sales::float, s.gcash_sales::float, s.credit_sales::float,
              s.credit_collected_cash::float, s.cash_expenses::float, s.expected_cash::float,
              s.counted_cash::float, s.cash_difference::float, s.notes, s.close_reason,
              s.shift_kind, s.totals_updated_at,
              closer.full_name AS closed_by_name
       FROM shifts s
       JOIN branches b ON b.id = s.branch_id
       LEFT JOIN users closer ON closer.id = s.closed_by
       WHERE s.tenant_id = $1 ${branchFilter}
         AND (s.status = 'open' OR (s.started_at AT TIME ZONE 'Asia/Manila')::date BETWEEN $2 AND $3)
       ORDER BY (s.status = 'open') DESC, s.started_at DESC
       LIMIT 200`,
      params
    );
    const closed = result.rows.filter((s) => s.status === 'closed' && s.counted_cash !== null);
    res.json({
      period: { startDate: start, endDate: end },
      shifts: result.rows,
      totals: {
        shifts: result.rows.length,
        open: result.rows.filter((s) => s.status === 'open').length,
        short: money(closed.filter((s) => s.cash_difference < 0).reduce((sum, s) => sum + s.cash_difference, 0)),
        over: money(closed.filter((s) => s.cash_difference > 0).reduce((sum, s) => sum + s.cash_difference, 0)),
      },
    });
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
              p.selling_price::float, p.cost_price::float,
              p.image_updated_at,
              COALESCE(SUM(bs.stock), 0)::int AS stock,
              MAX(bs.updated_at) AS stock_updated_at,
              COALESCE(JSON_AGG(JSON_BUILD_OBJECT('branchId', b.id, 'branchName', b.name, 'stock', bs.stock)
                ORDER BY b.is_main DESC, b.name) FILTER (WHERE bs.branch_id IS NOT NULL), '[]') AS branches
       FROM live_products p
       LEFT JOIN branch_stock bs ON bs.product_id = p.id ${branchFilter}
       LEFT JOIN branches b ON b.id = bs.branch_id
       WHERE p.tenant_id = $1 AND NOT p.is_deleted
       GROUP BY p.id
       HAVING ${req.branchScope ? 'COUNT(bs.branch_id) > 0' : 'TRUE'}
       ORDER BY p.name`,
      params
    );
    const products = result.rows;
    res.json({
      products,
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

const OWNER_STOCK_REASONS = ['restock', 'adjustment', 'damaged', 'expired', 'return'];

/** The branch an owner/manager may write stock for (managers: their own). */
async function writableBranch(req, branchId) {
  const id = branchId ? String(branchId) : await getMainBranchId(req.tenantId);
  if (req.user.role !== 'owner') {
    const own = req.user.branch_id || (await getMainBranchId(req.tenantId));
    if (id !== own) throw httpError(403, 'You can only change stock in your own branch.');
  }
  const branch = await findBranch(req.tenantId, id);
  if (!branch) throw httpError(404, 'Branch not found');
  if (!branch.is_active) throw httpError(403, 'This branch is closed.');
  return branch;
}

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

const duplicateMessage = 'Another product already uses that name (in this category) or barcode.';

async function moveStock(db, req, { branchId, productId, delta, reason, reference }) {
  if (!delta) return null;
  await ensureStockRow(db, req.tenantId, branchId, productId, 0);
  await db.query(
    `INSERT INTO stock_movements
       (id, tenant_id, branch_id, product_id, delta, reason, reference, user_id, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
    [crypto.randomUUID(), req.tenantId, branchId, productId, delta, reason, reference || null, req.user.id]
  );
  const result = await db.query(
    `UPDATE branch_stock SET stock = stock + $3, updated_at = NOW(), seq = nextval('live_change_seq')
     WHERE branch_id = $1 AND product_id = $2 RETURNING stock`,
    [branchId, productId, delta]
  );
  return result.rows[0].stock;
}

/**
 * POST /api/live/products
 * { name, category, barcode?, description?, costPrice, sellingPrice,
 *   stock?: [{ branchId, quantity }] }
 */
router.post(
  '/products',
  requireRole('owner', 'manager'),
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

    const id = crypto.randomUUID();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO live_products
           (id, tenant_id, name, category, barcode, description, cost_price, selling_price, is_deleted, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, $9)`,
        [id, req.tenantId, input.name, input.category, input.barcode, input.description,
          input.costPrice, input.sellingPrice, req.user.id]
      );
      for (const { branch, quantity } of lines) {
        await ensureStockRow(client, req.tenantId, branch.id, id, 0);
        await moveStock(client, req, { branchId: branch.id, productId: id, delta: quantity, reason: 'initial' });
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err.code === '23505') throw httpError(409, duplicateMessage);
      throw err;
    } finally {
      client.release();
    }
    res.status(201).json({ product: await ownerProduct(req.tenantId, id) });
  })
);

/** GET /api/live/products/:id — one product with each branch's stock. */
router.get(
  '/products/:id',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    const product = productId && (await ownerProduct(req.tenantId, productId));
    if (!product || product.is_deleted) throw httpError(404, 'Product not found');
    res.json({ product });
  })
);

/** PUT /api/live/products/:id — change name, category, barcode, prices. */
router.put(
  '/products/:id',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    if (!productId) throw httpError(404, 'Product not found');
    const current = await ownerProduct(req.tenantId, productId);
    if (!current || current.is_deleted) throw httpError(404, 'Product not found');
    const input = productInput(req.body || {}, { partial: true });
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
        [productId, req.tenantId, merged.name, merged.category, merged.barcode, merged.description,
          merged.costPrice, merged.sellingPrice, req.user.id]
      );
    } catch (err) {
      if (err.code === '23505') throw httpError(409, duplicateMessage);
      throw err;
    }
    res.json({ product: await ownerProduct(req.tenantId, productId) });
  })
);

/** DELETE /api/live/products/:id — removes it from every branch's phones. */
router.delete(
  '/products/:id',
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    if (!productId) throw httpError(404, 'Product not found');
    await pool.query(
      `UPDATE live_products SET is_deleted = TRUE, updated_by = $3, updated_at = NOW(),
              seq = nextval('live_change_seq')
       WHERE id = $1 AND tenant_id = $2`,
      [productId, req.tenantId, req.user.id]
    );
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
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.id);
    if (!productId) throw httpError(404, 'Product not found');
    const branch = await writableBranch(req, req.body?.branchId);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await ensureStockRow(client, req.tenantId, branch.id, productId, 0);
      const current = await client.query(
        'SELECT stock FROM branch_stock WHERE branch_id = $1 AND product_id = $2 FOR UPDATE',
        [branch.id, productId]
      );
      let delta;
      let reason;
      if (req.body?.count !== undefined) {
        const count = Math.round(Number(req.body.count));
        if (!Number.isFinite(count) || count < 0) throw httpError(422, 'Count must be zero or more.');
        delta = count - current.rows[0].stock;
        reason = 'adjustment';
      } else {
        delta = Math.round(Number(req.body?.delta));
        if (!Number.isFinite(delta) || delta === 0) throw httpError(422, 'Enter how many units to add or remove.');
        reason = OWNER_STOCK_REASONS.includes(req.body?.reason) ? req.body.reason : delta > 0 ? 'restock' : 'adjustment';
      }
      const stock = delta
        ? await moveStock(client, req, { branchId: branch.id, productId, delta, reason, reference: text(req.body?.note, 80) })
        : current.rows[0].stock;
      await client.query('COMMIT');
      res.json({ branchId: branch.id, stock, delta });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  })
);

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
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const productId = await liveProductId(req);
    const { mime, data } = parseProductImage(req.body?.image);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO live_product_images (product_id, tenant_id, mime, image, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (product_id) DO UPDATE SET mime = EXCLUDED.mime, image = EXCLUDED.image, updated_at = NOW()`,
        [productId, req.tenantId, mime, data]
      );
      await client.query(
        `UPDATE live_products SET image_updated_at = NOW(), updated_by = $3, updated_at = NOW(),
                seq = nextval('live_change_seq')
         WHERE id = $1 AND tenant_id = $2`,
        [productId, req.tenantId, req.user.id]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    res.json({ product: await ownerProduct(req.tenantId, productId) });
  })
);

/** DELETE /api/live/products/:id/image — removes the picture. */
router.delete(
  '/products/:id/image',
  requireRole('owner', 'manager'),
  asyncHandler(async (req, res) => {
    const productId = await liveProductId(req);
    await pool.query('DELETE FROM live_product_images WHERE product_id = $1 AND tenant_id = $2', [productId, req.tenantId]);
    await pool.query(
      `UPDATE live_products SET image_updated_at = NULL, updated_by = $3, updated_at = NOW(),
              seq = nextval('live_change_seq')
       WHERE id = $1 AND tenant_id = $2`,
      [productId, req.tenantId, req.user.id]
    );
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

async function ownerProduct(tenantId, productId) {
  const result = await pool.query(
    `SELECT p.id, p.name, p.category, p.barcode, p.description, p.is_deleted,
            p.cost_price::float, p.selling_price::float,
            p.image_updated_at,
            COALESCE(SUM(bs.stock), 0)::int AS stock,
            COALESCE(JSON_AGG(JSON_BUILD_OBJECT('branchId', b.id, 'branchName', b.name, 'stock', bs.stock)
              ORDER BY b.is_main DESC, b.name) FILTER (WHERE bs.branch_id IS NOT NULL), '[]') AS branches
     FROM live_products p
     LEFT JOIN branch_stock bs ON bs.product_id = p.id
     LEFT JOIN branches b ON b.id = bs.branch_id
     WHERE p.id = $1 AND p.tenant_id = $2
     GROUP BY p.id`,
    [productId, tenantId]
  );
  return result.rows[0] || null;
}

/** GET /api/live/stock/:productId/movements?branchId= — why a product's stock moved. */
router.get(
  '/stock/:productId/movements',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const productId = await canonicalProductId(pool, req.tenantId, req.params.productId);
    if (!productId) throw httpError(404, 'Product not found');
    const params = [productId];
    let branchFilter = '';
    if (req.branchScope) {
      params.push(req.branchScope);
      branchFilter = `AND m.branch_id = $${params.length}`;
    }
    const result = await pool.query(
      `SELECT m.id, m.delta, m.reason, m.reference, m.occurred_at, b.name AS branch_name,
              u.full_name AS user_name
       FROM stock_movements m
       JOIN branches b ON b.id = m.branch_id
       LEFT JOIN users u ON u.id = m.user_id
       WHERE m.product_id = $1 ${branchFilter}
       ORDER BY m.occurred_at DESC
       LIMIT 100`,
      params
    );
    res.json({ movements: result.rows });
  })
);

/** GET /api/live/receivables?branchId= — who owes the store, and how much. */
router.get(
  '/receivables',
  requireRole('owner', 'manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const params = [req.tenantId];
    let where = 'c.tenant_id = $1';
    if (req.branchScope) {
      params.push(req.branchScope);
      where += ` AND c.branch_id = $${params.length}`;
    }
    const rows = await customerRows(where, params);
    const branches = await pool.query('SELECT id, name FROM branches WHERE tenant_id = $1', [req.tenantId]);
    const branchName = Object.fromEntries(branches.rows.map((b) => [b.id, b.name]));
    const customers = rows
      .filter((c) => !c.is_archived || c.balance !== 0)
      .map((c) => ({
        ...c,
        branch_name: branchName[c.branch_id],
        days_since_payment: c.last_payment_at
          ? Math.floor((Date.now() - new Date(c.last_payment_at)) / 86400000)
          : null,
      }))
      .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
    const owing = customers.filter((c) => c.balance > 0);

    const month = await pool.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE entry_type = 'credit'), 0)::float AS given,
              COALESCE(SUM(amount) FILTER (WHERE entry_type = 'payment'), 0)::float AS collected
       FROM credit_entries
       WHERE tenant_id = $1 ${req.branchScope ? 'AND branch_id = $2' : ''}
         AND occurred_at >= DATE_TRUNC('month', NOW())`,
      req.branchScope ? [req.tenantId, req.branchScope] : [req.tenantId]
    );
    res.json({
      customers,
      totals: {
        outstanding: money(owing.reduce((s, c) => s + c.balance, 0)),
        customersOwing: owing.length,
        overLimit: owing.filter((c) => c.credit_limit && c.balance > c.credit_limit).length,
        givenThisMonth: month.rows[0].given,
        collectedThisMonth: month.rows[0].collected,
      },
    });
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
    const branch = await pool.query('SELECT name FROM branches WHERE id = $1', [customer.branch_id]);
    customer.branch_name = branch.rows[0]?.name || null;
    const entries = await pool.query(
      `SELECT id, entry_type, amount::float, payment_method, reference, note, cashier_name, occurred_at
       FROM credit_entries WHERE customer_id = $1 ORDER BY occurred_at DESC`,
      [customer.id]
    );
    // Each credit entry carries its products; `unpaid` says how much of it is
    // still owed, matching payments to the oldest utang first.
    const items = await itemsForEntries(pool, req.tenantId, entries.rows);
    const unpaid = new Map(openCredits(entries.rows).map((c) => [c.entry.id, c.remaining]));
    const out = entries.rows.slice(0, 200).map((e) => (
      e.entry_type === 'credit'
        ? { ...e, items: items.get(e.id) || [], unpaid: unpaid.get(e.id) || 0 }
        : e
    ));
    res.json({ customer, entries: out });
  })
);

module.exports = router;
