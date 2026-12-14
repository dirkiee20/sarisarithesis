/**
 * Plans and rules that admins edit in the web dashboard.
 *
 * The shipped values live in config/plans.js and config/policies.js. What an
 * admin saves is kept in platform_settings (keys 'plans' and 'rules') and laid
 * over those defaults in memory, so the rest of the API keeps calling
 * getPlan(), hasFeature() and BILLING_POLICY as before. Every save adds a row
 * to platform_settings_history with who changed what.
 */
const pool = require('../config/database');
const {
  ACTION_CATALOG,
  DEFAULT_PLANS,
  PHOTO_RESTOCK_ENABLED,
  PHOTO_RESTOCK_KEYS,
  PLANS,
  TIERS,
  applyPlanValues,
} = require('../config/plans');
const {
  BILLING_POLICY,
  DEFAULT_RULES,
  PENALTY_ACTIONS,
  VIOLATION_POLICY,
  VIOLATION_RULES,
  VIOLATION_SEVERITIES,
  applyRuleValues,
} = require('../config/policies');

const { getTaxSettings, subscriptionVat } = require('./tax.service');

const MAX_PRICE = 1000000;
const MAX_LIMIT = 1000000;
const REFRESH_MS = 60 * 1000;

function httpError(status, message) {
  const error = new Error(message);
  error.statusCode = status;
  return error;
}

const clone = (value) => JSON.parse(JSON.stringify(value));

// Stored values, as last read from or written to the database.
let storedPlans = {};
let storedRules = {};
// A plan edit waiting for its start date:
// { effectiveOn: 'YYYY-MM-DD', plans, changes, note, createdBy, createdByName, createdAt }
let scheduledChange = null;
// A rule edit waiting for its start date, shaped the same way with `rules`.
let scheduledRules = null;

// Owners get a reminder this many days before a scheduled change starts,
// unless it was announced inside that window.
const REMINDER_DAYS = 3;

const TIME_ZONE = process.env.STORE_TIMEZONE || 'Asia/Manila';

/** Today's date in the Philippines, as YYYY-MM-DD. */
function todayKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

