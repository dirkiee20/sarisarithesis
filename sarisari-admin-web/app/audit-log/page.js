'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import Pagination from '@/components/Pagination';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const AREAS = {
  '': 'All actions',
  'admin.': 'Sign-ins',
  'subscriber.': 'Store accounts',
  'store.': 'Stores',
  'billing.': 'Billing',
  'support.': 'Support tickets',
  'announcement.': 'Announcements',
  'backup.': 'Backups',
  'recovery.': 'Recovery requests',
  'admin_account.': 'Admin accounts',
  'settings.': 'Settings',
  'system.': 'System',
};

const ACTION_LABELS = {
  'admin.signed_in': 'Signed in',
  'admin.sign_in_failed': 'Failed sign-in',
  'subscriber.suspended': 'Suspended a store',
  'subscriber.restored': 'Restored a store',
  'subscriber.archived': 'Archived a store',
  'subscriber.unarchived': 'Restored an archived store',
  'subscriber.owner_password_reset': 'Reset an owner password directly',
  'subscriber.recovery_link_created': 'Created an account recovery link',
  'subscriber.transfer_requested': 'Started an ownership transfer',
  'subscriber.transfer_cancelled': 'Cancelled an ownership transfer',
  'support.message_added': 'Ticket message',
  'support.reset_link_created': 'Created a reset link from a ticket',
  'support.ticket_updated': 'Updated a ticket',
  'announcement.created': 'Published an announcement',
  'announcement.updated': 'Changed an announcement',
  'announcement.ended': 'Ended an announcement',
  'admin_account.created': 'Added an admin',
  'admin_account.updated': 'Changed an admin',
  'admin_account.password_changed': 'Changed own password',
  'backup.verification_recorded': 'Recorded a restore test',
  'recovery.requested': 'Requested a recovery',
  'recovery.request_approve': 'Approved a recovery',
  'recovery.request_reject': 'Rejected a recovery',
  'recovery.request_complete': 'Marked a recovery done',
  'recovery.request_cancel': 'Cancelled a recovery',
  'store.subscription_change': 'Changed a subscription',
  'store.violation_recorded': 'Recorded a violation',
  'store.violation_resolved': 'Resolved a violation',
  'store.tax_details_changed': 'Changed tax details',
  'store.deleted': 'Deleted a store',
  'billing.payment_recorded': 'Recorded a payment',
  'billing.payment_confirmed': 'Confirmed a payment',
  'billing.payment_rejected': 'Rejected a payment',
  'settings.billing_changed': 'Changed billing settings',
  'settings.tax_changed': 'Changed tax settings',
  'system.enforcement_run': 'Ran enforcement',
};

export default function AuditLogPage() {
  const [area, setArea] = useState('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ entries: [], pagination: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .getAuditLog({ action: area, search, from, to, page })
        .then((r) => {
          setData(r);
          setError('');
        })
        .catch((err) => setError(err.message))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [area, search, from, to, page]);

  const filter = (fn) => (value) => {
    fn(value);
    setPage(1);
  };

  return (
    <AppShell title="Audit Log">
      <div className="card flush">
        <div className="card-toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="search-bar" style={{ flex: 1, minWidth: 220 }}>
            <span className="search-icon"><Icon name="search" size={15} /></span>
            <input placeholder="Search admin, store or summary" value={search} onChange={(e) => filter(setSearch)(e.target.value)} />
          </div>
          <select className="form-select" style={{ width: 180 }} value={area} onChange={(e) => filter(setArea)(e.target.value)} aria-label="Area">
            {Object.entries(AREAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input type="date" className="form-input" style={{ width: 150 }} value={from} onChange={(e) => filter(setFrom)(e.target.value)} aria-label="From" />
          <input type="date" className="form-input" style={{ width: 150 }} value={to} onChange={(e) => filter(setTo)(e.target.value)} aria-label="To" />
        </div>
        {error && <div className="error-banner" style={{ margin: 16 }}>{error}</div>}
        <div className="table-wrapper">
          <table>
            <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Store</th><th>Details</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
              ) : data.entries.length === 0 ? (
                <tr><td colSpan={5}><div className="empty-state"><p className="muted">Nothing recorded for these filters.</p></div></td></tr>
              ) : (
                data.entries.map((e) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.created_at)}</td>
                    <td>
                      {e.admin_email || <span className="muted">—</span>}
                      {e.ip_address && <div className="cell-sub">{e.ip_address}</div>}
                    </td>
                    <td>
                      {ACTION_LABELS[e.action] || e.action}
                      {e.status_code >= 400 && <span className="badge badge-red" style={{ marginLeft: 6 }}>Refused ({e.status_code})</span>}
                    </td>
                    <td>{e.tenant_id ? <Link href={`/tenants/${e.tenant_id}`}>{e.business_name || 'Store'}</Link> : <span className="muted">—</span>}</td>
                    <td style={{ maxWidth: 380 }}>{e.summary || <span className="muted">{e.method} {e.path}</span>}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {data.pagination && (
          <Pagination
            page={data.pagination.page}
            pageSize={data.pagination.limit}
            total={data.pagination.total}
            totalPages={data.pagination.totalPages}
            onPage={setPage}
          />
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
        Every change an admin makes, and every admin sign-in, is recorded here. Entries cannot be edited or deleted from the admin web.
      </p>
    </AppShell>
  );
}
