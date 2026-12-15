const pool = require('../config/database');
const { getPlan } = require('../config/plans');
const {
  BILLING_POLICY,
  PENALTY_ACTIONS,
  VIOLATION_POLICY,
  getViolationRule,
  penaltyForOffense,
} = require('../config/policies');
const { getTaxSettings, splitPaidAmount, subscriptionPrice } = require('./tax.service');

function httpError(status, message) {
  const error = new Error(message);
  error.statusCode = status;
  return error;
}

/** pg returns DATE columns as local-midnight Date objects. */
function dateKey(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

/** SQL expression for days past the due date; use with a `tenants t` alias. */
const DAYS_OVERDUE_SQL = `
  CASE WHEN t.next_due_date IS NULL THEN NULL
       ELSE (CURRENT_DATE - t.next_due_date) END`;

/** Whole days from today until a DATE value (negative once it has passed). */
function daysUntil(value) {
  const key = dateKey(value);
  if (!key) return null;
  const [y, m, d] = key.split('-').map(Number);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, m - 1, d) - today) / 86400000);
}

/** "Jan 11, 2027" for a DATE value. */
function prettyDay(value) {
  const key = dateKey(value);
  if (!key) return '';
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

function describeBilling(tenant) {
  const plan = getPlan(tenant.subscription_tier);
  if (tenant.subscription_tier === 'free') {
    const freeEndsOn = dateKey(tenant.free_ends_on);
    const base = { monthlyPrice: 0, nextDueDate: null, daysOverdue: 0, freeEndsOn };
    if (tenant.subscription_status === 'suspended' && tenant.suspension_reason === 'free_ended') {
      return { ...base, state: 'free_ended', label: `Free month ended on ${prettyDay(freeEndsOn)}. Upgrade to continue.` };
    }
    if (!freeEndsOn) {
      return { ...base, state: 'free', label: 'Free plan' };
    }
    const left = daysUntil(freeEndsOn);
    if (left < 0) {
      return { ...base, state: 'free_ended', label: `Free month ended on ${prettyDay(freeEndsOn)}. Upgrade to continue.` };
    }
    return {
      ...base,
      state: 'free',
      daysLeft: left,
      label: left === 0 ? 'Free month ends today' : `Free until ${prettyDay(freeEndsOn)} (${left} day${left === 1 ? '' : 's'} left)`,
    };
  }

  const daysOverdue =
    tenant.days_overdue === null || tenant.days_overdue === undefined
      ? null
      : Number(tenant.days_overdue);
  const base = {
    monthlyPrice: plan.monthlyPrice,
    nextDueDate: dateKey(tenant.next_due_date),
    daysOverdue: Math.max(daysOverdue || 0, 0),
    lastPaymentAt: tenant.last_payment_at || null,
  };

  if (
    tenant.subscription_status === 'suspended' &&
    tenant.suspension_reason === 'non_payment'
  ) {
    return { ...base, state: 'suspended', label: `Suspended for non-payment (${base.daysOverdue} days overdue)` };
  }
  if (daysOverdue === null) {
    return { ...base, state: 'current', label: 'Paid up' };
  }
  if (daysOverdue > BILLING_POLICY.graceDays) {
    return { ...base, state: 'overdue', label: `Overdue by ${daysOverdue} days` };
  }
  if (daysOverdue > 0) {
    return {
      ...base,
      state: 'grace',
      label: `Past due by ${daysOverdue} day${daysOverdue === 1 ? '' : 's'} (grace period)`,
    };
  }
  if (daysOverdue === 0) {
    return { ...base, state: 'due_today', label: 'Due today' };
  }
  if (daysOverdue >= -5) {
    return { ...base, state: 'due_soon', label: `Due in ${-daysOverdue} day${daysOverdue === -1 ? '' : 's'}` };
  }
  return { ...base, state: 'current', label: 'Paid up' };
}

async function logStatusEvent(db, event) {
  await db.query(
    `INSERT INTO tenant_status_events
       (tenant_id, event_type, from_tier, to_tier, from_status, to_status, reason, actor)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      event.tenantId,
      event.eventType,
      event.fromTier || null,
      event.toTier || null,
      event.fromStatus || null,
      event.toStatus || null,
      event.reason || null,
      event.actor || 'system',
    ]
  );
}

/**
 * Applies the billing and suspension rules to every store. Runs on a timer
 * and can be triggered by an admin. Returns what changed.
 */
async function runEnforcement() {
  const client = await pool.connect();
  const result = { suspended: [], downgraded: [], reactivated: [], freeEnded: [] };

  try {
    await client.query('BEGIN');

    const suspended = await client.query(
      `WITH targets AS (
         SELECT t.id, t.subscription_tier, t.subscription_status
         FROM tenants t
         WHERE t.subscription_tier <> 'free'
           AND t.subscription_status = 'active'
           AND t.next_due_date IS NOT NULL
           AND ${DAYS_OVERDUE_SQL} >= $1
           AND ${DAYS_OVERDUE_SQL} < $2
         FOR UPDATE
       )
       UPDATE tenants t
       SET subscription_status = 'suspended',
           suspension_reason = 'non_payment',
           suspended_until = NULL,
           updated_at = NOW()
       FROM targets
       WHERE t.id = targets.id
       RETURNING t.id, t.business_name, t.subscription_tier,
                 (CURRENT_DATE - t.next_due_date) AS days_overdue`,
      [BILLING_POLICY.suspendAfterDays, BILLING_POLICY.downgradeAfterDays]
    );
    for (const row of suspended.rows) {
      await logStatusEvent(client, {
        tenantId: row.id,
        eventType: 'suspended_non_payment',
        fromStatus: 'active',
        toStatus: 'suspended',
        fromTier: row.subscription_tier,
        toTier: row.subscription_tier,
        reason: `Rule B3: ${row.days_overdue} days past the due date.`,
      });
      result.suspended.push({ id: row.id, businessName: row.business_name });
    }

    // A store paused for an unpaid bill whose due date is no longer late
    // enough for rule B3 (the admin moved the date, or made the grace period
    // longer) opens again. Paying is still the usual way out.
    const lifted = await client.query(
      `UPDATE tenants t
       SET subscription_status = 'active',
           suspension_reason = NULL,
           suspended_until = NULL,
           updated_at = NOW()
       WHERE t.subscription_tier <> 'free'
         AND t.subscription_status = 'suspended'
         AND t.suspension_reason = 'non_payment'
         AND t.next_due_date IS NOT NULL
         AND ${DAYS_OVERDUE_SQL} < $1
       RETURNING t.id, t.business_name, t.subscription_tier, t.next_due_date`,
      [BILLING_POLICY.suspendAfterDays]
    );
    for (const row of lifted.rows) {
      await logStatusEvent(client, {
        tenantId: row.id,
        eventType: 'suspension_ended',
        fromStatus: 'suspended',
        toStatus: 'active',
        fromTier: row.subscription_tier,
        toTier: row.subscription_tier,
        reason: `The bill due on ${dateKey(row.next_due_date)} is no longer late enough for suspension (rule B3).`,
      });
      result.reactivated.push({ id: row.id, businessName: row.business_name });
    }

    const downgraded = await client.query(
      `WITH targets AS (
         SELECT t.id, t.subscription_tier, t.subscription_status, t.suspension_reason
         FROM tenants t
         WHERE t.subscription_tier <> 'free'
           AND t.next_due_date IS NOT NULL
           AND ${DAYS_OVERDUE_SQL} >= $1
           AND t.subscription_status IN ('active', 'suspended')
         FOR UPDATE
       )
       UPDATE tenants t
       SET subscription_tier = 'free',
           next_due_date = NULL,
           -- The free month is used once; a store that stops paying does not get another.
           free_ends_on = LEAST(COALESCE(t.free_ends_on, CURRENT_DATE - 1), CURRENT_DATE - 1),
           subscription_status = CASE
             WHEN targets.subscription_status = 'suspended'
              AND COALESCE(targets.suspension_reason, 'manual') <> 'non_payment'
             THEN t.subscription_status
             ELSE 'active' END,
           suspension_reason = CASE
             WHEN targets.suspension_reason = 'non_payment' THEN NULL
             ELSE t.suspension_reason END,
           updated_at = NOW()
       FROM targets
       WHERE t.id = targets.id
       RETURNING t.id, t.business_name, t.subscription_status,
                 targets.subscription_tier AS old_tier,
                 targets.subscription_status AS old_status`,
      [BILLING_POLICY.downgradeAfterDays]
    );
    for (const row of downgraded.rows) {
      await logStatusEvent(client, {
        tenantId: row.id,
        eventType: 'downgraded_non_payment',
        fromTier: row.old_tier,
        toTier: 'free',
        fromStatus: row.old_status,
        toStatus: row.subscription_status,
        reason: `Rule B4: ${BILLING_POLICY.downgradeAfterDays}+ days past the due date.`,
      });
      result.downgraded.push({ id: row.id, businessName: row.business_name });
    }

    // Free lasts one month. After it, the store pauses until it pays.
    const freeEnded = await client.query(
      `UPDATE tenants t
       SET subscription_status = 'suspended',
           suspension_reason = 'free_ended',
           suspended_until = NULL,
           updated_at = NOW()
       WHERE t.subscription_tier = 'free'
         AND t.subscription_status = 'active'
         AND t.free_ends_on IS NOT NULL
         AND t.free_ends_on < CURRENT_DATE
       RETURNING t.id, t.business_name, t.free_ends_on`
    );
    for (const row of freeEnded.rows) {
      await logStatusEvent(client, {
        tenantId: row.id,
        eventType: 'free_month_ended',
        fromStatus: 'active',
        toStatus: 'suspended',
        fromTier: 'free',
        toTier: 'free',
        reason: `The free month ended on ${dateKey(row.free_ends_on)}. Upgrade to continue.`,
      });
      result.freeEnded.push({ id: row.id, businessName: row.business_name });
    }

    const reactivated = await client.query(
      `UPDATE tenants t
       SET subscription_status = 'active',
           suspension_reason = NULL,
           suspended_until = NULL,
           updated_at = NOW()
       WHERE t.subscription_status = 'suspended'
         AND t.suspension_reason = 'violation'
         AND t.suspended_until IS NOT NULL
         AND t.suspended_until <= NOW()
       RETURNING t.id, t.business_name, t.subscription_tier`
    );
    for (const row of reactivated.rows) {
      await logStatusEvent(client, {
        tenantId: row.id,
        eventType: 'suspension_ended',
        fromStatus: 'suspended',
        toStatus: 'active',
        fromTier: row.subscription_tier,
        toTier: row.subscription_tier,
        reason: 'Violation suspension period ended.',
      });
      result.reactivated.push({ id: row.id, businessName: row.business_name });
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return result;
}

function addMonthsSql(dateExpr, monthsParam) {
  return `(${dateExpr} + make_interval(months => ${monthsParam}))::date`;
}

// Renewals continue from the due date, including when payment is late.
function paymentStart(tenant, tier = tenant.subscription_tier) {
  if (tier !== 'free' && tier === tenant.subscription_tier && tenant.next_due_date) {
    return dateKey(tenant.next_due_date);
  }
  return dateKey(new Date());
}

async function recordPayment(tenantId, input, adminId, { manual = false } = {}) {
  const months = input.months === undefined ? 1 : input.months;
  if (!Number.isInteger(months) || months < 1 || months > 24) {
    throw httpError(400, 'Months must be between 1 and 24.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tenantResult = await client.query(
      `SELECT t.*, ${DAYS_OVERDUE_SQL} AS days_overdue
       FROM tenants t WHERE t.id = $1 FOR UPDATE`,
      [tenantId]
    );
    if (tenantResult.rows.length === 0) throw httpError(404, 'Tenant not found');
    const tenant = tenantResult.rows[0];

    const tier = input.tier || tenant.subscription_tier;
    if (!['pro', 'enterprise'].includes(tier)) {
      throw httpError(400, 'Payments can only be recorded for the Pro or Enterprise plan.');
    }

    // Only checkout and confirmed submissions can change an existing paid plan
    // or settle a price quoted before a rate change.
    if (manual && tenant.subscription_tier !== 'free' && tier !== tenant.subscription_tier) {
      throw httpError(400, 'Record payment for the current subscription plan.');
    }
    const start = paymentStart(tenant, tier);
    if (manual && input.billingMonth !== start.slice(0, 7)) {
      throw httpError(409, `Select the next unpaid billing month (${start.slice(0, 7)}). Refresh tenant details if needed.`);
    }

    const plan = getPlan(tier);
    const taxSettings = await getTaxSettings(client);
    const expected = subscriptionPrice(plan.monthlyPrice * months, taxSettings).total;
    if (manual && (expected <= 0 || input.amount !== expected)) {
      throw httpError(400, `Payment must equal the subscription total of ₱${expected.toFixed(2)}. Refresh tenant details and try again.`);
    }
    const amount = manual || input.amount == null || input.amount === '' ? expected : Number(input.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw httpError(400, 'Amount must be a positive number.');
    }
    const { vat: vatAmount, net: netAmount } = splitPaidAmount(amount, taxSettings);

    const periodResult = await client.query(
      `SELECT $1::date AS period_start, ${addMonthsSql('$1::date', '$2::int')} AS period_end`,
      [start, months]
    );
    const { period_start: periodStart, period_end: periodEnd } = periodResult.rows[0];

    // A manually adjusted due date can point into previously paid coverage.
    // Check under the tenant lock, treating the next due date as exclusive.
    if (manual) {
      const overlap = await client.query(
        `SELECT 1 FROM subscription_payments
         WHERE tenant_id = $1 AND period_start < $3::date AND period_end > $2::date
         LIMIT 1`,
        [tenantId, start, dateKey(periodEnd)]
      );
      if (overlap.rowCount) throw httpError(409, 'This period overlaps an existing payment. Check the tenant’s due date.');
    }

    // Paying reopens a store paused for an unpaid bill or an ended free month.
    const wasSuspendedForNonPayment =
      tenant.subscription_status === 'suspended' &&
      ['non_payment', 'free_ended'].includes(tenant.suspension_reason);
    const shouldActivate =
      wasSuspendedForNonPayment || tenant.subscription_status === 'inactive';

    const updated = await client.query(
      `UPDATE tenants SET
         subscription_tier = $2,
         next_due_date = $3,
         last_payment_at = NOW(),
         subscription_started_at = COALESCE(subscription_started_at, NOW()),
         subscription_status = CASE WHEN $4 THEN 'active' ELSE subscription_status END,
         suspension_reason = CASE WHEN $5 THEN NULL ELSE suspension_reason END,
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tenantId, tier, dateKey(periodEnd), shouldActivate, wasSuspendedForNonPayment]
    );

    const payment = await client.query(
      `INSERT INTO subscription_payments
         (tenant_id, tier, months, amount, vat_amount, net_amount,
          period_start, period_end, method, reference, notes, recorded_by, paid_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, COALESCE($13::timestamptz, NOW()))
       RETURNING *`,
      [
        tenantId,
        tier,
        months,
        amount,
        vatAmount,
        netAmount,
        dateKey(periodStart),
        dateKey(periodEnd),
        String(input.method || 'cash').slice(0, 40),
        input.reference ? String(input.reference).slice(0, 120) : null,
        input.notes ? String(input.notes).slice(0, 500) : null,
        adminId || null,
        input.paidAt || null,
      ]
    );

    await logStatusEvent(client, {
      tenantId,
      eventType: wasSuspendedForNonPayment ? 'payment_reactivated' : 'payment_recorded',
      fromTier: tenant.subscription_tier,
      toTier: tier,
      fromStatus: tenant.subscription_status,
      toStatus: updated.rows[0].subscription_status,
      reason: `Paid ₱${amount.toFixed(2)} for ${months} month(s), ${dateKey(periodStart)} to ${dateKey(periodEnd)}.`,
      actor: 'admin',
    });

    await client.query('COMMIT');
    return { payment: payment.rows[0], tenant: updated.rows[0] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function recordViolation(tenantId, input, adminId) {
  const rule = getViolationRule(input.ruleCode);
  if (!rule) throw httpError(400, 'Unknown rule code.');
  if (rule.active === false) throw httpError(400, 'This rule is retired and can no longer be recorded.');
  if (input.action && !PENALTY_ACTIONS[input.action]) {
    throw httpError(400, 'Unknown penalty action.');
  }
  const applyAction = input.applyAction !== false;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tenantResult = await client.query(
      'SELECT * FROM tenants WHERE id = $1 FOR UPDATE',
      [tenantId]
    );
    if (tenantResult.rows.length === 0) throw httpError(404, 'Tenant not found');
    const tenant = tenantResult.rows[0];

    const priorResult = await client.query(
      `SELECT COUNT(*)::int AS count FROM tenant_violations
       WHERE tenant_id = $1 AND rule_code = $2
         AND created_at >= NOW() - make_interval(months => $3)`,
      [tenantId, rule.code, VIOLATION_POLICY.windowMonths]
    );
    const offenseNumber = priorResult.rows[0].count + 1;
    const recommendedAction = penaltyForOffense(rule, offenseNumber);
    const action = input.action || recommendedAction;
    const penalty = PENALTY_ACTIONS[action];

    let actionEndsAt = null;
    let newStatus = tenant.subscription_status;
    if (applyAction && penalty.terminate) {
      newStatus = 'cancelled';
      await client.query(
        `UPDATE tenants SET subscription_status = 'cancelled',
           suspension_reason = 'violation_termination', suspended_until = NULL,
           updated_at = NOW()
         WHERE id = $1`,
        [tenantId]
      );
    } else if (applyAction && penalty.suspendDays > 0) {
      newStatus = 'suspended';
      const updated = await client.query(
        `UPDATE tenants SET subscription_status = 'suspended',
           suspension_reason = 'violation',
           suspended_until = GREATEST(
             COALESCE(suspended_until, NOW()),
             NOW() + make_interval(days => $2)
           ),
           updated_at = NOW()
         WHERE id = $1
         RETURNING suspended_until`,
        [tenantId, penalty.suspendDays]
      );
      actionEndsAt = updated.rows[0].suspended_until;
    }

    const violation = await client.query(
      `INSERT INTO tenant_violations
         (tenant_id, rule_code, offense_number, action, action_applied,
          action_ends_at, details, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        tenantId,
        rule.code,
        offenseNumber,
        action,
        applyAction,
        actionEndsAt,
        input.details ? String(input.details).slice(0, 2000) : null,
        adminId || null,
      ]
    );

    // Tell the owner: it shows in the owner app's Notifications screen.
    await client.query(
      `INSERT INTO owner_notifications (tenant_id, kind, violation_id)
       VALUES ($1, 'violation_recorded', $2)`,
      [tenantId, violation.rows[0].id]
    );

    await logStatusEvent(client, {
      tenantId,
      eventType: 'violation_recorded',
      fromTier: tenant.subscription_tier,
      toTier: tenant.subscription_tier,
      fromStatus: tenant.subscription_status,
      toStatus: newStatus,
      reason: `${rule.code} ${rule.title}, offense #${offenseNumber}: ${penalty.label}${applyAction ? '' : ' (not applied)'}.`,
      actor: 'admin',
    });

    await client.query('COMMIT');
    return {
      violation: violation.rows[0],
      recommendedAction,
      appliedAction: applyAction ? action : null,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function resolveViolation(violationId, input) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE tenant_violations v
       SET status = 'resolved',
           -- Resolving again keeps the first date and any earlier notes.
           resolved_at = CASE WHEN old.was_status = 'open' THEN NOW() ELSE v.resolved_at END,
           resolution_notes = COALESCE($2, v.resolution_notes)
       FROM (SELECT id, status AS was_status FROM tenant_violations WHERE id = $1) old
       WHERE v.id = old.id
       RETURNING v.*, old.was_status`,
      [violationId, input.resolutionNotes ? String(input.resolutionNotes).slice(0, 2000) : null]
    );
    if (result.rows.length === 0) throw httpError(404, 'Violation not found');
    const { was_status: wasStatus, ...violation } = result.rows[0];

    let penaltyLifted = false;
    if (input.liftSuspension) {
      const lifted = await client.query(
        `UPDATE tenants SET subscription_status = 'active', suspension_reason = NULL,
           suspended_until = NULL, updated_at = NOW()
         WHERE id = $1 AND subscription_status IN ('suspended', 'cancelled')
           AND suspension_reason IN ('violation', 'violation_termination')
         RETURNING subscription_tier`,
        [violation.tenant_id]
      );
      if (lifted.rows.length > 0) {
        penaltyLifted = true;
        await logStatusEvent(client, {
          tenantId: violation.tenant_id,
          eventType: 'violation_lifted',
          toStatus: 'active',
          fromTier: lifted.rows[0].subscription_tier,
          toTier: lifted.rows[0].subscription_tier,
          reason: `Violation ${violation.rule_code} resolved and penalty lifted.`,
          actor: 'admin',
        });
      }
    }

    // Tell the owner once, when it goes from open to resolved.
    if (wasStatus === 'open') {
      await client.query(
        `INSERT INTO owner_notifications (tenant_id, kind, violation_id, data)
         VALUES ($1, 'violation_resolved', $2, $3::jsonb)`,
        [violation.tenant_id, violation.id, JSON.stringify({ penaltyLifted })]
      );
    }

    await client.query('COMMIT');
    return violation;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

let enforcementTimer = null;

function startEnforcementSchedule(intervalMs = 60 * 60 * 1000) {
  // Each run is recorded for the admin System health page.
  const { runJob } = require('./system-monitor.service');
  const run = () =>
    runJob('subscription_enforcement', runEnforcement)
      .then((r) => {
        const changed = r.suspended.length + r.downgraded.length + r.reactivated.length + r.freeEnded.length;
        if (changed > 0) console.log('Subscription rules applied:', JSON.stringify(r));
      })
      .catch((err) => console.error('Subscription enforcement failed:', err.message));

  run();
  enforcementTimer = setInterval(run, intervalMs);
  enforcementTimer.unref();
}

module.exports = {
  DAYS_OVERDUE_SQL,
  dateKey,
  describeBilling,
  logStatusEvent,
  runEnforcement,
  paymentStart,
  recordPayment,
  recordViolation,
  resolveViolation,
  startEnforcementSchedule,
};
