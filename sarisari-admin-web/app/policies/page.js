'use client';

import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import { SEVERITY_BADGES, formatCurrency } from '@/lib/format';

function MatrixValue({ action, value }) {
  if (action.type === 'feature') {
    return value ? <span className="yes" aria-label="Included">✓</span> : <span className="no" aria-label="Not included">—</span>;
  }
  if (value === null) return <span className="yes">Unlimited</span>;
  if (value === 0) return <span className="no">—</span>;
  const unit = value === 1 ? action.unit.replace(/s$/, '') : action.unit;
  return <span>{Number(value).toLocaleString('en-PH')} {unit}</span>;
}

export default function PoliciesPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState(null);

  useEffect(() => {
    api.getPolicies().then(setData).catch((err) => setError(err.message));
  }, []);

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
      <AppShell title="Rules & Plans" subtitle="Store guidelines and what each plan allows">
        {error ? <div className="error-banner">{error}</div> : <div className="loading-spinner"><div className="spinner" /></div>}
      </AppShell>
    );
  }

  const { billing, violations, penalties, plans } = data;

  return (
    <AppShell title="Rules & Plans" subtitle="Store guidelines and what each plan allows">
      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <div>
            <div className="card-title">What each plan can do</div>
            <div className="card-subtitle">Enforced by the system and shown to store owners in the apps</div>
          </div>
        </div>
        <div className="table-wrapper">
          <table className="matrix">
            <thead>
              <tr>
                <th>Action</th>
                {plans.plans.map((p) => (
                  <th key={p.tier} style={{ textAlign: 'center' }}>
                    {p.name}
                    <div className="muted" style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>
                      {p.monthlyPrice ? `${formatCurrency(p.monthlyPrice, { decimals: 0 })}/month` : 'Free'}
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
      </div>

      <div className="grid-2" style={{ marginBottom: 20, alignItems: 'start' }}>
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Late or missed subscription payment</div>
              <div className="card-subtitle">Applied automatically every hour</div>
            </div>
            <button className="btn btn-ghost btn-sm" disabled={running} onClick={runNow}>
              {running ? 'Applying...' : 'Apply rules now'}
            </button>
          </div>
          {runResult && (
            <div className="note-panel" style={{ marginBottom: 12 }}>
              Rules applied: {runResult.suspended.length} suspended, {runResult.downgraded.length} downgraded to Free,{' '}
              {runResult.reactivated.length} reactivated after a suspension ended.
            </div>
          )}
          <div className="timeline">
            {billing.steps.map((step) => (
              <div key={step.code} className="timeline-step">
                <div className="timeline-code">{step.code}</div>
                <div>
                  <h4>{step.title}</h4>
                  <div className="timeline-when">{step.when}</div>
                  <p>{step.rule}</p>
                  <div className="timeline-action">System action: {step.action}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Violations and penalties</div>
              <div className="card-subtitle">Penalties increase with each repeat offense within 12 months</div>
            </div>
          </div>
          <div className="timeline">
            {violations.map((rule) => (
              <div key={rule.code} className="timeline-step">
                <div className="timeline-code" style={{ background: 'var(--danger-dim)', color: 'var(--danger)' }}>{rule.code}</div>
                <div>
                  <h4 style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    {rule.title}
                    <span className={`badge ${SEVERITY_BADGES[rule.severity]}`}>{rule.severity}</span>
                  </h4>
                  <p style={{ marginBottom: 8 }}>{rule.description}</p>
                  <div className="penalty-ladder">
                    {rule.penalties.map((key, i) => (
                      <span key={key} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        {i > 0 && <span className="arrow">→</span>}
                        <span className="badge badge-gray">
                          {ordinal(i + 1)}: {penalties[key]?.label || key}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="note-panel" style={{ marginTop: 14 }}>
            Record a violation from the store&apos;s page (Tenants → View → Billing & rules). The system works out the offense number and the matching penalty.
          </div>
        </div>
      </div>
    </AppShell>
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
