const pool = require('../config/database');
const { itemsForEntries, openCredits } = require('./utang-items');

/**
 * The read-only lookups the store assistant can use, plus "prepare" tools
 * that only describe an action for the app to show with a confirm button.
 *
 * Every lookup runs with the asker's own scope: a cashier or manager sees
 * their own branch only, an owner sees the branch picked in the app or all
 * branches. Money that only owners and managers see (cost, profit, expenses, other
 * staff's shifts) is not offered to cashiers at all; a cashier gets only today's
 * own sales, payments and top products, and their own shifts. Nothing here writes to the
 * database.
 *
 * Each tool returns { data, card? , action? }. `data` goes to the model;
 * `card` is shown in the app as-is, so numbers on screen come from the
 * database, not from the model's wording; `action` is a confirm button.
 */

const TIMEZONE = process.env.ASSISTANT_TIMEZONE || process.env.STORE_TIMEZONE || 'Asia/Manila';
const STAFF = ['owner', 'manager'];
const EVERYONE = ['owner', 'manager', 'cashier'];

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

function toolError(message) {
  const err = new Error(message);
  err.toolError = true;
  return err;
}

// ── Dates, in the store's time zone ─────────────────────────────────────────

function localDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(date);
}

function addDays(key, days) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weekday(key) {
  return new Date(`${key}T00:00:00Z`).getUTCDay();
}

const PERIODS = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_7_days', 'last_30_days', 'custom'];

/** { start, end, label, previous: {start, end} } as YYYY-MM-DD, inclusive. */
function periodRange(period = 'today', startDate, endDate, now = new Date()) {
  const today = localDate(now);
  const dow = weekday(today) || 7; // Monday = 1
  const monthStart = `${today.slice(0, 8)}01`;
  let start;
  let end = today;
  let label = period;
  let previous;
  switch (period) {
    case 'yesterday':
      start = end = addDays(today, -1);
      previous = { start: addDays(today, -8), end: addDays(today, -8) };
      label = 'yesterday';
      break;
    case 'this_week':
      start = addDays(today, 1 - dow);
      previous = { start: addDays(start, -7), end: addDays(today, -7) };
      label = 'this week so far';
      break;
    case 'last_week':
      start = addDays(today, 1 - dow - 7);
      end = addDays(start, 6);
      previous = { start: addDays(start, -7), end: addDays(end, -7) };
      label = 'last week';
      break;
    case 'this_month': {
      start = monthStart;
      const prevStart = `${addDays(monthStart, -1).slice(0, 8)}01`;
      const dayOfMonth = Number(today.slice(8, 10));
      const prevEnd = addDays(prevStart, dayOfMonth - 1);
      previous = { start: prevStart, end: prevEnd < monthStart ? prevEnd : addDays(monthStart, -1) };
      label = 'this month so far';
      break;
    }
    case 'last_month':
      end = addDays(monthStart, -1);
      start = `${end.slice(0, 8)}01`;
      previous = { start: `${addDays(start, -1).slice(0, 8)}01`, end: addDays(start, -1) };
      label = 'last month';
      break;
    case 'last_7_days':
      start = addDays(today, -6);
      previous = { start: addDays(today, -13), end: addDays(today, -7) };
      label = 'the last 7 days';
      break;
    case 'last_30_days':
      start = addDays(today, -29);
      previous = { start: addDays(today, -59), end: addDays(today, -30) };
      label = 'the last 30 days';
      break;
    case 'custom': {
      const valid = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
      if (!valid(startDate)) throw toolError('custom needs start_date as YYYY-MM-DD');
      start = startDate;
      end = valid(endDate) ? endDate : startDate;
      if (end < start) [start, end] = [end, start];
      const days = Math.round((new Date(end) - new Date(start)) / 86400000) + 1;
      previous = { start: addDays(start, -days), end: addDays(start, -1) };
      label = start === end ? start : `${start} to ${end}`;
      break;
    }
    case 'today':
    default:
      start = end = today;
      previous = { start: addDays(today, -7), end: addDays(today, -7) };
      label = 'today';
  }
  return { start, end, label, previous };
}

// ── Scope ────────────────────────────────────────────────────────────────────

/** SQL filter on branch_id for the asker's scope; pushes the param. */
function branchFilter(ctx, params, column = 'branch_id') {
  if (!ctx.branchId) return '';
  params.push(ctx.branchId);
  return `AND ${column} = $${params.length}`;
}

function isStaff(ctx) {
  return STAFF.includes(ctx.user.role);
}

/**
 * A cashier sees only today's sales, and only their own (what the cashier
 * app's Analytics tab shows them). Any other period is refused here, not just
 * in the model's instructions. Returns the period to use.
 */
function cashierPeriod(ctx, period) {
  if (isStaff(ctx)) return period;
  if (period && period !== 'today') {
    throw toolError('A cashier can only see today\'s sales. Other days, profit and expenses are for a manager or the owner.');
  }
  return 'today';
}

/** SQL filter that keeps a cashier to their own sales and shifts; pushes the param. */
function ownSalesFilter(ctx, params, column = 'cashier_user_id') {
  if (isStaff(ctx)) return '';
  params.push(ctx.user.id);
  return `AND ${column} = $${params.length}`;
}

// ── Names ────────────────────────────────────────────────────────────────────

const HONORIFICS = new Set(['aling', 'mang', 'ate', 'kuya', 'tita', 'tito', 'lola', 'lolo', 'manang', 'manong',
  'nanay', 'tatay', 'si', 'ni', 'kay', 'sina', 'nina', 'mrs', 'mr', 'ms', 'miss', 'sir', 'maam', 'ma\'am', 'dr']);

function normalizeName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !HONORIFICS.has(w));
}

