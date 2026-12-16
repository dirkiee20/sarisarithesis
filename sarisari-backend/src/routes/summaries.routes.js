const { permit, auditRequests, record, allowed } = require('../services/staff-access');
const express = require('express');
const pool = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const {
  SUMMARY_TOTALS_SQL,
  getDateRange,
  latestInventorySelect,
  normalizeSummaryPayload,
} = require('../services/summary.service');

const {
  findBranch,
  getMainBranchId,
  latestInventoryAggregateSql,
  resolveBranchScope,
  scoped,
} = require('../services/branch-scope');

const router = express.Router();
// Read queries are scoped to the request's branch (all branches when null).
const query = (req, sql, params) => pool.query(...scoped(sql, params, req.branchScope));

router.use(authenticate);

/**
 * The branch a cashier summary belongs to. Staff always sync to their own
 * branch. An owner may say which branch the phone is in (body.branchId);
 * otherwise the main branch.
 */
async function resolveSyncBranch(req) {
  if (req.user.role !== 'owner' && req.user.branch_id) {
    return req.user.branch_id;
  }
  const requested = req.body?.branchId;
  if (requested) {
    const branch = await findBranch(req.tenantId, String(requested));
    if (!branch || !branch.is_active) {
      const error = new Error('That branch does not exist or is closed. Choose another branch in the app.');
      error.statusCode = 400;
      throw error;
    }
    return branch.id;
  }
  return getMainBranchId(req.tenantId);
}

