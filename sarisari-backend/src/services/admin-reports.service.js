const pool = require('../config/database');
const { LOW_STOCK } = require('./live-catalog');
const { getPlan } = require('../config/plans');
const { PENALTY_ACTIONS, TAX_TYPES, getViolationRule } = require('../config/policies');
const { getDateRange } = require('./summary.service');
const { latestInventoryAggregateSql } = require('./branch-scope');
const { DAYS_OVERDUE_SQL, describeBilling } = require('./enforcement.service');
const { describePurpose } = require('./billing.service');
const { invoiceNumber } = require('./invoice.service');
const { estimateTax, getTaxSettings, round2 } = require('./tax.service');

function httpError(status, message) {
  const error = new Error(message);
  error.statusCode = status;
  return error;
}

/**
 * Latest known state of each product a store has synced, plus its sales over
 * the last 30 days. Built from cashier product summaries (the backend never
 * stores raw transactions).
 */
async function getTenantProducts(tenantId, { search, category, stock, branchId, live = false } = {}) {
  const params = [tenantId];
  let branchFilter = '';
  if (branchId) {
    params.push(branchId);
    branchFilter = `AND branch_id = $${params.length}`;
  }
  const filters = [];
  if (search) {
    params.push(`%${search}%`);
    filters.push(`latest.product_name ILIKE $${params.length}`);
  }
  if (category) {
    params.push(category);
    filters.push(`latest.category = $${params.length}`);
  }
  if (stock === 'low') {
    filters.push('latest.stock_on_hand > 0 AND latest.stock_on_hand <= GREATEST(latest.low_stock_threshold, 1)');
  } else if (stock === 'out') {
    filters.push('latest.stock_on_hand <= 0');
  }

  // Live inventory supplies stable IDs for editing. Keep cashier sales, which
  // are keyed by name and category, separate from the stock aggregation.
  const inventory = live ? `latest AS (
       SELECT p.id::text AS product_key, p.id, p.name AS product_name, p.category,
              p.selling_price, SUM(bs.stock)::int AS stock_on_hand,
              ${LOW_STOCK} AS low_stock_threshold,
              GREATEST(p.updated_at, MAX(bs.updated_at)) AS last_reported_at,
              MAX(bs.updated_at)::date AS last_reported_date,
              (ARRAY_AGG(b.id ORDER BY b.is_active DESC, b.is_main DESC, b.name, b.id))[1] AS branch_id,
              (ARRAY_AGG(bs.stock ORDER BY b.is_active DESC, b.is_main DESC, b.name, b.id))[1] AS branch_stock
       FROM live_products p
       JOIN branch_stock bs ON bs.product_id = p.id AND NOT bs.is_removed
       JOIN branches b ON b.id = bs.branch_id
       WHERE p.tenant_id = $1 AND NOT p.is_deleted ${branchId ? 'AND bs.branch_id = $2' : ''}
       GROUP BY p.id
     )` : `latest_per_branch AS (
       SELECT DISTINCT ON (branch_id, product_key)
         product_key, product_name, category, stock_on_hand,
         low_stock_threshold, selling_price, summary_date, updated_at
       FROM cashier_product_summaries
       WHERE tenant_id = $1 ${branchFilter}
       ORDER BY branch_id, product_key, summary_date DESC, updated_at DESC
     ),
     -- Each branch reports its own stock; the store total is their sum.
     latest AS (
       SELECT
         product_key,
         MAX(product_name) AS product_name,
         MAX(category) AS category,
         SUM(stock_on_hand)::int AS stock_on_hand,
         SUM(low_stock_threshold)::int AS low_stock_threshold,
         MAX(selling_price) AS selling_price,
         MAX(summary_date) AS last_reported_date,
         MAX(updated_at) AS last_reported_at,
         COUNT(*)::int AS branch_count
       FROM latest_per_branch
       GROUP BY product_key
     )`;
  const salesKey = live ? 'LOWER(product_name), LOWER(category)' : 'product_key';
  const result = await pool.query(
    `WITH ${inventory},
     recent_sales AS (
       SELECT ${live ? 'LOWER(product_name) AS name, LOWER(category) AS category' : 'product_key'},
              SUM(units_sold)::int AS units_sold_30d,
              SUM(sales_revenue)::float AS revenue_30d,
              SUM(gross_profit)::float AS gross_profit_30d,
              MAX(last_sold_at) AS last_sold_at
       FROM cashier_product_summaries
       WHERE tenant_id = $1 ${branchFilter} AND summary_date >= CURRENT_DATE - 29
       GROUP BY ${salesKey}
     )
     SELECT
       ${live ? 'latest.id, latest.branch_id, latest.branch_stock,' : ''}
       latest.product_key,
       latest.product_name,
       COALESCE(NULLIF(latest.category, ''), 'Uncategorized') AS category,
       latest.stock_on_hand,
       latest.low_stock_threshold,
       latest.selling_price::float AS selling_price,
       (latest.stock_on_hand * latest.selling_price)::float AS stock_value,
       CASE
         WHEN latest.stock_on_hand <= 0 THEN 'out'
         WHEN latest.stock_on_hand <= GREATEST(latest.low_stock_threshold, 1) THEN 'low'
         ELSE 'ok'
       END AS stock_status,
       COALESCE(recent_sales.units_sold_30d, 0) AS units_sold_30d,
       COALESCE(recent_sales.revenue_30d, 0) AS revenue_30d,
       COALESCE(recent_sales.gross_profit_30d, 0) AS gross_profit_30d,
       recent_sales.last_sold_at,
       latest.last_reported_date,
       latest.last_reported_at
     FROM latest
     LEFT JOIN recent_sales ON ${live
       ? 'recent_sales.name = LOWER(latest.product_name) AND recent_sales.category = LOWER(latest.category)'
       : 'recent_sales.product_key = latest.product_key'}
     ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
     ORDER BY latest.product_name ASC`,
    params
  );

  const products = result.rows;
  const categories = [...new Set(products.map((p) => p.category))].sort();
  return {
    products,
    categories,
    totals: {
      productCount: products.length,
      totalUnits: products.reduce((sum, p) => sum + Number(p.stock_on_hand), 0),
      stockValue: round2(products.reduce((sum, p) => sum + Number(p.stock_value), 0)),
      lowStock: products.filter((p) => p.stock_status === 'low').length,
      outOfStock: products.filter((p) => p.stock_status === 'out').length,
      revenue30d: round2(products.reduce((sum, p) => sum + Number(p.revenue_30d), 0)),
    },
    lastReportedAt: products.reduce(
      (max, p) => (!max || p.last_reported_at > max ? p.last_reported_at : max),
      null
    ),
  };
}

