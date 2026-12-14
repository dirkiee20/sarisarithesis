'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import AppShell from '@/components/AppShell';
import { Modal, Kpis, Tabs, Loading, useCanManage } from '@/components/ui';
import api from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';

const REQUEST_STATUS = {
  pending: { label: 'Waiting for approval', badge: 'badge-amber' },
  approved: { label: 'Approved', badge: 'badge-blue' },
  rejected: { label: 'Rejected', badge: 'badge-gray' },
  completed: { label: 'Done', badge: 'badge-green' },
  cancelled: { label: 'Cancelled', badge: 'badge-gray' },
};
const KIND = { DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly' };

const ageText = (at) => {
  if (!at) return '—';
  const hours = (Date.now() - new Date(at).getTime()) / 3600000;
  if (hours < 1) return 'under an hour ago';
  if (hours < 48) return `${Math.floor(hours)} hours ago`;
  return `${Math.floor(hours / 24)} days ago`;
};

function RestoreTestModal({ backups, onClose, onSaved }) {
  const [form, setForm] = useState({ backupRef: backups[0]?.id || '', backupTakenAt: '', result: 'passed', method: '', notes: '', testedAt: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const fromRailway = backups.find((b) => b.id === form.backupRef);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.recordBackupTest({
        backupRef: form.backupRef.trim(),
        backupTakenAt: fromRailway ? fromRailway.createdAt : form.backupTakenAt ? new Date(form.backupTakenAt).toISOString() : null,
        result: form.result,
        method: form.method,
        notes: form.notes,
        testedAt: form.testedAt ? new Date(form.testedAt).toISOString() : undefined,
      });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Record a restore test"
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !form.backupRef.trim() || form.notes.trim().length < 10} onClick={save}>
            {busy ? 'Saving…' : 'Record result'}
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginBottom: 12 }}>
        Restore the backup into a separate database (never production), check that it opens and the numbers look right, then record what you found.
      </p>
      <div className="form-group">
        <label className="form-label">Backup tested</label>
        {backups.length > 0 ? (
          <select className="form-select" value={form.backupRef} onChange={(e) => set('backupRef', e.target.value)}>
            {backups.map((b) => <option key={b.id} value={b.id}>{b.name || b.id} · {formatDateTime(b.createdAt)}</option>)}
            <option value="">Another backup (type its name)</option>
          </select>
        ) : null}
        {(!backups.length || !form.backupRef || !fromRailway) && (
          <input className="form-input" style={{ marginTop: 6 }} placeholder="Backup name or file" value={fromRailway ? '' : form.backupRef} onChange={(e) => set('backupRef', e.target.value)} />
        )}
      </div>
      {!fromRailway && (
        <div className="form-group">
          <label className="form-label">When that backup was taken</label>
          <input type="datetime-local" className="form-input" value={form.backupTakenAt} onChange={(e) => set('backupTakenAt', e.target.value)} />
          <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>Needed if this backup is ever used as a recovery point.</p>
        </div>
      )}
      <div className="grid-2">
        <div className="form-group">
          <label className="form-label">Result</label>
          <select className="form-select" value={form.result} onChange={(e) => set('result', e.target.value)}>
            <option value="passed">Passed</option>
            <option value="failed">Failed</option>
          </select>
        </div>
        <div className="form-group">
          <label className="form-label">Tested on</label>
          <input type="datetime-local" className="form-input" value={form.testedAt} onChange={(e) => set('testedAt', e.target.value)} />
        </div>
      </div>
      <div className="form-group">
        <label className="form-label">How it was tested</label>
        <input className="form-input" placeholder="For example: restored to a staging database on Railway" value={form.method} onChange={(e) => set('method', e.target.value)} />
      </div>
      <div className="form-group">
        <label className="form-label">What you checked</label>
        <textarea className="form-input" rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Tables present, row counts compared, a store's sales totals matched…" />
      </div>
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}

