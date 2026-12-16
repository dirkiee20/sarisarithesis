'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Modal, ReasonModal, SUBSCRIBER_BADGES, TICKET_STATUS, TICKET_CATEGORY, useCanManage } from '@/components/ui';
import api from '@/lib/api';
import { StoreDetailsModal } from '@/components/tenant/StoreEditors';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';

const TRANSFER_STATUS = {
  pending: { label: 'Waiting for both', badge: 'badge-amber' },
  owner_approved: { label: 'Owner approved, waiting for new owner', badge: 'badge-blue' },
  completed: { label: 'Completed', badge: 'badge-green' },
  declined: { label: 'Declined', badge: 'badge-red' },
  cancelled: { label: 'Cancelled', badge: 'badge-gray' },
  expired: { label: 'Expired', badge: 'badge-gray' },
};

export default function StoreAccount({ data, onChanged }) {
  const { id } = data.tenant;
  const canManage = useCanManage();
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');

  const done = (message) => {
    setDialog(null);
    setNotice(message);
    onChanged();
  };

  const { tenant, owner, actions } = data;
  const openTransfer = data.transfers.find((t) => ['pending', 'owner_approved'].includes(t.status));

  const actionButtons = (
    <>
      {actions.recoveryLink && (
        <button className="btn btn-ghost btn-sm" onClick={() => setDialog('recovery')}>Account recovery</button>
      )}
      {canManage && actions.transfer && !openTransfer && (
        <button className="btn btn-ghost btn-sm" onClick={() => setDialog('transfer')}>Transfer ownership</button>
      )}
      {canManage && actions.suspend && (
        <button className="btn btn-ghost btn-sm" onClick={() => setDialog('suspend')}>Suspend</button>
      )}
      {canManage && actions.restore && (
        <button className="btn btn-primary btn-sm" onClick={() => setDialog('restore')}>Restore access</button>
      )}
      {canManage && actions.archive && (
        <button className="btn btn-danger btn-sm" onClick={() => setDialog('archive')}>Archive store</button>
      )}
      {canManage && actions.unarchive && (
        <button className="btn btn-primary btn-sm" onClick={() => setDialog('unarchive')}>Restore from archive</button>
      )}
    </>
  );

  return (
    <>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <span className={`badge ${SUBSCRIBER_BADGES[data.status] || 'badge-gray'}`}>{data.statusLabel}</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginLeft: 'auto' }}>{actionButtons}</div>
      </div>

      {actions.restoreBlockedReason && (
        <div className="warn-panel" style={{ marginBottom: 16 }}>{actions.restoreBlockedReason}</div>
      )}
      {tenant.archived_at && (
        <div className="warn-panel" style={{ marginBottom: 16 }}>
          Archived {formatDateTime(tenant.archived_at)}: {tenant.archived_reason}. Every record is kept; nobody from this store can sign in.
        </div>
      )}
      {openTransfer && (
        <div className="note-panel" style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <span>
            Ownership transfer to <strong>{openTransfer.to.name}</strong>:{' '}
            {TRANSFER_STATUS[openTransfer.status]?.label}. Expires {formatDate(openTransfer.expiresAt)}.
          </span>
          {canManage && (
            <button
              className="btn btn-ghost btn-xs"
              onClick={async () => {
                try {
                  setError('');
                  await api.cancelTransfer(openTransfer.id);
                  done('The transfer request was cancelled.');
                } catch (err) {
                  setError(err.message);
                }
              }}
            >
              Cancel request
            </button>
          )}
        </div>
      )}
      {notice && <div className="note-panel" style={{ marginBottom: 16 }}>{notice}</div>}
      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

      <Overview data={data} canManage={canManage} onEdit={() => setDialog('details')} />

      {dialog === 'suspend' && (
        <ReasonModal
          title={`Suspend ${tenant.business_name}?`}
          description="Staff and the cashier app stop working until you restore access. The owner can still sign in to pay or contact support. Use this only under the published rules."
          confirmLabel="Suspend"
          danger
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => {
            await api.subscriberAction(id, 'suspend', { reason });
            done('The store is suspended.');
          }}
        />
      )}
      {dialog === 'restore' && (
        <ReasonModal
          title="Restore access?"
          confirmLabel="Restore"
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => {
            await api.subscriberAction(id, 'restore', { reason });
            done('Access is restored.');
          }}
        />
      )}
      {dialog === 'archive' && (
        <ReasonModal
          title="Archive this store?"
          description="Archiving keeps every record but signs everyone out and closes access. You can restore it later. To erase a store for good, use Delete on the store page."
          confirmText={tenant.business_name}
          confirmLabel="Archive"
          danger
          onClose={() => setDialog(null)}
          onSubmit={async (reason, confirm) => {
            await api.subscriberAction(id, 'archive', { reason, confirm });
            done('The store is archived.');
          }}
        />
      )}
      {dialog === 'unarchive' && (
        <ReasonModal
          title="Restore from archive?"
          description="The store goes back to the status it had before. The hourly subscription rules then apply as usual."
          confirmLabel="Restore"
          onClose={() => setDialog(null)}
          onSubmit={async (reason) => {
            await api.subscriberAction(id, 'unarchive', { reason });
            done('The store is restored from the archive.');
          }}
        />
      )}
      {dialog === 'details' && (
        <StoreDetailsModal tenant={tenant} onClose={() => setDialog(null)} onSaved={() => onChanged()} />
      )}
      {dialog === 'recovery' && <RecoveryModal id={id} owner={owner} canManage={canManage} onDone={done} onClose={() => setDialog(null)} />}
      {dialog === 'transfer' && (
        <TransferModal
          id={id}
          staff={data.staff.filter((u) => u.is_active)}
          onClose={() => setDialog(null)}
          onDone={() => done('Transfer requested. The owner approves it in the Owner app and the new owner accepts it in their app.')}
        />
      )}
    </>
  );
}

