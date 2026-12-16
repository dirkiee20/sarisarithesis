const express = require('express');
const { authenticate } = require('../middleware/auth.middleware');
const { requireFeature } = require('../middleware/plan.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const { findBranch, getMainBranchId, httpError } = require('../services/branch-scope');
const assistant = require('../services/assistant.service');
const tools = require('../services/assistant-tools');

/**
 * The store assistant.
 *
 * POST /api/assistant/ask   { question, history?, branchId? }
 *   -> { answer, cards, actions, tools, asOf, provider, model }
 *      provider is "rules" when the rule-based assistant answered from the
 *      store's data, or "openai"/"claude" when the AI model (the backup) did.
 * GET  /api/assistant/status -> { configured, provider, model, dailyLimit }
 * GET  /api/assistant/briefing?branchId=
 *   -> today's short summary and alerts, built without an AI model.
 *
 * Owners can pick a branch (or all branches); managers and cashiers always
 * get their own branch.
 */
const { allowed } = require('../services/staff-access');
const router = express.Router();
router.use(authenticate);
router.use(require('../middleware/auth.middleware').requireRole('owner','manager','cashier'));
router.use(requireFeature('ai_insights'));

async function assistantScope(req, _res, next) {
  try {
    const requested = req.body?.branchId || req.query.branchId;
    let branchId = null;
    if (req.user.role === 'owner') {
      branchId = requested && requested !== 'all' ? String(requested) : null;
    } else {
      branchId = req.user.branch_id || (await getMainBranchId(req.tenantId));
      if (requested && requested !== 'all' && String(requested) !== branchId) {
        throw httpError(403, 'You can only ask about your own branch.');
      }
    }
    let branchName = null;
    if (branchId) {
      const branch = await findBranch(req.tenantId, branchId);
      if (!branch) throw httpError(404, 'Branch not found');
      branchName = branch.name;
    }
    req.assistantCtx = { tenantId: req.tenantId, user: allowed(req.user, "reports") ? req.user : {...req.user, role: "cashier"}, branchId, branchName };
    next();
  } catch (err) {
    next(err);
  }
}

router.get('/status', (req, res) => {
  res.json({
    configured: assistant.isConfigured(),
    provider: assistant.provider(),
    model: assistant.isConfigured() ? assistant.modelName() : null,
    dailyLimit: assistant.DAILY_LIMIT,
  });
});

router.post(
  '/ask',
  assistantScope,
  asyncHandler(async (req, res) => {
    try {
      res.json(await assistant.ask(req.assistantCtx, { question: req.body?.question, history: req.body?.history }));
    } catch (err) {
      if (err.notConfigured) return res.status(503).json({ error: err.message, notConfigured: true });
      throw err;
    }
  })
);

router.get(
  '/briefing',
  assistantScope,
  asyncHandler(async (req, res) => {
    const ctx = req.assistantCtx;
    const staff = ['owner', 'manager'].includes(ctx.user.role);
    // A cashier sees only their own sales today, never the branch's other days.
    const [yesterday, owing, restock, shifts] = await Promise.all([
      tools.getSalesSummary(ctx, { period: staff ? 'yesterday' : 'today' }),
      tools.listCustomersOwing(ctx, { sort: 'longest_unpaid', limit: 50 }),
      tools.restockForecast(ctx, { limit: 5 }),
      staff ? tools.getShiftCash(ctx, {}) : Promise.resolve({ data: { shifts: [] } }),
    ]);

    const alerts = [];
    const restockNow = restock.data.restock.filter((r) => r.status !== 'restock_soon');
    if (restockNow.length) {
      alerts.push({
        type: 'restock',
        level: 'warning',
        text: `${restockNow.length} product${restockNow.length === 1 ? ' is' : 's are'} out of stock or will run out in 3 days: `
          + restockNow.slice(0, 3).map((r) => r.product).join(', ') + (restockNow.length > 3 ? ', and more' : '') + '.',
      });
    }
    const overLimit = owing.data.customers.filter((c) => c.over_limit);
    if (overLimit.length) {
      alerts.push({
        type: 'utang_over_limit',
        level: 'warning',
        text: `${overLimit.length} customer${overLimit.length === 1 ? ' is' : 's are'} over their utang limit: `
          + overLimit.slice(0, 3).map((c) => c.name).join(', ') + '.',
      });
    }
    const longUnpaid = owing.data.customers.filter((c) => (c.days_since_last_payment ?? c.days_since_first_utang ?? 0) >= 30);
    if (longUnpaid.length) {
      alerts.push({
        type: 'utang_unpaid_30_days',
        level: 'info',
        text: `${longUnpaid.length} customer${longUnpaid.length === 1 ? ' has' : 's have'} not paid in 30 days or more.`,
      });
    }
    const lastClosed = shifts.data.shifts.find((s) => s.status === 'closed' && s.difference !== null);
    if (lastClosed && Math.abs(lastClosed.difference) >= 1) {
      alerts.push({
        type: 'cash_difference',
        level: 'warning',
        text: `The last closed shift (${lastClosed.cashier}) was ${lastClosed.result} by ₱${Math.abs(lastClosed.difference).toFixed(2)}.`,
      });
    }

    const y = yesterday.data;
    const change = y.compared_with?.revenue_change_percent ?? null;
    const summary = !staff
      ? (y.transactions
        ? `Your sales today are ₱${y.revenue.toFixed(2)} from ${y.transactions} sale${y.transactions === 1 ? '' : 's'}.`
        : 'No sales from you reported today yet.')
      : y.transactions
      ? `Yesterday's sales were ₱${y.revenue.toFixed(2)} from ${y.transactions} sale${y.transactions === 1 ? '' : 's'}`
        + (change === null ? '.' : `, ${change >= 0 ? 'up' : 'down'} ${Math.abs(change)}% from the same day last week.`)
      : 'No sales were reported yesterday.';

    res.json({
      date: tools.localDate(),
      summary,
      sales: yesterday.card,
      utang: { totalOutstanding: owing.data.total_outstanding, customersOwing: owing.data.customers_owing },
      alerts,
      asOf: new Date().toISOString(),
    });
  })
);

module.exports = router;
