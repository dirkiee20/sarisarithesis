'use client';

// The plans and billing rules as saved in the admin web, for screens that
// show prices or limits. Loaded once and shared; call refreshPlanTerms()
// after an edit so every screen shows the new values.
import { useEffect, useState } from 'react';
import api from '@/lib/api';

let cached = null;
let pending = null;
const listeners = new Set();

async function load() {
  const [plans, rules] = await Promise.all([api.getPlanSettings(), api.getRuleSettings()]);
  cached = {
    plans: Object.fromEntries(plans.plans.map((plan) => [plan.tier, plan])),
    billing: rules.billing,
  };
  listeners.forEach((listener) => listener(cached));
  return cached;
}

export function refreshPlanTerms() {
  pending = load().finally(() => {
    pending = null;
  });
  return pending;
}

/** { plans: { free, pro, enterprise }, billing } or null while loading. */
export function usePlanTerms() {
  const [terms, setTerms] = useState(cached);
  useEffect(() => {
    listeners.add(setTerms);
    if (!cached && !pending) refreshPlanTerms().catch(() => {});
    return () => listeners.delete(setTerms);
  }, []);
  return terms;
}

const count = (n) => Number(n).toLocaleString('en-PH');

/** "up to 5 users, 3 branches, unlimited products, 1 year of reports, AI insights" */
export function planSummary(plan) {
  if (!plan) return '';
  const { limits = {}, features = {} } = plan;
  const parts = [];
  if (limits.maxUsers === null) parts.push('unlimited users');
  else if (limits.maxUsers === 1 || !features.staff_accounts) parts.push('owner only (no staff)');
  else parts.push(`up to ${count(limits.maxUsers)} users`);
  if (limits.maxBranches === null) parts.push('unlimited branches');
  else parts.push(`${count(limits.maxBranches)} branch${limits.maxBranches === 1 ? '' : 'es'}`);
  parts.push(limits.maxProducts === null ? 'unlimited products' : `${count(limits.maxProducts)} products`);
  const days = limits.reportHistoryDays;
  if (days === null) parts.push('unlimited reports');
  else if (days === 365) parts.push('1 year of reports');
  else parts.push(`${count(days)} days of reports`);
  if (features.ai_insights) parts.push('AI insights');
  if (features.priority_support) parts.push('priority support');
  return parts.join(', ');
}

/** "₱299/month", or "No charge" for a free plan, or "…" while loading. */
export function planPriceLabel(plan) {
  if (!plan) return '…';
  return plan.monthlyPrice ? `₱${count(plan.monthlyPrice)}/month` : 'No charge';
}

/** "7-day grace, paused on day 8, moved to Free on day 31." */
export function lateSteps(billing) {
  if (!billing) return '';
  const grace = billing.graceDays > 0 ? `${billing.graceDays}-day grace, ` : '';
  return `${grace}paused on day ${billing.suspendAfterDays}, moved to Free on day ${billing.downgradeAfterDays}`;
}