/** Gross sales per tenant between two dates (inclusive). */
async function salesByTenant(startDate, endDate, tenantId = null) {
  const params = [startDate, endDate];
  let tenantFilter = '';
  if (tenantId) {
    params.push(tenantId);
    tenantFilter = `AND t.id = $${params.length}`;
  }
  const result = await pool.query(
    `SELECT
       t.id, t.business_name, t.owner_email, t.subscription_tier,
       t.subscription_status, t.tin, t.tax_type, t.rdo_code,
       COALESCE(s.transaction_count, 0)::int AS transaction_count,
       COALESCE(s.revenue, 0)::float AS revenue, COALESCE(s.excluded,0)::float AS vat_excluded,
       COALESCE(s.gross_profit, 0)::float AS gross_profit,
       (COALESCE(s.cashier_expenses, 0) + COALESCE(e.manual_expenses, 0))::float AS expenses
     FROM tenants t
     LEFT JOIN (
       SELECT tenant_id,
              SUM(transaction_count) AS transaction_count,
              SUM(net_revenue) AS revenue,
              SUM(CASE WHEN jsonb_typeof(metadata->'vatExcluded')='number'
                THEN LEAST(net_revenue, GREATEST(0,(metadata->>'vatExcluded')::numeric)) ELSE 0 END) AS excluded,
              SUM(gross_profit) AS gross_profit,
              SUM(expense_total) AS cashier_expenses
       FROM cashier_daily_summaries
       WHERE summary_date BETWEEN $1 AND $2
       GROUP BY tenant_id
     ) s ON s.tenant_id = t.id
     LEFT JOIN (
       SELECT tenant_id, SUM(amount) AS manual_expenses
       FROM expenses
       WHERE expense_date::date BETWEEN $1 AND $2
       GROUP BY tenant_id
     ) e ON e.tenant_id = t.id
     WHERE TRUE ${tenantFilter}
     ORDER BY revenue DESC, t.business_name ASC`,
    params
  );
  return result.rows;
}

