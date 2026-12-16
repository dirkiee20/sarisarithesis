'use client';

import { useState } from 'react';
import api from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { Modal, useCanManage } from '@/components/ui';
import { AddStaffModal } from '@/components/tenant/StoreEditors';

const ROLE_COLORS = {
  owner: 'badge-purple',
  manager: 'badge-blue',
  cashier: 'badge-gray',
};

/**
 * A store's staff on its admin page, with what the owner can do in the owner
 * app: deactivate or reactivate, change role, move to another branch, and a
 * one-time password reset link. The owner is told about every change.
 * Only a super admin sees the actions.
 */
export default function TenantStaff({ tenantId, users = [], branches = [], onChanged }) {
  const canManage = useCanManage();
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);

  return (
    <div className="card flush">
      <div className="card-header" style={{ paddingBottom: 14 }}>
        <div className="card-title">Staff</div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <span className="muted">{users.length} accounts</span>
          {canManage && <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>Add staff</button>}
        </div>
      </div>
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Branch</th>
              <th>Status</th>
              <th>Last sign-in</th>
              <th>Joined</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td>
                  <div className="cell-title">{user.full_name}</div>
                  <div className="cell-sub">{user.email}</div>
                </td>
                <td>
                  <span className={`badge ${ROLE_COLORS[user.role] || 'badge-gray'}`}>{user.role}</span>
                </td>
                <td>{user.role === 'owner' ? <span className="muted">All branches</span> : user.branch_name || '—'}</td>
                <td>
                  <span className={`badge ${user.is_active ? 'badge-green' : 'badge-red'}`}>
                    {user.is_active ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="muted">{formatDateTime(user.last_login_at)}</td>
                <td className="muted">{formatDate(user.created_at)}</td>
                {canManage && (
                  <td className="num">
                    {user.role !== 'owner' && (
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(user)}>Manage</button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <StaffModal
          tenantId={tenantId}
          user={editing}
          branches={branches}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
        />
      )}
      {adding && (
        <AddStaffModal tenantId={tenantId} branches={branches} onClose={() => setAdding(false)} onSaved={onChanged} />
      )}
    </div>
  );
}

function StaffModal({ tenantId, user, branches, onClose, onChanged }) {
  const [role, setRole] = useState(user.role);
  const [branchId, setBranchId] = useState(user.branch_id || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState(null);
  const openBranches = branches.filter((b) => b.is_active || b.id === user.branch_id);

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

  const save = (changes) =>
    run(async () => {
      await api.updateTenantStaff(tenantId, user.id, changes);
      onChanged?.();
      onClose();
    });

  const changed = role !== user.role || (branchId && branchId !== user.branch_id);

  return (
    <Modal
      title={`Manage ${user.full_name}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
          <button
            className="btn btn-primary"
            disabled={busy || !changed}
            onClick={() =>
              save({
                ...(role !== user.role ? { role } : {}),
                ...(branchId && branchId !== user.branch_id ? { branchId } : {}),
              })
            }
          >
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginBottom: 12 }}>
        The owner gets a notice in the owner app for every change you make here.
      </p>
      <div className="form-group">
        <label className="form-label" htmlFor="staff-role">Role</label>
        <select id="staff-role" className="form-select" value={role} onChange={(e) => setRole(e.target.value)} disabled={busy}>
          <option value="cashier">Cashier</option>
          <option value="inventory">Inventory Staff</option>
          <option value="manager">Manager</option>
        </select>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="staff-branch">Branch</label>
        <select id="staff-branch" className="form-select" value={branchId} onChange={(e) => setBranchId(e.target.value)} disabled={busy}>
          {!user.branch_id && <option value="">No branch</option>}
          {openBranches.map((b) => (
            <option key={b.id} value={b.id}>{b.name}{b.is_active ? '' : ' (closed)'}</option>
          ))}
        </select>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
        <button
          className="btn btn-ghost btn-sm"
          style={user.is_active ? { color: 'var(--danger)' } : undefined}
          disabled={busy}
          onClick={() => save({ isActive: !user.is_active })}
        >
          {user.is_active ? 'Deactivate account' : 'Reactivate account'}
        </button>
        {user.is_active && (
          <button
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => run(async () => setLink(await api.createStaffResetLink(tenantId, user.id)))}
          >
            Make password reset link
          </button>
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
        {user.is_active
          ? 'Deactivating signs them out on every phone, and they can no longer sign in.'
          : 'Reactivating lets them sign in again.'}
      </p>

      {link && (
        <div style={{ marginTop: 12 }}>
          <p style={{ marginBottom: 8 }}>
            Give this one-time link only to <strong>{user.full_name}</strong> or the store owner. It works once and ends{' '}
            {formatDateTime(link.expiresAt)}. You never see or set the password.
          </p>
          <div className="note-panel" style={{ wordBreak: 'break-all', fontFamily: 'monospace', fontSize: 12 }}>{link.url}</div>
        </div>
      )}
      {error && <div className="error-banner" style={{ marginTop: 12 }}>{error}</div>}
    </Modal>
  );
}
