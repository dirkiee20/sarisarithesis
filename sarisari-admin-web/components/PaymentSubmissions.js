'use client';

import { useState } from 'react';
import api from '@/lib/api';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';

/**
 * Payments owners sent from the app, waiting for an admin to check the
 * reference against GCash or the bank. Confirming records the payment
 * (moves the due date, reactivates a suspended store); rejecting needs a reason
 * the owner will see.
 */
export default function PaymentSubmissions({ submissions, onChanged, showStore = true, title = 'Payments to confirm' }) {
  const [busy, setBusy] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [error, setError] = useState('');

  const confirm = async (s) => {
    if (!window.confirm(`Confirm ${formatCurrency(s.amount)} from ${s.business_name || 'this store'} (ref ${s.reference})?`)) return;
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
    <div className="card" style={{ marginBottom: 20 }}>
      <div className="card-header">
        <div>
          <div className="card-title">{title}</div>
          <div className="card-subtitle">
            Sent from the owner app · check the reference in GCash or the bank before confirming
          </div>
        </div>
        <span className={`badge ${pending.length ? 'badge-amber' : 'badge-gray'}`}>{pending.length} waiting</span>
      </div>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Sent</th>
              {showStore && <th>Store</th>}
              <th>Plan</th>
              <th>Method</th>
              <th>Reference</th>
              <th>Paid on</th>
              <th className="num">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {pending.length === 0 ? (
              <tr>
                <td colSpan={showStore ? 8 : 7} className="muted" style={{ textAlign: 'center', padding: 28 }}>
                  No payments waiting.
                </td>
              </tr>
            ) : (
              pending.map((s) => (
                <tr key={s.id}>
                  <td className="muted">{formatDateTime(s.created_at)}</td>
                  {showStore && (
                    <td>
                      <div style={{ fontWeight: 600 }}>{s.business_name}</div>
                      <div className="muted" style={{ fontSize: 11.5, textTransform: 'capitalize' }}>
                        now {s.current_tier} · {s.subscription_status}
                      </div>
                    </td>
                  )}
                  <td style={{ textTransform: 'capitalize' }}>{s.tier} · {s.months} mo</td>
                  <td style={{ textTransform: 'capitalize' }}>{s.method}</td>
                  <td><code>{s.reference}</code></td>
                  <td className="muted">{formatDate(s.paid_on)}</td>
                  <td className="num" style={{ fontWeight: 700 }}>{formatCurrency(s.amount)}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <button className="btn btn-primary btn-xs" disabled={busy === s.id} onClick={() => confirm(s)}>
                      {busy === s.id ? '...' : 'Confirm'}
                    </button>{' '}
                    <button className="btn btn-ghost btn-xs" disabled={busy === s.id} onClick={() => setRejecting(s)}>
                      Reject
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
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
          <button className="modal-close" onClick={onClose} aria-label="Close">x</button>
        </div>
        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
        <div className="note-panel" style={{ marginBottom: 12 }}>
          {formatCurrency(submission.amount)} by {submission.method}, ref {submission.reference}. The owner sees this
          reason in the app and can send the payment again.
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
          {REASONS.map((r) => (
            <button key={r} className={`btn btn-xs ${reason === r ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setReason(r)}>
              {r.replace(/\.$/, '')}
            </button>
          ))}
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="reject-reason">Reason shown to the owner</label>
          <textarea id="reject-reason" className="form-input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-danger" disabled={saving} onClick={submit}>{saving ? 'Saving...' : 'Reject payment'}</button>
        </div>
      </div>
    </div>
  );
}
