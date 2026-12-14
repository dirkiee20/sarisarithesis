'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import { Modal, Loading, TICKET_STATUS, TICKET_PRIORITY, TICKET_CATEGORY, TICKET_SOURCES as SOURCES } from '@/components/ui';
import api from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { formatDateTime } from '@/lib/format';

const MAX_FILES = 3;
const MAX_BYTES = 2 * 1024 * 1024;
const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';

const readFile = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ filename: file.name, mime: file.type, data: String(reader.result).split(',')[1] });
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });

function Attachment({ file }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const url = await api.getTicketAttachmentUrl(file.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button className="btn btn-ghost btn-xs" onClick={open} disabled={busy} style={{ marginRight: 6, marginTop: 6 }}>
      <Icon name="paperclip" size={13} /> {file.filename} ({Math.ceil(file.size_bytes / 1024)} KB)
    </button>
  );
}

function ResetLinkModal({ ticket, onClose, onDone }) {
  // Owners without email ask from the owner app with a phone number.
  const byPhone = Boolean(ticket.contact_phone);
  const [checked, setChecked] = useState(false);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await api.createResetLink(ticket.id));
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Account recovery"
      onClose={onClose}
      actions={
        result ? (
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        ) : (
          <>
            <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={!checked || busy} onClick={create}>
              {busy ? 'Creating…' : 'Create reset link'}
            </button>
          </>
        )
      }
    >
      {result?.sent ? (
        <p>
          The one-time link was emailed to <strong>{result.email}</strong>, the email on the account. It works once and ends{' '}
          {formatDateTime(result.expiresAt)}. Support never sees the link or the password. This was written to the audit log.
        </p>
      ) : result ? (
        <>
          {result.emailError && (
            <div className="error-banner" style={{ marginBottom: 10 }}>
              The email could not be sent ({result.emailError}), so send this link yourself.
            </div>
          )}
          <p style={{ marginBottom: 10 }}>
            {byPhone ? (
              <>
                Send this one-time link by text or Messenger only to <strong>{ticket.contact_phone}</strong>, the number you
                confirmed. It works once and ends {formatDateTime(result.expiresAt)}.
              </>
            ) : (
              <>
                Send this one-time link only to <strong>{result.email}</strong>, the email on the account. It works once and
                ends {formatDateTime(result.expiresAt)}.
              </>
            )}
          </p>
          <div className="note-panel" style={{ wordBreak: 'break-all', fontFamily: 'monospace', fontSize: 12 }}>{result.url}</div>
          <p className="muted" style={{ marginTop: 10, fontSize: 12 }}>
            The owner sets their own password with it. Support never sees or sets a password. This was written to the audit log.
          </p>
        </>
      ) : (
        <>
          {byPhone ? (
            <>
              <p className="muted" style={{ marginBottom: 8 }}>
                The owner of <strong>{ticket.email}</strong> asked to be reached by phone at{' '}
                <strong>{ticket.contact_phone}</strong>.
              </p>
              <p className="muted" style={{ marginBottom: 12 }}>
                Store phone on file: <strong>{ticket.store_phone || 'none'}</strong>. Call or text them first, and ask for
                details only the owner would know, like the store name, their branches or their plan.
              </p>
            </>
          ) : (
            <p className="muted" style={{ marginBottom: 12 }}>
              A one-time link lets the owner of <strong>{ticket.email}</strong> choose a new password. Only send it to that same
              email address.
            </p>
          )}
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>
              {byPhone
                ? 'I confirmed by phone that this is the account\'s owner, and I will send the link only to that number.'
                : 'I checked that this request came from the account\'s own email, and I will send the link only there.'}
            </span>
          </label>
          {error && <div className="error-banner" style={{ marginTop: 12 }}>{error}</div>}
        </>
      )}
    </Modal>
  );
}

function ResolveModal({ ticket, target, onClose, onSaved }) {
  const [remarks, setRemarks] = useState(ticket.resolution_remarks || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.updateTicket(ticket.id, { status: target, resolutionRemarks: remarks.trim() });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={target === 'resolved' ? 'Mark as resolved' : 'Close ticket'}
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={remarks.trim().length < 5 || busy} onClick={save}>
            {busy ? 'Saving…' : target === 'resolved' ? 'Mark resolved' : 'Close ticket'}
          </button>
        </>
      }
    >
      <div className="form-group">
        <label className="form-label">Resolution remarks</label>
        <textarea
          className="form-input"
          rows={4}
          value={remarks}
          placeholder="How the concern was solved, or why the ticket is closed."
          onChange={(e) => setRemarks(e.target.value)}
        />
        <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
          {target === 'resolved'
            ? 'The owner is told and sees these remarks. They can reply to reopen it, or confirm to close it.'
            : 'A closed ticket cannot take replies from the owner until support reopens it.'}
        </p>
      </div>
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}