function Info({ rows }) {
  return (
    <div>
      {rows.map(([label, value]) => (
        <div className="info-row" key={label}>
          <span className="info-row-label">{label}</span>
          <span className="info-row-value">{value ?? '—'}</span>
        </div>
      ))}
    </div>
  );
}

function Overview({ data, canManage, onEdit }) {
  const { tenant, owner, plan, billing } = data;
  return (
    <div className="grid-2 section">
      <div className="card">
        <div className="card-title" style={{ marginBottom: 8 }}>Store owner</div>
        <Info
          rows={[
            ['Name', owner?.full_name],
            ['Email', owner?.email],
            ['Account', owner ? (owner.is_active ? 'Active' : 'Turned off') : 'No owner account'],
            ['Last sign-in', formatDateTime(owner?.last_login_at)],
            ['Signed-in devices', data.ownerSessions.length],
            ['Joined', formatDate(tenant.created_at)],
          ]}
        />
      </div>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div className="card-title">Business</div>
          {canManage && <button className="btn btn-ghost btn-sm" onClick={onEdit}>Edit</button>}
        </div>
        <Info
          rows={[
            ['Business name', tenant.business_name],
            ['Store ID', <code key="id">{tenant.id}</code>],
            ['Contact email', tenant.owner_email],
            ['Phone', tenant.phone],
            ['Address', tenant.address],
            ['Plan', `${plan.name}${plan.monthlyPrice ? ` · ${formatCurrency(plan.monthlyPrice, { decimals: 0 })}/month` : ''}`],
            ['Billing', billing.label],
            ['Branches', data.branches.filter((b) => b.is_active).length],
            ['Staff accounts', data.staff.length],
            ['Open tickets', data.tickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length],
            ['Open violations', data.violations.filter((v) => v.status === 'open').length],
          ]}
        />
      </div>
    </div>
  );
}

