'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import AppShell from '@/components/AppShell';
import { Loading, Modal, ReasonModal, Tabs, SUBSCRIBER_BADGES, TICKET_STATUS, TICKET_CATEGORY, useCanManage } from '@/components/ui';
import api from '@/lib/api';
import { formatCurrency, formatDate, formatDateTime, BILLING_BADGES } from '@/lib/format';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'subscription', label: 'Subscription' },
  { key: 'branches', label: 'Branches & Staff' },
  { key: 'support', label: 'Support History' },
  { key: 'activity', label: 'Activity History' },
  { key: 'violations', label: 'Violations' },
];

const TRANSFER_STATUS = {
  pending: { label: 'Waiting for both', badge: 'badge-amber' },
  owner_approved: { label: 'Owner approved, waiting for new owner', badge: 'badge-blue' },
  completed: { label: 'Completed', badge: 'badge-green' },
  declined: { label: 'Declined', badge: 'badge-red' },
  cancelled: { label: 'Cancelled', badge: 'badge-gray' },
  expired: { label: 'Expired', badge: 'badge-gray' },
};

export default function SubscriberProfilePage() {
  const { id } = useParams();
  const canManage = useCanManage();
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');

  const load = async () => {
    setError('');
    try {
      setData(await api.getSubscriber(id));
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  const done = async (message) => {
    setDialog(null);
    setNotice(message);
    await load();
  };

  if (!data) {
    return (
      <AppShell title="Subscriber" parent={{ href: '/subscribers', label: 'Subscribers' }}>
        {error ? <div className="error-banner">{error}</div> : <Loading />}
      </AppShell>
    );
  }

  const { tenant, owner, billing, actions } = data;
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
    <AppShell title={tenant.business_name} parent={{ href: '/subscribers', label: 'Subscribers' }} actions={actionButtons}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
        <span className={`badge ${SUBSCRIBER_BADGES[data.status] || 'badge-gray'}`}>{data.statusLabel}</span>
        <span className="badge badge-purple">{data.plan.name}</span>
        <span className={`badge ${BILLING_BADGES[billing.state] || 'badge-gray'}`}>{billing.label}</span>
        <Link href={`/tenants/${tenant.id}`} className="muted" style={{ fontSize: 13, marginLeft: 'auto' }}>
          Open the store page →
        </Link>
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
                await api.cancelTransfer(openTransfer.id);
                done('The transfer request was cancelled.');
              }}
            >
              Cancel request
            </button>
          )}
        </div>
      )}
      {notice && <div className="note-panel" style={{ marginBottom: 16 }}>{notice}</div>}
      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

      <Tabs
        tabs={TABS.map((t) => ({
          ...t,
          count:
            t.key === 'support' ? data.tickets.length
              : t.key === 'violations' ? data.violations.length
                : undefined,
        }))}
        value={tab}
        onChange={setTab}
      />

      {tab === 'overview' && <Overview data={data} />}
      {tab === 'subscription' && <Subscription data={data} />}
      {tab === 'branches' && <BranchesStaff data={data} />}
      {tab === 'support' && <SupportHistory data={data} />}
      {tab === 'activity' && <Activity data={data} />}
      {tab === 'violations' && <Violations data={data} />}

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
      {dialog === 'recovery' && <RecoveryModal id={id} owner={owner} onClose={() => setDialog(null)} />}
      {dialog === 'transfer' && (
        <TransferModal
          id={id}
          staff={data.staff.filter((u) => u.is_active)}
          onClose={() => setDialog(null)}
          onDone={() => done('Transfer requested. The owner approves it in the Owner app and the new owner accepts it in their app.')}
        />
      )}
    </AppShell>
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