function toDateKey(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

router.post(
  '/cashier',
  requireRole('owner', 'manager', 'cashier'),
  asyncHandler(async (req, res) => {
    const summary = normalizeSummaryPayload(req.body || {}, req.user);
    const branchId = await resolveSyncBranch(req);
    if (req.user.role === 'owner' && branchId !== (await getMainBranchId(req.tenantId))) {
      // An owner can sync from phones in different branches on the same day.
      // The main branch keeps the plain key so existing summaries still match.
      summary.cashierKey = `${summary.cashierKey}:${branchId}`;
    }
    const client = await pool.connect();

    let result;
    try {
      await client.query('BEGIN');
      const prior = (await client.query(
        'SELECT cashier_user_id,expense_total,expense_count,transaction_count,net_revenue,discount_total,expense_breakdown FROM cashier_daily_summaries WHERE tenant_id=$1 AND cashier_key=$2 AND summary_date=$3 FOR UPDATE',
        [req.tenantId,summary.cashierKey,summary.summaryDate])).rows[0];
      if (prior?.cashier_user_id && prior.cashier_user_id !== req.user.id)
        throw Object.assign(new Error('This summary belongs to another staff member.'), {statusCode:403});
      if (summary.discountTotal > Number(prior?.discount_total || 0) && !allowed(req.user,'discounts'))
        throw Object.assign(new Error('Discount access required.'), {statusCode:403});
      const changedExpenses = Number(prior?.expense_total || 0) !== summary.expenseTotal ||
        Number(prior?.expense_count || 0) !== summary.expenseCount ||
        JSON.stringify(Object.entries(prior?.expense_breakdown || {}).sort()) !== JSON.stringify(Object.entries(summary.expenseBreakdown || {}).sort());
      if (changedExpenses) {
        if (!allowed(req.user,'expenses')) throw Object.assign(new Error('Expense access required.'), {statusCode:403});
        await record(client,req,'Updated expenses',summary.summaryDate + ' · ₱' + summary.expenseTotal,branchId);
      }
      if (!allowed(req.user,'checkout') && (Number(prior?.transaction_count || 0) !== summary.transactionCount ||
          Number(prior?.net_revenue || 0) !== summary.netRevenue)) throw Object.assign(new Error('Checkout access required.'), {statusCode:403});
      if (Number(prior?.discount_total || 0) !== summary.discountTotal) {
        await record(client,req,'Updated discounts on sales',summary.summaryDate + ' · ₱' + summary.discountTotal,branchId);
      }
      result = await client.query(
        `
        INSERT INTO cashier_daily_summaries (
          tenant_id,
          cashier_user_id,
          cashier_key,
          cashier_name,
          device_id,
          summary_date,
          period_start,
          period_end,
          currency,
          transaction_count,
          items_sold_count,
          gross_revenue,
          net_revenue,
          total_cost,
          gross_profit,
          expense_total,
          expense_count,
          discount_total,
          refund_total,
          cash_sales,
          gcash_sales,
          credit_sales,
          other_payment_sales,
          payment_breakdown,
          expense_breakdown,
          inventory_summary,
          metadata,
          client_batch_id,
          branch_id,
          received_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21, $22,
          $23, $24, $25, $26, $27, $28, $29, NOW()
        )
        ON CONFLICT (tenant_id, cashier_key, summary_date)
        DO UPDATE SET
          cashier_user_id = EXCLUDED.cashier_user_id,
          cashier_name = EXCLUDED.cashier_name,
          device_id = EXCLUDED.device_id,
          period_start = EXCLUDED.period_start,
          period_end = EXCLUDED.period_end,
          currency = EXCLUDED.currency,
          transaction_count = EXCLUDED.transaction_count,
          items_sold_count = EXCLUDED.items_sold_count,
          gross_revenue = EXCLUDED.gross_revenue,
          net_revenue = EXCLUDED.net_revenue,
          total_cost = EXCLUDED.total_cost,
          gross_profit = EXCLUDED.gross_profit,
          expense_total = EXCLUDED.expense_total,
          expense_count = EXCLUDED.expense_count,
          discount_total = EXCLUDED.discount_total,
          refund_total = EXCLUDED.refund_total,
          cash_sales = EXCLUDED.cash_sales,
          gcash_sales = EXCLUDED.gcash_sales,
          credit_sales = EXCLUDED.credit_sales,
          other_payment_sales = EXCLUDED.other_payment_sales,
          payment_breakdown = EXCLUDED.payment_breakdown,
          expense_breakdown = EXCLUDED.expense_breakdown,
          inventory_summary = EXCLUDED.inventory_summary,
          metadata = EXCLUDED.metadata,
          client_batch_id = EXCLUDED.client_batch_id,
          -- A day's sales stay with the branch they were first recorded in,
          -- so re-sent past days don't move when staff change branches.
          branch_id = COALESCE(cashier_daily_summaries.branch_id, EXCLUDED.branch_id),
          received_at = NOW(),
          updated_at = NOW()
        RETURNING
          id,
          tenant_id,
          cashier_user_id,
          cashier_key,
          cashier_name,
          device_id,
          summary_date,
          transaction_count,
          items_sold_count,
          gross_revenue,
          net_revenue,
          total_cost,
          gross_profit,
          expense_total,
          expense_count,
          branch_id,
          received_at
        `,
        [
          req.tenantId,
          summary.cashierUserId,
          summary.cashierKey,
          summary.cashierName,
          summary.deviceId,
          summary.summaryDate,
          summary.periodStart,
          summary.periodEnd,
          summary.currency,
          summary.transactionCount,
          summary.itemsSoldCount,
          summary.grossRevenue,
          summary.netRevenue,
          summary.totalCost,
          summary.grossProfit,
          summary.expenseTotal,
          summary.expenseCount,
          summary.discountTotal,
          summary.refundTotal,
          summary.cashSales,
          summary.gcashSales,
          summary.creditSales,
          summary.otherPaymentSales,
          summary.paymentBreakdown,
          summary.expenseBreakdown,
          summary.inventorySummary,
          summary.metadata,
          summary.clientBatchId,
          branchId,
        ]
      );

      const summaryId = result.rows[0].id;
      const summaryBranchId = result.rows[0].branch_id;
      await client.query(
        'DELETE FROM cashier_product_summaries WHERE cashier_summary_id = $1',
        [summaryId]
      );

      for (const product of summary.productSummaries) {
        await client.query(
          `INSERT INTO cashier_product_summaries (
             tenant_id,
             cashier_summary_id,
             cashier_user_id,
             cashier_key,
             summary_date,
             product_key,
             product_name,
             category,
             stock_on_hand,
             low_stock_threshold,
             units_sold,
             sales_revenue,
             gross_profit,
             selling_price,
             last_sold_at,
             branch_id
           )
           VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8,
             $9, $10, $11, $12, $13, $14, $15, $16
           )`,
          [
            req.tenantId,
            summaryId,
            summary.cashierUserId,
            summary.cashierKey,
            summary.summaryDate,
            product.productKey,
            product.productName,
            product.category,
            product.stockOnHand,
            product.lowStockThreshold,
            product.unitsSold,
            product.salesRevenue,
            product.grossProfit,
            product.sellingPrice,
            product.lastSoldAt,
            summaryBranchId,
          ]
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    res.status(201).json({
      message: 'Summary received',
      summary: result.rows[0],
      branchId: result.rows[0].branch_id,
      productSummaryCount: summary.productSummaries.length,
      privacy: {
        stored: 'summary_and_owner_product_summaries',
        rejectedDetails: [
          'barcodes',
          'images',
          'customers',
          'rawLineItems',
          'rawTransactions',
        ],
      },
    });
  })
);

router.get(
  '/store',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = getDateRange(req.query, req.user);

    const [
      totalsResult,
      dailyResult,
      manualTotalsResult,
      manualDailyResult,
      latestInventoryResult,
    ] = await Promise.all([
      query(req, 
        `${SUMMARY_TOTALS_SQL}
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3`,
        [req.tenantId, startDate, endDate]
      ),
      query(req, 
        `SELECT
           summary_date AS date,
           COALESCE(SUM(transaction_count), 0)::int AS transaction_count,
           COALESCE(SUM(items_sold_count), 0)::int AS items_sold_count,
           COALESCE(SUM(net_revenue), 0)::float AS revenue,
           COALESCE(SUM(gross_profit), 0)::float AS gross_profit,
           COALESCE(SUM(expense_total), 0)::float AS expenses,
           COALESCE(SUM(expense_count), 0)::int AS expense_count,
           MAX(received_at) AS latest_summary_at
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
         GROUP BY summary_date
         ORDER BY summary_date ASC`,
        [req.tenantId, startDate, endDate]
      ),
      query(req, 
        `SELECT
           COALESCE(SUM(amount), 0)::float AS total_expenses,
           COUNT(*)::int AS expense_count
         FROM expenses
         WHERE tenant_id = $1 {{branch}} AND expense_date::date BETWEEN $2 AND $3`,
        [req.tenantId, startDate, endDate]
      ),
      query(req, 
        `SELECT
           expense_date::date AS date,
           COALESCE(SUM(amount), 0)::float AS expenses,
           COUNT(*)::int AS expense_count,
           MAX(created_at) AS latest_summary_at
         FROM expenses
         WHERE tenant_id = $1 {{branch}} AND expense_date::date BETWEEN $2 AND $3
         GROUP BY expense_date::date
         ORDER BY date ASC`,
        [req.tenantId, startDate, endDate]
      ),
      query(req, 
        latestInventoryAggregateSql('$1', '{{branch:s}}'),
        [req.tenantId]
      ),
    ]);

    const totals = totalsResult.rows[0];
    const manualTotals = manualTotalsResult.rows[0] || {};
    const totalExpenses =
      Number(totals.total_expenses || 0) +
      Number(manualTotals.total_expenses || 0);
    const expenseCount =
      Number(totals.expense_count || 0) +
      Number(manualTotals.expense_count || 0);
    const inventory = latestInventoryResult.rows[0] || {};
    const dailyByDate = new Map(
      dailyResult.rows.map((row) => [
        toDateKey(row.date),
        {
          ...row,
          date: toDateKey(row.date),
          expenses: Number(row.expenses || 0),
          expense_count: Number(row.expense_count || 0),
        },
      ])
    );

    for (const row of manualDailyResult.rows) {
      const date = toDateKey(row.date);
      const existing = dailyByDate.get(date) || {
        date,
        transaction_count: 0,
        items_sold_count: 0,
        revenue: 0,
        gross_profit: 0,
        expenses: 0,
        latest_summary_at: null,
      };
      const manualLatest = row.latest_summary_at
        ? new Date(row.latest_summary_at)
        : null;
      const existingLatest = existing.latest_summary_at
        ? new Date(existing.latest_summary_at)
        : null;

      dailyByDate.set(date, {
        ...existing,
        expenses:
          Number(existing.expenses || 0) + Number(row.expenses || 0),
        expense_count:
          Number(existing.expense_count || 0) +
          Number(row.expense_count || 0),
        latest_summary_at:
          manualLatest && (!existingLatest || manualLatest > existingLatest)
            ? row.latest_summary_at
            : existing.latest_summary_at,
      });
    }

    res.json({
      period: { startDate, endDate },
      summary: {
        ...totals,
        total_expenses: totalExpenses,
        expense_count: expenseCount,
        net_income: Number(totals.gross_profit || 0) - totalExpenses,
        inventory,
      },
      daily: [...dailyByDate.values()].sort((left, right) =>
        String(left.date).localeCompare(String(right.date))
      ),
    });
  })
);

router.get(
  '/cashiers',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = getDateRange(req.query, req.user);

    const result = await query(req, 
      `SELECT
         COALESCE(cashier_user_id::text, cashier_key) AS cashier_key,
         cashier_user_id,
         COALESCE(MAX(cashier_name), 'Unknown cashier') AS cashier_name,
         COALESCE(SUM(transaction_count), 0)::int AS transaction_count,
         COALESCE(SUM(items_sold_count), 0)::int AS items_sold_count,
         COALESCE(SUM(net_revenue), 0)::float AS total_revenue,
         COALESCE(SUM(gross_profit), 0)::float AS gross_profit,
         COALESCE(SUM(expense_total), 0)::float AS total_expenses,
         COUNT(*)::int AS summary_count,
         MAX(received_at) AS latest_summary_at
       FROM cashier_daily_summaries
       WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
       GROUP BY COALESCE(cashier_user_id::text, cashier_key), cashier_user_id
       ORDER BY total_revenue DESC, latest_summary_at DESC`,
      [req.tenantId, startDate, endDate]
    );

    res.json({
      period: { startDate, endDate },
      cashiers: result.rows,
    });
  })
);

