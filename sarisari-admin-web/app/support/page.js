'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const STATUS = {
  open: { label: 'Open', badge: 'badge-amber' },
  in_progress: { label: 'In progress', badge: 'badge-blue' },
  resolved: { label: 'Resolved', badge: 'badge-green' },
};

const TOPICS = {
  password_reset: 'Password reset',
  billing: 'Billing',
  account: 'Account',
  downloads: 'Downloads',
  general: 'General',
};

const TABS = [
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'resolved', label: 'Resolved' },
  { key: '', label: 'All' },
];

export default function SupportPage() {
  const [tab, setTab] = useState('open');
  const [requests, setRequests] = useState([]);
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const [link, setLink] = useState(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getSupportRequests(tab);
      setRequests(data.requests || []);
      setCounts(data.counts || {});
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [tab]);

  const setStatus = async (r, status) => {
    setBusy(r.id);
    setError('');
    try {
      await api.setSupportStatus(r.id, status);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const makeLink = async (r) => {
    setBusy(r.id);
    setError('');
    try {
      const data = await api.createResetLink(r.id);
      setLink(data);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const total = (counts.open || 0) + (counts.in_progress || 0) + (counts.resolved || 0);

  return (
    <AppShell title="Support">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key || 'all'}
            role="tab"
            aria-selected={tab === t.key}
            className={`tab ${tab === t.key ? 'active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
            <span className="tab-count">{t.key ? counts[t.key] || 0 : total}</span>
          </button>
        ))}
      </div>

      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

      {loading ? (
        <div className="card"><div className="spinner" style={{ margin: '24px auto' }} /></div>
      ) : requests.length === 0 ? (
        <div className="card">
          <div className="empty-state">
            <h3>No {tab ? STATUS[tab].label.toLowerCase() : ''} requests</h3>
            <p className="muted">Messages from the website Contact page, the customer portal and Forgot password show up here.</p>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {requests.map((r) => (
            <div key={r.id} className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <div className="cell-title" style={{ fontSize: 15 }}>{r.subject}</div>
                  <div className="cell-sub">
                    {r.name} · {r.email}
                    {r.business_name ? (
                      <> · <Link href={`/tenants/${r.tenant_id}`}>{r.business_name}</Link></>
                    ) : null}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <span className="badge badge-gray">{TOPICS[r.topic] || r.topic}</span>
                  <span className={`badge ${STATUS[r.status]?.badge || 'badge-gray'}`}>{STATUS[r.status]?.label || r.status}</span>
                </div>
              </div>

              <p style={{ margin: '12px 0', whiteSpace: 'pre-wrap', color: 'var(--text-secondary)' }}>{r.message}</p>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="muted" style={{ fontSize: 13 }}>{formatDateTime(r.created_at)}</span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {r.has_account && r.status !== 'resolved' && ['password_reset', 'account'].includes(r.topic) && (
                    <button className="btn btn-ghost btn-sm" disabled={busy === r.id} onClick={() => makeLink(r)}>
                      Create reset link
                    </button>
                  )}
                  {r.status === 'open' && (
                    <button className="btn btn-ghost btn-sm" disabled={busy === r.id} onClick={() => setStatus(r, 'in_progress')}>
                      Mark in progress
                    </button>
                  )}
                  {r.status !== 'resolved' ? (
                    <button className="btn btn-primary btn-sm" disabled={busy === r.id} onClick={() => setStatus(r, 'resolved')}>
                      Resolve
                    </button>
                  ) : (
                    <button className="btn btn-ghost btn-sm" disabled={busy === r.id} onClick={() => setStatus(r, 'open')}>
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {link && <ResetLinkModal link={link} onClose={() => setLink(null)} />}
    </AppShell>
  );
}

function ResetLinkModal({ link, onClose }) {
  const [copied, setCopied] = useState(false);
  const full = link.url.startsWith('/') ? null : link.url;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">Reset link for {link.name}</div>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
        <p className="muted" style={{ marginBottom: 12 }}>
          Send this link to {link.email} by text, Messenger or email. It works once and expires{' '}
          {formatDateTime(link.expiresAt)}. Creating another link cancels this one.
        </p>
        <div className="form-group">
          <input className="form-input" readOnly value={link.url} onFocus={(event) => event.target.select()} />
          {!full && (
            <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>
              Put the website address in front of this path. Set WEBSITE_URL on the backend to get a full link.
            </p>
          )}
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
          <button className="btn btn-primary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
      </div>
    </div>
  );
}