function addDays(key, days) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** "Jan 15, 2027" */
function prettyDay(key) {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

/** Splits a stored settings row into its current values and any scheduled change. */
function unwrapSetting(key, value) {
  const v = value || {};
  if (key === 'plans') return { current: v.plans || {}, scheduled: v.scheduled || null };
  // Rules saved before start dates existed were stored bare.
  if ('rules' in v || 'scheduled' in v) return { current: v.rules || {}, scheduled: v.scheduled || null };
  return { current: v, scheduled: null };
}
const wrapSetting = (key, current, scheduled) => ({ [key]: current, scheduled: scheduled || null });

/**
 * For one setting (plans or rules): when a scheduled change's start date has
 * come, makes it current and logs it; a few days before, sends owners a
 * reminder once. Runs in a transaction with a row lock so two server
 * processes can't do either twice.
 */
async function processScheduled(db, key) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const row = await client.query('SELECT value FROM platform_settings WHERE key = $1 FOR UPDATE', [key]);
    const { current, scheduled } = unwrapSetting(key, row.rows[0]?.value);
    const today = todayKey();
    if (!scheduled?.effectiveOn) {
      await client.query('ROLLBACK');
      return null;
    }
    if (scheduled.effectiveOn <= today) {
      await client.query(
        'UPDATE platform_settings SET value = $1, updated_at = NOW() WHERE key = $2',
        [wrapSetting(key, scheduled[key], null), key]
      );
      await client.query(
        `INSERT INTO platform_settings_history
           (key, event, effective_on, before_value, after_value, changes, note, changed_by, changed_by_name)
         VALUES ($1, 'took_effect', $2, $3, $4, $5, $6, $7, $8)`,
        [key, scheduled.effectiveOn, current || null, scheduled[key], JSON.stringify(scheduled.changes || []),
          scheduled.note || null, scheduled.createdBy || null, scheduled.createdByName || null]
      );
      await client.query('COMMIT');
      return 'took_effect';
    }
    const remindFrom = addDays(scheduled.effectiveOn, -REMINDER_DAYS);
    const announcedEarlier = scheduled.announcedOn && scheduled.announcedOn < remindFrom;
    if (!scheduled.reminderSentOn && announcedEarlier && today >= remindFrom && scheduled.ownerChanges) {
      await sendChangeNotices(client, key, 'reminder', scheduled.ownerChanges, scheduled.effectiveOn);
      await client.query(
        'UPDATE platform_settings SET value = $1, updated_at = NOW() WHERE key = $2',
        [wrapSetting(key, current, { ...scheduled, reminderSentOn: today }), key]
      );
      await client.query('COMMIT');
      return 'reminded';
    }
    await client.query('ROLLBACK');
    return null;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Starts scheduled plan and rule changes that are due, and sends due reminders. */
async function applyDueChange(db = pool) {
  const results = [];
  for (const key of ['plans', 'rules']) results.push(await processScheduled(db, key));
  return results.includes('took_effect');
}

/** Reads the saved plans and rules and applies them. Safe to call often. */
async function loadEditableSettings(db = pool) {
  await applyDueChange(db);
  const result = await db.query(
    "SELECT key, value FROM platform_settings WHERE key IN ('plans', 'rules')"
  );
  const byKey = Object.fromEntries(result.rows.map((row) => [row.key, row.value || {}]));
  storedPlans = byKey.plans?.plans || {};
  scheduledChange = byKey.plans?.scheduled || null;
  const rules = unwrapSetting('rules', byKey.rules);
  storedRules = rules.current;
  scheduledRules = rules.scheduled;
  applyPlanValues(storedPlans);
  applyRuleValues(storedRules);
}

let refreshTimer = null;
/**
 * Reloads every minute, so a second server process picks up an edit made
 * through another one.
 */
function startSettingsRefresh() {
  if (refreshTimer) return;
  refreshTimer = setInterval(() => {
    loadEditableSettings().catch((err) => console.error('Reloading plans and rules failed:', err.message));
  }, REFRESH_MS);
  refreshTimer.unref();
}

// ── Labels for the change list ──────────────────────────────────────────────

const ACTIONS = ACTION_CATALOG.flatMap((group) => group.actions);
const actionLabel = (key) => ACTIONS.find((action) => action.key === key)?.label || key;
const peso = (value) => `₱${Number(value).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const limitText = (value, key) => {
  if (value === null) return 'unlimited';
  const unit = ACTIONS.find((action) => action.key === key)?.unit || '';
  return `${Number(value).toLocaleString('en-PH')}${unit ? ` ${unit}` : ''}`;
};

// ── Plans ───────────────────────────────────────────────────────────────────

/** The plans as the edit screen needs them. */
function getPlanSettings() {
  const visible = (key) => PHOTO_RESTOCK_ENABLED || !PHOTO_RESTOCK_KEYS.has(key);
  return {
    plans: TIERS.map((tier) => ({
      tier,
      name: PLANS[tier].name,
      monthlyPrice: PLANS[tier].monthlyPrice,
      description: PLANS[tier].description,
      limits: { ...PLANS[tier].limits },
      features: { ...PLANS[tier].features },
    })),
    defaults: Object.fromEntries(
      TIERS.map((tier) => [
        tier,
        {
          monthlyPrice: DEFAULT_PLANS[tier].monthlyPrice,
          description: DEFAULT_PLANS[tier].description,
          limits: DEFAULT_PLANS[tier].limits,
          features: DEFAULT_PLANS[tier].features,
        },
      ])
    ),
    categories: ACTION_CATALOG.map((group) => ({
      category: group.category,
      actions: group.actions.filter((action) => visible(action.key)),
    })),
    photoRestockEnabled: PHOTO_RESTOCK_ENABLED,
    today: todayKey(),
    scheduled: scheduledChange
      ? {
        effectiveOn: scheduledChange.effectiveOn,
        changes: scheduledChange.changes || [],
        note: scheduledChange.note || null,
        createdByName: scheduledChange.createdByName || null,
        createdAt: scheduledChange.createdAt || null,
        plans: TIERS.map((tier) => ({
          tier,
          name: PLANS[tier].name,
          ...clone(scheduledChange.plans[tier]),
        })),
      }
      : null,
  };
}

/** The scheduled change for one plan, for the store's own billing screen. */
function upcomingPlanChange(tier) {
  if (!scheduledChange) return null;
  const changes = describePlanChanges(currentStoredPlans(), scheduledChange.plans, { tiers: [tier], ownerWording: true });
  if (!changes.length) return null;
  return {
    effectiveOn: scheduledChange.effectiveOn,
    monthlyPrice: scheduledChange.plans[tier].monthlyPrice,
    changes,
  };
}

function cleanLimit(value, key, planName) {
  if (value === null || value === '' || value === undefined) return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > MAX_LIMIT) {
    throw httpError(400, `${planName}: "${actionLabel(key)}" must be a whole number from 0, or unlimited.`);
  }
  if ((key === 'maxUsers' || key === 'maxBranches') && number < 1) {
    throw httpError(400, `${planName}: "${actionLabel(key)}" must be at least 1.`);
  }
  return number;
}

/** Checks an edit and returns the full stored value for every plan. */
function cleanPlans(input) {
  const list = Array.isArray(input?.plans) ? input.plans : [];
  const byTier = Object.fromEntries(list.map((plan) => [plan?.tier, plan]));
  const cleaned = {};
  for (const tier of TIERS) {
    const current = PLANS[tier];
    const edit = byTier[tier] || {};
    const plan = {
      monthlyPrice: current.monthlyPrice,
      description: current.description,
      limits: { ...current.limits },
      features: { ...current.features },
    };
    if (edit.monthlyPrice !== undefined && tier !== 'free') {
      const price = Number(edit.monthlyPrice);
      if (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE) {
        throw httpError(400, `${current.name}: the monthly price must be more than ₱0.`);
      }
      plan.monthlyPrice = Math.round(price * 100) / 100;
    }
    if (edit.description !== undefined) {
      const text = String(edit.description || '').trim();
      if (!text) throw httpError(400, `${current.name}: the description can't be empty.`);
      if (text.length > 200) throw httpError(400, `${current.name}: keep the description under 200 characters.`);
      plan.description = text;
    }
    for (const key of Object.keys(current.limits)) {
      if (edit.limits && edit.limits[key] !== undefined) {
        plan.limits[key] = cleanLimit(edit.limits[key], key, current.name);
      }
    }
    for (const key of Object.keys(current.features)) {
      if (edit.features && edit.features[key] !== undefined) {
        if (typeof edit.features[key] !== 'boolean') {
          throw httpError(400, `${current.name}: "${actionLabel(key)}" must be on or off.`);
        }
        plan.features[key] = edit.features[key];
      }
    }
    // With photo restock switched off for the whole server, keep what was
    // stored for it rather than the forced "off".
    if (!PHOTO_RESTOCK_ENABLED) {
      const kept = storedPlans[tier] || DEFAULT_PLANS[tier];
      plan.features.photo_restock = kept.features?.photo_restock ?? DEFAULT_PLANS[tier].features.photo_restock;
      plan.limits.photoScansPerMonth = kept.limits?.photoScansPerMonth !== undefined
        ? kept.limits.photoScansPerMonth
        : DEFAULT_PLANS[tier].limits.photoScansPerMonth;
    }
    cleaned[tier] = plan;
  }
  return cleaned;
}