router.get(
  '/expenses',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = getDateRange(req.query, req.user);
    const limit = Math.min(parseInt(req.query.limit) || 30, 100);
    const todayDate = req.query.todayDate ? toDateKey(req.query.todayDate) : null;
    const weekStartDate = req.query.weekStartDate
      ? toDateKey(req.query.weekStartDate)
      : null;
    const monthStartDate = req.query.monthStartDate
      ? toDateKey(req.query.monthStartDate)
      : null;

    const [summaryTotalsResult, manualTotalsResult, expensesResult] = await Promise.all([
      query(req, 
        `SELECT
           COALESCE(SUM(CASE
             WHEN summary_date = COALESCE($2::date, CURRENT_DATE)
             THEN expense_total ELSE 0
           END), 0)::float AS today_total,
           COALESCE(SUM(CASE
             WHEN summary_date BETWEEN
               COALESCE(
                 $3::date,
                 (CURRENT_DATE - ((EXTRACT(ISODOW FROM CURRENT_DATE)::int - 1) * INTERVAL '1 day'))::date
               )
               AND COALESCE($2::date, CURRENT_DATE)
             THEN expense_total ELSE 0
           END), 0)::float AS week_total,
           COALESCE(SUM(CASE
             WHEN summary_date BETWEEN
               COALESCE($4::date, DATE_TRUNC('month', COALESCE($2::date, CURRENT_DATE))::date)
               AND COALESCE($2::date, CURRENT_DATE)
             THEN expense_total ELSE 0
           END), 0)::float AS month_total
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}}`,
        [req.tenantId, todayDate, weekStartDate, monthStartDate]
      ),
      query(req, 
        `SELECT
           COALESCE(SUM(CASE
             WHEN expense_date::date = COALESCE($2::date, CURRENT_DATE)
             THEN amount ELSE 0
           END), 0)::float AS today_total,
           COALESCE(SUM(CASE
             WHEN expense_date::date BETWEEN
               COALESCE(
                 $3::date,
                 (CURRENT_DATE - ((EXTRACT(ISODOW FROM CURRENT_DATE)::int - 1) * INTERVAL '1 day'))::date
               )
               AND COALESCE($2::date, CURRENT_DATE)
             THEN amount ELSE 0
           END), 0)::float AS week_total,
           COALESCE(SUM(CASE
             WHEN expense_date::date BETWEEN
               COALESCE($4::date, DATE_TRUNC('month', COALESCE($2::date, CURRENT_DATE))::date)
               AND COALESCE($2::date, CURRENT_DATE)
             THEN amount ELSE 0
           END), 0)::float AS month_total
         FROM expenses
         WHERE tenant_id = $1 {{branch}}`,
        [req.tenantId, todayDate, weekStartDate, monthStartDate]
      ),
      query(req, 
        `WITH expense_rows AS (
           SELECT
             summaries.summary_date,
             entry.key AS category,
             NULL::text AS title,
             COALESCE(NULLIF(entry.value, '')::numeric, 0) AS amount,
             1::int AS expense_count,
             summaries.received_at,
             'cashier_summary'::text AS source
           FROM cashier_daily_summaries summaries
           CROSS JOIN LATERAL jsonb_each_text(summaries.expense_breakdown) entry
           WHERE summaries.tenant_id = $1 {{branch:summaries}}
             AND summaries.summary_date BETWEEN $2 AND $3
             AND COALESCE(NULLIF(entry.value, '')::numeric, 0) > 0

           UNION ALL

           SELECT
             summary_date,
             'General' AS category,
             NULL::text AS title,
             expense_total::numeric AS amount,
             GREATEST(expense_count, 1)::int AS expense_count,
             received_at,
             'cashier_summary'::text AS source
           FROM cashier_daily_summaries
           WHERE tenant_id = $1 {{branch}}
             AND summary_date BETWEEN $2 AND $3
             AND expense_total > 0
             AND expense_breakdown = '{}'::jsonb

           UNION ALL

           SELECT
             expense_date::date AS summary_date,
             COALESCE(category, 'General') AS category,
             title,
             amount::numeric AS amount,
             1::int AS expense_count,
             created_at AS received_at,
             'manual_expense'::text AS source
           FROM expenses
           WHERE tenant_id = $1 {{branch}}
             AND expense_date::date BETWEEN $2 AND $3
         )
         SELECT
           summary_date AS date,
           category,
           title,
           source,
           COALESCE(SUM(amount), 0)::float AS amount,
           COALESCE(SUM(expense_count), 0)::int AS count,
           MAX(received_at) AS latest_summary_at
         FROM expense_rows
         GROUP BY source, summary_date, category, title
         ORDER BY summary_date DESC, latest_summary_at DESC, amount DESC, category ASC
         LIMIT $4`,
        [req.tenantId, startDate, endDate, limit]
      ),
    ]);
    const summaryTotals = summaryTotalsResult.rows[0] || {};
    const manualTotals = manualTotalsResult.rows[0] || {};
    const totals = {
      today_total: Number(summaryTotals.today_total || 0) + Number(manualTotals.today_total || 0),
      week_total: Number(summaryTotals.week_total || 0) + Number(manualTotals.week_total || 0),
      month_total: Number(summaryTotals.month_total || 0) + Number(manualTotals.month_total || 0),
    };

    res.json({
      period: { startDate, endDate },
      totals,
      expenses: expensesResult.rows,
      privacy: {
        source: 'cashier_daily_summary_expense_breakdown_and_owner_expenses',
        excludedFields: ['receipt', 'vendor', 'rawExpenseRecord'],
      },
    });
  })
);

