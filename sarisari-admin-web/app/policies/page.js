'use client';

import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import { SEVERITY_BADGES, formatCurrency } from '@/lib/format';
import { refreshPlanTerms } from '@/lib/plans';
import PlanEditor from '@/components/policies/PlanEditor';
import RulesEditor from '@/components/policies/RulesEditor';
import SettingsHistory from '@/components/policies/SettingsHistory';

function MatrixValue({ action, value }) {
  if (action.type === 'feature') {
    return value
      ? <span className="yes" aria-label="Included"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'middle' }}><path d="M20 6 9 17l-5-5" /></svg></span>
      : <span className="no" aria-label="Not included">—</span>;
  }
  if (value === null) return <span>Unlimited</span>;
  if (value === 0) return <span className="no">—</span>;
  const unit = value === 1 ? action.unit.replace(/(ch|sh|x)es$/, '$1').replace(/s$/, '') : action.unit;
  return <span>{Number(value).toLocaleString('en-PH')} {unit}</span>;
}

export default function PoliciesPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState(null);
  const [editing, setEditing] = useState(null); // 'plans' | 'billing' | 'violations'
  const [planSettings, setPlanSettings] = useState(null);
  const [ruleSettings, setRuleSettings] = useState(null);
  const [history, setHistory] = useState([]);
  const [saved, setSaved] = useState('');

  const load = () =>
    Promise.all([api.getPolicies(), api.getPlanSettings(), api.getRuleSettings(), api.getSettingsHistory()])
      .then(([policies, plans, rules, log]) => {
        setData(policies);
        setPlanSettings(plans);
        setRuleSettings(rules);
        setHistory(log.history || []);
      })
      .catch((err) => setError(err.message));

  useEffect(() => {
    load();
  }, []);

  const afterSave = async (result) => {
    setEditing(null);
    setSaved(result.message || '');
    await load();
    refreshPlanTerms().catch(() => {});
  };

  const editButton = (key) =>
    editing === key ? null : (
      <button className="btn btn-ghost btn-sm" disabled={Boolean(editing)} onClick={() => { setSaved(''); setEditing(key); }}>
        Edit
      </button>
    );

  const runNow = async () => {
    setRunning(true);
    try {
      setRunResult(await api.runEnforcement());
    } catch (err) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  };

  if (!data) {
    return (
      <AppShell title="Rules & Plans">
        {error ? <div className="error-banner">{error}</div> : <div className="loading-spinner"><div className="spinner" /></div>}
      </AppShell>
    );
  }

  const { billing, violations, penalties, plans } = data;

  return (
    <AppShell title="Rules & Plans">
      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}
      {saved && <div className="note-panel" style={{ marginBottom: 16 }}>{saved}</div>}

      <div className="card section">
        <div className="card-header">
          <div>
            <div className="card-title">Plan limits</div>
            <div className="card-subtitle">Prices, limits and features for each plan</div>
          </div>
          {editButton('plans')}
        </div>
        {planSettings?.scheduled && editing !== 'plans' && (
          <ScheduledChange
            scheduled={planSettings.scheduled}
            onEdit={() => { setSaved(''); setEditing('plans'); }}
            onCancel={async () => {
              if (!window.confirm('Cancel the planned plan change? Owners who were told about it get a notice that it is off.')) return;
              try {
                await api.cancelScheduledPlanChange();
                setSaved('Planned change cancelled. Owners get a notice.');
                await load();
              } catch (err) {
                setError(err.message);
              }
            }}
          />
        )}
        {editing === 'plans' && planSettings ? (
          <PlanEditor settings={planSettings} onSaved={afterSave} onCancel={() => setEditing(null)} />
        ) : (
        <div className="table-wrapper">
          <table className="matrix">
            <thead>
              <tr>
                <th>Feature</th>
                {plans.plans.map((p) => (
                  <th key={p.tier} style={{ textAlign: 'center', width: 160 }}>
                    <div style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{p.name}</div>
                    <div style={{ fontWeight: 400 }}>
                      {p.monthlyPrice ? `${formatCurrency(p.monthlyPrice, { decimals: 0 })} / month` : 'No charge'}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plans.categories.map((group) => (
                <FragmentRows key={group.category} group={group} plans={plans.plans} />
              ))}
            </tbody>
          </table>
        </div>
        )}
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Late payments</div>
              <div className="card-subtitle">Checked automatically every hour</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {editButton('billing')}
              <button className="btn btn-ghost btn-sm" disabled={running} onClick={runNow}>
                {running ? 'Running' : 'Run now'}
              </button>
            </div>
          </div>
          {runResult && (
            <div className="note-panel" style={{ marginBottom: 12 }}>
              {runResult.suspended.length} suspended · {runResult.downgraded.length} moved to Free ·{' '}
              {runResult.reactivated.length} reactivated
            </div>
          )}
          {ruleSettings?.scheduled && editing !== 'billing' && editing !== 'violations' && (
            <ScheduledChange
              scheduled={ruleSettings.scheduled}
              what="rule change"
              shownNow="The steps and rules below are what stores have now."
              onEdit={() => { setSaved(''); setEditing('billing'); }}
              onCancel={async () => {
                if (!window.confirm('Cancel the planned rule change? Every store gets a notice that it is off.')) return;
                try {
                  await api.cancelScheduledRuleChange();
                  setSaved('Planned rule change cancelled. Owners get a notice.');
                  await load();
                } catch (err) {
                  setError(err.message);
                }
              }}
            />
          )}
          {editing === 'billing' && ruleSettings ? (
            <RulesEditor part="billing" rules={ruleSettings} onSaved={afterSave} onCancel={() => setEditing(null)} />
          ) : (
          <div className="timeline">
            {billing.steps.map((step) => (
              <div key={step.code} className="timeline-step">
                <div className="timeline-code">{step.code}</div>
                <div>
                  <h4>{step.title}</h4>
                  <div className="timeline-when">{step.when}</div>
                  <p>{step.rule}</p>
                  <div className="timeline-action"><b>Result:</b> {step.action}</div>
                </div>
              </div>
            ))}
          </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Violations</div>
              <div className="card-subtitle">
                Penalty steps up with each repeat within {data.violationWindowMonths || 12} months
              </div>
            </div>
            {editButton('violations')}
          </div>
          {editing === 'violations' && ruleSettings ? (
            <RulesEditor part="violations" rules={ruleSettings} onSaved={afterSave} onCancel={() => setEditing(null)} />
          ) : (
          <div className="timeline">
            {violations.map((rule) => (
              <div key={rule.code} className={`timeline-step${rule.active === false ? ' retired' : ''}`}>
                <div className="timeline-code danger">{rule.code}</div>
                <div>
                  <h4>
                    {rule.title}
                    <span className={`badge ${SEVERITY_BADGES[rule.severity]}`}>{rule.severity}</span>
                    {rule.active === false && <span className="badge badge-gray">retired</span>}
                  </h4>
                  <p>{rule.description}</p>
                  <div className="penalty-ladder">
                    {rule.penalties.map((key, i) => (
                      <span key={`${key}-${i}`} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        {i > 0 && <span className="arrow">→</span>}
                        <span className="badge badge-gray plain">
                          {ordinal(i + 1)}: {penalties[key]?.label || key}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
          )}
        </div>
      </div>

      <SettingsHistory history={history} />
    </AppShell>
  );
}

function ScheduledChange({
  scheduled, onEdit, onCancel, what = 'change', shownNow = 'The table below shows what stores have now.',
}) {
  const day = new Date(`${scheduled.effectiveOn}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
  return (
    <div className="warn-panel" style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b style={{ flex: 1 }}>
          Planned {what} starts {day}
          {scheduled.createdByName ? `, saved by ${scheduled.createdByName}` : ''}
        </b>
        <button className="btn btn-ghost btn-xs" onClick={onEdit}>Edit</button>
        <button className="btn btn-ghost btn-xs" onClick={onCancel}>Cancel change</button>
      </div>
      <ul className="change-list">
        {scheduled.changes.map((line) => <li key={line}>{line}</li>)}
      </ul>
      {scheduled.note && <div style={{ marginTop: 6 }}>Reason: {scheduled.note}</div>}
      <div style={{ marginTop: 6 }}>
        Owners were told when it was saved and get a reminder 3 days before. {shownNow}
      </div>
    </div>
  );
}

function ordinal(n) {
  return ['1st', '2nd', '3rd'][n - 1] || `${n}th`;
}

function FragmentRows({ group, plans }) {
  return (
    <>
      <tr className="group-row">
        <td colSpan={plans.length + 1}>{group.category}</td>
      </tr>
      {group.actions.map((action) => (
        <tr key={action.key}>
          <td>{action.label}</td>
          {plans.map((p) => (
            <td key={p.tier} className="check">
              <MatrixValue action={action} value={action.values[p.tier]} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
