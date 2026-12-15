const pool = require('../config/database');
const { ADMIN_ACTOR_LABEL } = require('./live-catalog');

/**
 * Product changes a platform admin makes from the admin web. Each one is
 * kept in admin_product_changes (who, what, when) and told to the store's
 * owner as a notice in the owner app, so a change the owner didn't make
 * never goes unexplained.
 */

const NOTICE_KIND = 'admin_product_change';
// Changes made close together share one unread notice instead of many.
const NOTICE_WINDOW_HOURS = 12;
const NOTICE_MAX_LINES = 30;

const FIELDS = [
  ['name', 'name', 'text'],
  ['category', 'category', 'text'],
  ['barcode', 'barcode', 'text'],
  ['description', 'description', 'text'],
  ['cost_price', 'cost price', 'money'],
  ['selling_price', 'selling price', 'money'],
];

const peso = (value) =>
  `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const show = (value, kind) => {
  if (kind === 'money') return peso(value);
  return value === null || value === undefined || value === '' ? '(none)' : String(value);
};

/** What changed between two product rows: [{ field, label, from, to }]. */
function diffProduct(before, after) {
  const changes = [];
  for (const [field, label, kind] of FIELDS) {
    const a = before?.[field] ?? null;
    const b = after?.[field] ?? null;
    const same = kind === 'money' ? Number(a) === Number(b) : (a || null) === (b || null);
    if (!same) changes.push({ field, label, from: a, to: b, kind });
  }
  return changes;
}

/** One line the owner reads for a change, e.g. "Coke 1.5L: selling price ₱75.00 → ₱80.00." */
function describeChange({ action, productName, branchName, changes = [] }) {
  switch (action) {
    case 'created':
      return `Added ${productName}${branchName ? ` (starting stock in ${branchName})` : ''}.`;
    case 'branch_removed':
      return `Removed ${productName} from ${branchName || 'one branch'} only.`;
    case 'deleted':
      return `Removed ${productName} from every branch.`;
    case 'image_set':
      return `${productName}: changed the picture.`;
    case 'image_removed':
      return `${productName}: removed the picture.`;
    case 'stock': {
      const c = changes[0] || {};
      const why = c.reason && c.reason !== 'adjustment' ? ` (${c.reason})` : '';
      return `${productName}: stock in ${branchName || 'a branch'} ${c.from} → ${c.to}${why}.`;
    }
    default: {
      const parts = changes.map((c) => `${c.label} ${show(c.from, c.kind)} → ${show(c.to, c.kind)}`);
      return `${productName}: ${parts.join(', ')}.`;
    }
  }
}

/**
 * Records an admin's product change and tells the owner. `admin` is
 * req.admin ({ id, full_name, email }). Does nothing for an update that
 * changed nothing.
 */
async function recordAdminProductChange({ tenantId, productId, branchId = null, branchName = null, admin, productName, action, changes = [] }) {
  if (action === 'updated' && changes.length === 0) return null;
  const adminName = admin?.full_name || admin?.email || 'Admin';
  const line = describeChange({ action, productName, branchName, changes });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const saved = await client.query(
      `INSERT INTO admin_product_changes
         (tenant_id, product_id, branch_id, admin_id, admin_name, product_name, action, changes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, created_at`,
      [tenantId, productId, branchId, admin?.id || null, adminName, productName, action,
        JSON.stringify(changes)]
    );

    // Add to the owner's unread notice from the last few hours, or start one.
    const open = await client.query(
      `SELECT id, data FROM owner_notifications
       WHERE tenant_id = $1 AND kind = $2 AND read_at IS NULL
         AND created_at > NOW() - ($3 || ' hours')::interval
       ORDER BY created_at DESC LIMIT 1
       FOR UPDATE`,
      [tenantId, NOTICE_KIND, String(NOTICE_WINDOW_HOURS)]
    );
    if (open.rows[0]) {
      const data = open.rows[0].data || {};
      const lines = [...(data.lines || []), line];
      await client.query(
        `UPDATE owner_notifications SET data = $2, created_at = NOW() WHERE id = $1`,
        [open.rows[0].id, JSON.stringify({
          lines: lines.slice(-NOTICE_MAX_LINES),
          count: (data.count || (data.lines || []).length) + 1,
        })]
      );
    } else {
      await client.query(
        `INSERT INTO owner_notifications (tenant_id, kind, data) VALUES ($1, $2, $3)`,
        [tenantId, NOTICE_KIND, JSON.stringify({ lines: [line], count: 1 })]
      );
    }
    await client.query('COMMIT');
    return { id: saved.rows[0].id, createdAt: saved.rows[0].created_at, line };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** The words of an admin_product_change notice. */
function describeAdminProductNotice(row) {
  const lines = row.data?.lines || [];
  const count = row.data?.count || lines.length;
  const hidden = count - lines.length;
  const message = [
    `The ${ADMIN_ACTOR_LABEL} changed ${count === 1 ? 'a product' : 'products'} in your store:`,
    ...lines.map((l) => `• ${l}`),
    ...(hidden > 0 ? [`…and ${hidden} earlier change${hidden === 1 ? '' : 's'}.`] : []),
    'Your cashier phones get these changes on their next sync. Contact support if you did not expect them.',
  ].join('\n');
  return {
    id: row.id,
    kind: row.kind,
    title: count === 1 ? `The ${ADMIN_ACTOR_LABEL} changed a product` : `The ${ADMIN_ACTOR_LABEL} changed ${count} products`,
    message,
    createdAt: row.created_at,
    readAt: row.read_at,
    read: row.read_at != null,
    violation: null,
  };
}

/** A product's admin changes, newest first. */
async function adminChangesFor(tenantId, productId, { limit = 20 } = {}) {
  const result = await pool.query(
    `SELECT c.id, c.action, c.changes, c.admin_name, c.created_at, c.product_name, b.name AS branch_name
     FROM admin_product_changes c
     LEFT JOIN branches b ON b.id = c.branch_id
     WHERE c.tenant_id = $1 AND c.product_id = $2
     ORDER BY c.created_at DESC
     LIMIT $3`,
    [tenantId, productId, limit]
  );
  return result.rows.map((row) => ({
    ...row,
    summary: describeChange({ action: row.action, productName: row.product_name, branchName: row.branch_name, changes: row.changes }),
  }));
}

module.exports = {
  NOTICE_KIND,
  adminChangesFor,
  describeAdminProductNotice,
  describeChange,
  diffProduct,
  recordAdminProductChange,
};