router.get(
  '/products',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = getDateRange(req.query, req.user);
    const limit = Math.min(parseInt(req.query.limit) || 100, 500);

    const result = await query(req, 
      `WITH filtered AS (
         SELECT *
         FROM cashier_product_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
       ),
       totals AS (
         SELECT
           product_key,
           MAX(product_name) AS product_name,
           MAX(category) AS category,
           COALESCE(SUM(units_sold), 0)::int AS units_sold,
           COALESCE(SUM(sales_revenue), 0)::float AS sales_revenue,
           COALESCE(SUM(gross_profit), 0)::float AS gross_profit,
           COUNT(DISTINCT cashier_summary_id)::int AS reporting_days
         FROM filtered
         GROUP BY product_key
       ),
       latest_per_branch AS (
         SELECT DISTINCT ON (branch_id, product_key)
           product_key,
           product_name,
           category,
           stock_on_hand,
           low_stock_threshold,
           selling_price,
           summary_date,
           created_at
         FROM filtered
         ORDER BY branch_id, product_key, summary_date DESC, created_at DESC
       ),
       -- Stock is summed across branches; each branch reports its own count.
       latest AS (
         SELECT
           product_key,
           MAX(product_name) AS product_name,
           MAX(category) AS category,
           SUM(stock_on_hand) AS stock_on_hand,
           SUM(low_stock_threshold) AS low_stock_threshold,
           MAX(selling_price) AS selling_price,
           MAX(summary_date) AS latest_summary_date,
           MAX(created_at) AS latest_synced_at,
           COUNT(*)::int AS branch_count
         FROM latest_per_branch
         GROUP BY product_key
       )
       SELECT
         totals.product_key,
         COALESCE(latest.product_name, totals.product_name) AS product_name,
         COALESCE(latest.category, totals.category) AS category,
         COALESCE(latest.stock_on_hand, 0)::int AS stock_on_hand,
         COALESCE(latest.low_stock_threshold, 0)::int AS low_stock_threshold,
         COALESCE(latest.selling_price, 0)::float AS selling_price,
         totals.units_sold,
         totals.sales_revenue,
         totals.gross_profit,
         totals.reporting_days,
         latest.latest_summary_date,
         latest.latest_synced_at,
         COALESCE(latest.branch_count, 0) AS branch_count
       FROM totals
       LEFT JOIN latest ON latest.product_key = totals.product_key
       ORDER BY totals.sales_revenue DESC, totals.units_sold DESC, product_name ASC
       LIMIT $4`,
      [req.tenantId, startDate, endDate, limit]
    );

    res.json({
      period: { startDate, endDate },
      products: result.rows,
      privacy: {
        stored: 'owner_redacted_product_summaries',
        excludedFields: ['barcode', 'image', 'customer', 'rawTransaction'],
      },
    });
  })
);

