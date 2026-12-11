/**
 * Plan seat limits for staff accounts (billing rule B4).
 *
 * A plan's maxUsers counts the owner. Active employees keep their seats in
 * the order they were added; anyone past the limit (for example after a
 * store is moved from Pro to Free) is paused until the owner upgrades or
 * deactivates someone. The owner is never paused.
 */
const pool = require('../config/database');
const { getLimit, getPlan } = require('../config/plans');

/** Employees (non-owners) the plan allows, or null for no limit. */
function employeeSeats(tier) {
  const maxUsers = getLimit(tier, 'maxUsers');
  return maxUsers === null || maxUsers === undefined ? null : Math.max(maxUsers - 1, 0);
}

function seatMessage(tier) {
  const seats = employeeSeats(tier);
  const plan = getPlan(tier).name;
  return seats === 0
    ? `Your store is on the ${plan} plan, which allows the owner only. Ask the owner to upgrade the plan to use this account again. Sales on this phone are kept.`
    : `Your store's ${plan} plan allows ${seats} staff account${seats === 1 ? '' : 's'} and this one is over the limit. Ask the owner to upgrade the plan to use it again. Sales on this phone are kept.`;
}

/**
 * Returns null when the user may work, or { error, code } when the user's
 * seat is over the plan limit. `user` needs id, tenant_id, role,
 * subscription_tier and created_at.
 */
async function seatProblem(user, db = pool) {
  if (user.role === 'owner') return null;
  const seats = employeeSeats(user.subscription_tier);
  if (seats === null) return null;
  if (seats > 0) {
    const ahead = await db.query(
      `SELECT COUNT(*)::int AS n FROM users
       WHERE tenant_id = $1 AND role <> 'owner' AND is_active = TRUE
         AND (created_at, id) < ($2, $3)`,
      [user.tenant_id, user.created_at, user.id]
    );
    if (ahead.rows[0].n < seats) return null;
  }
  return { error: seatMessage(user.subscription_tier), code: 'PLAN_USER_LIMIT' };
}

/** Ids of the tenant's employees whose seats are over the plan limit. */
async function pausedEmployeeIds(tenantId, tier, db = pool) {
  const seats = employeeSeats(tier);
  if (seats === null) return new Set();
  const rows = await db.query(
    `SELECT id FROM users
     WHERE tenant_id = $1 AND role <> 'owner' AND is_active = TRUE
     ORDER BY created_at, id`,
    [tenantId]
  );
  return new Set(rows.rows.slice(seats).map((r) => r.id));
}

module.exports = { employeeSeats, seatMessage, seatProblem, pausedEmployeeIds };
