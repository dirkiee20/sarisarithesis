const pool = require('../config/database');
const { httpError } = require('./branch-scope');
const { itemsForEntries, openCredits } = require('./utang-items');

/**
 * A store's records as the owner app shows them: shifts, utang, branches and
 * expenses. The owner app's routes and the admin web's store page both read
 * and change them through here, so both see the same figures and follow the
 * same rules.
 */

const money = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** A Philippine date, YYYY-MM-DD, or null. */
function dateKey(value) {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) ? text : null;
}

function manilaToday() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

/** startDate..endDate, defaulting to the `days` days ending today in Manila. */
function period(query = {}, days = 14) {
  const end = dateKey(query.endDate) || manilaToday();
  const start = dateKey(query.startDate)
    || new Date(Date.parse(`${end}T00:00:00Z`) - (days - 1) * 86400000).toISOString().slice(0, 10);
  if (start > end) throw httpError(400, 'The start date must be on or before the end date.');
  return { startDate: start, endDate: end };
}

// ── Shifts ──────────────────────────────────────────────────────────────────

/** Open shifts first, then closed ones started in the period (Manila dates). */
async function shiftHistory(tenantId, branchId, query = {}) {
  const { startDate, endDate } = period(query, 14);
  const params = [tenantId, startDate, endDate];
  let branchFilter = '';
  if (branchId) {
    params.push(branchId);
    branchFilter = `AND s.branch_id = $${params.length}`;
  }
  const result = await pool.query(
    `SELECT s.id, s.branch_id, b.name AS branch_name, s.user_id, s.cashier_name, s.status,
            s.opening_cash::float, s.started_at, s.ended_at, s.transaction_count,
            s.sales_total::float, s.cash_sales::float, s.gcash_sales::float, s.credit_sales::float,
            s.credit_collected_cash::float, s.cash_expenses::float, s.expected_cash::float,
            s.counted_cash::float, s.cash_difference::float, s.notes, s.close_reason,
            s.shift_kind, s.totals_updated_at, s.selling_device IS NOT NULL AS selling,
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
  return {
    period: { startDate, endDate },
    shifts: result.rows,
    totals: {
      shifts: result.rows.length,
      open: result.rows.filter((s) => s.status === 'open').length,
      short: money(closed.filter((s) => s.cash_difference < 0).reduce((sum, s) => sum + s.cash_difference, 0)),
      over: money(closed.filter((s) => s.cash_difference > 0).reduce((sum, s) => sum + s.cash_difference, 0)),
    },
  };
}

/**
 * Closes a shift someone left open, without counting the cash. While a phone
 * still has checkout this refuses (SELLING_PHONE) unless phoneLost is true:
 * then the shift closes anyway and that phone's unsent sales are still taken
 * if it comes back online. `closedBy` is a store user id, or null for an admin.
 * Returns the updated row.
 */
async function forceCloseShift(shift, { closedBy = null, closer, reason, phoneLost = false }) {
  if (shift.status !== 'open') throw httpError(409, 'This shift has already ended.');
  const given = String(reason || '').trim().slice(0, 300);
  const text = phoneLost
    ? `Closed by ${closer} without the selling phone (lost or not working)${given ? `: ${given}` : ''}`
    : given || `Closed by ${closer}`;
  const result = await pool.query(
    `UPDATE shifts SET status = 'closed', ended_at = NOW(), closed_by = $2, close_reason = $3,
            lost_device = CASE WHEN $4 THEN selling_device ELSE lost_device END,
            selling_device = CASE WHEN $4 THEN NULL ELSE selling_device END,
            updated_at = NOW(), seq = nextval('live_change_seq')
     WHERE id = $1 AND status = 'open' AND ($4 OR selling_device IS NULL) RETURNING *`,
    [shift.id, closedBy, text, phoneLost]
  );
  if (!result.rowCount) {
    const error = httpError(409, `${shift.cashier_name || 'The cashier'}'s phone still has checkout. `
      + 'End the shift on that phone, or hand over checkout there first.');
    error.code = 'SELLING_PHONE';
    throw error;
  }
  return result.rows[0];
}

// ── Utang ───────────────────────────────────────────────────────────────────

/** Utang customers matching `where` (on alias c), with balance and activity. */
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