/**
 * Everything the owner app's Reports screen shows for a date range, in one
 * call: totals with the previous period for comparison, daily rows, top
 * products, payment mix, expenses by category, cashiers and (all-branch view)
 * a branch comparison. Plan history limits apply.
 */
function previousRange(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const days = Math.round((end - start) / 86400000) + 1;
  const prevEnd = new Date(start.getTime() - 86400000);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86400000);
  return { prevStart: toDateKey(prevStart), prevEnd: toDateKey(prevEnd), days };
}

/** Utang and cashier-shift figures for the report period. */
async function creditAndShifts(req, startDate, endDate) {
  const params = [req.tenantId, startDate, endDate];
  const branch = req.branchScope ? 'AND branch_id = $4' : '';
  if (req.branchScope) params.push(req.branchScope);
  const [credit, outstanding, shifts] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(amount) FILTER (WHERE entry_type = 'credit'), 0)::float AS given,
              COALESCE(SUM(amount) FILTER (WHERE entry_type = 'payment'), 0)::float AS collected
       FROM credit_entries
       WHERE tenant_id = $1 ${branch}
         AND (occurred_at AT TIME ZONE 'Asia/Manila')::date BETWEEN $2 AND $3`,
      params
    ),
    pool.query(
      `SELECT COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE -amount END), 0)::float AS total,
              COUNT(DISTINCT customer_id)::int AS customers
       FROM credit_entries WHERE tenant_id = $1 ${req.branchScope ? 'AND branch_id = $2' : ''}`,
      req.branchScope ? [req.tenantId, req.branchScope] : [req.tenantId]
    ),
    pool.query(
      `SELECT COUNT(*)::int AS count,
              COALESCE(SUM(cash_difference) FILTER (WHERE cash_difference < 0), 0)::float AS short,
              COALESCE(SUM(cash_difference) FILTER (WHERE cash_difference > 0), 0)::float AS over,
              COUNT(*) FILTER (WHERE cash_difference <> 0)::int AS with_difference
       FROM shifts
       WHERE tenant_id = $1 ${branch} AND status = 'closed'
         AND (started_at AT TIME ZONE 'Asia/Manila')::date BETWEEN $2 AND $3`,
      params
    ),
  ]);
  return {
    utang: {
      given: credit.rows[0].given,
      collected: credit.rows[0].collected,
      outstanding: outstanding.rows[0].total,
    },
    shifts: shifts.rows[0],
  };
}

// A cashier may read only their own sales today. Keep this separate from
// the full report, which includes costs, margins and other staff.
router.get(
  '/my-sales-today',
  requireRole('cashier','manager'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
    const params = [req.tenantId, req.user.id, date];
    const filter = 'tenant_id = $1 {{branch}} AND cashier_user_id = $2 AND summary_date = $3';
    const [sales, products] = await Promise.all([
      query(req, `SELECT COALESCE(SUM(transaction_count), 0)::int AS transactions,
                        COALESCE(SUM(net_revenue), 0)::float AS revenue,
                        COALESCE(SUM(cash_sales), 0)::float AS cash,
                        COALESCE(SUM(gcash_sales), 0)::float AS gcash,
                        COALESCE(SUM(credit_sales), 0)::float AS credit,
                        COALESCE(SUM(other_payment_sales), 0)::float AS other
                 FROM cashier_daily_summaries WHERE ${filter}`, params),
      query(req, `SELECT MAX(product_name) AS product_name, SUM(units_sold)::float AS units_sold
                 FROM cashier_product_summaries WHERE ${filter}
                 GROUP BY product_key HAVING SUM(units_sold) > 0
                 ORDER BY units_sold DESC, product_key LIMIT 5`, params),
    ]);
    const { transactions, revenue, ...payments } = sales.rows[0];
    res.json({
      totals: { transactions, revenue },
      daily: [{ date, transactions, revenue }],
      payments: Object.entries(payments).map(([method, amount]) => ({ method, amount })),
      topProducts: products.rows,
    });
  })
);

router.get(
  '/report',
  permit('reports'), auditRequests,
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const pos = req.query.view === 'pos';
    if (pos && !req.branchScope) req.branchScope = await getMainBranchId(req.tenantId);
    const range = getDateRange({ period: 'week', ...req.query }, req.user);
    const { startDate, endDate } = range;
    if (startDate === '1970-01-01') {
      const error = new Error('Choose a date range.');
      error.statusCode = 400;
      throw error;
    }
    const { prevStart, prevEnd, days } = previousRange(startDate, endDate);
    const t = req.tenantId;

    const totalsSql = `${SUMMARY_TOTALS_SQL}
      FROM cashier_daily_summaries
      WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3`;
    const manualSql = `SELECT COALESCE(SUM(amount), 0)::float AS total, COUNT(*)::int AS count
      FROM expenses WHERE tenant_id = $1 {{branch}} AND expense_date::date BETWEEN $2 AND $3`;

    const [
      totals, prevTotals, manual, prevManual, daily, manualDaily,
      products, expenseCats, cashiers, branches,
    ] = await Promise.all([
      query(req, totalsSql, [t, startDate, endDate]),
      query(req, totalsSql, [t, prevStart, prevEnd]),
      query(req, manualSql, [t, startDate, endDate]),
      query(req, manualSql, [t, prevStart, prevEnd]),
      query(req,
        `SELECT summary_date AS date,
                COALESCE(SUM(transaction_count), 0)::int AS transactions,
                COALESCE(SUM(net_revenue), 0)::float AS revenue,
                COALESCE(SUM(gross_profit), 0)::float AS gross_profit,
                COALESCE(SUM(expense_total), 0)::float AS expenses
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
         GROUP BY summary_date`,
        [t, startDate, endDate]),
      query(req,
        `SELECT expense_date::date AS date, COALESCE(SUM(amount), 0)::float AS expenses
         FROM expenses WHERE tenant_id = $1 {{branch}} AND expense_date::date BETWEEN $2 AND $3
         GROUP BY expense_date::date`,
        [t, startDate, endDate]),
      query(req,
        `SELECT product_key, MAX(product_name) AS product_name, MAX(category) AS category,
                COALESCE(SUM(units_sold), 0)::int AS units_sold,
                COALESCE(SUM(sales_revenue), 0)::float AS revenue,
                COALESCE(SUM(gross_profit), 0)::float AS gross_profit
         FROM cashier_product_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
         GROUP BY product_key
         HAVING SUM(units_sold) > 0
         ORDER BY ${pos ? 'units_sold DESC, revenue DESC' : 'revenue DESC, units_sold DESC'}
         LIMIT 10`,
        [t, startDate, endDate]),
      query(req,
        `WITH rows AS (
           SELECT entry.key AS category, COALESCE(NULLIF(entry.value, '')::numeric, 0) AS amount
           FROM cashier_daily_summaries s
           CROSS JOIN LATERAL jsonb_each_text(s.expense_breakdown) entry
           WHERE s.tenant_id = $1 {{branch:s}} AND s.summary_date BETWEEN $2 AND $3
           UNION ALL
           SELECT 'General', expense_total FROM cashier_daily_summaries
           WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
             AND expense_total > 0 AND expense_breakdown = '{}'::jsonb
           UNION ALL
           SELECT COALESCE(category, 'General'), amount FROM expenses
           WHERE tenant_id = $1 {{branch}} AND expense_date::date BETWEEN $2 AND $3
         )
         SELECT category, SUM(amount)::float AS amount FROM rows
         GROUP BY category HAVING SUM(amount) > 0 ORDER BY amount DESC`,
        [t, startDate, endDate]),
      query(req,
        `SELECT cashier_user_id, COALESCE(MAX(cashier_name), 'Unknown cashier') AS cashier_name,
                COALESCE(SUM(transaction_count), 0)::int AS transactions,
                COALESCE(SUM(net_revenue), 0)::float AS revenue,
                COUNT(DISTINCT summary_date)::int AS days_worked
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
         GROUP BY cashier_user_id, COALESCE(cashier_user_id::text, cashier_name)
         ORDER BY revenue DESC`,
        [t, startDate, endDate]),
      req.branchScope
        ? Promise.resolve({ rows: [] })
        : pool.query(
            `SELECT b.id, b.name, b.is_main,
                    COALESCE(s.revenue, 0)::float AS revenue,
                    COALESCE(s.gross_profit, 0)::float AS gross_profit,
                    COALESCE(s.transactions, 0)::int AS transactions,
                    (COALESCE(s.expenses, 0) + COALESCE(e.expenses, 0))::float AS expenses
             FROM branches b
             LEFT JOIN (
               SELECT branch_id, SUM(net_revenue) AS revenue, SUM(gross_profit) AS gross_profit,
                      SUM(transaction_count) AS transactions, SUM(expense_total) AS expenses
               FROM cashier_daily_summaries
               WHERE tenant_id = $1 AND summary_date BETWEEN $2 AND $3
               GROUP BY branch_id
             ) s ON s.branch_id = b.id
             LEFT JOIN (
               SELECT branch_id, SUM(amount) AS expenses FROM expenses
               WHERE tenant_id = $1 AND expense_date::date BETWEEN $2 AND $3
               GROUP BY branch_id
             ) e ON e.branch_id = b.id
             WHERE b.tenant_id = $1 AND (b.is_active OR s.revenue > 0)
             ORDER BY b.is_main DESC, revenue DESC, b.name`,
            [t, startDate, endDate]),
    ]);

    const sumUp = (row, manualRow) => {
      const r = row || {};
      const expenses = Number(r.total_expenses || 0) + Number(manualRow?.total || 0);
      const revenue = Number(r.total_revenue || 0);
      const grossProfit = Number(r.gross_profit || 0);
      return {
        revenue,
        cost: Number(r.total_cost || 0),
        grossProfit,
        expenses,
        netProfit: grossProfit - expenses,
        transactions: Number(r.transaction_count || 0),
        itemsSold: Number(r.items_sold_count || 0),
        averageSale: r.transaction_count ? revenue / r.transaction_count : 0,
        discounts: Number(r.discount_total || 0),
        refunds: Number(r.refund_total || 0),
      };
    };

    // One row per day in the range, including days with no sales.
    const byDate = new Map();
    for (let i = 0; i < days; i += 1) {
      const key = toDateKey(new Date(new Date(`${startDate}T00:00:00Z`).getTime() + i * 86400000));
      byDate.set(key, { date: key, revenue: 0, grossProfit: 0, expenses: 0, transactions: 0 });
    }
    for (const row of daily.rows) {
      const d = byDate.get(toDateKey(row.date));
      if (!d) continue;
      d.revenue += row.revenue;
      d.grossProfit += row.gross_profit;
      d.expenses += row.expenses;
      d.transactions += row.transactions;
    }
    for (const row of manualDaily.rows) {
      const d = byDate.get(toDateKey(row.date));
      if (d) d.expenses += row.expenses;
    }
    const dailyRows = [...byDate.values()].map((d) => ({ ...d, netProfit: d.grossProfit - d.expenses }));

    const totalRow = totals.rows[0] || {};
    res.json({
      period: { startDate, endDate, days, limitedByPlan: Boolean(range.limitedByPlan) },
      previousPeriod: { startDate: prevStart, endDate: prevEnd },
      totals: sumUp(totalRow, manual.rows[0]),
      previous: sumUp(prevTotals.rows[0], prevManual.rows[0]),
      payments: [
        { method: 'cash', amount: Number(totalRow.cash_sales || 0) },
        { method: 'gcash', amount: Number(totalRow.gcash_sales || 0) },
        { method: 'credit', amount: Number(totalRow.credit_sales || 0) },
        { method: 'other', amount: Number(totalRow.other_payment_sales || 0) },
      ],
      daily: dailyRows,
      bestDay: dailyRows.reduce((best, d) => (d.revenue > (best?.revenue || 0) ? d : best), null),
      topProducts: products.rows,
      expensesByCategory: expenseCats.rows,
      cashiers: cashiers.rows,
      branches: branches.rows,
      ...(await creditAndShifts(req, startDate, endDate)),
      // Owner expenses not tied to a branch (e.g. delivery van), all-branch view only.
      sharedExpenses: req.branchScope
        ? 0
        : Number((await pool.query(
            `SELECT COALESCE(SUM(amount), 0)::float AS total FROM expenses
             WHERE tenant_id = $1 AND branch_id IS NULL AND expense_date::date BETWEEN $2 AND $3`,
            [t, startDate, endDate]
          )).rows[0].total),
    });
  })
);

module.exports = router;