async function taxEstimates(startDate, endDate, tenantId = null) {
  const settings = await getTaxSettings();
  const yearStart = `${startDate.slice(0, 4)}-01-01`;
  const [periodRows, beforeRows] = await Promise.all([
    salesByTenant(startDate, endDate, tenantId),
    startDate > yearStart
      ? salesByTenant(yearStart, previousDay(startDate), tenantId)
      : Promise.resolve([]),
  ]);
  const before = new Map(beforeRows.map((row) => [row.id, row.revenue]));

  return {
    settings,
    rows: periodRows.map((row) => ({
      ...row,
      tax: estimateTax({
        taxType: row.tax_type,
        grossSales: row.revenue, vatExcluded: row.vat_excluded,
        salesBeforePeriodThisYear: before.get(row.id) || 0,
        settings,
      }),
    })),
  };
}

/**
 * One store's estimated tax for a period, the same figures the admin web
 * shows on the store's Tax tab. Dates are YYYY-MM-DD; the default is this
 * month so far. Returns null when the store does not exist.
 */
async function storeTaxSummary(tenantId, { startDate, endDate } = {}) {
  const now = new Date();
  const start =
    startDate || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const end = endDate || now.toISOString().slice(0, 10);
  const { rows, settings } = await taxEstimates(start, end, tenantId);
  if (rows.length === 0) return null;
  return { period: { startDate: start, endDate: end }, ...rows[0].tax, settings };
}

function previousDay(dateString) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

const money = (key, label) => ({ key, label, type: 'money' });
const text = (key, label) => ({ key, label, type: 'text' });
const number = (key, label) => ({ key, label, type: 'number' });
const date = (key, label) => ({ key, label, type: 'date' });

function sumColumn(rows, key) {
  return round2(rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0));
}

