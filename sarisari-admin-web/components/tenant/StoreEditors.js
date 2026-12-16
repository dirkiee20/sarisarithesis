'use client';

import { useState } from 'react';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { Modal } from '@/components/ui';

const OWNER_NOTE = 'The owner gets a notice in the owner app, and the change is kept in the audit log.';

/** Runs a save, keeping busy and error state for a form. */
function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function Field({ id, label, children, hint }) {
  return (
    <div className="form-group">
      <label className="form-label" htmlFor={id}>{label}</label>
      {children}
      {hint && <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>{hint}</p>}
    </div>
  );
}

/** The store's name, phone and address, as the owner sets them in the owner app. */
export function StoreDetailsModal({ tenant, onClose, onSaved }) {
  const [form, setForm] = useState({
    businessName: tenant.business_name || '',
    phone: tenant.phone || '',
    address: tenant.address || '',
  });
  const { busy, error, run } = useSave();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <Modal
      title="Edit store details"
      onClose={onClose}
      actions={(
        <>
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={busy || !form.businessName.trim()}
            onClick={() => run(async () => {
              await api.updateTenantStore(tenant.id, form);
              onSaved?.();
              onClose();
            })}
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      )}
    >
      <p className="muted" style={{ marginBottom: 12 }}>{OWNER_NOTE}</p>
      <Field id="store-name" label="Store name">
        <input id="store-name" className="form-input" maxLength={120} value={form.businessName} onChange={set('businessName')} />
      </Field>
      <Field id="store-phone" label="Phone">
        <input id="store-phone" className="form-input" maxLength={40} value={form.phone} onChange={set('phone')} />
      </Field>
      <Field id="store-address" label="Address">
        <textarea id="store-address" className="form-input" rows={2} maxLength={240} value={form.address} onChange={set('address')} />
      </Field>
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}

/** Add a branch, or rename, change, close or reopen one. */
export function BranchModal({ tenantId, branch, onClose, onSaved }) {
  const adding = !branch;
  const [form, setForm] = useState({
    name: branch?.name || '',
    address: branch?.address || '',
    phone: branch?.phone || '',
  });
  const { busy, error, run } = useSave();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = (changes) => run(async () => {
    if (adding) await api.addTenantBranch(tenantId, changes);
    else await api.updateTenantBranch(tenantId, branch.id, changes);
    onSaved?.();
    onClose();
  });

  return (
    <Modal
      title={adding ? 'Add a branch' : `Edit ${branch.name}`}
      onClose={onClose}
      actions={(
        <>
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !form.name.trim()} onClick={() => save(form)}>
            {busy ? 'Saving…' : adding ? 'Add branch' : 'Save'}
          </button>
        </>
      )}
    >
      <p className="muted" style={{ marginBottom: 12 }}>
        {adding ? 'A new branch counts against the store\'s plan. ' : ''}{OWNER_NOTE}
      </p>
      <Field id="branch-name" label="Branch name">
        <input id="branch-name" className="form-input" maxLength={80} value={form.name} onChange={set('name')} autoFocus />
      </Field>
      <Field id="branch-address" label="Address">
        <input id="branch-address" className="form-input" maxLength={200} value={form.address} onChange={set('address')} />
      </Field>
      <Field id="branch-phone" label="Phone">
        <input id="branch-phone" className="form-input" maxLength={40} value={form.phone} onChange={set('phone')} />
      </Field>

      {!adding && !branch.is_main && (
        <div style={{ marginTop: 8 }}>
          <button
            className="btn btn-ghost btn-sm"
            style={branch.is_active ? { color: 'var(--danger)' } : undefined}
            disabled={busy}
            onClick={() => save({ isActive: !branch.is_active })}
          >
            {branch.is_active ? 'Close this branch' : 'Reopen this branch'}
          </button>
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            {branch.is_active
              ? 'Closing keeps its sales and stock history. Move or deactivate its staff first.'
              : 'Reopening counts against the store\'s plan.'}
          </p>
        </div>
      )}
      {error && <div className="error-banner" style={{ marginTop: 12 }}>{error}</div>}
    </Modal>
  );
}

/**
 * Adds a cashier or manager. The admin never sets a password: the answer
 * is a one-time link for the new staff member to choose their own.
 */
export function AddStaffModal({ tenantId, branches = [], onClose, onSaved }) {
  const open = branches.filter((b) => b.is_active);
  const [form, setForm] = useState({ fullName: '', email: '', role: 'cashier', branchId: open[0]?.id || '' });
  const [made, setMade] = useState(null);
  const { busy, error, run } = useSave();
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const ready = form.fullName.trim() && /\S+@\S+\.\S+/.test(form.email.trim());

  if (made) {
    return (
      <Modal
        title={`${made.user.full_name} was added`}
        onClose={onClose}
        actions={<button className="btn btn-primary" onClick={onClose}>Done</button>}
      >
        <p style={{ marginBottom: 8 }}>
          Give this one-time link only to <strong>{made.user.full_name}</strong> or the store owner, so they can choose
          their password. It works once and ends {formatDateTime(made.setupLink.expiresAt)}. You never see or set the password.
        </p>
        <div className="note-panel" style={{ wordBreak: 'break-all', fontFamily: 'monospace', fontSize: 12 }}>{made.setupLink.url}</div>
      </Modal>
    );
  }

  return (
    <Modal
      title="Add staff"
      onClose={onClose}
      actions={(
        <>
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={busy || !ready}
            onClick={() => run(async () => {
              setMade(await api.addTenantStaff(tenantId, { ...form, email: form.email.trim() }));
              onSaved?.();
            })}
          >
            {busy ? 'Adding…' : 'Add staff'}
          </button>
        </>
      )}
    >
      <p className="muted" style={{ marginBottom: 12 }}>
        They count against the store&apos;s plan. {OWNER_NOTE}
      </p>
      <Field id="staff-name" label="Full name">
        <input id="staff-name" className="form-input" maxLength={120} value={form.fullName} onChange={set('fullName')} autoFocus />
      </Field>
      <Field id="staff-email" label="Email" hint="They sign in to the cashier app with this email.">
        <input id="staff-email" type="email" className="form-input" maxLength={160} value={form.email} onChange={set('email')} />
      </Field>
      <Field id="staff-new-role" label="Role">
        <select id="staff-new-role" className="form-select" value={form.role} onChange={set('role')}>
          <option value="cashier">Cashier</option>
          <option value="inventory">Inventory Staff</option>
          <option value="manager">Manager</option>
        </select>
      </Field>
      <Field id="staff-new-branch" label="Branch">
        <select id="staff-new-branch" className="form-select" value={form.branchId} onChange={set('branchId')}>
          {open.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </Field>
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}