export function SupportHistory({ data }) {
  if (data.tickets.length === 0) return <div className="card"><p className="muted">No support tickets from this store.</p></div>;
  return (
    <div className="card flush">
      <div className="table-wrapper">
        <table>
          <thead><tr><th>Ticket</th><th>Category</th><th>Status</th><th>Handled by</th><th>Opened</th><th>Resolved</th></tr></thead>
          <tbody>
            {data.tickets.map((t) => (
              <tr key={t.id}>
                <td><Link href={`/support/${t.id}`} className="cell-title">#{t.ticket_no} {t.subject}</Link></td>
                <td>{TICKET_CATEGORY[t.category] || t.category}</td>
                <td><span className={`badge ${TICKET_STATUS[t.status]?.badge}`}>{TICKET_STATUS[t.status]?.label}</span></td>
                <td>{t.assigned_admin_name || '—'}</td>
                <td>{formatDate(t.created_at)}</td>
                <td>{formatDate(t.resolved_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Activity({ data }) {
  // Subscription events and admin actions, newest first, in one list.
  const items = [
    ...data.events.map((e) => ({
      at: e.created_at,
      who: e.actor || 'system',
      what: e.reason || e.event_type,
      kind: e.event_type,
      change: [
        e.from_tier !== e.to_tier && `${e.from_tier} → ${e.to_tier}`,
        e.from_status !== e.to_status && `${e.from_status} → ${e.to_status}`,
      ].filter(Boolean).join(' · '),
    })),
    ...data.audit
      .filter((a) => a.status_code < 400)
      .map((a) => ({ at: a.created_at, who: a.admin_email, what: a.summary || a.action, kind: a.action })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  if (items.length === 0) return <div className="card"><p className="muted">No activity yet.</p></div>;
  return (
    <div className="card flush">
      <div className="table-wrapper">
        <table>
          <thead><tr><th>When</th><th>What happened</th><th>By</th></tr></thead>
          <tbody>
            {items.map((item, i) => (
              <tr key={i}>
                <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(item.at)}</td>
                <td><div>{item.what}</div><div className="cell-sub">{item.kind}{item.change && ` · ${item.change}`}</div></td>
                <td>{item.who}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RecoveryModal({ id, owner, canManage, onDone, onClose }) {
  const [manual, setManual] = useState(false);
  const [email, setEmail] = useState(owner?.email || '');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [note, setNote] = useState('');
  const [link, setLink] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      if (manual) {
        const result = await api.subscriberAction(id, 'owner-password', {
          ownerId: owner.id, email: email.trim(), newPassword: password,
          adminPassword, verificationNote: note.trim(),
        });
        onDone(`Password updated for ${result.email}. Previous sessions and reset links have been revoked. No email was sent.`);
        return;
      }
      setLink(await api.subscriberAction(id, 'recovery-link', { verificationNote: note }));
    } catch (err) {
      setAdminPassword('');
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (link?.sent) {
    return (
      <Modal title="Reset link emailed" onClose={onClose} actions={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
        <p className="muted">
          The one-time link went straight to <strong>{link.email}</strong>, the email on file. It works once and expires{' '}
          {formatDateTime(link.expiresAt)}. The owner sets their own new password; you never see the link or the password.
        </p>
      </Modal>
    );
  }

  if (link) {
    return (
      <Modal
        title="Reset link created"
        onClose={onClose}
        actions={
          <>
            <button className="btn btn-ghost" onClick={onClose}>Close</button>
            <button className="btn btn-primary" onClick={async () => { await navigator.clipboard.writeText(link.url); setCopied(true); }}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </>
        }
      >
        {link.emailError && (
          <div className="error-banner" style={{ marginBottom: 12 }}>
            The email could not be sent ({link.emailError}), so send this link yourself.
          </div>
        )}
        <p className="muted" style={{ marginBottom: 12 }}>
          Send it only to the email on file, <strong>{link.email}</strong>. It works once and expires {formatDateTime(link.expiresAt)}.
          The owner sets their own new password; you never see it.
        </p>
        <input className="form-input" readOnly value={link.url} onFocus={(event) => event.target.select()} />
      </Modal>
    );
  }

  return (
    <Modal
      title="Account recovery"
      onClose={busy ? undefined : onClose}
      actions={
        <>
          <button className="btn btn-ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={note.trim().length < 15 || busy ||
            (manual && (!adminPassword || !email.trim() || password.length < 10 || confirmation !== password))}
            onClick={create}>
            {busy ? 'Working…' : manual ? 'Set owner password' : 'Create reset link'}
          </button>
        </>
      }
    >
      {canManage && owner?.id && (
        <div className="form-group">
          <label className="form-label" htmlFor="recovery-method">Recovery method</label>
          <select className="form-select" id="recovery-method" disabled={busy}
            value={manual ? 'manual' : 'link'} onChange={event => {
              setManual(event.target.value === 'manual');
              setPassword('');
              setConfirmation('');
              setAdminPassword('');
              setError('');
            }}>
            <option value="link">Email a reset link</option>
            <option value="manual">Set password directly without email</option>
          </select>
        </div>
      )}
      {manual ? (
        <>
          <p className="muted" style={{ marginBottom: 12 }}>
            Verify {owner.full_name} independently before continuing. The current sign-in is <strong>{owner.email}</strong>.
            Saving ends existing sessions and cancels unused reset links. No email will be sent.
          </p>
          <div className="form-group">
            <label className="form-label" htmlFor="recovery-email">Owner sign-in and store email</label>
            <input className="form-input" id="recovery-email" type="email" disabled={busy} autoComplete="off"
              value={email} onChange={event => setEmail(event.target.value)} />
            <p className="form-hint">Correct any typo here. Future recovery emails will go to this address.</p>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="owner-new">New owner password</label>
            <input className="form-input" id="owner-new" type="password" autoComplete="new-password"
              value={password} disabled={busy} onChange={event => setPassword(event.target.value)} />
            <p className="form-hint">Use at least 10 characters with letters and numbers. Ask the owner to change it after signing in.</p>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="owner-confirm">Confirm new owner password</label>
            <input className="form-input" id="owner-confirm" type="password" autoComplete="new-password"
              value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} />
            {confirmation && confirmation !== password && <p role="alert">Passwords do not match.</p>}
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="admin-current">Your admin password</label>
            <input className="form-input" id="admin-current" type="password" autoComplete="current-password"
              value={adminPassword} disabled={busy} onChange={event => setAdminPassword(event.target.value)} />
          </div>
        </>
      ) : <p className="muted" style={{ marginBottom: 12 }}>
        Creates a one-time link for {owner?.full_name || 'the owner'} to set a new password, for the email on file ({owner?.email}).
        When email is set up, the link is emailed there directly.
        First confirm it is really the owner, and write down how.
      </p>}
      <div className="form-group">
        <label className="form-label" htmlFor="recovery-note">How you verified the owner</label>
        <textarea id="recovery-note" disabled={busy} maxLength={1000}
          className="form-input"
          rows={3}
          value={note}
          placeholder="Describe the check in at least 15 characters. Leave out passwords and private identifiers."
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}

function TransferModal({ id, staff, onClose, onDone }) {
  const [toUserId, setToUserId] = useState('');
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api.requestTransfer(id, { toUserId, verificationNote: note, reason });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Transfer ownership"
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!toUserId || note.trim().length < 15 || busy} onClick={submit}>
            Send request
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginBottom: 12 }}>
        Nothing changes yet. The current owner must approve with their password in the Owner app, and the new owner must accept
        with their own password. The request expires in 7 days. The new owner must already be staff of this store.
      </p>
      {staff.length === 0 ? (
        <div className="warn-panel">This store has no active staff. The owner must add the new owner as staff first.</div>
      ) : (
        <>
          <div className="form-group">
            <label className="form-label">New owner</label>
            <select className="form-select" value={toUserId} onChange={(event) => setToUserId(event.target.value)}>
              <option value="">Choose a staff member</option>
              {staff.map((u) => (
                <option key={u.id} value={u.id}>{u.full_name} ({u.role}, {u.email})</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">How you verified the request</label>
            <textarea className="form-input" rows={3} value={note} onChange={(event) => setNote(event.target.value)}
              placeholder="Who asked, which documents you checked (deed of sale, IDs), and how you confirmed with both people." />
          </div>
          <div className="form-group">
            <label className="form-label">Reason shown to them (optional)</label>
            <input className="form-input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Store sold to Maria" />
          </div>
        </>
      )}
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}