/**
 * Plain-language lines for what changed between two sets of plans. With
 * ownerWording the lines are for one store's owner: no plan name in front and
 * no description changes.
 */
function describePlanChanges(before, after, { tiers = TIERS, ownerWording = false } = {}) {
  const lines = [];
  const hidden = (key) => !PHOTO_RESTOCK_ENABLED && PHOTO_RESTOCK_KEYS.has(key);
  for (const tier of tiers) {
    const name = PLANS[tier].name;
    const lead = ownerWording ? '' : `${name}, `;
    const a = before[tier];
    const b = after[tier];
    if (a.monthlyPrice !== b.monthlyPrice) {
      lines.push(`${ownerWording ? 'Price' : `${name} price`}: ${peso(a.monthlyPrice)} → ${peso(b.monthlyPrice)} a month`);
    }
    if (a.description !== b.description && !ownerWording) lines.push(`${name} description changed`);
    for (const key of Object.keys(b.limits)) {
      if (a.limits[key] !== b.limits[key] && !hidden(key)) {
        lines.push(`${lead}${actionLabel(key)}: ${limitText(a.limits[key], key)} → ${limitText(b.limits[key], key)}`);
      }
    }
    for (const key of Object.keys(b.features)) {
      if (Boolean(a.features[key]) !== Boolean(b.features[key]) && !hidden(key)) {
        lines.push(`${lead}${actionLabel(key)}: ${b.features[key] ? 'turned on' : 'turned off'}`);
      }
    }
  }
  return lines;
}

function currentStoredPlans() {
  return Object.fromEntries(
    TIERS.map((tier) => {
      const base = storedPlans[tier] || {};
      const fallback = DEFAULT_PLANS[tier];
      return [
        tier,
        {
          monthlyPrice: base.monthlyPrice ?? fallback.monthlyPrice,
          description: base.description ?? fallback.description,
          limits: { ...fallback.limits, ...(base.limits || {}) },
          features: { ...fallback.features, ...(base.features || {}) },
        },
      ];
    })
  );
}

