'use client';

import { useMemo, useState } from 'react';
import api from '@/lib/api';
import PaymentSubmissions from '@/components/PaymentSubmissions';
import {
  BILLING_BADGES,
  SEVERITY_BADGES,
  formatCurrency,
  formatDate,
  formatDateTime,
} from '@/lib/format';

const PLAN_PRICES = { pro: 299, enterprise: 999 };
const PAYMENT_METHODS = ['cash', 'gcash', 'maya', 'bank transfer', 'card'];

export default function TenantBilling({ data, policies, onChanged }) {
  const { tenant, billing, plan, payments = [], violations = [], events = [], submissions = [] } = data;
  const [modal, setModal] = useState(null);

  const openViolations = violations.filter((v) => v.status === 'open');

  return (
    <>
      <div className="grid-2" style={{ marginBottom: 20 }}>
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Billing status</div>
              <div className="card-subtitle">Applied automatically under rules B1–B4</div>
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => setModal({ type: 'payment' })}>
              Record payment
            </button>
          </div>
          <div style={{ marginBottom: 14 }}>
            <span className={`badge ${BILLING_BADGES[billing.state] || 'badge-gray'}`} style={{ fontSize: 13 }}>
              {billing.label}
            </span>
          </div>
          {[
            ['Plan', `${plan.name}${plan.monthlyPrice ? ` · ${formatCurrency(plan.monthlyPrice, { decimals: 0 })}/month` : ''}`],
            ['Account status', tenant.subscription_status + (tenant.suspension_reason ? ` (${tenant.suspension_reason.replace(/_/g, ' ')})` : '')],
            ['Next due date', billing.nextDueDate ? formatDate(billing.nextDueDate) : '—'],
            ['Days overdue', billing.daysOverdue || 0],
            ['Last payment', tenant.last_payment_at ? formatDateTime(tenant.last_payment_at) : '—'],
            ['Suspended until', tenant.suspended_until ? formatDateTime(tenant.suspended_until) : '—'],
          ].map(([label, value]) => (
            <div key={label} className="info-row">
              <span className="info-row-label">{label}</span>
              <span className="info-row-value" style={{ textTransform: label === 'Account status' ? 'capitalize' : 'none' }}>{value}</span>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Violations</div>
              <div className="card-subtitle">{openViolations.length} open · {violations.length} total</div>
            </div>
            <button className="btn btn-danger btn-sm" onClick={() => setModal({ type: 'violation' })}>
              Record violation
            </button>
          </div>
          {violations.length === 0 ? (
            <div className="muted" style={{ padding: '24px 0', textAlign: 'center' }}>
              No violations recorded for this store.
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {violations.map((v) => (
                <div key={v.id} className="mini-stat" style={{ display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13.5 }}>
                      {v.rule_code} {v.rule?.title || ''} · offense #{v.offense_number}
                    </strong>
                    <span className={`badge ${v.status === 'open' ? 'badge-amber' : 'badge-gray'}`}>{v.status}</span>
                  </div>
                  <span>
                    {v.actionLabel}
                    {v.action_applied ? '' : ' (not applied)'}
                    {v.action_ends_at ? ` · ends ${formatDateTime(v.action_ends_at)}` : ''}
                    {' · '}{formatDate(v.created_at)}
                  </span>
                  {v.details && <span>{v.details}</span>}
                  {v.resolution_notes && <span>Resolution: {v.resolution_notes}</span>}
                  {v.status === 'open' && (
                    <div>
                      <button className="btn btn-ghost btn-xs" onClick={() => setModal({ type: 'resolve', violation: v })}>
                        Resolve
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {submissions.some((s) => s.status === 'pending') && (
        <PaymentSubmissions
          submissions={submissions.map((s) => ({ ...s, business_name: tenant.business_name }))}
          onChanged={onChanged}
          showStore={false}
          title="Payment sent by the owner"
        />
      )}

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <div>
            <div className="card-title">Payment history</div>
            <div className="card-subtitle">Prices include 12% VAT</div>
          </div>
        </div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Date paid</th><th>Plan</th><th>Period covered</th><th>Method</th>
                <th>Reference</th><th className="num">VAT</th><th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 28 }}>No payments recorded.</td></tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDateTime(p.paid_at)}</td>
                    <td style={{ textTransform: 'capitalize' }}>{p.tier} · {p.months} mo</td>
                    <td className="muted">{formatDate(p.period_start)} – {formatDate(p.period_end)}</td>
                    <td style={{ textTransform: 'capitalize' }}>{p.method}</td>
                    <td className="muted">{p.reference || '—'}</td>
                    <td className="num">{formatCurrency(p.vat_amount)}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{formatCurrency(p.amount)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Account activity</div>
            <div className="card-subtitle">Plan and status changes, including automatic ones</div>
          </div>
        </div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>Date</th><th>Event</th><th>Change</th><th>Reason</th><th>By</th></tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 28 }}>No activity yet.</td></tr>
              ) : (
                events.map((e) => (
                  <tr key={e.id}>
                    <td className="muted">{formatDateTime(e.created_at)}</td>
                    <td style={{ textTransform: 'capitalize', fontWeight: 600 }}>{e.event_type.replace(/_/g, ' ')}</td>
                    <td className="muted">
                      {e.from_tier !== e.to_tier ? `${e.from_tier} → ${e.to_tier}` : ''}
                      {e.from_tier !== e.to_tier && e.from_status !== e.to_status ? ' · ' : ''}
                      {e.from_status !== e.to_status ? `${e.from_status} → ${e.to_status}` : ''}
                    </td>
                    <td style={{ fontSize: 12.5 }}>{e.reason}</td>
                    <td className="muted">{e.actor}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modal?.type === 'payment' && (
        <PaymentModal tenant={tenant} onClose={() => setModal(null)} onSaved={() => { setModal(null); onChanged(); }} />
      )}
      {modal?.type === 'violation' && (
        <ViolationModal
          tenant={tenant}
          policies={policies}
          violations={violations}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); onChanged(); }}
        />
      )}
      {modal?.type === 'resolve' && (
        <ResolveModal violation={modal.violation} onClose={() => setModal(null)} onSaved={() => { setModal(null); onChanged(); }} />
      )}
    </>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-header">
          <div className="modal-title">{title}</div>
          <button className="modal-close" onClick={onClose} aria-label="Close">x</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ModalActions({ saving, onClose, onSubmit, label, danger = false }) {
  return (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
      <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
      <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={saving} onClick={onSubmit}>
        {saving ? 'Saving...' : label}
      </button>
    </div>
  );
}

function PaymentModal({ tenant, onClose, onSaved }) {
  const [tier, setTier] = useState(tenant.subscription_tier === 'enterprise' ? 'enterprise' : 'pro');
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const expected = (PLAN_PRICES[tier] || 0) * Number(months || 0);
  const total = amount === '' ? expected : Number(amount);
  const vat = Math.round((total * 12 * 100) / 112) / 100;

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await api.recordPayment(tenant.id, {
        tier,
        months: Number(months),
        amount: amount === '' ? undefined : Number(amount),
        method,
        reference,
        notes,
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Record subscription payment" onClose={onClose}>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-plan">Plan</label>
          <select id="pay-plan" className="form-select" value={tier} onChange={(e) => setTier(e.target.value)}>
            <option value="pro">Pro · ₱299/month</option>
            <option value="enterprise">Enterprise · ₱999/month</option>
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-months">Months</label>
          <input id="pay-months" type="number" min={1} max={24} className="form-input" value={months} onChange={(e) => setMonths(e.target.value)} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-amount">Amount paid (₱)</label>
          <input id="pay-amount" type="number" min={0} step="0.01" className="form-input" placeholder={String(expected)} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-method">Method</label>
          <select id="pay-method" className="form-select" value={method} onChange={(e) => setMethod(e.target.value)}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="pay-ref">Reference number</label>
        <input id="pay-ref" className="form-input" placeholder="e.g. GCash ref no." value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="pay-notes">Notes</label>
        <input id="pay-notes" className="form-input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="note-panel" style={{ marginBottom: 12 }}>
        {formatCurrency(total)} total, including {formatCurrency(vat)} VAT. The next due date moves forward {months || 0} month(s).
        {tenant.suspension_reason === 'non_payment' && ' This payment reactivates the store.'}
      </div>
      <ModalActions saving={saving} onClose={onClose} onSubmit={submit} label="Record payment" />
    </Modal>
  );
}

function ViolationModal({ tenant, policies, violations, onClose, onSaved }) {
  const rules = policies?.violations || [];
  const penalties = policies?.penalties || {};
  const [ruleCode, setRuleCode] = useState(rules[0]?.code || '');
  const [details, setDetails] = useState('');
  const [applyAction, setApplyAction] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const rule = rules.find((r) => r.code === ruleCode);
  const offenseNumber = useMemo(() => {
    const yearAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;
    return violations.filter((v) => v.rule_code === ruleCode && new Date(v.created_at).getTime() >= yearAgo).length + 1;
  }, [violations, ruleCode]);
  const penaltyKey = rule ? rule.penalties[Math.min(offenseNumber, rule.penalties.length) - 1] : null;

  const submit = async () => {
    if (!details.trim()) {
      setError('Describe what happened so the store owner can be told the reason.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.recordViolation(tenant.id, { ruleCode, details, applyAction });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Record a rule violation" onClose={onClose}>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-group">
        <label className="form-label" htmlFor="vio-rule">Rule broken</label>
        <select id="vio-rule" className="form-select" value={ruleCode} onChange={(e) => setRuleCode(e.target.value)}>
          {rules.map((r) => <option key={r.code} value={r.code}>{r.code} · {r.title}</option>)}
        </select>
      </div>
      {rule && (
        <div className="mini-stat" style={{ marginBottom: 14, display: 'grid', gap: 8 }}>
          <div><span className={`badge ${SEVERITY_BADGES[rule.severity]}`}>{rule.severity}</span></div>
          <span>{rule.description}</span>
          <div className="penalty-ladder">
            {rule.penalties.map((p, i) => (
              <span key={p} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                {i > 0 && <span className="arrow">→</span>}
                <span className={`badge ${i + 1 === Math.min(offenseNumber, rule.penalties.length) ? 'badge-red' : 'badge-gray'}`}>
                  {i + 1}. {penalties[p]?.label || p}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="form-group">
        <label className="form-label" htmlFor="vio-details">What happened</label>
        <textarea id="vio-details" className="form-input" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} />
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
        <input type="checkbox" checked={applyAction} onChange={(e) => setApplyAction(e.target.checked)} />
        Apply the penalty now
      </label>
      {penaltyKey && (
        <div className={applyAction && penaltyKey !== 'warning' ? 'warn-panel' : 'note-panel'} style={{ marginBottom: 12 }}>
          This is offense #{offenseNumber} of {ruleCode} in the last 12 months. Penalty: <strong>{penalties[penaltyKey]?.label}</strong>
          {applyAction ? '' : ' (recorded only, not applied)'}.
        </div>
      )}
      <ModalActions saving={saving} onClose={onClose} onSubmit={submit} label="Record violation" danger />
    </Modal>
  );
}

function ResolveModal({ violation, onClose, onSaved }) {
  const [notes, setNotes] = useState('');
  const [liftSuspension, setLiftSuspension] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const canLift = violation.action_applied && violation.action !== 'warning';

  const submit = async () => {
    setSaving(true);
    try {
      await api.resolveViolation(violation.id, { resolutionNotes: notes, liftSuspension });
      onSaved();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <Modal title={`Resolve ${violation.rule_code} violation`} onClose={onClose}>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-group">
        <label className="form-label" htmlFor="res-notes">Resolution notes</label>
        <textarea id="res-notes" className="form-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      {canLift && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 12 }}>
          <input type="checkbox" checked={liftSuspension} onChange={(e) => setLiftSuspension(e.target.checked)} />
          Lift the penalty and reactivate the store now
        </label>
      )}
      <ModalActions saving={saving} onClose={onClose} onSubmit={submit} label="Resolve" />
    </Modal>
  );
}
