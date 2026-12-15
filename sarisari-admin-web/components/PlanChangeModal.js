'use client';

import { useState } from 'react';
import api from '@/lib/api';
import Icon from '@/components/Icon';
import { formatDate } from '@/lib/format';
import { lateSteps, planPriceLabel, planSummary, usePlanTerms } from '@/lib/plans';

const PLAN_NAMES = { free: 'Free', pro: 'Pro', enterprise: 'Enterprise' };
const STATUSES = {
  active: 'Active',
  inactive: 'Inactive',
  suspended: 'Suspended',
  cancelled: 'Cancelled',
};

/** YYYY-MM-DD for a date value (DATE columns arrive as ISO strings). */
const toKey = (value) => (value ? String(value).slice(0, 10) : '');
const localKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthFromToday = () => {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return localKey(d);
};

/**
 * Change a store's plan or status, and see exactly what will happen before
 * saving. Used on the Stores list, the store page and Subscriptions.
 */
export default function PlanChangeModal({ tenant, initialTier, onClose, onSaved }) {
  const fromTier = tenant.subscription_tier;
  const fromStatus = tenant.subscription_status;
  const pausedFreeEnded = fromStatus === 'suspended' && tenant.suspension_reason === 'free_ended';
  const pausedNonPayment = fromStatus === 'suspended' && tenant.suspension_reason === 'non_payment';

  const [tier, setTier] = useState(initialTier || fromTier);
  const [status, setStatus] = useState(
    initialTier && initialTier !== 'free' && pausedFreeEnded ? 'active' : fromStatus
  );
  const [paidUntil, setPaidUntil] = useState(
    fromTier !== 'free' && tenant.next_due_date ? toKey(tenant.next_due_date) : monthFromToday()
  );
  const [freeUntil, setFreeUntil] = useState(
    fromTier === 'free' && tenant.free_ends_on ? toKey(tenant.free_ends_on) : monthFromToday()
  );
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const changeTier = (next) => {
    setTier(next);
    // A store paused because its free month ended opens again on a paid plan.
    if (next !== 'free' && pausedFreeEnded && status === 'suspended') setStatus('active');
  };

  const terms = usePlanTerms();
  const suspendAfterDays = terms?.billing?.suspendAfterDays ?? 8;
  /** Whole days a due date is past today (negative before it). */
  const daysLate = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    const now = new Date();
    return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86400000);
  };
  // A store paused for an unpaid bill opens again when the new due date is no
  // longer late enough to be suspended. The admin can still pick a status.
  const [liftedByDate, setLiftedByDate] = useState(false);
  const changePaidUntil = (next) => {
    setPaidUntil(next);
    if (!pausedNonPayment || !next) return;
    const lifts = daysLate(next) < suspendAfterDays;
    if (lifts && status === 'suspended') {
      setStatus('active');
      setLiftedByDate(true);
    } else if (!lifts && liftedByDate && status === 'active') {
      setStatus('suspended');
      setLiftedByDate(false);
    }
  };
  const changeStatus = (next) => {
    setStatus(next);
    setLiftedByDate(false);
  };
  const livePlan = (key) => terms?.plans?.[key];
  const plan = {
    name: livePlan(tier)?.name || PLAN_NAMES[tier] || tier,
    price: livePlan(tier)?.monthlyPrice ?? 0,
    limits: planSummary(livePlan(tier)) || 'its plan limits',
  };
  const tierChanged = tier !== fromTier;
  const statusChanged = status !== fromStatus;
  const freeDateChanged = tier === 'free' && freeUntil !== toKey(tenant.free_ends_on);
  const paidDateChanged = tier !== 'free' && paidUntil !== toKey(tenant.next_due_date);
  const nothingChanged = !tierChanged && !statusChanged && !freeDateChanged && !paidDateChanged;
  const today = localKey(new Date());

  const effects = [];
  if (tierChanged && tier !== 'free') {
    effects.push(`The store moves to ${plan.name} right away: ${plan.limits}.`);
    effects.push(`No payment is recorded. The next ₱${Number(plan.price).toLocaleString('en-PH')} bill is due on ${formatDate(paidUntil)}.`);
    if (terms?.billing) effects.push(`If that bill is not paid: ${lateSteps(terms.billing)}.`);
    if (fromTier !== 'free' && plan.price < (livePlan(fromTier)?.monthlyPrice ?? 0)) {
      effects.push(`Staff accounts above the ${plan.name} limit are paused (newest first). They come back if the plan goes up again.`);
    }
  } else if (tierChanged && tier === 'free') {
    effects.push(`The store moves to Free right away: ${plan.limits}.`);
    effects.push('Staff accounts are paused, not deleted. The owner keeps signing in. Staff come back when the store upgrades.');
    effects.push('No more bills. Products and sales history are kept.');
    effects.push(`Free ends on ${formatDate(freeUntil)}. After that the store is paused until it pays for Pro or Enterprise.`);
  } else if (freeDateChanged) {
    effects.push(`The free month now ends on ${formatDate(freeUntil)}. After that the store is paused until it pays.`);
  } else if (paidDateChanged) {
    effects.push(`The next bill is now due on ${formatDate(paidUntil)}.`);
  }
  if (tier === 'free' && freeUntil < today) {
    effects.push('That date has passed, so the store is paused within the hour.');
  }
  if (pausedNonPayment && tier !== 'free' && status === 'active' && paidUntil && daysLate(paidUntil) < suspendAfterDays) {
    effects.push(`The new due date is not ${suspendAfterDays} or more days late, so the suspension for non-payment lifts.`);
  }
  if (statusChanged) {
    if (status === 'suspended') effects.push('Suspended: the Owner app opens only the billing screens, and the Cashier app keeps selling offline but cannot sync.');
    if (status === 'active') effects.push('Active: everyone can sign in and sync again.');
    if (status === 'inactive') effects.push('Inactive: staff cannot sign in. The owner sees only the billing screens.');
    if (status === 'cancelled') effects.push('Cancelled: the store account is closed and nobody can sign in. Data is kept.');
  }
  effects.push('The change is saved in the store’s history with your name.');

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const body = { tier, status };
      if (tier === 'free') body.freeEndsOn = freeUntil;
      else body.nextDueDate = paidUntil;
      if (reason.trim()) body.reason = reason.trim();
      await api.updateTenantSubscription(tenant.id, body);
      onSaved?.();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={saving ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Change plan">
        <div className="modal-header">
          <div className="modal-title">Change plan or status</div>
          <button className="modal-close" onClick={onClose} aria-label="Close" disabled={saving}><Icon name="close" /></button>
        </div>

        <div style={{ marginBottom: 16 }}>
          <div className="cell-title">{tenant.business_name}</div>
          <div className="cell-sub">
            Now: {livePlan(fromTier)?.name || PLAN_NAMES[fromTier] || fromTier} · {STATUSES[fromStatus] || fromStatus}
            {pausedFreeEnded ? ' (free month ended)' : ''}
            {fromTier === 'free' && tenant.free_ends_on ? ` · free until ${formatDate(tenant.free_ends_on)}` : ''}
            {fromTier !== 'free' && tenant.next_due_date ? ` · due ${formatDate(tenant.next_due_date)}` : ''}
          </div>
        </div>

        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}

        <div className="grid-2" style={{ gap: 12 }}>
          <div className="form-group">
            <label className="form-label" htmlFor="pc-tier">Plan</label>
            <select id="pc-tier" className="form-select" value={tier} onChange={(e) => changeTier(e.target.value)}>
              <option value="free">Free · 1 month</option>
              <option value="pro">Pro · {planPriceLabel(livePlan('pro'))}</option>
              <option value="enterprise">Enterprise · {planPriceLabel(livePlan('enterprise'))}</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="pc-status">Status</label>
            <select id="pc-status" className="form-select" value={status} onChange={(e) => changeStatus(e.target.value)}>
              {Object.entries(STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
        </div>

        {tier === 'free' ? (
          <div className="form-group">
            <label className="form-label" htmlFor="pc-free">Free until</label>
            <input id="pc-free" type="date" className="form-input" value={freeUntil} onChange={(e) => setFreeUntil(e.target.value)} />
          </div>
        ) : (
          <div className="form-group">
            <label className="form-label" htmlFor="pc-paid">Next bill due</label>
            <input id="pc-paid" type="date" className="form-input" value={paidUntil} onChange={(e) => changePaidUntil(e.target.value)} />
          </div>
        )}

        <div className="form-group">
          <label className="form-label" htmlFor="pc-reason">Note for the store history (optional)</label>
          <input id="pc-reason" className="form-input" value={reason} maxLength={300}
            placeholder="e.g. Paid in cash at the office" onChange={(e) => setReason(e.target.value)} />
        </div>

        <div className={status === 'suspended' || status === 'cancelled' || (tierChanged && tier === 'free') ? 'warn-panel' : 'info-panel'}
          style={{ marginBottom: 16 }}>
          <strong style={{ display: 'block', marginBottom: 6 }}>{nothingChanged ? 'Nothing will change.' : 'What happens when you save'}</strong>
          {!nothingChanged && (
            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
              {effects.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}
          {tierChanged && tier !== 'free' && (
            <div className="muted" style={{ marginTop: 8 }}>
              If the owner already paid you, use <strong>Record payment</strong> on the store&rsquo;s Billing tab instead, so a receipt is kept.
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button className={`btn ${status === 'suspended' || status === 'cancelled' ? 'btn-danger' : 'btn-primary'}`}
            onClick={save} disabled={saving || nothingChanged}>
            {saving ? 'Saving' : 'Save change'}
          </button>
        </div>
      </div>
    </div>
  );
}