const adminName = (admin) => admin?.full_name || admin?.email || null;

async function storeCounts(db) {
  const result = await db.query(
    `SELECT subscription_tier AS tier, COUNT(*)::int AS stores
     FROM tenants WHERE subscription_status <> 'cancelled'
     GROUP BY subscription_tier`
  );
  return Object.fromEntries(TIERS.map((tier) => [tier, result.rows.find((r) => r.tier === tier)?.stores || 0]));
}

async function saveSetting(db, key, value, before, after, changes, admin, note, { event = 'saved', effectiveOn = null, notify } = {}) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, value]
    );
    const history = await client.query(
      `INSERT INTO platform_settings_history
         (key, event, effective_on, before_value, after_value, changes, note, changed_by, changed_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, key, event, to_char(effective_on, 'YYYY-MM-DD') AS effective_on, changes, note, changed_by_name, created_at`,
      [key, event, effectiveOn, before, after, JSON.stringify(changes), note || null,
        admin?.id || null, adminName(admin)]
    );
    if (notify) await notify(client);
    await client.query('COMMIT');
    return history.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function cleanEffectiveOn(value) {
  const key = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || Number.isNaN(Date.parse(`${key}T00:00:00Z`))) {
    throw httpError(400, 'Pick the date the change starts.');
  }
  const today = todayKey();
  if (key < today) throw httpError(400, 'The start date has passed. Pick today or a later date.');
  if (key > addDays(today, 366)) throw httpError(400, 'Pick a start date within the next year.');
  return key;
}

/**
 * Notices for the owners of every store on a changed plan. `perTier` maps a
 * tier to its owner-worded change lines; tiers with none get no notice.
 */
async function noticeOwners(db, kind, perTier, effectiveOn, extraFor = () => ({})) {
  const vatMode = subscriptionVat(await getTaxSettings(db)).mode;
  for (const [tier, changes] of Object.entries(perTier)) {
    if (!changes?.length) continue;
    await db.query(
      `INSERT INTO owner_notifications (tenant_id, kind, data)
       SELECT id, $1, $2 FROM tenants
       WHERE subscription_tier = $3 AND subscription_status <> 'cancelled'`,
      [kind, {
        tier, planName: PLANS[tier].name, effectiveOn, changes, vatMode, announcedOn: todayKey(), ...extraFor(tier),
      }, tier]
    );
  }
}

/** Rules apply to every store, so a rule notice goes to every open store. */
async function noticeAllOwners(db, kind, changes, effectiveOn, extra = {}) {
  if (!changes?.length) return;
  await db.query(
    `INSERT INTO owner_notifications (tenant_id, kind, data)
     SELECT id, $1, $2 FROM tenants WHERE subscription_status <> 'cancelled'`,
    [kind, { effectiveOn, changes, announcedOn: todayKey(), ...extra }]
  );
}

/** stage: '' (announced), 'reminder' or 'cancelled'. */
function sendChangeNotices(db, key, stage, ownerChanges, effectiveOn, extra) {
  const kind = `${key === 'plans' ? 'plan' : 'rule'}_change${stage ? `_${stage}` : ''}`;
  if (key === 'plans') return noticeOwners(db, kind, ownerChanges, effectiveOn, extra);
  return noticeAllOwners(db, kind, ownerChanges, effectiveOn, extra);
}

const ownerLines = (before, after) =>
  Object.fromEntries(TIERS.map((tier) => [tier, describePlanChanges(before, after, { tiers: [tier], ownerWording: true })]));

/**
 * Saves edited plans to start on `effectiveOn`. A start date of today applies
 * at once; a later date waits as the scheduled change (replacing any earlier
 * one) and applies on that day. Either way the owners of affected stores get
 * a notice. Months a store already paid for keep the price it paid; the new
 * price applies from its first payment on or after the start date.
 */