/** Who owes the store (or one branch), and how much. */
async function receivables(tenantId, branchId = null) {
  const params = [tenantId];
  let where = 'c.tenant_id = $1';
  if (branchId) {
    params.push(branchId);
    where += ` AND c.branch_id = $${params.length}`;
  }
  const rows = await customerRows(where, params);
  const branches = await pool.query('SELECT id, name FROM branches WHERE tenant_id = $1', [tenantId]);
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
     WHERE tenant_id = $1 ${branchId ? 'AND branch_id = $2' : ''}
       AND occurred_at >= DATE_TRUNC('month', NOW())`,
    branchId ? [tenantId, branchId] : [tenantId]
  );
  return {
    customers,
    totals: {
      outstanding: money(owing.reduce((s, c) => s + c.balance, 0)),
      customersOwing: owing.length,
      overLimit: owing.filter((c) => c.credit_limit && c.balance > c.credit_limit).length,
      givenThisMonth: month.rows[0].given,
      collectedThisMonth: month.rows[0].collected,
    },
  };
}

/** One utang customer's entries, newest first, with products and unpaid amounts. */
async function customerHistory(tenantId, customer) {
  const branch = await pool.query('SELECT name FROM branches WHERE id = $1', [customer.branch_id]);
  const out = { ...customer, branch_name: branch.rows[0]?.name || null };
  const entries = await pool.query(
    `SELECT id, entry_type, amount::float, payment_method, reference, note, cashier_name, occurred_at
     FROM credit_entries WHERE customer_id = $1 ORDER BY occurred_at DESC`,
    [customer.id]
  );
  // Each credit entry carries its products; `unpaid` says how much of it is
  // still owed, matching payments to the oldest utang first.
  const items = await itemsForEntries(pool, tenantId, entries.rows);
  const unpaid = new Map(openCredits(entries.rows).map((c) => [c.entry.id, c.remaining]));
  return {
    customer: out,
    entries: entries.rows.slice(0, 200).map((e) => (
      e.entry_type === 'credit'
        ? { ...e, items: items.get(e.id) || [], unpaid: unpaid.get(e.id) || 0 }
        : e
    )),
  };
}

// ── Branches ────────────────────────────────────────────────────────────────

async function activeBranchCount(tenantId) {
  const result = await pool.query(
    'SELECT COUNT(*)::int AS count FROM branches WHERE tenant_id = $1 AND is_active',
    [tenantId]
  );
  return result.rows[0].count;
}

async function branchNameTaken(tenantId, name, exceptId = null) {
  const result = await pool.query(
    `SELECT 1 FROM branches
     WHERE tenant_id = $1 AND LOWER(name) = LOWER($2) AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [tenantId, name, exceptId]
  );
  return result.rows.length > 0;
}

/** Why this branch can't be closed now, or null. */
async function branchCloseBlocker(branch) {
  if (branch.is_main) return { status: 409, error: 'The main branch cannot be closed.' };
  const staff = await pool.query(
    'SELECT COUNT(*)::int AS count FROM users WHERE branch_id = $1 AND is_active',
    [branch.id]
  );
  if (staff.rows[0].count > 0) {
    return {
      status: 409,
      error: `Move or deactivate this branch's ${staff.rows[0].count} active staff before closing it.`,
      activeStaff: staff.rows[0].count,
    };
  }
  return null;
}

// ── Expenses ────────────────────────────────────────────────────────────────

/**
 * A page of the store's expenses, newest first. `filters`: startDate,
 * endDate, category, branchId, page, limit. Expenses an admin recorded show
 * `recorded_by_name` as the admin label.
 */
async function expenseList(tenantId, filters = {}, adminLabel = null) {
  const page = Math.max(parseInt(filters.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 20, 1), 200);
  const params = [tenantId];
  // Columns are qualified with the `e` alias: users (joined below) also
  // has tenant_id, so unqualified names are ambiguous.
  let where = 'WHERE e.tenant_id = $1';
  if (filters.startDate) {
    params.push(dateKey(filters.startDate));
    where += ` AND e.expense_date >= ($${params.length}::date::timestamp AT TIME ZONE 'Asia/Manila')`;
  }
  if (filters.endDate) {
    params.push(dateKey(filters.endDate));
    where += ` AND e.expense_date < (($${params.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Manila')`;
  }
  if (filters.category) {
    params.push(filters.category);
    where += ` AND e.category = $${params.length}`;
  }
  if (filters.branchId === 'shared') {
    where += ' AND e.branch_id IS NULL';
  } else if (filters.branchId) {
    params.push(filters.branchId);
    where += ` AND e.branch_id = $${params.length}`;
  }
  const [count, rows] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS count, COALESCE(SUM(e.amount), 0)::float AS total FROM expenses e ${where}`, params),
    pool.query(
      `SELECT e.*, e.amount::float AS amount,
              COALESCE(u.full_name, CASE WHEN e.recorded_by_admin IS NOT NULL THEN $${params.length + 3}::text END) AS recorded_by_name,
              e.recorded_by_admin IS NOT NULL AS by_admin,
              b.name AS branch_name
       FROM expenses e
       LEFT JOIN users u ON u.id = e.recorded_by
       LEFT JOIN branches b ON b.id = e.branch_id
       ${where}
       ORDER BY e.expense_date DESC, e.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit, adminLabel]
    ),
  ]);
  const total = count.rows[0].count;
  return {
    expenses: rows.rows,
    totalAmount: count.rows[0].total,
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

module.exports = {
  activeBranchCount,
  branchCloseBlocker,
  branchNameTaken,
  customerHistory,
  customerRows,
  dateKey,
  expenseList,
  forceCloseShift,
  money,
  period,
  receivables,
  shiftHistory,
};
