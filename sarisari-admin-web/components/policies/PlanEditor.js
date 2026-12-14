'use client';

import { useState } from 'react';
import api from '@/lib/api';
import ConfirmChanges from '@/components/policies/EditModal';

const clone = (value) => JSON.parse(JSON.stringify(value));

function addDays(key, days) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const prettyDay = (key) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/**
 * The plan matrix as a form: price and description per plan, a number (or
 * Unlimited) for each limit and an on/off box for each feature.
 */
export default function PlanEditor({ settings, onSaved, onCancel }) {
  // With a change already planned, editing continues from it.
  const [plans, setPlans] = useState(() => clone(settings.scheduled?.plans || settings.plans));
  const [effectiveOn, setEffectiveOn] = useState(
    () => settings.scheduled?.effectiveOn || addDays(settings.today, 30)
  );
  const [confirm, setConfirm] = useState(null); // dry-run result
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const update = (tier, fn) =>
    setPlans((list) => list.map((plan) => (plan.tier === tier ? fn(clone(plan)) : plan)));

  const body = () => ({
    effectiveOn,
    plans: plans.map((plan) => ({
      tier: plan.tier,
      monthlyPrice: plan.tier === 'free' ? 0 : Number(plan.monthlyPrice),
      description: plan.description,
      limits: plan.limits,
      features: plan.features,
    })),
  });

  const review = async () => {
    setError('');
    setSaving(true);
    try {
      const result = await api.savePlanSettings({ ...body(), dryRun: true });
      if (!result.changes.length) {
        setError('Nothing has changed yet.');
      } else {
        setConfirm(result);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const result = await api.savePlanSettings({ ...body(), note });
      setConfirm(null);
      onSaved(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const counts = settings.storeCounts || {};
  const storesOn = (tier) => `${counts[tier] || 0} store${counts[tier] === 1 ? '' : 's'} on this plan`;
  // Does the edit take anything away from stores already on a plan?
  const takesAway = plans.some((plan) => {
    const now = settings.plans.find((p) => p.tier === plan.tier);
    const lowered = Object.keys(now.limits).some((key) => {
      const before = now.limits[key];
      const after = plan.limits[key];
      return after !== null && (before === null || Number(after) < before);
    });
    const switchedOff = Object.keys(now.features).some((key) => now.features[key] && !plan.features[key]);
    return lowered || switchedOff;
  });

  return (
    <>
      {error && !confirm && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="table-wrapper">
        <table className="matrix matrix-edit">
          <thead>
            <tr>
              <th>Feature</th>
              {plans.map((plan) => (
                <th key={plan.tier} style={{ textAlign: 'center', width: 190 }}>
                  <div style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{plan.name}</div>
                  <div className="cell-sub" style={{ fontWeight: 400 }}>{storesOn(plan.tier)}</div>
                  {plan.tier === 'free' ? (
                    <div style={{ fontWeight: 400, marginTop: 6 }}>No charge</div>
                  ) : (
                    <label className="price-input">
                      <span>₱</span>
                      <input
                        type="number"
                        min={1}
                        step="1"
                        aria-label={`${plan.name} monthly price`}
                        value={plan.monthlyPrice}
                        onChange={(e) => update(plan.tier, (p) => ({ ...p, monthlyPrice: e.target.value }))}
                      />
                      <span>/ month</span>
                    </label>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Description shown to owners</td>
              {plans.map((plan) => (
                <td key={plan.tier}>
                  <textarea
                    className="form-input"
                    rows={3}
                    maxLength={200}
                    aria-label={`${plan.name} description`}
                    value={plan.description}
                    onChange={(e) => update(plan.tier, (p) => ({ ...p, description: e.target.value }))}
                  />
                </td>
              ))}
            </tr>
            {settings.categories.map((group) => (
              <GroupRows key={group.category} group={group} plans={plans} update={update} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="editor-actions">
        <label className="inline-number" htmlFor="effective-on">
          Starts on
          <input
            id="effective-on"
            type="date"
            className="form-input"
            style={{ width: 160 }}
            min={settings.today}
            value={effectiveOn}
            onChange={(e) => setEffectiveOn(e.target.value)}
          />
        </label>
        <span className="muted">
          {effectiveOn === settings.today
            ? 'Today: stores get the new terms as soon as you save.'
            : 'Stores keep the current terms until then.'}{' '}
          Prices are before VAT, which is set under Settings.
        </span>
        <div style={{ flex: 1 }} />
        <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={saving} onClick={review}>
          {saving && !confirm ? 'Checking' : 'Review changes'}
        </button>
      </div>
      {confirm && (
        <ConfirmChanges
          title="Save plan changes?"
          changes={confirm.changes}
          note={note}
          onNote={setNote}
          warning={<ConfirmNotes confirm={confirm} removed={takesAway} />}
          saving={saving}
          error={error}
          onClose={() => setConfirm(null)}
          onSave={save}
        />
      )}
    </>
  );
}

function ConfirmNotes({ confirm, removed }) {
  const day = prettyDay(confirm.effectiveOn);
  const priced = confirm.changes.some((line) => / price: /.test(line));
  return (
    <>
      <div>
        {confirm.startsNow ? <b>Starts today, as soon as you save.</b> : <b>Starts {day}. Until then stores keep the current terms.</b>}
      </div>
      {priced && (
        <div style={{ marginTop: 6 }}>
          A new price applies from each store’s first payment {confirm.startsNow ? 'from now on' : `on or after ${day}`}. Months a store already paid for keep the price it paid.
        </div>
      )}
      {removed && (
        <div style={{ marginTop: 6 }}>
          Some of these take something away. Nothing is deleted. Staff accounts over a new limit are paused, newest first, and products and branches stay, but stores can’t add more until they are under the limit.
        </div>
      )}
      <div style={{ marginTop: 6 }}>
        {confirm.storesNotified} store{confirm.storesNotified === 1 ? '' : 's'} on the changed plans get a notice in the Owner app with the date and what changes
        {confirm.startsNow ? '.' : ', and a reminder 3 days before.'}
        {confirm.replacesScheduled ? ' This replaces the change already planned.' : ''}
      </div>
    </>
  );
}

function GroupRows({ group, plans, update }) {
  return (
    <>
      <tr className="group-row">
        <td colSpan={plans.length + 1}>{group.category}</td>
      </tr>
      {group.actions.map((action) => (
        <tr key={action.key}>
          <td>{action.label}</td>
          {plans.map((plan) => (
            <td key={plan.tier} className="check">
              {action.type === 'feature' ? (
                <input
                  type="checkbox"
                  aria-label={`${plan.name}: ${action.label}`}
                  checked={Boolean(plan.features[action.key])}
                  onChange={(e) =>
                    update(plan.tier, (p) => ({ ...p, features: { ...p.features, [action.key]: e.target.checked } }))
                  }
                />
              ) : (
                <LimitInput
                  label={`${plan.name}: ${action.label}`}
                  unit={action.unit}
                  value={plan.limits[action.key]}
                  onChange={(value) =>
                    update(plan.tier, (p) => ({ ...p, limits: { ...p.limits, [action.key]: value } }))
                  }
                />
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function LimitInput({ label, unit, value, onChange }) {
  const unlimited = value === null;
  return (
    <div className="limit-input">
      <input
        type="number"
        min={0}
        step="1"
        className="form-input"
        aria-label={label}
        disabled={unlimited}
        value={unlimited ? '' : value}
        placeholder={unlimited ? 'Unlimited' : ''}
        onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
      />
      <span className="cell-sub">{unit}</span>
      <label className="check-row" style={{ justifyContent: 'center' }}>
        <input type="checkbox" checked={unlimited} onChange={(e) => onChange(e.target.checked ? null : 0)} />
        Unlimited
      </label>
    </div>
  );
}