const REPORTS = {
  sales: {
    title: 'Store sales summary',
    description: 'Sales, profit and expenses per store for the period, from synced cashier summaries and owner-entered expenses.',
    usesPeriod: true,
    async build({ startDate, endDate, tenantId }) {
      const rows = (await salesByTenant(startDate, endDate, tenantId)).map((row) => ({
        store: row.business_name,
        plan: getPlan(row.subscription_tier).name,
        status: row.subscription_status,
        transactions: row.transaction_count,
        revenue: round2(row.revenue),
        gross_profit: round2(row.gross_profit),
        expenses: round2(row.expenses),
        net_income: round2(row.gross_profit - row.expenses),
      }));
      return {
        columns: [
          text('store', 'Store'), text('plan', 'Plan'), text('status', 'Status'),
          number('transactions', 'Transactions'), money('revenue', 'Gross sales'),
          money('gross_profit', 'Gross profit'), money('expenses', 'Expenses'),
          money('net_income', 'Net income'),
        ],
        rows,
        totals: Object.fromEntries(
          ['transactions', 'revenue', 'gross_profit', 'expenses', 'net_income'].map((k) => [k, sumColumn(rows, k)])
        ),
      };
    },
  },

  branches: {
    title: 'Branch sales',
    description: 'Sales, profit and expenses for each branch of each store in the period. Expenses shared by all branches are not assigned to a branch and appear only in the store sales summary.',
    usesPeriod: true,
    async build({ startDate, endDate, tenantId }) {
      const result = await pool.query(
        `SELECT
           t.business_name, b.name AS branch_name, b.is_main, b.is_active,
           (SELECT COUNT(*) FROM users u WHERE u.branch_id = b.id AND u.is_active)::int AS staff,
           COALESCE(s.transactions, 0)::int AS transactions,
           COALESCE(s.revenue, 0)::float AS revenue,
           COALESCE(s.gross_profit, 0)::float AS gross_profit,
           (COALESCE(s.cashier_expenses, 0) + COALESCE(e.manual_expenses, 0))::float AS expenses
         FROM branches b
         JOIN tenants t ON t.id = b.tenant_id
         LEFT JOIN (
           SELECT branch_id,
                  SUM(transaction_count) AS transactions,
                  SUM(net_revenue) AS revenue,
                  SUM(gross_profit) AS gross_profit,
                  SUM(expense_total) AS cashier_expenses
           FROM cashier_daily_summaries
           WHERE summary_date BETWEEN $1 AND $2
           GROUP BY branch_id
         ) s ON s.branch_id = b.id
         LEFT JOIN (
           SELECT branch_id, SUM(amount) AS manual_expenses
           FROM expenses
           WHERE expense_date::date BETWEEN $1 AND $2 AND branch_id IS NOT NULL
           GROUP BY branch_id
         ) e ON e.branch_id = b.id
         WHERE ($3::uuid IS NULL OR t.id = $3::uuid)
         ORDER BY t.business_name, b.is_main DESC, b.name`,
        [startDate, endDate, tenantId]
      );
      const rows = result.rows.map((r) => ({
        store: r.business_name,
        branch: `${r.branch_name}${r.is_main ? ' (main)' : ''}${r.is_active ? '' : ' (closed)'}`,
        staff: r.staff,
        transactions: r.transactions,
        revenue: round2(r.revenue),
        gross_profit: round2(r.gross_profit),
        expenses: round2(r.expenses),
        net_income: round2(r.gross_profit - r.expenses),
      }));
      return {
        columns: [
          text('store', 'Store'), text('branch', 'Branch'), number('staff', 'Active staff'),
          number('transactions', 'Transactions'), money('revenue', 'Gross sales'),
          money('gross_profit', 'Gross profit'), money('expenses', 'Branch expenses'),
          money('net_income', 'Net income'),
        ],
        rows,
        totals: Object.fromEntries(
          ['staff', 'transactions', 'revenue', 'gross_profit', 'expenses', 'net_income'].map((k) => [k, sumColumn(rows, k)])
        ),
      };
    },
  },

  subscriptions: {
    title: 'Subscription revenue',
    description: 'Subscription payments received in the period, with the VAT included in each payment.',
    usesPeriod: true,
    async build({ startDate, endDate, tenantId }) {
      const params = [startDate, endDate];
      let filter = '';
      if (tenantId) {
        params.push(tenantId);
        filter = `AND p.tenant_id = $${params.length}`;
      }
      const result = await pool.query(
        `SELECT p.*, t.business_name, t.tin, s.purpose, s.from_tier
         FROM subscription_payments p
         JOIN tenants t ON t.id = p.tenant_id
         LEFT JOIN payment_submissions s ON s.payment_id = p.id
         WHERE p.paid_at::date BETWEEN $1 AND $2 ${filter}
         ORDER BY p.paid_at DESC`,
        params
      );
      const rows = result.rows.map((p) => ({
        paid_at: p.paid_at,
        invoice: invoiceNumber(p.id),
        store: p.business_name,
        store_tin: p.tin || '',
        purpose: p.purpose ? describePurpose(p) : `${getPlan(p.tier).name} payment`,
        plan: getPlan(p.tier).name,
        months: p.months,
        coverage: `${toDateKey(p.period_start)} to ${toDateKey(p.period_end)}`,
        method: p.method,
        reference: p.reference || '',
        net_amount: Number(p.net_amount),
        vat_amount: Number(p.vat_amount),
        amount: Number(p.amount),
      }));
      return {
        columns: [
          date('paid_at', 'Date paid'), text('invoice', 'Invoice'), text('store', 'Store'),
          text('store_tin', 'Store TIN'), text('purpose', 'Purpose'), text('plan', 'Plan'),
          number('months', 'Months'), text('coverage', 'Period covered'),
          text('method', 'Method'), text('reference', 'Reference'),
          money('net_amount', 'Net of VAT'), money('vat_amount', 'VAT'), money('amount', 'Total paid'),
        ],
        rows,
        totals: Object.fromEntries(
          ['months', 'net_amount', 'vat_amount', 'amount'].map((k) => [k, sumColumn(rows, k)])
        ),
      };
    },
  },

  subscription_vat: {
    title: 'Subscription sales and VAT by month',
    description: 'What stores paid for their plans each month, split into sales before VAT and the VAT collected, for the platform’s own tax filing.',
    usesPeriod: true,
    async build({ startDate, endDate, tenantId }) {
      const params = [startDate, endDate];
      let filter = '';
      if (tenantId) {
        params.push(tenantId);
        filter = `AND p.tenant_id = $${params.length}`;
      }
      const [result, settings] = await Promise.all([
        pool.query(
          `SELECT TO_CHAR(DATE_TRUNC('month', p.paid_at::date), 'YYYY-MM') AS month,
                  COUNT(*)::int AS payments,
                  COUNT(DISTINCT p.tenant_id)::int AS stores,
                  COALESCE(SUM(p.net_amount), 0)::float AS net_amount,
                  COALESCE(SUM(p.vat_amount), 0)::float AS vat_amount,
                  COALESCE(SUM(p.amount), 0)::float AS amount
           FROM subscription_payments p
           WHERE p.paid_at::date BETWEEN $1 AND $2 ${filter}
           GROUP BY 1
           ORDER BY 1`,
          params
        ),
        getTaxSettings(),
      ]);
      const rows = result.rows.map((row) => {
        const [year, month] = row.month.split('-').map(Number);
        return {
          month: new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
          quarter: `Q${Math.ceil(month / 3)} ${year}`,
          payments: row.payments,
          stores: row.stores,
          net_amount: round2(row.net_amount),
          vat_amount: round2(row.vat_amount),
          amount: round2(row.amount),
        };
      });
      const totals = Object.fromEntries(
        ['payments', 'net_amount', 'vat_amount', 'amount'].map((k) => [k, sumColumn(rows, k)])
      );
      const vatRegistered = settings.platformTaxType !== 'non_vat';
      const notes = vatRegistered
        ? [
            `The platform is VAT-registered. Output VAT for the period: ₱${totals.vat_amount.toLocaleString('en-PH', { minimumFractionDigits: 2 })}. VAT is filed quarterly on ${TAX_TYPES.vat.form}; input VAT from the platform’s own purchases is not included here.`,
          ]
        : [
            `The platform is Non-VAT, so no VAT was charged. Percentage tax at ${settings.percentageTaxRate}% of ₱${totals.amount.toLocaleString('en-PH', { minimumFractionDigits: 2 })} received would be ₱${round2((totals.amount * settings.percentageTaxRate) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2 })}, filed on ${TAX_TYPES.non_vat.form}.`,
          ];
      notes.push('Estimates from recorded payments only. Confirm with an accountant before filing.');
      return {
        columns: [
          text('month', 'Month'), text('quarter', 'Quarter'), number('payments', 'Payments'),
          number('stores', 'Stores'), money('net_amount', 'Sales before VAT'),
          money('vat_amount', 'VAT collected'), money('amount', 'Total received'),
        ],
        rows,
        totals,
        notes,
      };
    },
  },

  tax: {
    title: 'Tax summary',
    description: 'Estimated taxes per store based on each store’s tax registration and synced gross sales. Estimates only: they exclude input VAT, deductions and other adjustments, so confirm with an accountant before filing.',
    usesPeriod: true,
    async build({ startDate, endDate, tenantId }) {
      const { rows: estimates, settings } = await taxEstimates(startDate, endDate, tenantId);
      const rows = estimates.map((row) => ({
        store: row.business_name,
        tin: row.tin || 'Not provided',
        rdo: row.rdo_code || '',
        tax_type: row.tax.taxTypeLabel,
        form: row.tax.form,
        gross_sales: row.tax.grossSales,
        taxable_base: row.tax.taxableBase,
        estimated_tax: row.tax.estimatedTax,
        warnings: row.tax.warnings.join(' '),
      }));

      const paymentResult = await pool.query(
        `SELECT COALESCE(SUM(vat_amount), 0)::float AS vat, COALESCE(SUM(amount), 0)::float AS gross
         FROM subscription_payments WHERE paid_at::date BETWEEN $1 AND $2`,
        [startDate, endDate]
      );
      const platform = paymentResult.rows[0];

      return {
        columns: [
          text('store', 'Store'), text('tin', 'TIN'), text('rdo', 'RDO'),
          text('tax_type', 'Tax type'), text('form', 'BIR form'),
          money('gross_sales', 'Gross sales'), money('taxable_base', 'Taxable base'),
          money('estimated_tax', 'Estimated tax'), text('warnings', 'Notes'),
        ],
        rows,
        totals: Object.fromEntries(
          ['gross_sales', 'taxable_base', 'estimated_tax'].map((k) => [k, sumColumn(rows, k)])
        ),
        notes: [
          `Platform output VAT on subscription payments this period: ₱${round2(platform.vat).toLocaleString('en-PH', { minimumFractionDigits: 2 })} (from ₱${round2(platform.gross).toLocaleString('en-PH', { minimumFractionDigits: 2 })} received).`,
          `Rates used: VAT ${settings.vatRate}%, percentage tax ${settings.percentageTaxRate}%, 8% option ${settings.eightPercentRate}% above ₱${settings.eightPercentExemption.toLocaleString('en-PH')}.`,
        ],
      };
    },
  },

  billing: {
    title: 'Billing status',
    description: 'Every paid store’s next due date and where it stands under the non-payment rules, as of today.',
    usesPeriod: false,
    async build({ tenantId }) {
      const params = [];
      let filter = '';
      if (tenantId) {
        params.push(tenantId);
        filter = `AND t.id = $1`;
      }
      const result = await pool.query(
        `SELECT t.*, ${DAYS_OVERDUE_SQL} AS days_overdue
         FROM tenants t
         WHERE (t.subscription_tier <> 'free' OR t.suspension_reason = 'non_payment') ${filter}
         ORDER BY t.next_due_date ASC NULLS LAST`,
        params
      );
      const rows = result.rows.map((t) => {
        const billing = describeBilling(t);
        return {
          store: t.business_name,
          owner_email: t.owner_email,
          plan: getPlan(t.subscription_tier).name,
          monthly_price: billing.monthlyPrice,
          next_due_date: billing.nextDueDate,
          days_overdue: billing.daysOverdue,
          billing_status: billing.label,
          account_status: t.subscription_status,
          last_payment_at: t.last_payment_at,
        };
      });
      return {
        columns: [
          text('store', 'Store'), text('owner_email', 'Owner email'), text('plan', 'Plan'),
          money('monthly_price', 'Monthly price'), date('next_due_date', 'Next due date'),
          number('days_overdue', 'Days overdue'), text('billing_status', 'Billing status'),
          text('account_status', 'Account status'), date('last_payment_at', 'Last payment'),
        ],
        rows,
        totals: { monthly_price: sumColumn(rows, 'monthly_price') },
      };
    },
  },

  violations: {
    title: 'Violations and penalties',
    description: 'Rule violations recorded in the period and the penalty applied for each.',
    usesPeriod: true,
    async build({ startDate, endDate, tenantId }) {
      const params = [startDate, endDate];
      let filter = '';
      if (tenantId) {
        params.push(tenantId);
        filter = `AND v.tenant_id = $${params.length}`;
      }
      const result = await pool.query(
        `SELECT v.*, t.business_name
         FROM tenant_violations v
         JOIN tenants t ON t.id = v.tenant_id
         WHERE v.created_at::date BETWEEN $1 AND $2 ${filter}
         ORDER BY v.created_at DESC`,
        params
      );
      const rows = result.rows.map((v) => {
        const rule = getViolationRule(v.rule_code);
        return {
          created_at: v.created_at,
          store: v.business_name,
          rule: rule ? `${rule.code} ${rule.title}` : v.rule_code,
          offense: v.offense_number,
          penalty: `${PENALTY_ACTIONS[v.action]?.label || v.action}${v.action_applied ? '' : ' (not applied)'}`,
          penalty_ends: v.action_ends_at,
          status: v.status,
          details: v.details || '',
        };
      });
      return {
        columns: [
          date('created_at', 'Date'), text('store', 'Store'), text('rule', 'Rule'),
          number('offense', 'Offense #'), text('penalty', 'Penalty'),
          date('penalty_ends', 'Penalty ends'), text('status', 'Status'), text('details', 'Details'),
        ],
        rows,
        totals: {},
      };
    },
  },

  inventory: {
    title: 'Inventory overview',
    description: 'Each store’s latest synced inventory: product count, stock alerts and stock value.',
    usesPeriod: false,
    async build({ tenantId }) {
      if (tenantId) {
        const { products, totals } = await getTenantProducts(tenantId);
        const rows = products.map((p) => ({
          product: p.product_name,
          category: p.category,
          stock: p.stock_on_hand,
          stock_status: p.stock_status === 'ok' ? 'In stock' : p.stock_status === 'low' ? 'Low stock' : 'Out of stock',
          selling_price: p.selling_price,
          stock_value: round2(p.stock_value),
          units_sold_30d: p.units_sold_30d,
          revenue_30d: round2(p.revenue_30d),
        }));
        return {
          columns: [
            text('product', 'Product'), text('category', 'Category'), number('stock', 'Stock'),
            text('stock_status', 'Status'), money('selling_price', 'Price'),
            money('stock_value', 'Stock value'), number('units_sold_30d', 'Sold (30 days)'),
            money('revenue_30d', 'Sales (30 days)'),
          ],
          rows,
          totals: {
            stock: totals.totalUnits,
            stock_value: totals.stockValue,
            units_sold_30d: sumColumn(rows, 'units_sold_30d'),
            revenue_30d: totals.revenue30d,
          },
        };
      }

      const result = await pool.query(
        `SELECT t.business_name, t.subscription_tier, inv.*
         FROM tenants t
         LEFT JOIN LATERAL (${latestInventoryAggregateSql('t.id')}) inv ON TRUE
         ORDER BY t.business_name ASC`
      );
      const rows = result.rows.map((r) => ({
        store: r.business_name,
        plan: getPlan(r.subscription_tier).name,
        products: r.product_count || 0,
        low_stock: r.low_stock_count || 0,
        out_of_stock: r.out_of_stock_count || 0,
        cost_value: round2(r.inventory_cost_value),
        retail_value: round2(r.inventory_retail_value),
        last_synced: r.received_at,
      }));
      return {
        columns: [
          text('store', 'Store'), text('plan', 'Plan'), number('products', 'Products'),
          number('low_stock', 'Low stock'), number('out_of_stock', 'Out of stock'),
          money('cost_value', 'Stock value (cost)'), money('retail_value', 'Stock value (retail)'),
          date('last_synced', 'Last synced'),
        ],
        rows,
        totals: Object.fromEntries(
          ['products', 'low_stock', 'out_of_stock', 'cost_value', 'retail_value'].map((k) => [k, sumColumn(rows, k)])
        ),
      };
    },
  },

  activity: {
    title: 'Account activity log',
    description: 'Every plan and status change in the period, including automatic suspensions under the billing rules.',
    usesPeriod: true,
    async build({ startDate, endDate, tenantId }) {
      const params = [startDate, endDate];
      let filter = '';
      if (tenantId) {
        params.push(tenantId);
        filter = `AND e.tenant_id = $${params.length}`;
      }
      const result = await pool.query(
        `SELECT e.*, t.business_name
         FROM tenant_status_events e
         JOIN tenants t ON t.id = e.tenant_id
         WHERE e.created_at::date BETWEEN $1 AND $2 ${filter}
         ORDER BY e.created_at DESC`,
        params
      );
      const rows = result.rows.map((e) => ({
        created_at: e.created_at,
        store: e.business_name,
        event: e.event_type.replace(/_/g, ' '),
        plan: e.from_tier === e.to_tier ? e.to_tier || '' : `${e.from_tier || '?'} → ${e.to_tier || '?'}`,
        status: e.from_status === e.to_status ? e.to_status || '' : `${e.from_status || '?'} → ${e.to_status || '?'}`,
        reason: e.reason || '',
        actor: e.actor,
      }));
      return {
        columns: [
          date('created_at', 'Date'), text('store', 'Store'), text('event', 'Event'),
          text('plan', 'Plan'), text('status', 'Status'), text('reason', 'Reason'), text('actor', 'By'),
        ],
        rows,
        totals: {},
      };
    },
  },
};

