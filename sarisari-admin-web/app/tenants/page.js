'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import PlanChangeModal from '@/components/PlanChangeModal';
import Pagination from '@/components/Pagination';
import { Tabs, useCanManage, SUBSCRIBER_BADGES } from '@/components/ui';
import api from '@/lib/api';
import { formatCurrency, formatDate, formatNumber, BILLING_BADGES } from '@/lib/format';

const TIER_COLORS = { free: 'badge-gray', pro: 'badge-purple', enterprise: 'badge-green' };

const STATUS_TABS = [
  { key: '', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'past_due', label: 'Past due' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'expired', label: 'Expired' },
  { key: 'inactive', label: 'Setup incomplete' },
  { key: 'closed', label: 'Closed' },
  { key: 'archived', label: 'Archived' },
];

export default function StoresPage() {
  const router = useRouter();
  const canManage = useCanManage();
  const [modal, setModal] = useState(null);
  const [revision, setRevision] = useState(0);
  const [accountStatus, setAccountStatus] = useState('');
  const [status, setStatus] = useState('');
  const [tier, setTier] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ subscribers: [], counts: {}, pagination: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const account = params.get('status');
    if (['active', 'inactive', 'suspended', 'cancelled'].includes(account)) setAccountStatus(account);
    else if (STATUS_TABS.some((t) => t.key === account)) setStatus(account);
    if (['free', 'pro', 'enterprise'].includes(params.get('tier'))) setTier(params.get('tier'));
    setSearch(params.get('search') || '');
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const result = await api.getSubscribers({
          status: status || 'all_including_archived', accountStatus, tier, search,
          page, limit: 20, includeMetrics: true,
        });
        if (!cancelled) setData(result);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, search ? 300 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [status, accountStatus, tier, search, page, revision]);

  const c = data.counts || {};
  const all = Object.values(c).reduce((sum, n) => sum + n, 0);

  return (
    <AppShell
      title="Stores"
      actions={<Link href="/users" className="btn btn-ghost btn-sm">All user accounts</Link>}
    >
      <Tabs
        tabs={STATUS_TABS.map((t) => ({ ...t, count: t.key ? c[t.key] || 0 : all }))}
        value={status}
        onChange={(key) => { setStatus(key); setPage(1); }}
      />

      <div className="card flush">
        <div className="card-toolbar">
          <div className="search-bar" style={{ flex: 1, minWidth: 220 }}>
            <span className="search-icon"><Icon name="search" size={15} /></span>
            <input
              type="text"
              placeholder="Search store, owner name or email"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
          </div>
          <select
            className="form-select"
            value={tier}
            onChange={(event) => { setTier(event.target.value); setPage(1); }}
            style={{ width: 150 }}
            aria-label="Plan"
          >
            <option value="">All plans</option>
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="enterprise">Enterprise</option>
          </select>
          <select className="form-select" aria-label="Account status" style={{ width: 190 }}
            value={accountStatus} onChange={(e) => { setAccountStatus(e.target.value); setPage(1); }}>
            <option value="">All account statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="suspended">Suspended</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        {error && <div className="error-banner" style={{ margin: 16 }}>{error}</div>}

        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Store / Owner</th>
                <th>Plan / Account</th>
                <th>Billing</th>
                <th>Branches / Staff</th>
                <th className="num">Products</th>
                <th className="num">Sales / Transactions</th>
                <th>Open items</th>
                <th>Joined</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
              ) : error ? null : data.subscribers.length === 0 ? (
                <tr><td colSpan={9}><div className="empty-state"><p className="muted">No stores match.</p></div></td></tr>
              ) : (
                data.subscribers.map((s) => (
                  <tr key={s.tenant_id} className="clickable" onClick={() => router.push(`/tenants/${s.tenant_id}`)}>
                    <td>
                      <Link href={`/tenants/${s.tenant_id}`} className="cell-title" onClick={(e) => e.stopPropagation()}>{s.business_name}</Link>
                      <div className="cell-sub">{s.owner_name && `${s.owner_name} · `}{s.owner_user_email || s.owner_email}</div>
                    </td>
                    <td>
                      <span className={`badge ${TIER_COLORS[s.subscription_tier] || 'badge-gray'}`}>{s.subscription_tier}</span>
                      <div className="cell-sub">{s.subscription_status}</div>
                    </td>
                    <td>
                      <div><span className={`badge ${SUBSCRIBER_BADGES[s.subscriber_status] || 'badge-gray'}`}>{s.status_label}</span></div>
                      <span className={`badge ${BILLING_BADGES[s.billing?.state] || 'badge-gray'}`} title={s.billing?.label}>
                        {s.billing?.label}
                      </span>
                    </td>
                    <td>{s.branch_count} open<div className="cell-sub">{s.staff_count} staff</div></td>
                    <td className="num">{formatNumber(s.product_count)}</td>
                    <td className="num">{formatCurrency(s.total_revenue)}<div className="cell-sub">{formatNumber(s.transaction_count)} transactions</div></td>
                    <td className="cell-sub">
                      {s.open_tickets > 0 && <div>{s.open_tickets} open ticket{s.open_tickets === 1 ? '' : 's'}</div>}
                      {s.open_violations > 0 && <div style={{ color: 'var(--danger)' }}>{s.open_violations} violation{s.open_violations === 1 ? '' : 's'}</div>}
                      {!s.open_tickets && !s.open_violations && '—'}
                    </td>
                    <td>{formatDate(s.created_at)}</td>
                    <td>{canManage && !s.archived_at && (
                      <button className="btn btn-ghost btn-xs" onClick={(e) => {
                        e.stopPropagation();
                        setModal({ ...s, id: s.tenant_id });
                      }}>Change plan</button>
                    )}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={data.pagination?.page || 1}
          pageSize={data.pagination?.limit || 20}
          total={data.pagination?.total || 0}
          totalPages={data.pagination?.totalPages || 1}
          onPage={setPage}
        />
      </div>
      {modal && <PlanChangeModal tenant={modal} onClose={() => setModal(null)}
        onSaved={() => { setModal(null); setRevision((n) => n + 1); }} />}
    </AppShell>
  );
}