export default function TicketPage() {
  const { id } = useParams();
  const { admin } = useAuth();
  const [data, setData] = useState(null);
  const [admins, setAdmins] = useState([]);
  const [error, setError] = useState('');
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [files, setFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modal, setModal] = useState(null);

  const load = async () => {
    try {
      setData(await api.getTicket(id));
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    load();
    api.getAdminAccounts().then((r) => setAdmins(r.accounts.filter((a) => a.is_active))).catch(() => {});
  }, [id]);

  const update = async (change) => {
    setSaving(true);
    setError('');
    try {
      await api.updateTicket(id, change);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const pickFiles = (event) => {
    const picked = Array.from(event.target.files || []);
    event.target.value = '';
    const next = [...files, ...picked].slice(0, MAX_FILES);
    const tooBig = next.find((f) => f.size > MAX_BYTES);
    if (tooBig) {
      setError(`${tooBig.name} is larger than 2 MB.`);
      return;
    }
    setFiles(next);
  };

  const send = async () => {
    setSending(true);
    setError('');
    try {
      const attachments = await Promise.all(files.map(readFile));
      await api.addTicketMessage(id, { body: body.trim(), internal, attachments });
      setBody('');
      setFiles([]);
      setInternal(false);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  if (!data) {
    return (
      <AppShell title="Ticket" parent={{ href: '/support', label: 'Support Tickets' }}>
        {error ? <div className="error-banner">{error}</div> : <Loading />}
      </AppShell>
    );
  }

  const { ticket, messages, history } = data;
  const finished = ['resolved', 'closed'].includes(ticket.status);
  const closed = ticket.status === 'closed';

  return (
    <AppShell
      title={`#${ticket.ticket_no} ${ticket.subject}`}
      parent={{ href: '/support', label: 'Support Tickets' }}
      actions={
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {ticket.category === 'account' && ticket.has_account && (
            <button className="btn btn-ghost btn-sm" onClick={() => setModal('reset')}>
              <Icon name="key" size={14} /> Reset link
            </button>
          )}
          {finished ? (
            <button className="btn btn-ghost btn-sm" disabled={saving} onClick={() => update({ status: 'in_progress' })}>
              Reopen
            </button>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={() => setModal('resolved')}>Mark resolved</button>
          )}
          {!closed && (
            <button className="btn btn-ghost btn-sm" onClick={() => setModal('closed')}>Close</button>
          )}
        </div>
      }
    >
      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

      <div className="detail-grid">
        <div>
          <div className="card">
            <div className="card-title" style={{ marginBottom: 12 }}>Conversation</div>
            <div>
              {messages.map((m) => (
                <div
                  key={m.id}
                  style={{
                    padding: 12,
                    marginBottom: 10,
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                    background: m.internal ? 'var(--warning-dim)' : m.author_type === 'admin' ? 'var(--bg-elevated)' : 'transparent',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                    <strong>
                      {m.author_name}
                      {m.author_type === 'customer' && <span className="muted"> · store owner</span>}
                      {m.author_type === 'admin' && <span className="muted"> · support</span>}
                      {m.internal && <span className="badge badge-amber" style={{ marginLeft: 6 }}>Internal note</span>}
                    </strong>
                    <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{formatDateTime(m.created_at)}</span>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
                  {m.attachments?.length > 0 && (
                    <div>{m.attachments.map((f) => <Attachment key={f.id} file={f} />)}</div>
                  )}
                </div>
              ))}
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginTop: 6 }}>
              {closed && !internal && (
                <div className="warn-panel" style={{ marginBottom: 10 }}>
                  This ticket is closed. Reopen it to reply, or add an internal note.
                </div>
              )}
              <textarea
                className="form-input"
                rows={4}
                value={body}
                placeholder={internal ? 'Internal note: only admins see this.' : 'Reply to the store owner'}
                onChange={(e) => setBody(e.target.value)}
              />
              {files.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  {files.map((f, i) => (
                    <span key={i} className="badge badge-gray" style={{ marginRight: 6 }}>
                      {f.name}{' '}
                      <button className="btn-xs" style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>×</button>
                    </span>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8, flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                  Internal note
                </label>
                <label className="btn btn-ghost btn-sm" style={{ cursor: files.length >= MAX_FILES ? 'not-allowed' : 'pointer' }}>
                  <Icon name="paperclip" size={14} /> Attach
                  <input type="file" accept={ACCEPT} multiple hidden disabled={files.length >= MAX_FILES} onChange={pickFiles} />
                </label>
                <span className="muted" style={{ fontSize: 12 }}>PNG, JPEG, WebP or PDF, up to 3 files of 2 MB</span>
                <div style={{ flex: 1 }} />
                <button
                  className="btn btn-primary btn-sm"
                  disabled={body.trim().length < 2 || sending || (closed && !internal)}
                  onClick={send}
                >
                  {sending ? 'Sending…' : internal ? 'Add note' : 'Send reply'}
                </button>
              </div>
              {!internal && !finished && (
                <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
                  Sending a reply notifies the owner in the Owner app and sets the ticket to Awaiting customer reply.
                </p>
              )}
            </div>
          </div>
        </div>

        <div>
          <div className="card">
            <div className="card-title" style={{ marginBottom: 12 }}>Ticket</div>
            <div className="info-row">
              <span className="info-row-label">Status</span>
              <span className="info-row-value">
                <select
                  className="form-select"
                  value={ticket.status}
                  disabled={saving}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next === 'resolved' || next === 'closed') setModal(next);
                    else update({ status: next });
                  }}
                >
                  {Object.entries(TICKET_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </span>
            </div>
            <div className="info-row">
              <span className="info-row-label">Assigned to</span>
              <span className="info-row-value">
                <select
                  className="form-select"
                  value={ticket.assigned_admin_id || ''}
                  disabled={saving}
                  onChange={(e) => update({ assignedAdminId: e.target.value || null })}
                >
                  <option value="">Not assigned</option>
                  {admins.map((a) => (
                    <option key={a.id} value={a.id}>{a.full_name}{a.id === admin?.id ? ' (me)' : ''}</option>
                  ))}
                </select>
              </span>
            </div>
            <div className="info-row">
              <span className="info-row-label">Priority</span>
              <span className="info-row-value">
                <select className="form-select" value={ticket.priority} disabled={saving} onChange={(e) => update({ priority: e.target.value })}>
                  {Object.entries(TICKET_PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </span>
            </div>
            <div className="info-row">
              <span className="info-row-label">Category</span>
              <span className="info-row-value">
                <select className="form-select" value={ticket.category} disabled={saving} onChange={(e) => update({ category: e.target.value })}>
                  {Object.entries(TICKET_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </span>
            </div>
            <div className="info-row">
              <span className="info-row-label">Came from</span>
              <span className="info-row-value">{SOURCES[ticket.source] || ticket.source}</span>
            </div>
            <div className="info-row">
              <span className="info-row-label">Opened</span>
              <span className="info-row-value">{formatDateTime(ticket.created_at)}</span>
            </div>
            <div className="info-row">
              <span className="info-row-label">First reply</span>
              <span className="info-row-value">
                {ticket.first_response_at ? formatDateTime(ticket.first_response_at) : (
                  <span style={{ color: ticket.response_overdue ? 'var(--danger)' : undefined }}>
                    Due {formatDateTime(ticket.response_due_at)}
                  </span>
                )}
              </span>
            </div>
            {ticket.resolution_hours !== null && (
              <div className="info-row">
                <span className="info-row-label">Resolution time</span>
                <span className="info-row-value">{ticket.resolution_hours} hours</span>
              </div>
            )}
            {ticket.reopened_count > 0 && (
              <div className="info-row">
                <span className="info-row-label">Reopened</span>
                <span className="info-row-value">{ticket.reopened_count} time{ticket.reopened_count === 1 ? '' : 's'}</span>
              </div>
            )}
            {ticket.resolution_remarks && (
              <div className="note-panel" style={{ marginTop: 12 }}>
                <strong>Resolution remarks</strong>
                <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{ticket.resolution_remarks}</div>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title" style={{ marginBottom: 12 }}>From</div>
            <div className="info-row"><span className="info-row-label">Name</span><span className="info-row-value">{ticket.name}</span></div>
            <div className="info-row"><span className="info-row-label">Email</span><span className="info-row-value">{ticket.email}</span></div>
            {ticket.contact_phone && (
              <div className="info-row"><span className="info-row-label">Phone</span><span className="info-row-value">{ticket.contact_phone}</span></div>
            )}
            <div className="info-row">
              <span className="info-row-label">Store</span>
              <span className="info-row-value">
                {ticket.tenant_id ? (
                  <Link href={`/subscribers/${ticket.tenant_id}`}>{ticket.business_name}</Link>
                ) : (
                  <span className="muted">Not linked to a store</span>
                )}
              </span>
            </div>
            {ticket.subscription_tier && (
              <div className="info-row"><span className="info-row-label">Plan</span><span className="info-row-value">{ticket.subscription_tier}</span></div>
            )}
            {!ticket.has_account && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>No active account uses this email.</p>}
          </div>

          <div className="card">
            <div className="card-title" style={{ marginBottom: 12 }}>History</div>
            {history.length === 0 ? (
              <p className="muted">No changes yet.</p>
            ) : (
              history.map((h, i) => (
                <div key={i} style={{ marginBottom: 8 }}>
                  <div>{h.summary || h.action}</div>
                  <div className="cell-sub">{h.admin_email} · {formatDateTime(h.created_at)}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {modal === 'reset' && <ResetLinkModal ticket={ticket} onClose={() => setModal(null)} onDone={load} />}
      {(modal === 'resolved' || modal === 'closed') && (
        <ResolveModal
          ticket={ticket}
          target={modal}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            load();
          }}
        />
      )}
    </AppShell>
  );
}
