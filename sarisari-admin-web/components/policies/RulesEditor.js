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

/** The values to edit: the planned change if there is one, else the current rules. */
function startingDraft(rules) {
  const planned = rules.scheduled?.rules;
  if (!planned) return clone(rules);
  return {
    ...clone(rules),
    billing: { ...clone(rules.billing), ...clone(planned.billing) },
    penalties: Object.fromEntries(
      Object.entries(rules.penalties).map(([key, p]) => [key, { ...p, ...(planned.penalties?.[key] || {}) }])
    ),
    violations: clone(planned.violations),
    windowMonths: planned.windowMonths,
  };
}
const ordinal = (n) => ['1st', '2nd', '3rd'][n - 1] || `${n}th`;

/**
 * Late payments and violations as a form. `part` is 'billing' or
 * 'violations'; both save through the same rules endpoint.
 */
export default function RulesEditor({ part, rules, onSaved, onCancel }) {
  // With a change already planned, editing continues from it.
  const [draft, setDraft] = useState(() => startingDraft(rules));
  const [effectiveOn, setEffectiveOn] = useState(
    () => rules.scheduled?.effectiveOn || addDays(rules.today, 30)
  );
  const [confirm, setConfirm] = useState(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const body = () => ({
    effectiveOn,
    billing: {
      graceDays: Number(draft.billing.graceDays),
      downgradeAfterDays: Number(draft.billing.downgradeAfterDays),
      steps: draft.billing.steps.map(({ code, title, rule, action }) => ({ code, title, rule, action })),
    },
    penalties: Object.fromEntries(
      Object.entries(draft.penalties).map(([key, p]) => [
        key,
        p.suspendDays > 0 || rules.penalties[key].suspendDays > 0
          ? { label: p.label, suspendDays: Number(p.suspendDays) }
          : { label: p.label },
      ])
    ),
    violations: draft.violations.map(({ code, title, description, severity, penalties, active }) => ({
      code: code || undefined, title, description, severity, penalties, active,
    })),
    windowMonths: Number(draft.windowMonths),
  });

  const review = async () => {
    setError('');
    setSaving(true);
    try {
      const result = await api.saveRuleSettings({ ...body(), dryRun: true });
      if (!result.changes.length) setError('Nothing has changed yet.');
      else setConfirm(result);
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
      const result = await api.saveRuleSettings({ ...body(), note });
      setConfirm(null);
      onSaved(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const setBilling = (patch) => setDraft((d) => ({ ...d, billing: { ...d.billing, ...patch } }));
  const setStep = (code, patch) =>
    setBilling({ steps: draft.billing.steps.map((s) => (s.code === code ? { ...s, ...patch } : s)) });
  const setRule = (index, patch) =>
    setDraft((d) => ({ ...d, violations: d.violations.map((r, i) => (i === index ? { ...r, ...patch } : r)) }));
  const setPenalty = (key, patch) =>
    setDraft((d) => ({ ...d, penalties: { ...d.penalties, [key]: { ...d.penalties[key], ...patch } } }));

  const grace = Number(draft.billing.graceDays) || 0;

  return (
    <>
      {error && !confirm && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}

      {part === 'billing' && (
        <>
          <div className="grid-2" style={{ gap: 12 }}>
            <div className="form-group">
              <label className="form-label" htmlFor="grace-days">Grace period (days after the due date)</label>
              <input id="grace-days" type="number" min={0} max={60} className="form-input"
                value={draft.billing.graceDays} onChange={(e) => setBilling({ graceDays: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="downgrade-day">Move to Free on day</label>
              <input id="downgrade-day" type="number" min={grace + 2} max={365} className="form-input"
                value={draft.billing.downgradeAfterDays} onChange={(e) => setBilling({ downgradeAfterDays: e.target.value })} />
            </div>
          </div>
          <div className="note-panel" style={{ marginBottom: 12 }}>
            Suspension for non-payment starts on day {grace + 1}. The day ranges in each step update from these numbers.
          </div>
          {draft.billing.steps.map((step) => (
            <div key={step.code} className="edit-block">
              <div className="timeline-code">{step.code}</div>
              <div style={{ flex: 1 }}>
                <input className="form-input" aria-label={`${step.code} title`} value={step.title}
                  onChange={(e) => setStep(step.code, { title: e.target.value })} />
                <textarea className="form-input" rows={3} aria-label={`${step.code} rule`} value={step.rule}
                  onChange={(e) => setStep(step.code, { rule: e.target.value })} />
                <input className="form-input" aria-label={`${step.code} result`} value={step.action}
                  onChange={(e) => setStep(step.code, { action: e.target.value })} />
              </div>
            </div>
          ))}
        </>
      )}

      {part === 'violations' && (
        <>
          <div className="grid-2" style={{ gap: 12 }}>
            <div className="form-group">
              <label className="form-label" htmlFor="window-months">Repeats count within (months)</label>
              <input id="window-months" type="number" min={1} max={60} className="form-input"
                value={draft.windowMonths} onChange={(e) => setDraft((d) => ({ ...d, windowMonths: e.target.value }))} />
            </div>
          </div>
          <div className="form-label" style={{ marginBottom: 6 }}>Penalties</div>
          <div className="penalty-grid">
            {Object.entries(draft.penalties).map(([key, p]) => (
              <div key={key} className="penalty-row">
                <input className="form-input" aria-label={`Name of ${rules.penalties[key].label}`} value={p.label}
                  onChange={(e) => setPenalty(key, { label: e.target.value })} />
                {rules.penalties[key].suspendDays > 0 ? (
                  <label className="inline-number">
                    <input type="number" min={1} max={365} className="form-input" aria-label={`Days for ${p.label}`}
                      value={p.suspendDays} onChange={(e) => setPenalty(key, { suspendDays: e.target.value })} />
                    days
                  </label>
                ) : <span className="cell-sub">{rules.penalties[key].terminate ? 'Closes the account' : 'No suspension'}</span>}
              </div>
            ))}
          </div>

          {draft.violations.map((rule, index) => (
            <div key={rule.code || `new-${index}`} className={`edit-block${rule.active === false ? ' retired' : ''}`}>
              <div className="timeline-code danger">{rule.code || 'New'}</div>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="form-input" style={{ flex: 1 }} aria-label="Rule title" placeholder="Rule title"
                    value={rule.title} onChange={(e) => setRule(index, { title: e.target.value })} />
                  <select className="form-select" style={{ width: 120 }} aria-label="Severity" value={rule.severity}
                    onChange={(e) => setRule(index, { severity: e.target.value })}>
                    {rules.severities.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <textarea className="form-input" rows={2} aria-label="Rule description" placeholder="What the store did"
                  value={rule.description} onChange={(e) => setRule(index, { description: e.target.value })} />
                <div className="penalty-ladder">
                  {rule.penalties.map((key, step) => (
                    <span key={step} className="ladder-step">
                      <span className="cell-sub">{ordinal(step + 1)}</span>
                      <select className="form-select" aria-label={`${ordinal(step + 1)} offense penalty`} value={key}
                        onChange={(e) => setRule(index, { penalties: rule.penalties.map((k, i) => (i === step ? e.target.value : k)) })}>
                        {Object.entries(draft.penalties).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
                      </select>
                    </span>
                  ))}
                  {rule.penalties.length < 6 && (
                    <button className="btn btn-ghost btn-xs" onClick={() => setRule(index, { penalties: [...rule.penalties, rule.penalties.at(-1) || 'warning'] })}>
                      Add step
                    </button>
                  )}
                  {rule.penalties.length > 1 && (
                    <button className="btn btn-ghost btn-xs" onClick={() => setRule(index, { penalties: rule.penalties.slice(0, -1) })}>
                      Remove last
                    </button>
                  )}
                </div>
                <div style={{ marginTop: 8 }}>
                  {rule.code ? (
                    <label className="check-row">
                      <input type="checkbox" checked={rule.active === false}
                        onChange={(e) => setRule(index, { active: !e.target.checked })} />
                      Retired (kept on old records, can’t be recorded again)
                    </label>
                  ) : (
                    <button className="btn btn-ghost btn-xs"
                      onClick={() => setDraft((d) => ({ ...d, violations: d.violations.filter((_, i) => i !== index) }))}>
                      Remove this new rule
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
          <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }}
            onClick={() => setDraft((d) => ({
              ...d,
              violations: [...d.violations, { code: '', title: '', description: '', severity: 'minor', penalties: ['warning'], active: true }],
            }))}>
            Add a rule
          </button>
        </>
      )}

      <div className="editor-actions">
        <label className="inline-number" htmlFor="rules-effective-on">
          Starts on
          <input
            id="rules-effective-on"
            type="date"
            className="form-input"
            style={{ width: 160 }}
            min={rules.today}
            value={effectiveOn}
            onChange={(e) => setEffectiveOn(e.target.value)}
          />
        </label>
        <span className="muted">
          {effectiveOn === rules.today
            ? 'Today: the new rules apply as soon as you save.'
            : 'The current rules apply until then.'}{' '}
          Violations already recorded keep their penalty.
        </span>
        <div style={{ flex: 1 }} />
        <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={saving} onClick={review}>
          {saving && !confirm ? 'Checking' : 'Review changes'}
        </button>
      </div>
      {confirm && (
        <ConfirmChanges
          title="Save rule changes?"
          changes={confirm.changes}
          note={note}
          onNote={setNote}
          warning={<RuleConfirmNotes confirm={confirm} />}
          saving={saving}
          error={error}
          onClose={() => setConfirm(null)}
          onSave={save}
        />
      )}
    </>
  );
}

function RuleConfirmNotes({ confirm }) {
  const day = prettyDay(confirm.effectiveOn);
  return (
    <>
      <div>
        {confirm.startsNow ? <b>Starts today, as soon as you save.</b> : <b>Starts {day}. Until then the current rules apply.</b>}
      </div>
      <div style={{ marginTop: 6 }}>
        All {confirm.storesNotified} open store{confirm.storesNotified === 1 ? '' : 's'} get a notice in the Owner app with the date and what changes
        {confirm.startsNow ? '.' : ', and a reminder 3 days before.'}
        {confirm.replacesScheduled ? ' This replaces the change already planned.' : ''}
      </div>
      <div style={{ marginTop: 6 }}>Violations already recorded keep the penalty they were given.</div>
    </>
  );
}
