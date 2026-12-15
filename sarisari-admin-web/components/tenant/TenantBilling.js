'use client';

import { useMemo, useState } from 'react';
import { useCanManage } from '@/components/ui';
import api from '@/lib/api';
import Icon from '@/components/Icon';
import Link from 'next/link';
import PaymentSubmissions, { paymentPurpose } from '@/components/PaymentSubmissions';
import { priceWithVat, vatSuffix } from '@/lib/vat';
import {
  BILLING_BADGES,
  SEVERITY_BADGES,
  formatCurrency,
  formatDate,
  formatDateTime,
} from '@/lib/format';

const PAYMENT_METHODS = ['cash', 'gcash', 'maya', 'bank transfer', 'card'];

export default function TenantBilling({ data, onChanged }) {
  const { tenant, billing, plan, pricing, payments = [], submissions = [] } = data;
  const [modal, setModal] = useState(null);

  const canManage = useCanManage();
  const reviewed = submissions.filter((s) => s.status !== 'pending');

  return (
    <>
      <div className="section">
        <div className="card">
          <div className="card-header">
            <div className="card-title">Billing</div>
            <button disabled={!canManage} className="btn btn-primary btn-sm" onClick={() => setModal({ type: 'payment' })}>
              Record payment
            </button>
          </div>
          {[
            ['Status', <span key="b" className={`badge plain ${BILLING_BADGES[billing.state] || 'badge-gray'}`}>{billing.label}</span>],
            ['Plan', `${plan.name}${plan.monthlyPrice ? ` · ${formatCurrency(plan.monthlyPrice, { decimals: 0 })}/month${vatSuffix(pricing)}` : ''}`],
            ['Account status', tenant.subscription_status + (tenant.suspension_reason ? ` (${tenant.suspension_reason.replace(/_/g, ' ')})` : '')],
            ...(tenant.subscription_tier === 'free'
              ? [['Free until', billing.freeEndsOn ? formatDate(billing.freeEndsOn) : '—']]
              : [['Next due date', billing.nextDueDate ? formatDate(billing.nextDueDate) : '—'],
                ['Days overdue', billing.daysOverdue || 0]]),
            ['Renewal', tenant.subscription_tier === 'free' ? 'Choose a paid plan before the free month ends' : tenant.auto_renew === false ? 'Off' : 'Monthly, paid by the owner'],
            ['Last payment', tenant.last_payment_at ? formatDateTime(tenant.last_payment_at) : '—'],
            ['Suspended until', tenant.suspended_until ? formatDateTime(tenant.suspended_until) : '—'],
          ].map(([label, value]) => (
            <div key={label} className="info-row">
              <span className="info-row-label">{label}</span>
              <span className="info-row-value" style={{ textTransform: label === 'Account status' ? 'capitalize' : 'none' }}>{value}</span>
            </div>
          ))}
        </div>
      </div>

      {submissions.some((s) => s.status === 'pending') && (
        <PaymentSubmissions
          submissions={submissions.map((s) => ({ ...s, business_name: tenant.business_name }))}
          onChanged={onChanged}
          showStore={false}
          title="Payment to confirm"
        />
      )}

      <div className="card flush section">
        <div className="card-header" style={{ paddingBottom: 14 }}>
          <div className="card-title">Payments</div>
          <span className="muted">Amounts are what the store paid, VAT included</span>
        </div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Date paid</th><th>Purpose</th><th>Period covered</th><th>Method</th>
                <th>Reference</th><th className="num">VAT</th><th className="num">Amount</th><th>Invoice</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>No payments yet</td></tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDateTime(p.paid_at)}</td>
                    <td>
                      {p.purpose ? (
                        <>
                          <span className={`badge plain ${paymentPurpose(p).badge}`}>{paymentPurpose(p).label}</span>
                          <div className="cell-sub">{paymentPurpose(p).detail}</div>
                        </>
                      ) : (
                        <span style={{ textTransform: 'capitalize' }}>{p.tier} · {p.months} mo</span>
                      )}
                    </td>
                    <td className="muted">{formatDate(p.period_start)} – {formatDate(p.period_end)}</td>
                    <td style={{ textTransform: 'capitalize' }}>{p.method}</td>
                    <td className="muted">{p.reference || '—'}</td>
                    <td className="num">{formatCurrency(p.vat_amount)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(p.amount)}</td>
                    <td><Link href={`/invoice?id=${p.id}`} className="btn btn-ghost btn-sm">View</Link></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {reviewed.length > 0 && (
        <div className="card flush">
          <div className="card-header" style={{ padding: '16px 20px 0' }}><div className="card-title">Reviewed payments</div></div>
          <div className="table-wrapper">
            <table>
              <thead><tr><th>Sent</th><th>Plan</th><th>Reference</th><th>Status</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {reviewed.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDateTime(p.created_at)}</td>
                    <td>{p.tier} · {p.months} mo</td>
                    <td>{p.method} · {p.reference}</td>
                    <td>
                      <span className={`badge ${p.status === 'confirmed' ? 'badge-green' : p.status === 'rejected' ? 'badge-red' : 'badge-amber'}`}>{p.status}</span>
                      {p.review_note && <div className="cell-sub">{p.review_note}</div>}
                    </td>
                    <td className="num">{formatCurrency(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modal?.type === 'payment' && (
        <PaymentModal paymentStart={data.paymentStart} tenant={tenant} pricing={pricing} onClose={() => setModal(null)} onSaved={() => { setModal(null); onChanged(); }} />
      )}
    </>
  );
}

export function TenantViolations({ data, policies, onChanged }) {
  const { tenant, violations = [] } = data;
  const canManage = useCanManage();
  const [modal, setModal] = useState(null);
  const openViolations = violations.filter((v) => v.status === 'open');

  return (
    <>
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Violations</div>
            <div className="card-subtitle">{openViolations.length} open · {violations.length} total</div>
          </div>
          <button disabled={!canManage} className="btn btn-danger btn-sm" onClick={() => setModal({ type: 'violation' })}>
            Record violation
          </button>
        </div>
        {violations.length === 0 ? (
          <div className="muted" style={{ padding: '16px 0' }}>None recorded</div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {violations.map((v) => (
              <div key={v.id} className="mini-stat" style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13.5, fontWeight: 600 }}>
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
                <span className="muted">
                  {v.owner_seen_at
                    ? `Owner read the notice ${formatDateTime(v.owner_seen_at)}`
                    : 'Owner has not opened the notice yet'}
                </span>
                {v.resolution_notes && <span>Resolution: {v.resolution_notes}</span>}
                {canManage && v.status === 'open' && (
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
          <button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ModalActions({ saving, disabled = false, onClose, onSubmit, label, danger = false }) {
  return (
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
      <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={saving || disabled} onClick={onSubmit}>
        {saving ? 'Saving' : label}
      </button>
    </div>
  );
}

function PaymentModal({ paymentStart, tenant, pricing, onClose, onSaved }) {
  const [tier, setTier] = useState(tenant.subscription_tier === 'enterprise' ? 'enterprise' : 'pro');
  const [months, setMonths] = useState(1);
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const price = pricing.plans[tier];
  const monthly = pricing.vatMode === 'added' ? price.net : price.total;
  const { total, vat } = priceWithVat(monthly * months, pricing);
  const billingMonth = paymentStart.slice(0, 7);
  const [year, month] = billingMonth.split('-').map(Number);
  const monthLabel = (offset) => new Date(year, month - 1 + offset, 1)
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await api.recordPayment(tenant.id, {
        tier,
        billingMonth,
        months,
        amount: total,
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
    <Modal title="Record payment" onClose={onClose}>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="grid-2" style={{ gap: '0 12px' }}>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-plan">Plan</label>
          <select id="pay-plan" className="form-select" value={tier} disabled={tenant.subscription_tier !== 'free'} onChange={(e) => setTier(e.target.value)}>
            <option value="pro">Pro · {formatCurrency(pricing.plans.pro.total)}/mo</option>
            <option value="enterprise">Enterprise · {formatCurrency(pricing.plans.enterprise.total)}/mo</option>
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-start">First unpaid month</label>
          <input id="pay-start" className="form-input" readOnly value={monthLabel(0)} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-months">Last month to pay</label>
          <select id="pay-months" className="form-select" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, i) => (
              <option key={i} value={i + 1}>{monthLabel(i)} ({i + 1} {i ? 'months' : 'month'})</option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="pay-amount">Amount paid (₱)</label>
          <input id="pay-amount" className="form-input" readOnly value={total.toFixed(2)} />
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
        Covers {months} {months === 1 ? 'month' : 'consecutive months'} starting {formatDate(paymentStart)}.
        {' '}{formatCurrency(total)} including {formatCurrency(vat)} VAT
        {tenant.suspension_reason === 'non_payment' && ' · reactivates the store'}
      </div>
      <ModalActions saving={saving} disabled={total <= 0} onClose={onClose} onSubmit={submit} label="Record payment" />
    </Modal>
  );
}

function ViolationModal({ tenant, policies, violations, onClose, onSaved }) {
  // Retired rules stay on old records but can't be recorded again.
  const rules = (policies?.violations || []).filter((r) => r.active !== false);
  const penalties = policies?.penalties || {};
  const windowMonths = policies?.violationWindowMonths || 12;
  const [ruleCode, setRuleCode] = useState(rules[0]?.code || '');
  const [details, setDetails] = useState('');
  const [applyAction, setApplyAction] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const rule = rules.find((r) => r.code === ruleCode);
  const offenseNumber = useMemo(() => {
    const since = new Date();
    since.setMonth(since.getMonth() - windowMonths);
    return violations.filter((v) => v.rule_code === ruleCode && new Date(v.created_at).getTime() >= since.getTime()).length + 1;
  }, [violations, ruleCode, windowMonths]);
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
    <Modal title="Record violation" onClose={onClose}>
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
                <span className={`badge plain ${i + 1 === Math.min(offenseNumber, rule.penalties.length) ? 'badge-red' : 'badge-gray'}`}>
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
        <p className="muted" style={{ marginTop: 6 }}>
          The owner gets a notice in the owner app with the rule, the penalty and this text.
        </p>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={applyAction} onChange={(e) => setApplyAction(e.target.checked)} />
        Apply the penalty now
      </label>
      {penaltyKey && (
        <div className={applyAction && penaltyKey !== 'warning' ? 'warn-panel' : 'note-panel'} style={{ marginBottom: 12 }}>
          Offense #{offenseNumber} in {windowMonths} months · <strong>{penalties[penaltyKey]?.label}</strong>
          {applyAction ? '' : ' (not applied)'}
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
        <p className="muted" style={{ marginTop: 6 }}>
          The owner gets a notice that this violation is resolved, with these notes.
        </p>
      </div>
      {canLift && (
        <label className="check-row">
          <input type="checkbox" checked={liftSuspension} onChange={(e) => setLiftSuspension(e.target.checked)} />
          Lift the penalty and reactivate the store now
        </label>
      )}
      <ModalActions saving={saving} onClose={onClose} onSubmit={submit} label="Resolve" />
    </Modal>
  );
}
