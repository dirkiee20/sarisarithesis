'use client';
import { useState } from 'react';
import Icon from './Icon';
import { useAuth } from '@/lib/auth-context';

/** Only super admins may change stores, plans and settings. */
export function useCanManage() {
  const { admin } = useAuth();
  return (admin?.role || 'super_admin') === 'super_admin';
}

export function Modal({ title, onClose, wide, children, actions }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">{title}</div>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

/**
 * Asks for a written reason (and optionally a typed confirmation) before an
 * action. The reason goes to the activity history and the audit log.
 */
export function ReasonModal({
  title,
  description,
  label = 'Reason',
  placeholder,
  minLength = 5,
  confirmText,
  confirmLabel = 'Confirm',
  danger,
  onSubmit,
  onClose,
}) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = reason.trim().length >= minLength && (!confirmText || typed.trim() === confirmText.trim());

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await onSubmit(reason.trim(), typed.trim());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={!ready || busy} onClick={submit}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      {description && <p className="muted" style={{ marginBottom: 12 }}>{description}</p>}
      <div className="form-group">
        <label className="form-label">{label}</label>
        <textarea
          className="form-input"
          rows={3}
          value={reason}
          placeholder={placeholder}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>At least {minLength} characters. It is kept in the audit log.</p>
      </div>
      {confirmText && (
        <div className="form-group">
          <label className="form-label">Type <strong>{confirmText}</strong> to confirm</label>
          <input className="form-input" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </div>
      )}
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}

export function Kpis({ items }) {
  return (
    <div className="kpi-grid">
      {items.map((kpi) => (
        <div key={kpi.label} className={`kpi-card ${kpi.alert ? 'alert' : ''}`}>
          <div className="kpi-value">{kpi.value}</div>
          <div className="kpi-label">{kpi.label}</div>
        </div>
      ))}
    </div>
  );
}

export function Loading() {
  return (
    <div className="card">
      <div className="spinner" style={{ margin: '24px auto' }} />
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          className={`tab ${value === t.key ? 'active' : ''}`}
          onClick={() => onChange(t.key)}
        >
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export const HEALTH_BADGES = {
  ok: { label: 'Working', badge: 'badge-green' },
  warning: { label: 'Needs a look', badge: 'badge-amber' },
  down: { label: 'Down', badge: 'badge-red' },
  unknown: { label: 'Not measured', badge: 'badge-gray' },
};

export const SUBSCRIBER_BADGES = {
  active: 'badge-green',
  past_due: 'badge-amber',
  suspended: 'badge-red',
  expired: 'badge-red',
  inactive: 'badge-gray',
  closed: 'badge-gray',
  archived: 'badge-gray',
};

export const TICKET_STATUS = {
  open: { label: 'Open', badge: 'badge-amber' },
  assigned: { label: 'Assigned', badge: 'badge-blue' },
  in_progress: { label: 'In progress', badge: 'badge-blue' },
  awaiting_customer: { label: 'Awaiting customer', badge: 'badge-purple' },
  resolved: { label: 'Resolved', badge: 'badge-green' },
  closed: { label: 'Closed', badge: 'badge-gray' },
};

export const TICKET_PRIORITY = {
  urgent: { label: 'Urgent', badge: 'badge-red' },
  high: { label: 'High', badge: 'badge-amber' },
  medium: { label: 'Medium', badge: 'badge-blue' },
  low: { label: 'Low', badge: 'badge-gray' },
};

export const TICKET_CATEGORY = {
  billing: 'Billing',
  technical: 'Technical',
  account: 'Account',
  subscription: 'Subscription',
  general: 'General',
};

export const TICKET_SOURCES = {
  owner_app: 'Owner app',
  customer_portal: 'Customer portal',
  website: 'Website',
  forgot_password: 'Forgot password',
};
