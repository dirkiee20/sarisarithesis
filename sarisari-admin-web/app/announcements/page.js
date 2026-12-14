'use client';

import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import { Modal, Kpis, Tabs, useCanManage } from '@/components/ui';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const AUDIENCES = {
  all: 'All stores',
  free: 'Free plan stores',
  pro: 'Pro plan stores',
  enterprise: 'Enterprise plan stores',
  selected: 'Chosen stores',
};
const PRIORITIES = {
  normal: { label: 'Normal', badge: 'badge-gray' },
  important: { label: 'Important', badge: 'badge-amber' },
  critical: { label: 'Critical', badge: 'badge-red' },
};
const DISPLAYS = {
  both: 'Notification and banner',
  notification: 'Notification only',
  banner: 'Banner only',
};
const STATUS = {
  active: { label: 'Showing', badge: 'badge-green' },
  scheduled: { label: 'Scheduled', badge: 'badge-blue' },
  expired: { label: 'Expired', badge: 'badge-gray' },
  ended: { label: 'Ended', badge: 'badge-gray' },
};

// <input type="datetime-local"> works in the admin's own time zone.
const toLocalInput = (value) => {
  if (!value) return '';
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);

function StorePicker({ value, names, onChange }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [chosen, setChosen] = useState(() => value.map((id, i) => ({ id, name: names?.[i] || id })));

  useEffect(() => {
    if (search.trim().length < 2) {
      setResults([]);
      return undefined;
    }
    const timer = setTimeout(() => {
      api
        .getSubscribers({ search: search.trim(), limit: 10 })
        .then((r) => setResults(r.subscribers))
        .catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const set = (next) => {
    setChosen(next);
    onChange(next.map((s) => s.id));
  };

  return (
    <div className="form-group">
      <label className="form-label">Stores</label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
        {chosen.map((s) => (
          <span key={s.id} className="badge badge-blue">
            {s.name}{' '}
            <button style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => set(chosen.filter((c) => c.id !== s.id))} aria-label={`Remove ${s.name}`}>×</button>
          </span>
        ))}
        {chosen.length === 0 && <span className="muted">No store chosen yet.</span>}
      </div>
      <input className="form-input" placeholder="Search a store by name or owner email" value={search} onChange={(e) => setSearch(e.target.value)} />
      {results.length > 0 && (
        <div className="card flush" style={{ marginTop: 4, maxHeight: 180, overflowY: 'auto' }}>
          {results.map((r) => (
            <button
              key={r.tenant_id}
              className="btn btn-ghost btn-sm"
              style={{ display: 'block', width: '100%', textAlign: 'left' }}
              disabled={chosen.some((c) => c.id === r.tenant_id)}
              onClick={() => set([...chosen, { id: r.tenant_id, name: r.business_name }])}
            >
              {r.business_name} <span className="muted">· {r.owner_email} · {r.subscription_tier}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AnnouncementForm({ existing, types, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    title: existing?.title || '',
    type: existing?.type || 'general',
    audience: existing?.audience || 'all',
    tenantIds: existing?.tenant_ids || [],
    message: existing?.message || '',
    priority: existing?.priority || 'normal',
    display: existing?.display || 'both',
    publishAt: toLocalInput(existing?.publish_at),
    expiresAt: toLocalInput(existing?.expires_at),
    showInCashier: existing ? existing.show_in_cashier : false,
    cashierTouched: !!existing,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  // Maintenance and interruptions affect selling, so they go to cashiers too
  // unless the admin changes it.
  const setType = (type) =>
    setForm((f) => ({
      ...f,
      type,
      showInCashier: f.cashierTouched ? f.showInCashier : ['maintenance', 'interruption'].includes(type),
    }));

  const save = async () => {
    setBusy(true);
    setError('');
    const data = {
      title: form.title,
      type: form.type,
      audience: form.audience,
      tenantIds: form.audience === 'selected' ? form.tenantIds : [],
      message: form.message,
      priority: form.priority,
      display: form.display,
      publishAt: fromLocalInput(form.publishAt),
      expiresAt: fromLocalInput(form.expiresAt),
      showInCashier: form.showInCashier,
    };
    try {
      if (existing) await api.updateAnnouncement(existing.id, data);
      else await api.createAnnouncement(data);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title={existing ? 'Edit announcement' : 'New announcement'}
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || form.title.trim().length < 3 || form.message.trim().length < 5} onClick={save}>
            {busy ? 'Saving…' : existing ? 'Save changes' : form.publishAt && new Date(form.publishAt) > new Date() ? 'Schedule' : 'Publish now'}
          </button>
        </>
      }
    >
      <div className="form-group">
        <label className="form-label">Title</label>
        <input className="form-input" maxLength={140} value={form.title} onChange={(e) => set('title', e.target.value)} />
      </div>
      <div className="grid-3">
        <div className="form-group">
          <label className="form-label">Type</label>
          <select className="form-select" value={form.type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Audience</label>
          <select className="form-select" value={form.audience} onChange={(e) => set('audience', e.target.value)}>
            {Object.entries(AUDIENCES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Priority</label>
          <select className="form-select" value={form.priority} onChange={(e) => set('priority', e.target.value)}>
            {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
      </div>
      {form.audience === 'selected' && (
        <StorePicker value={form.tenantIds} names={existing?.selected_names} onChange={(ids) => set('tenantIds', ids)} />
      )}
      <div className="form-group">
        <label className="form-label">Message</label>
        <textarea className="form-input" rows={5} maxLength={4000} value={form.message} onChange={(e) => set('message', e.target.value)} />
      </div>
      <div className="grid-3">
        <div className="form-group">
          <label className="form-label">Publish</label>
          <input type="datetime-local" className="form-input" value={form.publishAt} onChange={(e) => set('publishAt', e.target.value)} />
          <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>Empty means now.</p>
        </div>
        <div className="form-group">
          <label className="form-label">Expires</label>
          <input type="datetime-local" className="form-input" value={form.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />
          <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>Empty means it shows until you end it.</p>
        </div>
        <div className="form-group">
          <label className="form-label">Show as</label>
          <select className="form-select" value={form.display} onChange={(e) => set('display', e.target.value)}>
            {Object.entries(DISPLAYS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={form.showInCashier}
          onChange={(e) => setForm((f) => ({ ...f, showInCashier: e.target.checked, cashierTouched: true }))}
        />
        Also show in the cashier app (for notices that affect selling or sync)
      </label>
      {error && <div className="error-banner" style={{ marginTop: 12 }}>{error}</div>}
    </Modal>
  );
}

function ReadersModal({ announcement, onClose }) {
  const [readers, setReaders] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.getAnnouncementReaders(announcement.id).then((r) => setReaders(r.readers)).catch((err) => setError(err.message));
  }, [announcement.id]);
  return (
    <Modal title={`Read by ${announcement.read_count} of ${announcement.audience_count} stores`} onClose={onClose}>
      {error && <div className="error-banner">{error}</div>}
      {!readers ? (
        <div className="spinner" style={{ margin: '24px auto' }} />
      ) : readers.length === 0 ? (
        <p className="muted">No store has opened it yet.</p>
      ) : (
        <div className="table-wrapper" style={{ maxHeight: 360, overflowY: 'auto' }}>
          <table>
            <thead><tr><th>Store</th><th>Opened by</th><th>When</th></tr></thead>
            <tbody>
              {readers.map((r) => (
                <tr key={r.tenant_id}>
                  <td>{r.business_name}</td>
                  <td>{r.read_by || <span className="muted">—</span>}</td>
                  <td>{formatDateTime(r.read_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export default function AnnouncementsPage() {
  const canManage = useCanManage();
  const [data, setData] = useState({ announcements: [], types: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('current');
  const [editing, setEditing] = useState(null);
  const [readers, setReaders] = useState(null);

  const load = async () => {
    try {
      setData(await api.getAnnouncements());
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const end = async (a) => {
    if (!window.confirm(`End "${a.title}" now? It stops showing to every store.`)) return;
    try {
      await api.endAnnouncement(a.id);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const list = data.announcements;
  const current = list.filter((a) => a.status === 'active' || a.status === 'scheduled');
  const past = list.filter((a) => a.status === 'expired' || a.status === 'ended');
  const shown = tab === 'current' ? current : past;
  const showing = list.filter((a) => a.status === 'active');
  const reach = showing.reduce((s, a) => s + a.audience_count, 0);
  const reads = showing.reduce((s, a) => s + a.read_count, 0);

  return (
    <AppShell
      title="Announcements"
      actions={
        canManage && (
          <button className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>
            <Icon name="megaphone" size={14} /> New announcement
          </button>
        )
      }
    >
      <Kpis
        items={[
          { label: 'Showing now', value: showing.length },
          { label: 'Scheduled', value: list.filter((a) => a.status === 'scheduled').length },
          { label: 'Stores reached by current notices', value: reach },
          { label: 'Read rate of current notices', value: reach ? `${Math.round((reads / reach) * 100)}%` : '—' },
        ]}
      />
      <Tabs
        tabs={[
          { key: 'current', label: 'Showing and scheduled', count: current.length },
          { key: 'past', label: 'Expired and ended', count: past.length },
        ]}
        value={tab}
        onChange={setTab}
      />
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="card flush">
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Announcement</th>
                <th>Audience</th>
                <th>Shows</th>
                <th>Read</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={6}><div className="empty-state"><p className="muted">No announcements here.</p></div></td></tr>
              ) : (
                shown.map((a) => (
                  <tr key={a.id}>
                    <td style={{ maxWidth: 360 }}>
                      <div className="cell-title">
                        {a.title} <span className={`badge ${PRIORITIES[a.priority]?.badge}`}>{PRIORITIES[a.priority]?.label}</span>
                      </div>
                      <div className="cell-sub">
                        {a.typeLabel} · {DISPLAYS[a.display]}
                        {a.show_in_cashier && ' · cashier app too'}
                      </div>
                    </td>
                    <td>
                      {AUDIENCES[a.audience]}
                      {a.audience === 'selected' && (
                        <div className="cell-sub">{(a.selected_names || []).slice(0, 3).join(', ')}{a.selected_names?.length > 3 ? ` and ${a.selected_names.length - 3} more` : ''}</div>
                      )}
                      <div className="cell-sub">{a.audience_count} stores</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div>From {formatDateTime(a.publish_at)}</div>
                      <div className="cell-sub">{a.expires_at ? `Until ${formatDateTime(a.expires_at)}` : 'No end date'}</div>
                    </td>
                    <td>
                      <button className="btn btn-ghost btn-xs" onClick={() => setReaders(a)}>
                        {a.read_count} of {a.audience_count}
                      </button>
                    </td>
                    <td><span className={`badge ${STATUS[a.status]?.badge}`}>{STATUS[a.status]?.label}</span></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canManage && a.status !== 'ended' && (
                        <>
                          <button className="btn btn-ghost btn-xs" onClick={() => setEditing(a)}>Edit</button>{' '}
                          {a.status !== 'expired' && (
                            <button className="btn btn-danger btn-xs" onClick={() => end(a)}>End now</button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
        Announcements show in the Owner app&apos;s notifications and, when chosen, as a banner on its dashboard. Archived stores don&apos;t receive them.
      </p>

      {editing && (
        <AnnouncementForm
          existing={editing === 'new' ? null : editing}
          types={data.types}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {readers && <ReadersModal announcement={readers} onClose={() => setReaders(null)} />}
    </AppShell>
  );
}