function Overview({ data }) {
  const { tenant, owner, plan, billing } = data;
  return (
    <div className="grid-2">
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
        <div className="card-title" style={{ marginBottom: 8 }}>Business</div>
        <Info
          rows={[
            ['Business name', tenant.business_name],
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

function Subscription({ data }) {
  const { tenant, billing, plan } = data;
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <div className="card">
        <div className="card-title" style={{ marginBottom: 8 }}>Current plan</div>
        <Info
          rows={[
            ['Plan', plan.name],
            ['Status', tenant.subscription_status],
            ['Paid until', billing.nextDueDate ? formatDate(billing.nextDueDate) : null],
            ['Free month ends', tenant.subscription_tier === 'free' ? formatDate(tenant.free_ends_on) : null],
            ['Renewal', tenant.subscription_tier === 'free' ? 'Choose a paid plan before the free month ends' : tenant.auto_renew === false ? 'Off' : 'Monthly, paid by the owner'],
            ['Billing state', billing.label],
          ]}
        />
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
          To change the plan, record a payment or give more free time, use the <Link href={`/tenants/${tenant.id}`}>store page</Link>.
        </p>
      </div>
      <div className="card flush">
        <div className="card-header" style={{ padding: '16px 20px 0' }}><div className="card-title">Payment history</div></div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Paid</th><th>Plan</th><th>Period</th><th>Method</th><th>Purpose</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {data.payments.length === 0 ? (
                <tr><td colSpan={6} className="muted">No payments yet.</td></tr>
              ) : data.payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDate(p.paid_at)}</td>
                  <td>{p.tier} · {p.months} mo</td>
                  <td>{formatDate(p.period_start)} – {formatDate(p.period_end)}</td>
                  <td>{p.method}{p.reference ? ` · ${p.reference}` : ''}</td>
                  <td>{p.purpose || '—'}</td>
                  <td className="num">{formatCurrency(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {data.submissions.length > 0 && (
        <div className="card flush">
          <div className="card-header" style={{ padding: '16px 20px 0' }}><div className="card-title">Payments sent by the owner for review</div></div>
          <div className="table-wrapper">
            <table>
              <thead><tr><th>Sent</th><th>Plan</th><th>Reference</th><th>Status</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {data.submissions.map((p) => (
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
          <p className="muted" style={{ fontSize: 13, padding: '8px 20px 16px' }}>Confirm or reject pending payments on the Subscriptions page.</p>
        </div>
      )}
    </div>
  );
}

function BranchesStaff({ data }) {
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <p className="muted" style={{ fontSize: 13 }}>
        Read only. The owner adds and manages branches and staff in the Owner app.
      </p>
      <div className="card flush">
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Branch</th><th>Address</th><th className="num">Staff</th><th>Last sync</th><th>Status</th></tr></thead>
            <tbody>
              {data.branches.map((b) => (
                <tr key={b.id}>
                  <td className="cell-title">{b.name}{b.is_main ? ' (main)' : ''}</td>
                  <td>{b.address || '—'}</td>
                  <td className="num">{b.staff_count}</td>
                  <td>{b.last_sync_at ? formatDateTime(b.last_sync_at) : 'No sync recorded'}</td>
                  <td><span className={`badge ${b.is_active ? 'badge-green' : 'badge-gray'}`}>{b.is_active ? 'Open' : 'Closed'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card flush">
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Staff</th><th>Role</th><th>Branch</th><th>Last sign-in</th><th>Account</th></tr></thead>
            <tbody>
              {data.staff.length === 0 ? (
                <tr><td colSpan={5} className="muted">No staff accounts.</td></tr>
              ) : data.staff.map((u) => (
                <tr key={u.id}>
                  <td><div className="cell-title">{u.full_name}</div><div className="cell-sub">{u.email}</div></td>
                  <td>{u.role}</td>
                  <td>{u.branch_name || '—'}</td>
                  <td>{formatDateTime(u.last_login_at)}</td>
                  <td><span className={`badge ${u.is_active ? 'badge-green' : 'badge-gray'}`}>{u.is_active ? 'Active' : 'Off'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function SupportHistory({ data }) {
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

function Activity({ data }) {
  // Subscription events and admin actions, newest first, in one list.
  const items = [
    ...data.events.map((e) => ({ at: e.created_at, who: e.actor || 'system', what: e.reason || e.event_type, kind: e.event_type })),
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
            {items.slice(0, 150).map((item, i) => (
              <tr key={i}>
                <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(item.at)}</td>
                <td><div>{item.what}</div><div className="cell-sub">{item.kind}</div></td>
                <td>{item.who}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Violations({ data }) {
  if (data.violations.length === 0) return <div className="card"><p className="muted">No violations recorded.</p></div>;
  return (
    <div className="card flush">
      <div className="table-wrapper">
        <table>
          <thead><tr><th>Recorded</th><th>Rule</th><th>Action</th><th>Status</th></tr></thead>
          <tbody>
            {data.violations.map((v) => (
              <tr key={v.id}>
                <td>{formatDate(v.created_at)}</td>
                <td><div className="cell-title">{v.rule?.title || v.rule_code}</div><div className="cell-sub">{v.details}</div></td>
                <td>{v.actionLabel} (offense {v.offense_number})</td>
                <td>
                  <span className={`badge ${v.status === 'open' ? 'badge-red' : 'badge-green'}`}>{v.status}</span>
                  {v.resolution_notes && <div className="cell-sub">{v.resolution_notes}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 13, padding: '8px 20px 16px' }}>Record or resolve violations on the store page, under Billing.</p>
    </div>
  );
}

function RecoveryModal({ id, owner, onClose }) {
  const [note, setNote] = useState('');
  const [link, setLink] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setBusy(true);
    setError('');
    try {
      setLink(await api.subscriberAction(id, 'recovery-link', { verificationNote: note }));
    } catch (err) {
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
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={note.trim().length < 15 || busy} onClick={create}>
            Create reset link
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginBottom: 12 }}>
        Creates a one-time link for {owner?.full_name || 'the owner'} to set a new password, for the email on file ({owner?.email}).
        When email is set up, the link is emailed there directly.
        First confirm it is really the owner, and write down how.
      </p>
      <div className="form-group">
        <label className="form-label">How you verified the owner</label>
        <textarea
          className="form-input"
          rows={3}
          value={note}
          placeholder="e.g. Called the number on the account; they confirmed the business permit number and last payment reference."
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
