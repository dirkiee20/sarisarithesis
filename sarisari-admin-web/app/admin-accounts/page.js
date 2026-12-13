'use client';

import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import { Modal, Loading, useCanManage } from '@/components/ui';
import api from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';

const ROLES = {
  super_admin: { label: 'Super admin', badge: 'badge-purple', help: 'Manages stores, plans, settings, backups and other admins.' },
  support: { label: 'Support', badge: 'badge-blue', help: 'Reads everything; answers tickets and creates reset links. Cannot change stores, plans or settings.' },
};

function AddAdminModal({ onClose, onSaved }) {
  const [form, setForm] = useState({ fullName: '', email: '', role: 'support', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.createAdminAccount(form);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Add an admin"
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Adding…' : 'Add admin'}</button>
        </>
      }
    >
      <div className="form-group">
        <label className="form-label">Full name</label>
        <input className="form-input" value={form.fullName} onChange={(e) => set('fullName', e.target.value)} />
      </div>
      <div className="form-group">
        <label className="form-label">Email</label>
        <input className="form-input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
      </div>
      <div className="form-group">
        <label className="form-label">Role</label>
        <select className="form-select" value={form.role} onChange={(e) => set('role', e.target.value)}>
          {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>{ROLES[form.role].help}</p>
      </div>
      <div className="form-group">
        <label className="form-label">First password</label>
        <input className="form-input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => set('password', e.target.value)} />
        <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
          At least 10 characters with letters and numbers. Give it to them in person; they change it from this page after signing in.
        </p>
      </div>
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}

function PasswordModal({ onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const save = async () => {
    if (next !== repeat) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.changeMyPassword(current, next);
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Change my password"
      onClose={onClose}
      actions={
        done ? (
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        ) : (
          <>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !current || !next} onClick={save}>{busy ? 'Saving…' : 'Change password'}</button>
          </>
        )
      }
    >
      {done ? (
        <p>Your password is changed. Use it the next time you sign in.</p>
      ) : (
        <>
          <div className="form-group">
            <label className="form-label">Current password</label>
            <input className="form-input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">New password</label>
            <input className="form-input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label">New password again</label>
            <input className="form-input" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </div>
          {error && <div className="error-banner">{error}</div>}
        </>
      )}
    </Modal>
  );
}

export default function AdminAccountsPage() {
  const canManage = useCanManage();
  const { admin } = useAuth();
  const [accounts, setAccounts] = useState(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);

  const load = async () => {
    try {
      setAccounts((await api.getAdminAccounts()).accounts);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const change = async (account, data, question) => {
    if (question && !window.confirm(question)) return;
    try {
      await api.updateAdminAccount(account.id, data);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <AppShell
      title="Admin Accounts"
      actions={
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={() => setModal('password')}>Change my password</button>
          {canManage && <button className="btn btn-primary btn-sm" onClick={() => setModal('add')}>Add admin</button>}
        </div>
      }
    >
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      {!accounts ? (
        !error && <Loading />
      ) : (
        <div className="card flush">
          <div className="table-wrapper">
            <table>
              <thead><tr><th>Admin</th><th>Role</th><th>Last sign-in</th><th>Added</th><th>Status</th><th /></tr></thead>
              <tbody>
                {accounts.map((a) => {
                  const me = a.id === admin?.id;
                  return (
                    <tr key={a.id}>
                      <td>
                        <div className="cell-title">{a.full_name}{me && <span className="muted"> (you)</span>}</div>
                        <div className="cell-sub">{a.email}</div>
                      </td>
                      <td>
                        {canManage && !me && a.is_active ? (
                          <select
                            className="form-select"
                            value={a.role}
                            onChange={(e) => change(a, { role: e.target.value }, `Change ${a.full_name} to ${ROLES[e.target.value].label}?`)}
                          >
                            {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                          </select>
                        ) : (
                          <span className={`badge ${ROLES[a.role]?.badge}`}>{ROLES[a.role]?.label || a.role}</span>
                        )}
                      </td>
                      <td>{a.last_login_at ? formatDateTime(a.last_login_at) : <span className="muted">Never</span>}</td>
                      <td>
                        {formatDateTime(a.created_at)}
                        {a.created_by_name && <div className="cell-sub">by {a.created_by_name}</div>}
                      </td>
                      <td><span className={`badge ${a.is_active ? 'badge-green' : 'badge-gray'}`}>{a.is_active ? 'Active' : 'Turned off'}</span></td>
                      <td>
                        {canManage && !me && (
                          a.is_active ? (
                            <button className="btn btn-danger btn-xs" onClick={() => change(a, { isActive: false }, `Turn off ${a.full_name}? They are signed out and can no longer sign in.`)}>
                              Turn off
                            </button>
                          ) : (
                            <button className="btn btn-ghost btn-xs" onClick={() => change(a, { isActive: true })}>Turn on</button>
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
        Accounts are turned off, never deleted, so the audit log keeps who did what. There is always at least one active super admin.
      </p>
      {modal === 'add' && <AddAdminModal onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {modal === 'password' && <PasswordModal onClose={() => setModal(null)} />}
    </AppShell>
  );
}