function editDistance(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** 0..1, how well `query` matches `name` ("nena" matches "Aling Nena Cruz"). */
function nameScore(query, name) {
  const q = normalizeName(query);
  const n = normalizeName(name);
  if (!q.length || !n.length) return 0;
  if (q.join(' ') === n.join(' ')) return 1;
  let total = 0;
  for (const word of q) {
    let best = 0;
    for (const part of n) {
      if (part === word) best = Math.max(best, 1);
      else if (part.startsWith(word) || word.startsWith(part)) best = Math.max(best, 0.85 * Math.min(word.length, part.length) / Math.max(word.length, part.length) + 0.1);
      else {
        const dist = editDistance(word, part);
        const sim = 1 - dist / Math.max(word.length, part.length);
        if (sim >= 0.6) best = Math.max(best, sim * 0.85);
      }
    }
    total += best;
  }
  return Math.round((total / q.length) * 100) / 100;
}

function rankByName(query, rows, key = 'name', limit = 5) {
  return rows
    .map((row) => ({ row, score: nameScore(query, row[key]) }))
    .filter((r) => r.score >= 0.5)
    .sort((a, b) => b.score - a.score || String(a.row[key]).localeCompare(String(b.row[key])))
    .slice(0, limit);
}

// ── Utang ───────────────────────────────────────────────────────────────────

async function customersInScope(ctx) {
  const params = [ctx.tenantId];
  const filter = branchFilter(ctx, params, 'c.branch_id');
  const result = await pool.query(
    `SELECT c.id, c.name, c.contact, c.credit_limit::float, c.is_archived, b.name AS branch_name,
            COALESCE(SUM(CASE WHEN e.entry_type = 'credit' THEN e.amount ELSE -e.amount END), 0)::float AS balance,
            MAX(e.occurred_at) FILTER (WHERE e.entry_type = 'payment') AS last_payment_at,
            MIN(e.occurred_at) FILTER (WHERE e.entry_type = 'credit') AS first_credit_at
     FROM credit_customers c
     JOIN branches b ON b.id = c.branch_id
     LEFT JOIN credit_entries e ON e.customer_id = c.id
     WHERE c.tenant_id = $1 ${filter}
     GROUP BY c.id, b.name`,
    params
  );
  return result.rows;
}

async function findCustomers(ctx, { name }) {
  if (!name || !String(name).trim()) throw toolError('Give part of the customer\'s name.');
  const ranked = rankByName(name, await customersInScope(ctx));
  return {
    data: {
      query: name,
      matches: ranked.map(({ row, score }) => ({
        customer_id: row.id,
        name: row.name,
        branch: row.branch_name,
        balance: money(row.balance),
        archived: row.is_archived,
        match: score,
      })),
      note: ranked.length ? undefined : 'No customer with a name like that in this scope.',
    },
  };
}

async function loadCustomer(ctx, customerId) {
  const params = [customerId, ctx.tenantId];
  const filter = branchFilter(ctx, params, 'c.branch_id');
  const result = await pool.query(
    `SELECT c.id, c.name, c.contact, c.credit_limit::float, b.name AS branch_name
     FROM credit_customers c JOIN branches b ON b.id = c.branch_id
     WHERE c.id::text = $1 AND c.tenant_id = $2 ${filter}`,
    params
  );
  if (!result.rows[0]) throw toolError('No such customer in this scope. Use find_customers first.');
  return result.rows[0];
}

async function getCustomerUtang(ctx, { customer_id: customerId }) {
  const customer = await loadCustomer(ctx, String(customerId || ''));
  const entries = await pool.query(
    `SELECT id, entry_type, amount::float, payment_method, reference, note, cashier_name, occurred_at
     FROM credit_entries WHERE customer_id = $1 ORDER BY occurred_at ASC`,
    [customer.id]
  );
  const rows = entries.rows;
  const balance = money(rows.reduce((s, e) => s + (e.entry_type === 'credit' ? e.amount : -e.amount), 0));
  const open = openCredits(rows);
  const items = await itemsForEntries(pool, ctx.tenantId, open.map((c) => c.entry));
  const unpaid = open.map((c) => ({
    date: localDate(new Date(c.entry.occurred_at)),
    reference: c.entry.reference,
    amount: money(c.entry.amount),
    still_owed: c.remaining,
    partly_paid: c.paid_part > 0,
    note: c.entry.note || undefined,
    items: (items.get(c.entry.id) || []).map((i) => ({
      product: i.product_name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      subtotal: i.subtotal,
      price_estimated: i.price_estimated || undefined,
    })),
  }));
  const payments = rows.filter((e) => e.entry_type === 'payment' && e.payment_method !== 'void');
  const lastPayment = payments[payments.length - 1];
  const data = {
    customer_id: customer.id,
    name: customer.name,
    branch: customer.branch_name,
    balance,
    credit_limit: customer.credit_limit,
    over_limit: customer.credit_limit ? balance > customer.credit_limit : false,
    last_payment: lastPayment
      ? { date: localDate(new Date(lastPayment.occurred_at)), amount: money(lastPayment.amount), method: lastPayment.payment_method }
      : null,
    days_since_last_payment: lastPayment ? Math.floor((Date.now() - new Date(lastPayment.occurred_at)) / 86400000) : null,
    unpaid_utang: unpaid,
    matching_rule: 'Payments are counted against the oldest utang first.',
    has_estimated_prices: unpaid.some((u) => u.items.some((i) => i.price_estimated)),
    has_utang_without_items: unpaid.some((u) => u.items.length === 0),
  };
  return {
    data,
    card: {
      type: 'customer_utang',
      customerId: customer.id,
      name: customer.name,
      branch: customer.branch_name,
      balance,
      creditLimit: customer.credit_limit,
      lastPayment: data.last_payment,
      unpaid: unpaid.map((u) => ({
        date: u.date,
        reference: u.reference,
        stillOwed: u.still_owed,
        amount: u.amount,
        items: u.items.map((i) => ({
          name: i.product, quantity: i.quantity, unitPrice: i.unit_price, subtotal: i.subtotal,
          priceEstimated: Boolean(i.price_estimated),
        })),
      })),
    },
  };
}

async function listCustomersOwing(ctx, { sort = 'balance', limit = 10 } = {}) {
  const rows = (await customersInScope(ctx)).filter((c) => c.balance > 0.004);
  const days = (at) => (at ? Math.floor((Date.now() - new Date(at)) / 86400000) : null);
  const list = rows.map((c) => ({
    customer_id: c.id,
    name: c.name,
    branch: c.branch_name,
    balance: money(c.balance),
    credit_limit: c.credit_limit,
    over_limit: c.credit_limit ? c.balance > c.credit_limit : false,
    days_since_last_payment: days(c.last_payment_at),
    days_since_first_utang: days(c.first_credit_at),
  }));
  const waited = (c) => c.days_since_last_payment ?? c.days_since_first_utang ?? 0;
  if (sort === 'longest_unpaid') list.sort((a, b) => waited(b) - waited(a) || b.balance - a.balance);
  else if (sort === 'over_limit') list.sort((a, b) => Number(b.over_limit) - Number(a.over_limit) || b.balance - a.balance);
  else list.sort((a, b) => b.balance - a.balance);
  const capped = Math.max(1, Math.min(50, Number(limit) || 10));
  return {
    data: {
      total_outstanding: money(list.reduce((s, c) => s + c.balance, 0)),
      customers_owing: list.length,
      over_limit: list.filter((c) => c.over_limit).length,
      customers: list.slice(0, capped),
    },
    card: {
      type: 'customer_list',
      title: 'Customers with utang',
      total: money(list.reduce((s, c) => s + c.balance, 0)),
      rows: list.slice(0, capped).map((c) => ({
        customerId: c.customer_id, name: c.name, balance: c.balance, overLimit: c.over_limit,
        daysSincePayment: c.days_since_last_payment,
      })),
    },
  };
}

// ── Utang answers without an AI model ───────────────────────────────────────

const UTANG_WORDS = /\b(utang|owe|owes|owed|owing|debt|debts|listahan|pautang|inutang|nautang|balance|balanse|credit|suki)\b/i;
// Utang questions the rules leave to the AI model: what a customer took, why,
// when, or anything about time, since the rule answer is only the balance.
const UTANG_DETAIL = /\b(kinuha|binili|bought|buy|took|take|items?|products?|ano|what|why|bakit|when|kailan|since|last|yesterday|kahapon|week|month|linggo|buwan|paid|bayad|nagbayad|payments?|history|limit|longest|matagal|remind|record|add|idagdag)\b/i;
const UTANG_LIST = /\b(most|pinakamalaki|pinakamarami|biggest|largest|highest|top|who|sino|sino-sino|list|lahat|all|everyone|total|kabuuan|how much|magkano)\b/i;
const PRONOUNS = /\b(she|he|her|him|his|they|them|their|siya|niya|nila|sila|kanya|kaniya)\b/i;
const NOT_NAMES = new Set(['who', 'sino', 'the', 'most', 'utang', 'owe', 'owes', 'owed', 'owing', 'how', 'much', 'magkano',
  'does', 'do', 'what', 'is', 'my', 'ang', 'ng', 'pinakamalaki', 'may', 'customer', 'customers', 'balance', 'credit',
  'debt', 'list', 'all', 'lahat', 'store', 'today', 'and', 'for', 'have', 'has', 'with', 'biggest', 'largest', 'top']);

function pesoText(value) {
  const n = money(value);
  const [whole, cents] = Math.abs(n).toFixed(2).split('.');
  return `${n < 0 ? '-' : ''}₱${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`;
}

/** The customers the question names, best match first. */
function customersNamedIn(question, customers) {
  const words = new Set(normalizeName(question).filter((w) => !NOT_NAMES.has(w)));
  const found = [];
  for (const c of customers) {
    const parts = normalizeName(c.name).filter((w) => w.length >= 3 && !NOT_NAMES.has(w));
    const hits = parts.filter((w) => words.has(w)).length;
    if (hits) found.push({ customer: c, hits, full: hits === parts.length });
  }
  return found.sort((a, b) => b.hits - a.hits || Number(b.full) - Number(a.full));
}

/**
 * The rule-based utang answer, from the store's data alone: who owes the
 * most, or one named customer's balance. Returns null for any other question.
 *
 * strict (the rules going first): only questions the rules fully answer;
 * anything more detailed is left to the AI model. Not strict (the AI model
 * failed or isn't set up): any utang question gets the balance answer.
 */
async function utangFromData(ctx, question, { strict = false } = {}) {
  const q = String(question || '');
  if (!UTANG_WORDS.test(q)) return null;
  if (strict && UTANG_DETAIL.test(q.replace(/\bwhat(?:'?s| is)\b/gi, ' '))) return null;
  const customers = await customersInScope(ctx);
  const named = customersNamedIn(q, customers);
  // "How much does she owe?" points back to an earlier turn; the rules don't
  // read the chat, so the AI model answers it.
  if (strict && !named.length && (!UTANG_LIST.test(q) || PRONOUNS.test(q))) return null;

  if (named.length) {
    const top = named.filter((n) => n.hits === named[0].hits && n.full === named[0].full);
    if (top.length > 1) {
      const names = top.slice(0, 4).map((n) => `${n.customer.name} (${pesoText(n.customer.balance)})`).join(', ');
      return { answer: `More than one customer fits: ${names}. Which one do you mean?`, cards: [], tools: ['find_customers'] };
    }
    const result = await getCustomerUtang(ctx, { customer_id: named[0].customer.id });
    const d = result.data;
    let answer = d.balance > 0.004 ? `${d.name} owes ${pesoText(d.balance)}.` : `${d.name} has no utang right now.`;
    if (d.over_limit) answer += ` That is over their ${pesoText(d.credit_limit)} limit.`;
    if (d.last_payment) answer += ` Their last payment was ${pesoText(d.last_payment.amount)} on ${d.last_payment.date}.`;
    return { answer, cards: [result.card], tools: ['find_customers', 'get_customer_utang'] };
  }

  const owing = await listCustomersOwing(ctx, { sort: 'balance', limit: 10 });
  const d = owing.data;
  if (!d.customers_owing) {
    return { answer: 'No customer owes utang right now.', cards: [], tools: ['list_customers_owing'] };
  }
  const first = d.customers[0];
  const totalLine = `${d.customers_owing} customer${d.customers_owing === 1 ? ' owes' : 's owe'} ${pesoText(d.total_outstanding)} in total.`;
  let answer;
  if (/\b(most|pinakamalaki|pinakamarami|biggest|largest|highest|top)\b/i.test(q)) {
    answer = `${first.name} owes the most utang: ${pesoText(first.balance)}.`;
    if (d.customers_owing > 1) answer += ` ${totalLine}`;
  } else if (/\b(total|kabuuan)\b/i.test(q)) {
    answer = `${totalLine} ${first.name} owes the most: ${pesoText(first.balance)}.`;
  } else {
    const shown = d.customers.slice(0, 5).map((c) => `${c.name} ${pesoText(c.balance)}`).join(', ');
    answer = `${totalLine} ${d.customers_owing > 5 ? 'The biggest: ' : ''}${shown}.`;
  }
  if (d.over_limit) answer += ` ${d.over_limit} ${d.over_limit === 1 ? 'is' : 'are'} over their limit.`;
  return { answer, cards: [owing.card], tools: ['list_customers_owing'] };
}

// ── Sales ───────────────────────────────────────────────────────────────────

async function salesTotals(ctx, start, end) {
  const params = [ctx.tenantId, start, end];
  const filter = `${branchFilter(ctx, params)} ${ownSalesFilter(ctx, params)}`;
  const result = await pool.query(
    `SELECT COALESCE(SUM(net_revenue), 0)::float AS revenue,
            COALESCE(SUM(gross_profit), 0)::float AS gross_profit,
            COALESCE(SUM(transaction_count), 0)::int AS transactions,
            COALESCE(SUM(items_sold_count), 0)::int AS items_sold,
            COALESCE(SUM(cash_sales), 0)::float AS cash,
            COALESCE(SUM(gcash_sales), 0)::float AS gcash,
            COALESCE(SUM(credit_sales), 0)::float AS credit,
            COALESCE(SUM(other_payment_sales), 0)::float AS other,
            COALESCE(SUM(expense_total), 0)::float AS cashier_expenses,
            MAX(received_at) AS latest_report_at,
            COUNT(*)::int AS reports
     FROM cashier_daily_summaries
     WHERE tenant_id = $1 AND summary_date BETWEEN $2 AND $3 ${filter}`,
    params
  );
  return result.rows[0];
}

function change(now, before) {
  if (!before) return now ? null : 0;
  return Math.round(((now - before) / before) * 1000) / 10;
}

async function getSalesSummary(ctx, { period = 'today', start_date: s, end_date: e } = {}) {
  const range = periodRange(cashierPeriod(ctx, period), s, e);
  const staff = isStaff(ctx);
  if (!staff) {
    // A cashier gets today's own sales, with no profit and no other day.
    const now = await salesTotals(ctx, range.start, range.end);
    const data = {
      period: range.label,
      from: range.start,
      to: range.end,
      whose: 'your own sales',
      revenue: money(now.revenue),
      transactions: now.transactions,
      items_sold: now.items_sold,
      average_sale: now.transactions ? money(now.revenue / now.transactions) : 0,
      latest_report_at: now.latest_report_at,
      note: now.reports
        ? 'Your sales today, from your phone\'s report; sales not synced yet are not counted.'
        : 'No sales reported from your phone today yet.',
    };
    return {
      data,
      card: {
        type: 'sales', period: range.label, revenue: data.revenue, transactions: data.transactions,
        grossProfit: null, previousRevenue: null, changePercent: null,
      },
    };
  }
  const [now, before] = await Promise.all([
    salesTotals(ctx, range.start, range.end),
    salesTotals(ctx, range.previous.start, range.previous.end),
  ]);
  const data = {
    period: range.label,
    from: range.start,
    to: range.end,
    revenue: money(now.revenue),
    transactions: now.transactions,
    items_sold: now.items_sold,
    average_sale: now.transactions ? money(now.revenue / now.transactions) : 0,
    ...(staff ? { gross_profit: money(now.gross_profit) } : {}),
    compared_with: {
      from: range.previous.start,
      to: range.previous.end,
      revenue: money(before.revenue),
      transactions: before.transactions,
      revenue_change_percent: change(now.revenue, before.revenue),
      ...(staff ? { gross_profit: money(before.gross_profit) } : {}),
    },
    latest_report_at: now.latest_report_at,
    note: now.reports
      ? 'Sales come from the cashier phones\' daily reports; a phone that has not synced yet is not counted.'
      : 'No sales reports for this period yet.',
  };
  return {
    data,
    card: {
      type: 'sales',
      period: range.label,
      revenue: data.revenue,
      transactions: data.transactions,
      grossProfit: staff ? data.gross_profit : null,
      previousRevenue: data.compared_with.revenue,
      changePercent: data.compared_with.revenue_change_percent,
    },
  };
}

async function getPaymentMix(ctx, { period = 'today', start_date: s, end_date: e } = {}) {
  const range = periodRange(cashierPeriod(ctx, period), s, e);
  const t = await salesTotals(ctx, range.start, range.end);
  const total = t.cash + t.gcash + t.credit + t.other;
  const pct = (v) => (total ? Math.round((v / total) * 1000) / 10 : 0);
  return {
    data: {
      period: range.label,
      cash: money(t.cash), cash_percent: pct(t.cash),
      gcash: money(t.gcash), gcash_percent: pct(t.gcash),
      utang: money(t.credit), utang_percent: pct(t.credit),
      other: money(t.other), other_percent: pct(t.other),
    },
  };
}

async function topProducts(ctx, { period, start_date: s, end_date: e, by = 'revenue', order = 'top', limit = 5 } = {}) {
  const range = periodRange(cashierPeriod(ctx, period || (isStaff(ctx) ? 'this_week' : 'today')), s, e);
  const params = [ctx.tenantId, range.start, range.end];
  const filter = `${branchFilter(ctx, params)} ${ownSalesFilter(ctx, params)}`;
  const sortKey = by === 'units' ? 'units' : 'revenue';
  const direction = order === 'bottom' ? 'ASC' : 'DESC';
  params.push(Math.max(1, Math.min(20, Number(limit) || 5)));
  const result = await pool.query(
    `SELECT MAX(product_name) AS product, MAX(category) AS category,
            COALESCE(SUM(units_sold), 0)::int AS units,
            COALESCE(SUM(sales_revenue), 0)::float AS revenue,
            COALESCE(SUM(gross_profit), 0)::float AS profit
     FROM cashier_product_summaries
     WHERE tenant_id = $1 AND summary_date BETWEEN $2 AND $3 ${filter}
     GROUP BY product_key
     HAVING SUM(units_sold) > 0
     ORDER BY ${sortKey} ${direction}, product ASC
     LIMIT $${params.length}`,
    params
  );
  const staff = isStaff(ctx);
  const rows = result.rows.map((r) => ({
    product: r.product, category: r.category, units: r.units, revenue: money(r.revenue),
    ...(staff ? { gross_profit: money(r.profit) } : {}),
  }));
  return {
    data: {
      period: range.label, ranked_by: sortKey, order, products: rows,
      note: order === 'bottom' ? 'Only products that sold at least once are listed; see restock_forecast for products that did not sell.' : undefined,
    },
    card: {
      type: 'product_list',
      title: `${order === 'bottom' ? 'Slowest' : 'Top'} products, ${range.label}`,
      rows: rows.map((r) => ({ name: r.product, units: r.units, revenue: r.revenue })),
    },
  };
}

async function getSalesForecast(ctx, { days = 7 } = {}) {
  const horizon = Math.max(1, Math.min(14, Number(days) || 7));
  const today = localDate();
  const params = [ctx.tenantId, addDays(today, -28), addDays(today, -1)];
  const filter = branchFilter(ctx, params);
  const result = await pool.query(
    `SELECT summary_date::text AS day, COALESCE(SUM(net_revenue), 0)::float AS revenue
     FROM cashier_daily_summaries
     WHERE tenant_id = $1 AND summary_date BETWEEN $2 AND $3 ${filter}
     GROUP BY summary_date`,
    params
  );
  const byDay = new Map(result.rows.map((r) => [r.day.slice(0, 10), r.revenue]));
  if (byDay.size < 7) {
    return { data: { note: 'Not enough sales history yet (needs at least a week of daily reports).', days_with_sales: byDay.size } };
  }
  const forecast = [];
  for (let i = 1; i <= horizon; i++) {
    const day = addDays(today, i);
    const same = [7, 14, 21, 28].map((back) => byDay.get(addDays(day, -back))).filter((v) => v !== undefined);
    const estimate = same.length ? same.reduce((a, b) => a + b, 0) / same.length : 0;
    forecast.push({ date: day, estimated_revenue: money(estimate) });
  }
  return {
    data: {
      method: 'Average of the same weekday over the last 4 weeks. An estimate, not a promise.',
      days: forecast,
      total_estimate: money(forecast.reduce((s, d) => s + d.estimated_revenue, 0)),
    },
  };
}

// ── Stock ───────────────────────────────────────────────────────────────────

async function productsInScope(ctx) {
  const params = [ctx.tenantId];
  const filter = branchFilter(ctx, params, 's.branch_id');
  const result = await pool.query(
    `SELECT p.id, p.name, p.category, p.barcode, p.selling_price::float, p.cost_price::float,
            COALESCE(SUM(s.stock), 0)::int AS stock
     FROM live_products p
     JOIN branch_stock s ON s.product_id = p.id AND NOT s.is_removed ${filter}
     WHERE p.tenant_id = $1 AND NOT p.is_deleted
     GROUP BY p.id`,
    params
  );
  return result.rows;
}

async function getProductStock(ctx, { name }) {
  if (!name || !String(name).trim()) throw toolError('Give part of the product name or its barcode.');
  const rows = await productsInScope(ctx);
  const byBarcode = rows.filter((r) => r.barcode && r.barcode === String(name).trim());
  const ranked = byBarcode.length
    ? byBarcode.map((row) => ({ row, score: 1 }))
    : rankByName(name, rows, 'name', 8);
  const staff = isStaff(ctx);
  const matches = ranked.map(({ row, score }) => ({
    product: row.name,
    category: row.category,
    stock: row.stock,
    selling_price: money(row.selling_price),
    ...(staff ? { cost_price: money(row.cost_price) } : {}),
    match: score,
  }));
  return {
    data: { query: name, matches, note: matches.length ? undefined : 'No product with a name like that.' },
    card: matches.length
      ? { type: 'product_list', title: 'Stock', rows: matches.map((m) => ({ name: m.product, stock: m.stock, price: m.selling_price })) }
      : undefined,
  };
}

/** Stock and how fast each product sells, from this branch's sale movements. */
async function stockSignals(ctx) {
  const params = [ctx.tenantId];
  const filter = branchFilter(ctx, params, 'm.branch_id');
  const stockFilter = ctx.branchId ? `AND s.branch_id = $${params.indexOf(ctx.branchId) + 1}` : '';
  const result = await pool.query(
    `WITH sales AS (
       SELECT m.product_id,
              COALESCE(SUM(-m.delta) FILTER (WHERE m.occurred_at >= NOW() - INTERVAL '7 days'), 0)::int AS sold_7d,
              COALESCE(SUM(-m.delta) FILTER (WHERE m.occurred_at >= NOW() - INTERVAL '30 days'), 0)::int AS sold_30d,
              MAX(m.occurred_at) AS last_sold_at
       FROM stock_movements m
       WHERE m.tenant_id = $1 AND m.reason = 'sale' AND m.delta < 0 ${filter}
         AND m.occurred_at >= NOW() - INTERVAL '90 days'
       GROUP BY m.product_id
     )
     SELECT p.id, p.name, p.category, p.selling_price::float, p.cost_price::float, p.created_at,
            COALESCE((SELECT SUM(s.stock) FROM branch_stock s WHERE s.product_id = p.id AND NOT s.is_removed ${stockFilter}), 0)::int AS stock,
            COALESCE(sa.sold_7d, 0) AS sold_7d, COALESCE(sa.sold_30d, 0) AS sold_30d, sa.last_sold_at
     FROM live_products p
     LEFT JOIN sales sa ON sa.product_id = p.id
     WHERE p.tenant_id = $1 AND NOT p.is_deleted
       AND EXISTS (SELECT 1 FROM branch_stock s WHERE s.product_id = p.id AND NOT s.is_removed ${stockFilter})`,
    params
  );
  return result.rows.map((r) => {
    const daily = Math.round(((r.sold_7d / 7) * 0.6 + (r.sold_30d / 30) * 0.4) * 100) / 100;
    const daysLeft = daily > 0 ? Math.floor(Math.max(0, r.stock) / daily) : null;
    const suggested = daily > 0 ? Math.max(0, Math.ceil(daily * 14 - Math.max(0, r.stock))) : 0;
    return { ...r, daily, daysLeft, suggested };
  });
}

async function restockForecast(ctx, { limit = 10 } = {}) {
  const signals = await stockSignals(ctx);
  const capped = Math.max(1, Math.min(30, Number(limit) || 10));
  const urgent = signals
    .filter((s) => s.daily > 0 && (s.stock <= 0 || s.daysLeft <= 7))
    .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || b.daily - a.daily)
    .slice(0, capped)
    .map((s) => ({
      product: s.name,
      stock: s.stock,
      sells_per_day: s.daily,
      days_left: s.daysLeft,
      suggested_order: s.suggested,
      status: s.stock <= 0 ? 'out_of_stock' : s.daysLeft <= 3 ? 'restock_now' : 'restock_soon',
    }));
  const monthAgo = Date.now() - 30 * 86400000;
  const slow = signals
    .filter((s) => s.stock > 0 && s.sold_30d === 0 && new Date(s.created_at).getTime() < monthAgo)
    .sort((a, b) => b.stock * b.selling_price - a.stock * a.selling_price)
    .slice(0, 5)
    .map((s) => ({
      product: s.name,
      stock: s.stock,
      last_sold: s.last_sold_at ? localDate(new Date(s.last_sold_at)) : 'not in the last 90 days',
    }));
  return {
    data: {
      method: 'Speed of sale from the last 7 and 30 days of sales; suggested order covers 2 weeks.',
      restock: urgent,
      not_selling_30_days: slow,
    },
    card: urgent.length
      ? {
        type: 'restock_list',
        title: 'Restock soon',
        rows: urgent.map((u) => ({ name: u.product, stock: u.stock, daysLeft: u.days_left, suggested: u.suggested_order })),
      }
      : undefined,
  };
}

async function getStockHistory(ctx, { name, days = 14 } = {}) {
  const ranked = rankByName(name, await productsInScope(ctx), 'name', 1);
  if (!ranked.length) throw toolError('No product with a name like that.');
  const product = ranked[0].row;
  const params = [product.id, Math.max(1, Math.min(90, Number(days) || 14))];
  const filter = branchFilter(ctx, params, 'm.branch_id');
  const result = await pool.query(
    `SELECT m.delta, m.reason, m.occurred_at, u.full_name AS by_user
     FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id
     WHERE m.product_id = $1 AND m.occurred_at >= NOW() - ($2::int * INTERVAL '1 day') ${filter}
     ORDER BY m.occurred_at DESC LIMIT 60`,
    params
  );
  const totals = {};
  for (const r of result.rows) totals[r.reason] = (totals[r.reason] || 0) + r.delta;
  return {
    data: {
      product: product.name,
      stock_now: product.stock,
      days: params[1],
      totals_by_reason: totals,
      latest: result.rows.slice(0, 15).map((r) => ({
        date: localDate(new Date(r.occurred_at)), change: r.delta, reason: r.reason, by: r.by_user || undefined,
      })),
    },
  };
}

// ── Cash, expenses, branches (owners and managers) ──────────────────────────

async function getShiftCash(ctx, { date } = {}) {
  const params = [ctx.tenantId];
  // A cashier sees only their own shifts.
  const filter = `${branchFilter(ctx, params, 's.branch_id')} ${ownSalesFilter(ctx, params, 's.user_id')}`;
  let dayFilter = '';
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    params.push(date, TIMEZONE);
    dayFilter = `AND (s.started_at AT TIME ZONE $${params.length})::date = $${params.length - 1}::date`;
  }
  const result = await pool.query(
    `SELECT s.cashier_name, s.status, b.name AS branch, s.started_at, s.ended_at,
            s.opening_cash::float, s.sales_total::float, s.cash_sales::float, s.expected_cash::float,
            s.counted_cash::float, s.cash_difference::float, s.notes
     FROM shifts s JOIN branches b ON b.id = s.branch_id
     WHERE s.tenant_id = $1 ${filter} ${dayFilter}
     ORDER BY s.started_at DESC LIMIT ${date ? 20 : 5}`,
    params
  );
  return {
    data: {
      shifts: result.rows.map((r) => ({
        cashier: r.cashier_name,
        branch: r.branch,
        status: r.status,
        started: r.started_at,
        ended: r.ended_at,
        opening_cash: r.opening_cash,
        sales_total: r.sales_total,
        expected_cash: r.expected_cash,
        counted_cash: r.counted_cash,
        difference: r.cash_difference,
        result: r.cash_difference === null ? null : r.cash_difference < 0 ? 'short' : r.cash_difference > 0 ? 'over' : 'exact',
        notes: r.notes || undefined,
      })),
      note: result.rows.length ? undefined : 'No shifts found.',
    },
  };
}

async function getExpenses(ctx, { period = 'this_month', start_date: s, end_date: e } = {}) {
  const range = periodRange(period, s, e);
  const params = [ctx.tenantId, range.start, range.end];
  const filter = branchFilter(ctx, params);
  const [manual, cashier] = await Promise.all([
    pool.query(
      `SELECT COALESCE(category, 'General') AS category, SUM(amount)::float AS total
       FROM expenses WHERE tenant_id = $1 AND expense_date::date BETWEEN $2 AND $3 ${filter}
       GROUP BY 1`,
      params
    ),
    pool.query(
      `SELECT entry.key AS category, SUM(entry.value::numeric)::float AS total
       FROM cashier_daily_summaries d
       CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(d.expense_breakdown) = 'object' THEN d.expense_breakdown ELSE '{}'::jsonb END) entry
       WHERE d.tenant_id = $1 AND d.summary_date BETWEEN $2 AND $3 ${filter.replace('branch_id', 'd.branch_id')}
         AND entry.value ~ '^-?[0-9]+(\\.[0-9]+)?$'
       GROUP BY 1
       UNION ALL
       SELECT 'Cashier expenses' AS category, SUM(d.expense_total)::float AS total
       FROM cashier_daily_summaries d
       WHERE d.tenant_id = $1 AND d.summary_date BETWEEN $2 AND $3 ${filter.replace('branch_id', 'd.branch_id')}
         AND d.expense_total > 0
         AND (jsonb_typeof(d.expense_breakdown) <> 'object' OR d.expense_breakdown = '{}'::jsonb)`,
      params
    ),
  ]);
  const totals = {};
  for (const r of [...manual.rows, ...cashier.rows]) {
    if (!Number.isFinite(r.total)) continue;
    totals[r.category] = money((totals[r.category] || 0) + r.total);
  }
  const byCategory = Object.entries(totals)
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
  return {
    data: { period: range.label, total: money(byCategory.reduce((s2, c) => s2 + c.total, 0)), by_category: byCategory },
  };
}

async function compareBranches(ctx, { period = 'this_month', start_date: s, end_date: e } = {}) {
  const range = periodRange(period, s, e);
  const result = await pool.query(
    `SELECT b.name AS branch,
            COALESCE(SUM(d.net_revenue), 0)::float AS revenue,
            COALESCE(SUM(d.gross_profit), 0)::float AS gross_profit,
            COALESCE(SUM(d.transaction_count), 0)::int AS transactions
     FROM branches b
     LEFT JOIN cashier_daily_summaries d
       ON d.branch_id = b.id AND d.summary_date BETWEEN $2 AND $3
     WHERE b.tenant_id = $1
     GROUP BY b.id, b.name
     ORDER BY revenue DESC`,
    [ctx.tenantId, range.start, range.end]
  );
  return {
    data: {
      period: range.label,
      branches: result.rows.map((r) => ({ ...r, revenue: money(r.revenue), gross_profit: money(r.gross_profit) })),
    },
  };
}

// ── Help ────────────────────────────────────────────────────────────────────

const HELP = {
  utang: 'Cashier app: open Utang to see customers and balances, add a customer, or record a payment. A credit sale is made at checkout by choosing Utang as the payment and picking the customer. Owner app: Utang shows who owes the store in every branch.',
  shift: 'Cashier app: open Shift to start a shift with the opening cash and to close it by counting the cash in the drawer. The app shows the expected cash and any difference. Owner app: Shifts shows past shifts and their cash counts.',
  restock: 'Cashier app: Stock lets you add stock to a product. Photo restock counts products from a photo of a delivery. Owner app: Products shows stock per branch.',
  products: 'Cashier app: Products lets you add or edit a product, its price and barcode. Owner app: Products does the same for all branches and can add a product picture.',
  sales: 'Cashier app: Sales history lists sales; open a sale to see or print its receipt, or void it. Owner app: Reports and Analytics show sales, profit and top products.',
  expenses: 'Cashier app: Expenses records money taken from the drawer for the store. Owner app: Expenses shows and adds expenses.',
  staff: 'Owner app: Staff lets the owner invite cashiers and managers and choose their branch.',
  branches: 'Owner app: Branches lets the owner add branches and switch which branch the app shows.',
  tax: 'Owner app: Tax holds the store\'s own tax details used on receipts.',
};

async function appHelp(_ctx, { topic } = {}) {
  const key = String(topic || '').toLowerCase();
  const found = Object.keys(HELP).find((k) => key.includes(k));
  return { data: found ? { topic: found, help: HELP[found] } : { topics: Object.keys(HELP), help_by_topic: HELP } };
}

// ── Prepared actions (the app asks the user to confirm) ─────────────────────

async function prepareRecordPayment(ctx, { customer_id: customerId, amount, method = 'cash' }) {
  if (ctx.user.role !== 'cashier' && ctx.user.role !== 'manager' && ctx.user.role !== 'owner') throw toolError('Not allowed');
  const customer = await loadCustomer(ctx, String(customerId || ''));
  const value = money(amount);
  if (!(value > 0)) throw toolError('amount must be more than zero');
  const methods = ['cash', 'gcash'];
  const payMethod = methods.includes(method) ? method : 'cash';
  return {
    data: { prepared: true, waiting_for_user_to_confirm: true, customer: customer.name, amount: value, method: payMethod },
    action: {
      type: 'record_payment',
      label: `Record ₱${value.toFixed(2)} payment from ${customer.name}`,
      customerId: customer.id,
      customerName: customer.name,
      amount: value,
      method: payMethod,
    },
  };
}

async function prepareNewCustomer(_ctx, { name, contact, credit_limit: limit }) {
  const clean = String(name || '').trim().slice(0, 80);
  if (!clean) throw toolError('name is required');
  const creditLimit = limit === undefined || limit === null || limit === '' ? null : money(limit);
  return {
    data: { prepared: true, waiting_for_user_to_confirm: true, name: clean },
    action: {
      type: 'new_customer',
      label: `Add ${clean} as an utang customer`,
      name: clean,
      contact: contact ? String(contact).slice(0, 40) : null,
      creditLimit,
    },
  };
}

async function prepareReminder(ctx, { customer_id: customerId }) {
  const { data } = await getCustomerUtang(ctx, { customer_id: customerId });
  if (!(data.balance > 0)) throw toolError('This customer has no utang.');
  const peso = (v) => `₱${Number(v).toFixed(2)}`;
  const first = String(data.name).split(/\s+/)[0];
  const text = `Hi ${first}, a friendly reminder from the store: your utang is ${peso(data.balance)}. `
    + 'Thank you, and you can pay anytime you drop by.';
  return {
    data: { prepared: true, text },
    action: { type: 'copy_text', label: `Copy reminder for ${data.name}`, text },
  };
}

async function prepareRestockList(ctx) {
  const { data } = await restockForecast(ctx, { limit: 30 });
  const lines = data.restock.filter((r) => r.suggested_order > 0).map((r) => `${r.suggested_order} × ${r.product}`);
  if (!lines.length) return { data: { prepared: false, note: 'Nothing needs restocking right now.' } };
  const text = `Restock list (${localDate()}):\n${lines.join('\n')}`;
  return {
    data: { prepared: true, lines: lines.length },
    action: { type: 'copy_text', label: 'Copy restock list', text },
  };
}

// ── Registry ────────────────────────────────────────────────────────────────

const periodProps = {
  period: { type: 'string', enum: PERIODS, description: 'Time range. Use custom with start_date and end_date for specific dates.' },
  start_date: { type: 'string', description: 'YYYY-MM-DD, only with period custom.' },
  end_date: { type: 'string', description: 'YYYY-MM-DD, only with period custom.' },
};

const TOOLS = [
  {
    name: 'find_customers',
    description: 'Find utang (credit) customers by name. Handles nicknames, honorifics like Aling or Mang, and small spelling mistakes. Returns matches with their balance and customer_id.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    run: findCustomers,
  },
  {
    name: 'get_customer_utang',
    description: 'One customer\'s utang: balance, credit limit, last payment, and each unpaid utang with the products taken. Payments count against the oldest utang first. Some old utang has prices estimated from today\'s price.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: { customer_id: { type: 'string' } }, required: ['customer_id'] },
    run: getCustomerUtang,
  },
  {
    name: 'list_customers_owing',
    description: 'Customers who owe the store, with the total outstanding. Sort by balance, longest_unpaid, or over_limit.',
    roles: EVERYONE,
    input_schema: {
      type: 'object',
      properties: {
        sort: { type: 'string', enum: ['balance', 'longest_unpaid', 'over_limit'] },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
    run: listCustomersOwing,
  },
  {
    name: 'get_sales_summary',
    description: 'Sales for a period: revenue, number of sales, items sold, average sale, gross profit, and the same numbers for the period before for comparison. For a cashier: today only, their own sales, with no profit and no comparison.',
    // A cashier gets today's own sales only (see cashierPeriod), like the
    // cashier app's Analytics tab.
    roles: EVERYONE,
    input_schema: { type: 'object', properties: periodProps },
    run: getSalesSummary,
  },
  {
    name: 'get_payment_mix',
    description: 'How sales were paid in a period: cash, GCash, utang and other, in pesos and percent. For a cashier: today only, their own sales.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: periodProps },
    run: getPaymentMix,
  },
  {
    name: 'top_products',
    description: 'Best or slowest selling products in a period, by revenue or units. For a cashier: today only, their own sales, with no profit.',
    roles: EVERYONE,
    input_schema: {
      type: 'object',
      properties: {
        ...periodProps,
        by: { type: 'string', enum: ['revenue', 'units'] },
        order: { type: 'string', enum: ['top', 'bottom'] },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      },
    },
    run: topProducts,
  },
  {
    name: 'get_sales_forecast',
    description: 'Estimated revenue for the next days, from the same weekday in the last 4 weeks.',
    roles: STAFF,
    input_schema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 14 } } },
    run: getSalesForecast,
  },
  {
    name: 'get_product_stock',
    description: 'Stock on hand and price of products matching a name or barcode.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    run: getProductStock,
  },
  {
    name: 'restock_forecast',
    description: 'Products that will run out within a week, with days left and a suggested order for 2 weeks, plus products that have not sold in 30 days.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 30 } } },
    run: restockForecast,
  },
  {
    name: 'get_stock_history',
    description: 'Why a product\'s stock changed recently: sales, restocks, adjustments, damaged and so on.',
    roles: STAFF,
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string' }, days: { type: 'integer', minimum: 1, maximum: 90 } },
      required: ['name'],
    },
    run: getStockHistory,
  },
  {
    name: 'get_shift_cash',
    description: 'Cashier shifts and their cash count: opening cash, expected cash, counted cash, and whether the drawer was short or over. Give date (YYYY-MM-DD) for one day, or leave it out for the latest shifts. A cashier gets only their own shifts.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: { date: { type: 'string' } } },
    run: getShiftCash,
  },
  {
    name: 'get_expenses',
    description: 'Expenses in a period by category.',
    roles: STAFF,
    input_schema: { type: 'object', properties: periodProps },
    run: getExpenses,
  },
  {
    name: 'compare_branches',
    description: 'Revenue, gross profit and number of sales per branch for a period.',
    roles: ['owner'],
    input_schema: { type: 'object', properties: periodProps },
    run: compareBranches,
  },
  {
    name: 'app_help',
    description: 'How to do something in the SariSari apps. Topics: utang, shift, restock, products, sales, expenses, staff, branches, tax.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: { topic: { type: 'string' } } },
    run: appHelp,
  },
  {
    name: 'prepare_record_payment',
    description: 'Prepare recording a customer\'s utang payment. Nothing is saved: the app shows a confirm button and the user decides. Only use when the user asks to record a payment.',
    roles: ['cashier', 'manager'],
    input_schema: {
      type: 'object',
      properties: {
        customer_id: { type: 'string' },
        amount: { type: 'number' },
        method: { type: 'string', enum: ['cash', 'gcash'] },
      },
      required: ['customer_id', 'amount'],
    },
    run: prepareRecordPayment,
  },
  {
    name: 'prepare_new_customer',
    description: 'Prepare adding a new utang customer. Nothing is saved: the app shows a confirm button. Only use when the user asks to add a customer.',
    roles: ['cashier', 'manager'],
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string' }, contact: { type: 'string' }, credit_limit: { type: 'number' } },
      required: ['name'],
    },
    run: prepareNewCustomer,
  },
  {
    name: 'prepare_reminder',
    description: 'Write a polite utang reminder message for a customer, for the user to copy and send themselves. Nothing is sent.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: { customer_id: { type: 'string' } }, required: ['customer_id'] },
    run: prepareReminder,
  },
  {
    name: 'prepare_restock_list',
    description: 'Make a restock shopping list from the restock forecast, for the user to copy.',
    roles: EVERYONE,
    input_schema: { type: 'object', properties: {} },
    run: prepareRestockList,
  },
];

function toolsFor(role) {
  return TOOLS.filter((t) => t.roles.includes(role));
}

/** Runs one tool for the asker. Never throws for a bad input; returns { error }. */
async function runTool(ctx, name, input) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool || !tool.roles.includes(ctx.user.role)) {
    return { data: { error: `The tool ${name} is not available to this user.` } };
  }
  try {
    return await tool.run(ctx, input && typeof input === 'object' ? input : {});
  } catch (err) {
    if (err.toolError) return { data: { error: err.message } };
    throw err;
  }
}

module.exports = {
  TOOLS,
  toolsFor,
  runTool,
  localDate,
  periodRange,
  nameScore,
  normalizeName,
  TIMEZONE,
  // for the daily briefing
  getSalesSummary,
  listCustomersOwing,
  restockForecast,
  getShiftCash,
  // utang answers when the AI model can't answer
  utangFromData,
};
