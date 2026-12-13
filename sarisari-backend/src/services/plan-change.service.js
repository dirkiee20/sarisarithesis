/**
 * Rules for moving a store between plans.
 *
 * - Upgrade (e.g. Pro to Enterprise): the owner pays the full price of the
 *   new plan and its period starts when the admin confirms the payment. Days
 *   left on the old plan are not refunded or credited.
 * - Downgrade (e.g. Enterprise to Pro): same payment rule, but it is refused
 *   while the store uses more than the lower plan allows (products, active
 *   user accounts, active branches). The owner is told what to reduce.
 *
 * Every payment an owner sends also records its purpose (new subscription,
 * renewal, upgrade or downgrade) so the admin knows what it is for.
 */
const pool = require('../config/database');
const { getLimit, getPlan } = require('../config/plans');

const TIER_RANK = { free: 0, pro: 1, enterprise: 2 };

function httpError(status, message, extra = {}) {
  const error = new Error(message);
  error.statusCode = status;
  Object.assign(error, extra);
  return error;
}

/** new | renewal | upgrade | downgrade, from the plan the store is on now. */
function paymentPurpose(currentTier, targetTier) {
  if (!currentTier || currentTier === 'free') return 'new';
  if (currentTier === targetTier) return 'renewal';
  return TIER_RANK[targetTier] > TIER_RANK[currentTier] ? 'upgrade' : 'downgrade';
}

function plural(n, word, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

/** What the store uses now that a plan can limit. */
async function currentUsage(tenantId, db = pool) {
  const result = await db.query(
    `SELECT
       (SELECT COUNT(*)::int FROM live_products WHERE tenant_id = $1 AND NOT is_deleted) AS products,
       (SELECT COUNT(*)::int FROM users WHERE tenant_id = $1 AND is_active = TRUE) AS users,
       (SELECT COUNT(*)::int FROM branches WHERE tenant_id = $1 AND is_active = TRUE) AS branches`,
    [tenantId]
  );
  return result.rows[0];
}

/**
 * The reasons a store can't move to `targetTier` yet, empty when it can.
 * Each item: { resource, used, limit, reduceBy, message }.
 */
async function downgradeProblems(tenantId, targetTier, db = pool) {
  const usage = await currentUsage(tenantId, db);
  const planName = getPlan(targetTier).name;
  const checks = [
    {
      resource: 'products',
      limitKey: 'maxProducts',
      used: usage.products,
      message: (used, limit, over) =>
        `You have ${plural(used, 'product')}; ${planName} allows ${limit}. Delete ${plural(over, 'product')}.`,
    },
    {
      resource: 'users',
      limitKey: 'maxUsers',
      used: usage.users,
      message: (used, limit, over) =>
        `You have ${plural(used, 'active user account')} including you; ${planName} allows ${limit}. Deactivate ${plural(over, 'staff account')}.`,
    },
    {
      resource: 'branches',
      limitKey: 'maxBranches',
      used: usage.branches,
      message: (used, limit, over) =>
        `You have ${plural(used, 'active branch', 'active branches')}; ${planName} allows ${limit}. Deactivate ${plural(over, 'branch', 'branches')}.`,
    },
  ];
  const problems = [];
  for (const check of checks) {
    const limit = getLimit(targetTier, check.limitKey);
    if (limit === null || limit === undefined || check.used <= limit) continue;
    const over = check.used - limit;
    problems.push({
      resource: check.resource,
      used: check.used,
      limit,
      reduceBy: over,
      message: check.message(check.used, limit, over),
    });
  }
  return problems;
}

/** Throws 409 with the list of what to reduce when a downgrade isn't allowed. */
async function assertCanMoveTo(tenantId, currentTier, targetTier, db = pool) {
  if (!(TIER_RANK[targetTier] < TIER_RANK[currentTier])) return;
  const problems = await downgradeProblems(tenantId, targetTier, db);
  if (problems.length === 0) return;
  const planName = getPlan(targetTier).name;
  throw httpError(
    409,
    `You can't switch to ${planName} yet. ${problems.map((p) => p.message).join(' ')}`,
    { code: 'DOWNGRADE_OVER_LIMIT', problems }
  );
}

/** What the owner app shows before sending a plan change. */
async function describeChange(tenantId, currentTier, targetTier, db = pool) {
  const purpose = paymentPurpose(currentTier, targetTier);
  const problems =
    purpose === 'downgrade' ? await downgradeProblems(tenantId, targetTier, db) : [];
  return {
    fromTier: currentTier,
    toTier: targetTier,
    purpose,
    allowed: problems.length === 0,
    problems,
    monthlyPrice: getPlan(targetTier).monthlyPrice,
    startsWhen: 'confirmed',
  };
}

/**
 * Best guess of the purpose of payments sent before purposes were recorded:
 * compare each with the store's last confirmed payment before it.
 */
async function backfillPurposes(db = pool) {
  await db.query(`
    UPDATE payment_submissions s
    SET from_tier = guess.from_tier,
        purpose = CASE
          WHEN guess.from_tier IS NULL THEN 'new'
          WHEN guess.from_tier = s.tier THEN 'renewal'
          WHEN (CASE s.tier WHEN 'enterprise' THEN 2 WHEN 'pro' THEN 1 ELSE 0 END) >
               (CASE guess.from_tier WHEN 'enterprise' THEN 2 WHEN 'pro' THEN 1 ELSE 0 END)
            THEN 'upgrade'
          ELSE 'downgrade'
        END
    FROM (
      SELECT s2.id,
        (SELECT p.tier FROM subscription_payments p
         WHERE p.tenant_id = s2.tenant_id
           AND p.id IS DISTINCT FROM s2.payment_id
           AND p.paid_at < s2.created_at
           AND p.period_end + INTERVAL '30 days' >= s2.created_at::date
         ORDER BY p.paid_at DESC LIMIT 1) AS from_tier
      FROM payment_submissions s2
      WHERE s2.purpose IS NULL
    ) guess
    WHERE s.id = guess.id
  `);
}

module.exports = {
  TIER_RANK,
  assertCanMoveTo,
  backfillPurposes,
  currentUsage,
  describeChange,
  downgradeProblems,
  paymentPurpose,
};