function toDateKey(value) {
  if (!value) return '';
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  return String(value).slice(0, 10);
}

function listReports() {
  return Object.entries(REPORTS).map(([type, report]) => ({
    type,
    title: report.title,
    description: report.description,
    usesPeriod: report.usesPeriod,
  }));
}

async function buildReport(type, query = {}) {
  const report = REPORTS[type];
  if (!report) throw httpError(404, 'Unknown report type');

  const now = new Date();
  const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const { startDate, endDate } = getDateRange({
    startDate: query.startDate || defaultStart,
    endDate: query.endDate,
  });
  if (startDate > endDate) throw httpError(400, 'Start date must be on or before the end date.');

  let tenant = null;
  if (query.tenantId) {
    const tenantResult = await pool.query(
      'SELECT id, business_name FROM tenants WHERE id = $1',
      [query.tenantId]
    );
    if (tenantResult.rows.length === 0) throw httpError(404, 'Tenant not found');
    tenant = tenantResult.rows[0];
  }

  const built = await report.build({ startDate, endDate, tenantId: tenant?.id || null });
  return {
    type,
    title: tenant ? `${report.title}: ${tenant.business_name}` : report.title,
    description: report.description,
    period: report.usesPeriod ? { startDate, endDate } : null,
    tenant,
    generatedAt: new Date().toISOString(),
    notes: [],
    ...built,
  };
}

module.exports = {
  buildReport,
  listReports,
  getTenantProducts,
  taxEstimates,
  storeTaxSummary,
};
