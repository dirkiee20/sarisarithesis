const { permit } = require('../services/staff-access');
const express = require('express');
const pool = require('../config/database');
const { authenticate, requireRole, requireTier } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const {
  SUMMARY_TOTALS_SQL,
  getDateRange: getSummaryDateRange,
  latestInventorySelect,
} = require('../services/summary.service');
const { getTenantAiInsights } = require('../services/ai-insights.service');
const { requireFeature } = require('../middleware/plan.middleware');

const {
  latestInventoryAggregateSql,
  resolveBranchScope,
  scoped,
} = require('../services/branch-scope');

const router = express.Router();
// Read queries are scoped to the request's branch (all branches when null).
const query = (req, sql, params) => pool.query(...scoped(sql, params, req.branchScope));

router.use(authenticate);

// Helper: get date range
const getDateRange = (period) => {
  const now = new Date();
  let startDate;
  const endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

  switch (period?.toLowerCase()) {
    case 'today':
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      break;
    case 'week':
      startDate = new Date(now);
      const dow = now.getDay() || 7;
      startDate.setDate(now.getDate() - dow + 1);
      startDate.setHours(0, 0, 0, 0);
      break;
    case 'month':
      startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      break;
    case 'year':
      startDate = new Date(now.getFullYear(), 0, 1, 0, 0, 0);
      break;
    default:
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  }
  return { startDate, endDate };
};

// ── GET /api/analytics/overview ────────────────────────────────────────────
// Main KPI dashboard: revenue, profit, expenses, transactions
router.get(
  '/overview',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { period = 'today' } = req.query;
    const range = getSummaryDateRange(req.query, req.user);
    const { startDate, endDate } = range;

    const [summaryResult, latestInventoryResult, manualExpensesResult] =
      await Promise.all([
      query(req, 
        `${SUMMARY_TOTALS_SQL}
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3`,
        [req.tenantId, startDate, endDate]
      ),
      query(req, 
        latestInventoryAggregateSql('$1', '{{branch:s}}'),
        [req.tenantId]
      ),
      query(req, 
        `SELECT COALESCE(SUM(amount), 0)::float AS total_expenses
         FROM expenses
         WHERE tenant_id = $1 {{branch}} AND expense_date::date BETWEEN $2 AND $3`,
        [req.tenantId, startDate, endDate]
      ),
    ]);

    const summary = summaryResult.rows[0];
    const inventory = latestInventoryResult.rows[0] || {};
    const revenue = Number(summary.total_revenue || 0);
    const grossProfit = Number(summary.gross_profit || 0);
    const businessExpenses =
      Number(summary.total_expenses || 0) +
      Number(manualExpensesResult.rows[0]?.total_expenses || 0);
    const netProfit = grossProfit - businessExpenses;
    const profitMargin = revenue > 0 ? (grossProfit / revenue) * 100 : 0;

    res.json({
      period,
      // The days the figures cover. limitedByPlan: the plan's report history
      // moved the first day later than the one asked for.
      range: { startDate, endDate, limitedByPlan: Boolean(range.limitedByPlan) },
      kpis: {
        revenue,
        grossProfit,
        businessExpenses,
        netProfit,
        profitMarginPercent: parseFloat(profitMargin.toFixed(2)),
        transactionCount: Number(summary.transaction_count || 0),
        totalProducts: Number(inventory.product_count || 0),
        lowStockCount: Number(inventory.low_stock_count || 0),
      },
    });
  })
);

/**
 * A picked range is grouped by day for up to about two months and by month
 * beyond that, so a long range still fits on the chart.
 */
function customTrendFormat(startDate, endDate) {
  const days = Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86400000) + 1;
  return days > 62 ? 'Mon YYYY' : 'DD Mon';
}

// ── GET /api/analytics/sales-trend ─────────────────────────────────────────
// Revenue/profit grouped by time for charts
router.get(
  '/sales-trend',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { period = 'week' } = req.query;
    const { startDate, endDate } = getSummaryDateRange(req.query, req.user);

    let dateFormat;
    switch (period.toLowerCase()) {
      case 'today':    dateFormat = 'HH24:00'; break;
      case 'week':     dateFormat = 'Dy'; break;
      case 'month':    dateFormat = 'DD Mon'; break;
      case 'year':     dateFormat = 'Mon YYYY'; break;
      case 'custom':   dateFormat = customTrendFormat(startDate, endDate); break;
      default:         dateFormat = 'DD Mon';
    }

    const result = await query(req, 
      `SELECT
         TO_CHAR(summary_date::date, $1) AS label,
         COALESCE(SUM(net_revenue), 0) AS revenue,
         COALESCE(SUM(gross_profit), 0) AS profit,
         COALESCE(SUM(transaction_count), 0) AS transactions
       FROM cashier_daily_summaries
       WHERE tenant_id = $2 {{branch}} AND summary_date BETWEEN $3 AND $4
       GROUP BY TO_CHAR(summary_date::date, $1)
       ORDER BY MIN(summary_date)`,
      [dateFormat, req.tenantId, startDate, endDate]
    );

    res.json({ trend: result.rows, period });
  })
);

