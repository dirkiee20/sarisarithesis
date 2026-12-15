'use client';

import { useEffect, useState } from 'react';
import { useCanManage } from '@/components/ui';
import api from '@/lib/api';
import Icon from '@/components/Icon';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';

const PLAN_NAMES = { free: 'Free', pro: 'Pro', enterprise: 'Enterprise' };
const planName = (tier) => PLAN_NAMES[tier] || tier || '';

/**
 * What a payment is for, from the purpose the server recorded when the owner
 * sent it: a new subscription, a renewal, an upgrade or a downgrade.
 */
export function paymentPurpose(s) {
  const to = planName(s.tier);
  const from = planName(s.from_tier);
  const months = `${s.months} month${Number(s.months) === 1 ? '' : 's'}`;
  switch (s.purpose) {
    case 'new':
      return { label: 'New subscription', badge: 'badge-blue', detail: `${to} · ${months}`, sentence: `a new ${to} subscription` };
    case 'renewal':
      return { label: 'Renewal', badge: 'badge-green', detail: `${to} · ${months}`, sentence: `renewing ${to}` };
    case 'upgrade':
      return { label: 'Upgrade', badge: 'badge-purple', detail: `${from ? `${from} → ` : ''}${to} · ${months}`, sentence: `upgrading ${from ? `from ${from} ` : ''}to ${to}` };
    case 'downgrade':
      return { label: 'Downgrade', badge: 'badge-amber', detail: `${from ? `${from} → ` : ''}${to} · ${months}`, sentence: `downgrading ${from ? `from ${from} ` : ''}to ${to}` };
    default:
      return { label: 'Payment', badge: 'badge-gray', detail: `${to} · ${months}`, sentence: `the ${to} plan` };
  }
}

/**
 * Payments owners sent from the app, waiting for an admin to check the
 * reference against GCash or the bank. Confirming records the payment
 * (moves the due date, reactivates a suspended store); rejecting needs a reason
 * the owner will see.
 */
