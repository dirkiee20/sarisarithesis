const pool = require('../config/database');
const { latestInventorySelect } = require('./summary.service');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function httpError(status, message) {
  const error = new Error(message);
  error.statusCode = status;
  return error;
}

/**
 * Fills the `{{branch}}` / `{{branch:alias}}` markers in a query. With a
 * branch, each becomes `AND [alias.]branch_id = $n` (one extra parameter);
 * without one (all branches) they are removed. An unfilled marker is a SQL
 * syntax error, so a query that skips scoping fails loudly instead of
 * silently returning every branch.
 *
 * Usage: pool.query(...scoped(sql, params, req.branchScope))
 */
function scoped(sql, params, branchId) {
  const values = [...params];
  let index = null;
  const text = sql.replace(/\{\{branch(?::(\w+))?\}\}/g, (_match, alias) => {
    if (!branchId) return '';
    if (index === null) {
      values.push(branchId);
      index = values.length;
    }
    return `AND ${alias ? `${alias}.` : ''}branch_id = $${index}`;
  });
  return [text, values];
}

/**
 * Inventory totals across branches: each branch's latest inventory report,
 * summed. Returns a SELECT usable as a subquery or a LATERAL join.
 * `tenantRef` is a SQL expression for the tenant id (e.g. `$1` or `t.id`).
 */
function latestInventoryAggregateSql(tenantRef, scopeMarker = '') {
  return `
    SELECT
      COALESCE(SUM(per_branch.product_count), 0)::int AS product_count,
      COALESCE(SUM(per_branch.low_stock_count), 0)::int AS low_stock_count,
      COALESCE(SUM(per_branch.out_of_stock_count), 0)::int AS out_of_stock_count,
      COALESCE(SUM(per_branch.inventory_cost_value), 0)::float AS inventory_cost_value,
      COALESCE(SUM(per_branch.inventory_retail_value), 0)::float AS inventory_retail_value,
      MAX(per_branch.received_at) AS received_at,
      COUNT(*)::int AS reporting_branches,
      CASE WHEN COUNT(*) = 1 THEN (ARRAY_AGG(per_branch.inventory_summary))[1] END AS inventory_summary
    FROM (
      SELECT ${latestInventorySelect('lb')}, lb.received_at, lb.inventory_summary
      FROM (
        SELECT DISTINCT ON (s.branch_id) s.*
        FROM cashier_daily_summaries s
        WHERE s.tenant_id = ${tenantRef} ${scopeMarker}
          AND s.inventory_summary <> '{}'::jsonb
        ORDER BY s.branch_id, s.summary_date DESC, s.received_at DESC
      ) lb
    ) per_branch`;
}

async function getMainBranchId(tenantId, db = pool) {
  const result = await db.query(
    'SELECT id FROM branches WHERE tenant_id = $1 AND is_main LIMIT 1',
    [tenantId]
  );
  return result.rows[0]?.id || null;
}

/** The branch if it belongs to the tenant, otherwise null. */
async function findBranch(tenantId, branchId, db = pool) {
  if (!isUuid(branchId)) return null;
  const result = await db.query(
    'SELECT * FROM branches WHERE id = $1 AND tenant_id = $2',
    [branchId, tenantId]
  );
  return result.rows[0] || null;
}

/**
 * Sets `req.branchScope` for read endpoints: the branch whose data this
 * request may see, or null for all branches.
 */
async function resolveBranchScope(req, res, next) {
  try {
    const raw = req.query.branchId;
    const requested = raw && raw !== 'all' ? String(raw) : null;

    if (req.user.role === 'owner') {
      if (requested && !(await findBranch(req.tenantId, requested))) {
        return res.status(404).json({ error: 'Branch not found' });
      }
      req.branchScope = requested;
      return next();
    }

    const ownBranch = req.user.branch_id || (await getMainBranchId(req.tenantId));
    if (requested && requested !== ownBranch) {
      return res.status(403).json({ error: 'You can only view your own branch.' });
    }
    req.branchScope = ownBranch;
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  findBranch,
  getMainBranchId,
  httpError,
  isUuid,
  latestInventoryAggregateSql,
  resolveBranchScope,
  scoped,
};