// ── GET /api/analytics/top-products ────────────────────────────────────────
router.get(
  '/top-products',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { period = 'month', limit = 10 } = req.query;
    const { startDate, endDate } = getSummaryDateRange(req.query, req.user);

    const result = await query(req, 
      `SELECT
         product_key AS product_id,
         MAX(product_name) AS product_name,
         MAX(category) AS category,
         COALESCE(SUM(units_sold), 0)::int AS total_quantity,
         COALESCE(SUM(sales_revenue), 0)::float AS total_revenue,
         COALESCE(SUM(gross_profit), 0)::float AS total_profit
       FROM cashier_product_summaries
       WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
       GROUP BY product_key
       ORDER BY total_revenue DESC, total_quantity DESC
       LIMIT $4`,
      [req.tenantId, startDate, endDate, parseInt(limit)]
    );

    res.json({
      topProducts: result.rows,
      period,
      privacy: {
        source: 'owner_redacted_product_summaries',
        excludedFields: ['barcode', 'image', 'customer', 'rawTransaction'],
      },
    });
  })
);

// ── GET /api/analytics/payment-methods ─────────────────────────────────────
router.get(
  '/payment-methods',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { period = 'month' } = req.query;
    const { startDate, endDate } = getSummaryDateRange(req.query, req.user);

    const result = await query(req, 
      `SELECT payment_method, transaction_count, total_amount
       FROM (
         SELECT 'cash' AS payment_method, 0::int AS transaction_count, COALESCE(SUM(cash_sales), 0)::float AS total_amount
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
         UNION ALL
         SELECT 'gcash', 0::int, COALESCE(SUM(gcash_sales), 0)::float
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
         UNION ALL
         SELECT 'credit', 0::int, COALESCE(SUM(credit_sales), 0)::float
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
         UNION ALL
         SELECT 'other', 0::int, COALESCE(SUM(other_payment_sales), 0)::float
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}} AND summary_date BETWEEN $2 AND $3
       ) payment_totals
       WHERE total_amount > 0
       ORDER BY total_amount DESC`,
      [req.tenantId, startDate, endDate]
    );

    res.json({ paymentMethods: result.rows, period });
  })
);

// ── GET /api/analytics/expenses-by-category ────────────────────────────────
router.get(
  '/expenses-by-category',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const { period = 'month' } = req.query;
    const { startDate, endDate } = getSummaryDateRange(req.query, req.user);

    const result = await query(req, 
      `WITH expense_rows AS (
         SELECT
           entry.key AS category,
           COALESCE(NULLIF(entry.value, '')::numeric, 0) AS total,
           1::int AS count
         FROM cashier_daily_summaries summaries
         CROSS JOIN LATERAL jsonb_each_text(summaries.expense_breakdown) entry
         WHERE summaries.tenant_id = $1 {{branch:summaries}}
           AND summaries.summary_date BETWEEN $2 AND $3

         UNION ALL

         SELECT
           'General' AS category,
           expense_total::numeric AS total,
           GREATEST(expense_count, 1)::int AS count
         FROM cashier_daily_summaries
         WHERE tenant_id = $1 {{branch}}
           AND summary_date BETWEEN $2 AND $3
           AND expense_total > 0
           AND expense_breakdown = '{}'::jsonb

         UNION ALL

         SELECT
           COALESCE(NULLIF(category, ''), 'General') AS category,
           amount::numeric AS total,
           1::int AS count
         FROM expenses
         WHERE tenant_id = $1 {{branch}}
           AND expense_date::date BETWEEN $2 AND $3
       )
       SELECT
         category,
         COALESCE(SUM(total), 0)::float AS total,
         COALESCE(SUM(count), 0)::int AS count
       FROM expense_rows
       WHERE total > 0
       GROUP BY category
       ORDER BY total DESC`,
      [req.tenantId, startDate, endDate]
    );

    res.json({
      expensesByCategory: result.rows,
      period,
    });
  })
);

// ── GET /api/analytics/inventory-value ─────────────────────────────────────
router.get(
  '/inventory-value',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const result = await query(req, 
      latestInventoryAggregateSql('$1', '{{branch:s}}'),
      [req.tenantId]
    );

    const latest = result.rows[0] || {};

    res.json({
      summary: {
        total_products: latest.product_count || 0,
        low_stock_count: latest.low_stock_count || 0,
        out_of_stock_count: latest.out_of_stock_count || 0,
        cost_value: latest.inventory_cost_value || 0,
        selling_value: latest.inventory_retail_value || 0,
        potential_profit:
          Number(latest.inventory_retail_value || 0) -
          Number(latest.inventory_cost_value || 0),
        latest_summary_at: latest.received_at || null,
      },
      byCategory: [],
      message: 'Inventory is represented as a store-level summary only.',
    });
  })
);

// ── GET /api/analytics/daily-breakdown ─────────────────────────────────────
// Daily sales for the past N days (for sparklines/mini-charts)
router.get(
  '/daily-breakdown',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  asyncHandler(async (req, res) => {
    const days = Math.min(parseInt(req.query.days) || 30, 90);

    const result = await query(req, 
      `SELECT
         summary_date AS date,
         COALESCE(SUM(net_revenue), 0) AS revenue,
         COALESCE(SUM(gross_profit), 0) AS profit,
         COALESCE(SUM(transaction_count), 0) AS transactions
       FROM cashier_daily_summaries
       WHERE tenant_id = $1 {{branch}}
         AND summary_date >= (CURRENT_DATE - INTERVAL '${days} days')
       GROUP BY summary_date
       ORDER BY date ASC`,
      [req.tenantId]
    );

    res.json({ dailyBreakdown: result.rows, days });
  })
);

// ── GET /api/analytics/ai-insights ─────────────────────────────────────────
// AI-powered forecasting and restock recommendations
router.get(
  '/ai-insights',
  requireRole('owner', 'manager'), permit('reports'),
  resolveBranchScope,
  requireFeature('ai_insights'),
  asyncHandler(async (req, res) => {
    const insights = await getTenantAiInsights(req.tenantId, req.branchScope);
    res.json(insights);
  })
);

module.exports = router;