export default function PaymentSubmissions({ submissions, onChanged, showStore = true, title = 'Payments to confirm' }) {
  const canManage = useCanManage();
  const [busy, setBusy] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [error, setError] = useState('');

  const confirm = async (s) => {
    if (!window.confirm(`Confirm ${formatCurrency(s.amount)} from ${s.business_name || 'this store'} for ${paymentPurpose(s).sentence} (ref ${s.reference})?`)) return;
    setBusy(s.id);
    setError('');
    try {
      await api.confirmPaymentSubmission(s.id);
      onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const pending = submissions.filter((s) => s.status === 'pending');

  return (
    <div className="card flush section">
      <div className="card-header" style={{ paddingBottom: 14 }}>
        <div className="card-title">{title}</div>
        <span className={`badge plain ${pending.length ? 'badge-amber' : 'badge-gray'}`}>{pending.length} waiting</span>
      </div>
      {error && <div className="error-banner" style={{ margin: '0 20px 12px' }}>{error}</div>}
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Sent</th>
              {showStore && <th>Store</th>}
              <th>Purpose</th>
              <th>Method</th>
              <th>Reference</th>
              <th>Screenshot</th>
              <th>Paid on</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {pending.length === 0 ? (
              <tr>
                <td colSpan={showStore ? 9 : 8} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                  No payments waiting
                </td>
              </tr>
            ) : (
              pending.map((s) => (
                <tr key={s.id}>
                  <td className="muted">{formatDateTime(s.created_at)}</td>
                  {showStore && (
                    <td>
                      <div className="cell-title">{s.business_name}</div>
                      <div className="cell-sub" style={{ textTransform: 'capitalize' }}>
                        {s.current_tier} · {s.subscription_status}
                      </div>
                    </td>
                  )}
                  <td>
                    <span className={`badge plain ${paymentPurpose(s).badge}`}>{paymentPurpose(s).label}</span>
                    <div className="cell-sub">{paymentPurpose(s).detail}</div>
                  </td>
                  <td style={{ textTransform: 'capitalize' }}>{s.method}</td>
                  <td><code>{s.reference}</code></td>
                  <td>
                    {s.has_receipt ? (
                      <button className="btn btn-ghost btn-xs" onClick={() => setViewing(s)}>
                        <Icon name="image" size={14} /> View
                      </button>
                    ) : (
                      <span className="muted" title="Sent from an older app version or without a screenshot">None</span>
                    )}
                  </td>
                  <td className="muted">{formatDate(s.paid_on)}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(s.amount)}</td>
                  <td>
                    <div className="cell-actions">
                      <button className="btn btn-ghost btn-xs" disabled={!canManage || busy === s.id} onClick={() => setRejecting(s)}>
                        Reject
                      </button>
                      <button className="btn btn-primary btn-xs" disabled={!canManage || busy === s.id} onClick={() => confirm(s)}>
                        {busy === s.id ? 'Confirming' : 'Confirm'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {viewing && (
        <ReceiptModal
          submission={viewing}
          busy={busy === viewing.id}
          canManage={canManage}
          onClose={() => setViewing(null)}
          onConfirm={async () => { await confirm(viewing); setViewing(null); }}
          onReject={() => { setRejecting(viewing); setViewing(null); }}
        />
      )}
      {rejecting && (
        <RejectModal
          submission={rejecting}
          onClose={() => setRejecting(null)}
          onDone={() => {
            setRejecting(null);
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

function ReceiptModal({ submission, canManage, busy, onClose, onConfirm, onReject }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let objectUrl = '';
    let cancelled = false;
    api.getPaymentReceiptUrl(submission.id)
      .then((u) => { objectUrl = u; if (!cancelled) setUrl(u); else URL.revokeObjectURL(u); })
      .catch((err) => !cancelled && setError(err.message));
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [submission.id]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Payment screenshot">
        <div className="modal-header">
          <div className="modal-title">Payment screenshot</div>
          <button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="muted" style={{ marginBottom: 12 }}>
          {submission.business_name ? `${submission.business_name} · ` : ''}
          {paymentPurpose(submission).label}: {paymentPurpose(submission).detail} ·{' '}
          {formatCurrency(submission.amount)} · <span style={{ textTransform: 'capitalize' }}>{submission.method}</span> · ref <code>{submission.reference}</code>
          {submission.paid_on ? ` · paid ${formatDate(submission.paid_on)}` : ''}
        </div>
        <div className="receipt-frame">
          {error ? <div className="error-banner">{error}</div>
            : url ? (
              <a href={url} target="_blank" rel="noreferrer" title="Open full size">
                <img src={url} alt={`Receipt for reference ${submission.reference}`} />
              </a>
            ) : <div className="spinner" />}
        </div>
        <div className="muted" style={{ margin: '10px 0 4px' }}>
          Check that the amount, reference number and receiving account match before confirming.
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onReject} disabled={!canManage || busy}>Reject</button>
          <button className="btn btn-primary" onClick={onConfirm} disabled={!canManage || busy}>{busy ? 'Confirming' : 'Confirm payment'}</button>
        </div>
      </div>
    </div>
  );
}

const REASONS = [
  'We could not find this reference number.',
  'The amount received does not match.',
  'The payment was sent to the wrong account.',
];

function RejectModal({ submission, onClose, onDone }) {
  const [reason, setReason] = useState(REASONS[0]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    if (!reason.trim()) {
      setError('Tell the owner why, so they can fix it.');
      return;
    }
    setSaving(true);
    try {
      await api.rejectPaymentSubmission(submission.id, reason.trim());
      onDone();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Reject payment">
        <div className="modal-header">
          <div className="modal-title">Reject payment</div>
          <button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
        <div className="muted" style={{ marginBottom: 14 }}>
          {paymentPurpose(submission).label} ({paymentPurpose(submission).detail}) · {formatCurrency(submission.amount)} · {submission.method} · ref {submission.reference}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {REASONS.map((r) => (
            <button key={r} className={`btn btn-xs ${reason === r ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setReason(r)}>
              {r.replace(/\.$/, '')}
            </button>
          ))}
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="reject-reason">Reason (shown to the owner)</label>
          <textarea id="reject-reason" className="form-input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-danger" disabled={saving} onClick={submit}>{saving ? 'Saving' : 'Reject payment'}</button>
        </div>
      </div>
    </div>
  );
}
