// No database import here, so the matching logic can be tested on its own.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === 'string' && UUID.test(value);

/**
 * The products behind each utang (credit) entry.
 *
 * Since this change, the cashier app sends a credit sale's lines with its
 * credit entry, and they are kept in `credit_entry_items`. Older entries have
 * no saved lines; for those the lines are rebuilt from the sale's stock
 * movements (same transaction number in `reference`), with today's selling
 * price, so they are marked `price_estimated`.
 *
 * Payments are not tied to a sale. To say which products are still unpaid,
 * payments are matched to credit entries oldest first, after a voided sale
 * first cancels its own credit entry (same reference).
 */

const MAX_ITEMS = 100;
const money = (value) => Math.round(Number(value || 0) * 100) / 100;

/** Clean the `items` a phone sent with a credit entry. */
function cleanItems(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, MAX_ITEMS)) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name ?? item.productName ?? '').trim().slice(0, 120);
    const quantity = Math.round(Number(item.quantity));
    if (!name || !Number.isFinite(quantity) || quantity <= 0) continue;
    const unitPrice = Math.max(0, money(item.unitPrice));
    const subtotal = item.subtotal === undefined || item.subtotal === null
      ? money(unitPrice * quantity)
      : Math.max(0, money(item.subtotal));
    out.push({ productId: isUuid(item.productId) ? item.productId : null, name, quantity, unitPrice, subtotal });
  }
  return out;
}

/** Save a credit entry's product lines. Call inside the entry's transaction. */
async function saveCreditItems(db, tenantId, entryId, rawItems, canonicalProductId) {
  const items = cleanItems(rawItems);
  for (const item of items) {
    const productId = item.productId && canonicalProductId
      ? await canonicalProductId(db, tenantId, item.productId)
      : null;
    await db.query(
      `INSERT INTO credit_entry_items
         (entry_id, tenant_id, product_id, product_name, quantity, unit_price, subtotal)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [entryId, tenantId, productId, item.name, item.quantity, item.unitPrice, item.subtotal]
    );
  }
  return items.length;
}

/**
 * Product lines for credit entries, keyed by entry id. Each line:
 * { product_id, product_name, quantity, unit_price, subtotal, price_estimated,
 *   image_updated_at }. image_updated_at is the product's picture version
 * (null when it has no picture), so apps can show it from
 * GET /api/live/products/:id/image.
 */
async function itemsForEntries(db, tenantId, entries) {
  const credits = entries.filter((e) => e.entry_type === 'credit');
  const byEntry = new Map(credits.map((e) => [e.id, []]));
  if (!credits.length) return byEntry;

  const saved = await db.query(
    `SELECT i.entry_id, i.product_id, i.product_name, i.quantity, i.unit_price::float, i.subtotal::float,
            p.image_updated_at
     FROM credit_entry_items i
     LEFT JOIN live_products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
     WHERE i.tenant_id = $1 AND i.entry_id = ANY($2::uuid[])
     ORDER BY i.id`,
    [tenantId, credits.map((e) => e.id)]
  );
  for (const row of saved.rows) {
    byEntry.get(row.entry_id)?.push({
      product_id: row.product_id,
      product_name: row.product_name,
      quantity: row.quantity,
      unit_price: row.unit_price,
      subtotal: row.subtotal,
      price_estimated: false,
      image_updated_at: row.image_updated_at || null,
    });
  }

  // Older entries: rebuild from the sale's stock movements.
  const missing = credits.filter((e) => byEntry.get(e.id).length === 0 && e.reference);
  if (missing.length) {
    const rebuilt = await db.query(
      `SELECT m.reference, m.product_id, p.name AS product_name,
              SUM(-m.delta)::int AS quantity, p.selling_price::float AS unit_price,
              p.image_updated_at
       FROM stock_movements m
       JOIN live_products p ON p.id = m.product_id
       WHERE m.tenant_id = $1 AND m.reason = 'sale' AND m.delta < 0
         AND m.reference = ANY($2::text[])
       GROUP BY m.reference, m.product_id, p.name, p.selling_price, p.image_updated_at
       ORDER BY p.name`,
      [tenantId, [...new Set(missing.map((e) => e.reference))]]
    );
    const byRef = new Map();
    for (const row of rebuilt.rows) {
      if (!byRef.has(row.reference)) byRef.set(row.reference, []);
      byRef.get(row.reference).push({
        product_id: row.product_id,
        product_name: row.product_name,
        quantity: row.quantity,
        unit_price: row.unit_price,
        subtotal: money(row.unit_price * row.quantity),
        price_estimated: true,
        image_updated_at: row.image_updated_at || null,
      });
    }
    for (const entry of missing) {
      const lines = byRef.get(entry.reference);
      if (lines) byEntry.set(entry.id, lines.map((l) => ({ ...l })));
    }
  }
  return byEntry;
}

/**
 * Which credit entries are still unpaid, oldest first.
 * `entries` are one customer's entries in any order, each with
 * id, entry_type, amount, payment_method, reference, occurred_at.
 * Returns [{ entry, remaining, paid_part }] for entries with money left.
 */
function openCredits(entries) {
  const sorted = [...entries].sort((a, b) => new Date(a.occurred_at) - new Date(b.occurred_at));
  const credits = sorted
    .filter((e) => e.entry_type === 'credit')
    .map((e) => ({ entry: e, remaining: money(e.amount) }));

  let pool = 0;
  for (const payment of sorted.filter((e) => e.entry_type === 'payment')) {
    let amount = money(payment.amount);
    // A voided sale cancels its own credit entry first.
    if (payment.payment_method === 'void' && payment.reference) {
      const own = credits.find((c) => c.entry.reference === payment.reference && c.remaining > 0);
      if (own) {
        const used = Math.min(own.remaining, amount);
        own.remaining = money(own.remaining - used);
        amount = money(amount - used);
      }
    }
    pool = money(pool + amount);
  }
  for (const credit of credits) {
    if (pool <= 0) break;
    const used = Math.min(credit.remaining, pool);
    credit.remaining = money(credit.remaining - used);
    pool = money(pool - used);
  }
  return credits
    .filter((c) => c.remaining > 0)
    .map((c) => ({ entry: c.entry, remaining: c.remaining, paid_part: money(Number(c.entry.amount) - c.remaining) }));
}

module.exports = { cleanItems, saveCreditItems, itemsForEntries, openCredits, MAX_ITEMS };