function RecoveryRequestModal({ backups, verifications, onClose, onSaved }) {
  const points = [
    ...backups.map((b) => ({ ref: b.id, label: `${b.name || b.id} · ${formatDateTime(b.createdAt)} (Railway)`, at: b.createdAt })),
    ...verifications
      .filter((v) => v.result === 'passed' && v.backup_taken_at && !backups.some((b) => b.id === v.backup_ref))
      .map((v) => ({ ref: v.backup_ref, label: `${v.backup_ref} · ${formatDateTime(v.backup_taken_at)} (restore-tested)`, at: v.backup_taken_at })),
  ];
  const [ref, setRef] = useState(points[0]?.ref || '');
  const [scope, setScope] = useState('store');
  const [store, setStore] = useState(null);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [reason, setReason] = useState('');
  const [impact, setImpact] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const point = points.find((p) => p.ref === ref);

  useEffect(() => {
    if (search.trim().length < 2) return undefined;
    const timer = setTimeout(() => {
      api.getSubscribers({ search: search.trim(), limit: 8 }).then((r) => setResults(r.subscribers)).catch(() => setResults([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setImpact(null);
    if (!point || (scope === 'store' && !store)) return;
    api
      .assessRecoveryImpact({ recoveryPoint: point.at, scope, tenantId: store?.id })
      .then((r) => setImpact(r.impact))
      .catch((err) => setError(err.message));
  }, [ref, scope, store?.id]);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.createRecoveryRequest({ backupRef: ref, scope, tenantId: store?.id, reason: reason.trim() });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title="Request a recovery"
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={busy || !point || (scope === 'store' && !store) || reason.trim().length < 20 || !impact}
            onClick={save}
          >
            {busy ? 'Sending…' : 'Send for approval'}
          </button>
        </>
      }
    >
      {points.length === 0 ? (
        <div className="warn-panel">
          There is no verified recovery point. A recovery point must be a backup that Railway lists now, or one with a passed restore test recorded here.
        </div>
      ) : (
        <>
          <div className="grid-2">
            <div className="form-group">
              <label className="form-label">Recovery point</label>
              <select className="form-select" value={ref} onChange={(e) => setRef(e.target.value)}>
                {points.map((p) => <option key={p.ref} value={p.ref}>{p.label}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">What to recover</label>
              <select className="form-select" value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="store">One store</option>
                <option value="platform">The whole platform</option>
              </select>
            </div>
          </div>
          {scope === 'store' && (
            <div className="form-group">
              <label className="form-label">Store</label>
              {store ? (
                <div>
                  <strong>{store.name}</strong>{' '}
                  <button className="btn btn-ghost btn-xs" onClick={() => setStore(null)}>Change</button>
                </div>
              ) : (
                <>
                  <input className="form-input" placeholder="Search a store" value={search} onChange={(e) => setSearch(e.target.value)} />
                  {results.map((r) => (
                    <button key={r.tenant_id} className="btn btn-ghost btn-sm" style={{ display: 'block', width: '100%', textAlign: 'left' }} onClick={() => setStore({ id: r.tenant_id, name: r.business_name })}>
                      {r.business_name} <span className="muted">· {r.owner_email}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
          <div className="form-group">
            <label className="form-label">Why a recovery is needed</label>
            <textarea className="form-input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What was lost or damaged, when, and how it was found." />
          </div>
          <div className="card" style={{ background: 'var(--bg-elevated)' }}>
            <div className="card-title" style={{ marginBottom: 6 }}>Impact</div>
            {!impact ? (
              <p className="muted">{scope === 'store' && !store ? 'Choose a store to see what would be lost.' : 'Checking…'}</p>
            ) : (
              <>
                <p>
                  Going back to {formatDateTime(impact.recoveryPoint)} would undo <strong>{impact.totalRows}</strong> rows created or changed
                  since then{impact.affectedStores !== null ? `, across ${impact.affectedStores} store${impact.affectedStores === 1 ? '' : 's'}` : ''}.
                </p>
                {impact.tables.length > 0 && (
                  <p className="muted" style={{ fontSize: 12 }}>
                    {impact.tables.slice(0, 8).map((t) => `${t.table} ${t.rows}`).join(', ')}
                    {impact.tables.length > 8 ? ` and ${impact.tables.length - 8} more tables` : ''}
                  </p>
                )}
                <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>{impact.note}</p>
              </>
            )}
          </div>
        </>
      )}
      {error && <div className="error-banner" style={{ marginTop: 12 }}>{error}</div>}
    </Modal>
  );
}

function DecideModal({ request, action, onClose, onSaved }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const min = action === 'complete' ? 10 : action === 'cancel' ? 0 : 5;
  const titles = { approve: 'Approve recovery', reject: 'Reject recovery', complete: 'Mark recovery done', cancel: 'Cancel recovery request' };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.decideRecoveryRequest(request.id, action, note.trim());
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={titles[action]}
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Back</button>
          <button className={`btn ${action === 'reject' || action === 'cancel' ? 'btn-danger' : 'btn-primary'}`} disabled={busy || note.trim().length < min} onClick={save}>
            {busy ? 'Saving…' : titles[action]}
          </button>
        </>
      }
    >
      {action === 'approve' && (
        <p className="muted" style={{ marginBottom: 10 }}>
          Approving does not restore anything. It records that a second super admin checked the reason and the impact. The restore itself is done in Railway, then marked done here.
        </p>
      )}
      {action === 'complete' && (
        <p className="muted" style={{ marginBottom: 10 }}>Describe what was restored, where, and how you checked the result.</p>
      )}
      <textarea className="form-input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={action === 'cancel' ? 'Reason (optional)' : 'Note'} />
      {error && <div className="error-banner" style={{ marginTop: 12 }}>{error}</div>}
    </Modal>
  );
}

export default function BackupsPage() {
  const canManage = useCanManage();
  const { admin } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('backups');
  const [modal, setModal] = useState(null);

  const load = async () => {
    try {
      setData(await api.getBackups());
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };
  useEffect(() => {
    load();
  }, []);
  const done = () => {
    setModal(null);
    load();
  };

  if (!data) {
    return (
      <AppShell title="Backup & Recovery">
        {error ? <div className="error-banner">{error}</div> : <Loading />}
      </AppShell>
    );
  }

  const { railway } = data;
  const schedules = railway.schedules || [];
  const retention = schedules.map((s) => s.retentionDays).filter(Boolean);
  const openRequests = data.recoveryRequests.filter((r) => ['pending', 'approved'].includes(r.status)).length;

  return (
    <AppShell
      title="Backup & Recovery"
      actions={
        canManage && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setModal({ kind: 'test' })}>Record restore test</button>
            <button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'request' })}>Request recovery</button>
          </div>
        )
      }
    >
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      {!railway.connected && <div className="warn-panel" style={{ marginBottom: 12 }}>{railway.reason}</div>}
      {data.alerts.map((a, i) => (
        <div key={i} className={a.severity === 'critical' ? 'error-banner' : 'warn-panel'} style={{ marginBottom: 8 }}>{a.message}</div>
      ))}

      <Kpis
        items={[
          { label: 'Last successful backup', value: railway.connected ? ageText(data.latestBackup?.createdAt) : 'Not connected', alert: railway.connected && !data.latestBackup },
          { label: 'Backup schedule', value: !railway.connected ? '—' : schedules.length ? schedules.map((s) => KIND[s.kind] || s.kind).join(', ') : 'None', alert: railway.connected && !schedules.length },
          { label: 'Kept for', value: retention.length ? `${Math.max(...retention)} days` : '—' },
          { label: 'Last passed restore test', value: data.lastVerifiedAt ? ageText(data.lastVerifiedAt) : 'Never', alert: !data.lastVerifiedAt },
          { label: 'Open recovery requests', value: openRequests },
        ]}
      />

      <Tabs
        tabs={[
          { key: 'backups', label: 'Backups', count: railway.backups.length },
          { key: 'tests', label: 'Restore tests', count: data.verifications.length },
          { key: 'requests', label: 'Recovery requests', count: data.recoveryRequests.length },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'backups' && (
        <div className="card flush">
          <div className="card-toolbar">
            <div className="card-title">Backups in Railway</div>
            {railway.checkedAt && <span className="muted" style={{ fontSize: 12 }}>Checked {formatDateTime(railway.checkedAt)}</span>}
          </div>
          <div className="table-wrapper">
            <table>
              <thead><tr><th>Backup</th><th>Taken</th><th>Deleted by Railway on</th><th>Restore test</th></tr></thead>
              <tbody>
                {railway.backups.length === 0 ? (
                  <tr><td colSpan={4}><div className="empty-state"><p className="muted">{railway.connected ? 'Railway has no backups of the database.' : 'Not connected to Railway.'}</p></div></td></tr>
                ) : (
                  railway.backups.map((b) => {
                    const test = data.verifications.find((v) => v.backup_ref === b.id);
                    return (
                      <tr key={b.id}>
                        <td className="cell-title">{b.name || b.id}</td>
                        <td>{formatDateTime(b.createdAt)}</td>
                        <td>{b.expiresAt ? formatDateTime(b.expiresAt) : <span className="muted">Kept</span>}</td>
                        <td>
                          {test ? (
                            <span className={`badge ${test.result === 'passed' ? 'badge-green' : 'badge-red'}`}>{test.result === 'passed' ? 'Passed' : 'Failed'}</span>
                          ) : (
                            <span className="muted">Not tested</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'tests' && (
        <div className="card flush">
          <div className="table-wrapper">
            <table>
              <thead><tr><th>Tested</th><th>Backup</th><th>Result</th><th>How and what was checked</th><th>By</th></tr></thead>
              <tbody>
                {data.verifications.length === 0 ? (
                  <tr><td colSpan={5}><div className="empty-state"><p className="muted">No restore test recorded yet.</p></div></td></tr>
                ) : (
                  data.verifications.map((v) => (
                    <tr key={v.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(v.tested_at)}</td>
                      <td>
                        {v.backup_ref}
                        {v.backup_taken_at && <div className="cell-sub">Taken {formatDateTime(v.backup_taken_at)}</div>}
                      </td>
                      <td><span className={`badge ${v.result === 'passed' ? 'badge-green' : 'badge-red'}`}>{v.result === 'passed' ? 'Passed' : 'Failed'}</span></td>
                      <td>
                        {v.method && <div>{v.method}</div>}
                        <div className="cell-sub">{v.notes}</div>
                      </td>
                      <td>{v.recorded_by_name}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'requests' && (
        <div className="card flush">
          <div className="table-wrapper">
            <table>
              <thead><tr><th>Requested</th><th>Scope and point</th><th>Reason</th><th>Status</th><th /></tr></thead>
              <tbody>
                {data.recoveryRequests.length === 0 ? (
                  <tr><td colSpan={5}><div className="empty-state"><p className="muted">No recovery has been requested.</p></div></td></tr>
                ) : (
                  data.recoveryRequests.map((r) => (
                    <tr key={r.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {formatDateTime(r.created_at)}
                        <div className="cell-sub">{r.requested_by_name}</div>
                      </td>
                      <td>
                        {r.scope === 'store' ? (
                          <Link href={`/subscribers/${r.tenant_id}`}>{r.business_name}</Link>
                        ) : (
                          'Whole platform'
                        )}
                        <div className="cell-sub">Back to {formatDateTime(r.recovery_point)} · {r.impact?.totalRows ?? '?'} rows undone</div>
                      </td>
                      <td style={{ maxWidth: 320 }}>
                        <div>{r.reason}</div>
                        {r.decision_note && <div className="cell-sub">{r.decided_by_name ? `${r.decided_by_name}: ` : ''}{r.decision_note}</div>}
                        {r.completion_note && <div className="cell-sub">Done by {r.completed_by_name}: {r.completion_note}</div>}
                      </td>
                      <td><span className={`badge ${REQUEST_STATUS[r.status]?.badge}`}>{REQUEST_STATUS[r.status]?.label}</span></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {canManage && r.status === 'pending' && r.requested_by !== admin?.id && (
                          <>
                            <button className="btn btn-primary btn-xs" onClick={() => setModal({ kind: 'approve', request: r })}>Approve</button>{' '}
                            <button className="btn btn-ghost btn-xs" onClick={() => setModal({ kind: 'reject', request: r })}>Reject</button>{' '}
                          </>
                        )}
                        {canManage && r.status === 'pending' && r.requested_by === admin?.id && (
                          <span className="muted" style={{ fontSize: 12, marginRight: 6 }}>Another super admin approves</span>
                        )}
                        {canManage && r.status === 'approved' && (
                          <button className="btn btn-primary btn-xs" onClick={() => setModal({ kind: 'complete', request: r })}>Mark done</button>
                        )}{' '}
                        {canManage && ['pending', 'approved'].includes(r.status) && (
                          <button className="btn btn-ghost btn-xs" onClick={() => setModal({ kind: 'cancel', request: r })}>Cancel</button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="note-panel" style={{ marginTop: 12 }}>
        There is no restore button here on purpose. A recovery starts as a request with a verified recovery point, a reason and an impact check. A
        second super admin approves it, the restore is carried out in Railway, and the result is recorded. Every step is in the audit log.
      </div>

      {modal?.kind === 'test' && <RestoreTestModal backups={railway.backups} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.kind === 'request' && (
        <RecoveryRequestModal backups={railway.backups} verifications={data.verifications} onClose={() => setModal(null)} onSaved={done} />
      )}
      {['approve', 'reject', 'complete', 'cancel'].includes(modal?.kind) && (
        <DecideModal request={modal.request} action={modal.kind} onClose={() => setModal(null)} onSaved={done} />
      )}
    </AppShell>
  );
}