async function savePlanSettings(input, admin, db = pool) {
  const before = currentStoredPlans();
  const after = cleanPlans(input);
  const changes = describePlanChanges(before, after);
  if (!changes.length) {
    return {
      ...getPlanSettings(),
      changes: [],
      entry: null,
      message: scheduledChange
        ? 'These are the current plans. To drop the planned change, cancel it instead.'
        : 'Nothing changed',
    };
  }
  const effectiveOn = cleanEffectiveOn(input?.effectiveOn);
  const startsNow = effectiveOn <= todayKey();
  const perTier = ownerLines(before, after);
  const affected = await storeCounts(db);
  const storesNotified = TIERS.reduce((sum, tier) => sum + (perTier[tier].length ? affected[tier] : 0), 0);

  // A dry run lists what would change, for the confirm step, and saves nothing.
  if (input?.dryRun) {
    return { changes, dryRun: true, effectiveOn, startsNow, storesNotified, replacesScheduled: Boolean(scheduledChange) };
  }

  const note = typeof input?.note === 'string' ? input.note.trim().slice(0, 300) : '';
  const replaced = scheduledChange;
  // Owners told about a change that this one replaces hear it is off, for
  // plans this edit no longer changes.
  const dropped = replaced
    ? Object.fromEntries(TIERS.map((tier) => [
      tier,
      ownerLines(before, replaced.plans)[tier].length && !perTier[tier].length ? ['cancelled'] : [],
    ]))
    : {};

  let value;
  let nextScheduled = null;
  if (startsNow) {
    value = { plans: after, scheduled: null };
  } else {
    nextScheduled = {
      effectiveOn,
      plans: after,
      changes,
      ownerChanges: perTier,
      note: note || null,
      createdBy: admin?.id || null,
      createdByName: adminName(admin),
      createdAt: new Date().toISOString(),
      announcedOn: todayKey(),
    };
    value = { plans: before, scheduled: nextScheduled };
  }

  const entry = await saveSetting(db, 'plans', value, before, after, changes, admin, note, {
    event: startsNow ? 'saved' : 'scheduled',
    effectiveOn,
    notify: async (client) => {
      // Owners who were told about the replaced change read that this one replaces it.
      const replacedLines = replaced ? (replaced.ownerChanges || ownerLines(before, replaced.plans)) : {};
      await noticeOwners(client, 'plan_change', perTier, effectiveOn, (tier) => (
        replacedLines[tier]?.length ? { replacesOn: replaced.effectiveOn } : {}
      ));
      if (replaced) await noticeOwners(client, 'plan_change_cancelled', dropped, replaced.effectiveOn);
    },
  });
  storedPlans = value.plans;
  scheduledChange = nextScheduled;
  applyPlanValues(storedPlans);
  return {
    ...getPlanSettings(),
    changes,
    entry,
    effectiveOn,
    startsNow,
    storesNotified,
    message: startsNow ? 'Plans saved. Stores have the new terms now.' : `Plan change scheduled for ${prettyDay(effectiveOn)}`,
  };
}

/** Drops the scheduled plan change and tells the owners who were told about it. */
async function cancelScheduledPlanChange(admin, db = pool) {
  if (!scheduledChange) throw httpError(404, 'There is no planned change to cancel.');
  const before = currentStoredPlans();
  const cancelled = scheduledChange;
  const perTier = Object.fromEntries(
    Object.entries(ownerLines(before, cancelled.plans)).map(([tier, lines]) => [tier, lines.length ? ['cancelled'] : []])
  );
  const entry = await saveSetting(
    db, 'plans', { plans: before, scheduled: null }, cancelled.plans, before,
    [`Cancelled the change planned for ${prettyDay(cancelled.effectiveOn)}`], admin, '',
    {
      event: 'cancelled',
      effectiveOn: cancelled.effectiveOn,
      notify: (client) => noticeOwners(client, 'plan_change_cancelled', perTier, cancelled.effectiveOn),
    }
  );
  scheduledChange = null;
  return { ...getPlanSettings(), entry, message: 'Planned change cancelled' };
}

// ── Rules ───────────────────────────────────────────────────────────────────

function getRuleSettings() {
  return {
    billing: clone(BILLING_POLICY),
    penalties: clone(PENALTY_ACTIONS),
    violations: clone(VIOLATION_RULES),
    windowMonths: VIOLATION_POLICY.windowMonths,
    severities: VIOLATION_SEVERITIES,
    defaults: clone(DEFAULT_RULES),
    today: todayKey(),
    scheduled: scheduledRules
      ? {
        effectiveOn: scheduledRules.effectiveOn,
        changes: scheduledRules.changes || [],
        note: scheduledRules.note || null,
        createdByName: scheduledRules.createdByName || null,
        createdAt: scheduledRules.createdAt || null,
        rules: clone(scheduledRules.rules),
      }
      : null,
  };
}

/** The scheduled rule change as store owners read it. */
function upcomingRuleChange() {
  if (!scheduledRules?.ownerChanges?.length) return null;
  return { effectiveOn: scheduledRules.effectiveOn, changes: scheduledRules.ownerChanges };
}

function wholeNumber(value, label, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw httpError(400, `${label} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

function text(value, label, max) {
  const cleaned = String(value ?? '').trim();
  if (!cleaned) throw httpError(400, `${label} can't be empty.`);
  if (cleaned.length > max) throw httpError(400, `${label} must be under ${max} characters.`);
  return cleaned;
}

/** Checks an edit of the rules and returns the full stored value. */
function cleanRules(input = {}) {
  const current = getRuleSettings();
  const billingIn = input.billing || {};
  const graceDays = billingIn.graceDays !== undefined
    ? wholeNumber(billingIn.graceDays, 'Grace period days', 0, 60)
    : current.billing.graceDays;
  const downgradeAfterDays = billingIn.downgradeAfterDays !== undefined
    ? wholeNumber(billingIn.downgradeAfterDays, 'Days before a move to Free', 2, 365)
    : current.billing.downgradeAfterDays;
  if (downgradeAfterDays <= graceDays + 1) {
    throw httpError(
      400,
      `The move to Free has to come after the suspension, which starts on day ${graceDays + 1}. Use day ${graceDays + 2} or later.`
    );
  }
  const stepsIn = Object.fromEntries((billingIn.steps || []).map((step) => [step?.code, step]));
  const steps = current.billing.steps.map((step) => {
    const edit = stepsIn[step.code] || {};
    return {
      code: step.code,
      title: edit.title !== undefined ? text(edit.title, `${step.code} title`, 80) : step.title,
      rule: edit.rule !== undefined ? text(edit.rule, `${step.code} rule`, 600) : step.rule,
      action: edit.action !== undefined ? text(edit.action, `${step.code} result`, 200) : step.action,
    };
  });

  const penaltiesIn = input.penalties || {};
  const penalties = {};
  for (const [key, action] of Object.entries(current.penalties)) {
    const edit = penaltiesIn[key] || {};
    const next = {
      label: edit.label !== undefined ? text(edit.label, `Penalty "${action.label}"`, 60) : action.label,
    };
    if (action.suspendDays > 0) {
      next.suspendDays = edit.suspendDays !== undefined
        ? wholeNumber(edit.suspendDays, `Days for "${next.label}"`, 1, 365)
        : action.suspendDays;
    }
    penalties[key] = next;
  }

  const violationsIn = Array.isArray(input.violations) ? input.violations : current.violations;
  const live = new Set(current.violations.map((rule) => rule.code));
  // Rules added by a change that hasn't started yet keep their codes when
  // that change is edited again.
  const planned = scheduledRules?.rules?.violations || [];
  const known = new Set([...live, ...planned.map((rule) => rule.code)]);
  let nextNumber = Math.max(0, ...[...known].map((code) => Number(code.replace(/\D/g, '')) || 0)) + 1;
  const seen = new Set();
  const violations = [];
  for (const rule of violationsIn) {
    let code = rule?.code;
    if (!code || !known.has(code)) code = `V${nextNumber++}`;
    if (seen.has(code)) throw httpError(400, `Rule ${code} is listed twice.`);
    seen.add(code);
    const title = text(rule.title, `${code} title`, 80);
    const description = text(rule.description, `${code} description`, 600);
    if (!VIOLATION_SEVERITIES.includes(rule.severity)) {
      throw httpError(400, `${code}: severity must be minor, major or critical.`);
    }
    const ladder = Array.isArray(rule.penalties) ? rule.penalties : [];
    if (!ladder.length || ladder.length > 6) throw httpError(400, `${code}: give 1 to 6 penalty steps.`);
    for (const key of ladder) {
      if (!penalties[key]) throw httpError(400, `${code}: unknown penalty "${key}".`);
    }
    violations.push({ code, title, description, severity: rule.severity, penalties: [...ladder], active: rule.active !== false });
  }
  for (const code of live) {
    if (!seen.has(code)) {
      throw httpError(400, `Rule ${code} can't be removed because stores may have it on record. Retire it instead.`);
    }
  }

  const windowMonths = input.windowMonths !== undefined
    ? wholeNumber(input.windowMonths, 'Months a violation counts toward repeats', 1, 60)
    : current.windowMonths;

  return { billing: { graceDays, downgradeAfterDays, steps }, penalties, violations, windowMonths };
}

function currentStoredRules() {
  const live = getRuleSettings();
  return {
    billing: {
      graceDays: live.billing.graceDays,
      downgradeAfterDays: live.billing.downgradeAfterDays,
      steps: live.billing.steps.map(({ code, title, rule, action }) => ({ code, title, rule, action })),
    },
    penalties: Object.fromEntries(
      Object.entries(live.penalties).map(([key, action]) => [
        key,
        action.suspendDays > 0 ? { label: action.label, suspendDays: action.suspendDays } : { label: action.label },
      ])
    ),
    violations: live.violations.map(({ code, title, description, severity, penalties, active }) => ({
      code, title, description, severity, penalties, active: active !== false,
    })),
    windowMonths: live.windowMonths,
  };
}

/**
 * Plain-language lines for what changed between two sets of rules. With
 * ownerWording the lines are written for store owners.
 */
function describeRuleChanges(before, after, { ownerWording = false } = {}) {
  const lines = [];
  const add = (adminLine, ownerLine) => lines.push(ownerWording ? ownerLine : adminLine);
  const g0 = before.billing.graceDays;
  const g1 = after.billing.graceDays;
  if (g0 !== g1) {
    add(
      `Grace period: ${g0} → ${g1} days (suspension from day ${g1 + 1})`,
      `Late payments: ${g1} days of grace after the due date (was ${g0}). A store that hasn't paid is suspended from day ${g1 + 1}.`
    );
  }
  const d0 = before.billing.downgradeAfterDays;
  const d1 = after.billing.downgradeAfterDays;
  if (d0 !== d1) {
    add(
      `Move to Free: day ${d0} → day ${d1} after the due date`,
      `Late payments: a store that still hasn't paid moves to the Free plan on day ${d1} after the due date (was day ${d0}).`
    );
  }
  for (const step of after.billing.steps) {
    const old = before.billing.steps.find((s) => s.code === step.code);
    for (const [field, label] of [['title', 'title'], ['rule', 'wording'], ['action', 'result']]) {
      if (old && old[field] !== step[field]) {
        add(`${step.code} ${label} changed`, `Late-payment step "${step.title}": ${label} updated.`);
      }
    }
  }
  for (const [key, action] of Object.entries(after.penalties)) {
    const old = before.penalties[key];
    if (old.label !== action.label) {
      add(`Penalty "${old.label}" renamed "${action.label}"`, `The penalty "${old.label}" is now called "${action.label}".`);
    }
    if (old.suspendDays !== action.suspendDays) {
      add(
        `Penalty "${action.label}": ${old.suspendDays} → ${action.suspendDays} days`,
        `Penalty "${action.label}": ${action.suspendDays} days (was ${old.suspendDays}).`
      );
    }
  }
  const names = (list) => list.map((key) => after.penalties[key]?.label || key).join(', ');
  for (const rule of after.violations) {
    const old = before.violations.find((r) => r.code === rule.code);
    const named = `Rule ${rule.code} (${rule.title})`;
    if (!old) {
      add(`Added rule ${rule.code}: ${rule.title}`, `New rule ${rule.code}: ${rule.title}. ${rule.description}`);
      continue;
    }
    if (old.title !== rule.title) add(`${rule.code} renamed "${rule.title}"`, `Rule ${rule.code} is now called "${rule.title}".`);
    if (old.description !== rule.description) add(`${rule.code} description changed`, `${named}: ${rule.description}`);
    if (old.severity !== rule.severity) {
      add(`${rule.code} severity: ${old.severity} → ${rule.severity}`, `${named} is now ${rule.severity} (was ${old.severity}).`);
    }
    if (old.penalties.join() !== rule.penalties.join()) {
      add(
        `${rule.code} penalties: ${names(old.penalties)} → ${names(rule.penalties)}`,
        `${named}: penalties are now ${names(rule.penalties)} (were ${names(old.penalties)}).`
      );
    }
    if (old.active !== rule.active) {
      add(`${rule.code} ${rule.active ? 'brought back' : 'retired'}`, `${named} ${rule.active ? 'applies again' : 'no longer applies'}.`);
    }
  }
  if (before.windowMonths !== after.windowMonths) {
    add(
      `Repeat window: ${before.windowMonths} → ${after.windowMonths} months`,
      `Repeat violations now count over ${after.windowMonths} months (was ${before.windowMonths}).`
    );
  }
  return lines;
}

async function openStoreCount(db) {
  const counts = await storeCounts(db);
  return TIERS.reduce((sum, tier) => sum + counts[tier], 0);
}

/**
 * Saves edited rules to start on `effectiveOn`, the same way as plans: today
 * applies at once, a later date waits as the scheduled change. Every open
 * store's owner gets a notice. Violations already recorded keep the penalty
 * they were given.
 */
async function saveRuleSettings(input, admin, db = pool) {
  const before = currentStoredRules();
  const after = cleanRules(input || {});
  const changes = describeRuleChanges(before, after);
  if (!changes.length) {
    return {
      ...getRuleSettings(),
      changes: [],
      entry: null,
      message: scheduledRules
        ? 'These are the current rules. To drop the planned change, cancel it instead.'
        : 'Nothing changed',
    };
  }
  const effectiveOn = cleanEffectiveOn(input?.effectiveOn);
  const startsNow = effectiveOn <= todayKey();
  const ownerChanges = describeRuleChanges(before, after, { ownerWording: true });
  const storesNotified = await openStoreCount(db);

  if (input?.dryRun) {
    return { changes, dryRun: true, effectiveOn, startsNow, storesNotified, replacesScheduled: Boolean(scheduledRules) };
  }

  const note = typeof input?.note === 'string' ? input.note.trim().slice(0, 300) : '';
  const replaced = scheduledRules;
  const nextScheduled = startsNow
    ? null
    : {
      effectiveOn,
      rules: after,
      changes,
      ownerChanges,
      note: note || null,
      createdBy: admin?.id || null,
      createdByName: adminName(admin),
      createdAt: new Date().toISOString(),
      announcedOn: todayKey(),
    };
  const value = wrapSetting('rules', startsNow ? after : before, nextScheduled);
  const entry = await saveSetting(db, 'rules', value, before, after, changes, admin, note, {
    event: startsNow ? 'saved' : 'scheduled',
    effectiveOn,
    notify: (client) => noticeAllOwners(
      client, 'rule_change', ownerChanges, effectiveOn,
      replaced ? { replacesOn: replaced.effectiveOn } : {}
    ),
  });
  if (startsNow) {
    storedRules = after;
    applyRuleValues(storedRules);
  }
  scheduledRules = nextScheduled;
  return {
    ...getRuleSettings(),
    changes,
    entry,
    effectiveOn,
    startsNow,
    storesNotified,
    message: startsNow ? 'Rules saved. They apply now.' : `Rule change scheduled for ${prettyDay(effectiveOn)}`,
  };
}

/** Drops the scheduled rule change and tells every store's owner. */
async function cancelScheduledRuleChange(admin, db = pool) {
  if (!scheduledRules) throw httpError(404, 'There is no planned rule change to cancel.');
  const before = currentStoredRules();
  const cancelled = scheduledRules;
  const entry = await saveSetting(
    db, 'rules', wrapSetting('rules', before, null), cancelled.rules, before,
    [`Cancelled the change planned for ${prettyDay(cancelled.effectiveOn)}`], admin, '',
    {
      event: 'cancelled',
      effectiveOn: cancelled.effectiveOn,
      notify: (client) => noticeAllOwners(client, 'rule_change_cancelled', ['cancelled'], cancelled.effectiveOn),
    }
  );
  scheduledRules = null;
  return { ...getRuleSettings(), entry, message: 'Planned rule change cancelled' };
}

// ── History ─────────────────────────────────────────────────────────────────

async function listSettingsHistory({ key, limit = 50 } = {}, db = pool) {
  const keys = key && ['plans', 'rules'].includes(key) ? [key] : ['plans', 'rules'];
  const result = await db.query(
    `SELECT id, key, event, to_char(effective_on, 'YYYY-MM-DD') AS effective_on, changes, note, changed_by, changed_by_name, created_at
     FROM platform_settings_history
     WHERE key = ANY($1)
     ORDER BY created_at DESC
     LIMIT $2`,
    [keys, Math.min(Math.max(Number(limit) || 50, 1), 200)]
  );
  return result.rows;
}

module.exports = {
  loadEditableSettings,
  startSettingsRefresh,
  getPlanSettings,
  savePlanSettings,
  cancelScheduledPlanChange,
  upcomingPlanChange,
  applyDueChange,
  todayKey,
  prettyDay,
  getRuleSettings,
  saveRuleSettings,
  cancelScheduledRuleChange,
  upcomingRuleChange,
  REMINDER_DAYS,
  listSettingsHistory,
  storeCounts,
  describePlanChanges,
  describeRuleChanges,
};
