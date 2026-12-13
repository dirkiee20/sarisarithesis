'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import Pagination from '@/components/Pagination';
import { Kpis, Tabs, SUBSCRIBER_BADGES } from '@/components/ui';
import api from '@/lib/api';
import { formatNumber, BILLING_BADGES } from '@/lib/format';

const TIER_COLORS = { free: 'badge-gray', pro: 'badge-purple', enterprise: 'badge-green' };

const STATUS_TABS = [
  { key: '', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'past_due', label: 'Past due' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'expired', label: 'Expired' },
  { key: 'archived', label: 'Archived' },
];

/**
 * Subscribers: the store owners who signed up, and where each stands with
 * the platform. The Stores pages show the same records from the business
 * side.
 */
export default function SubscribersPage() {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [tier, setTier] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ subscribers: [], counts: {}, pagination: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.getSubscribers({ status, tier, search, page, limit: 20 }));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [status, tier, page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      load();
    }, 400);
    return () => clearTimeout(timer);
  }, [search]);

  const c = data.counts || {};
  const all = Object.entries(c).filter(([k]) => k !== 'archived').reduce((sum, [, n]) => sum + n, 0);

  return (
    <AppShell
      title="Subscribers"
      actions={<Link href="/users" className="btn btn-ghost btn-sm">All user accounts</Link>}
    >
      <Kpis
        items={[
          { label: 'Subscribers', value: formatNumber(all) },
          { label: 'Active', value: formatNumber(c.active) },
          { label: 'Past due', value: formatNumber(c.past_due), alert: c.past_due > 0 },
          { label: 'Suspended', value: formatNumber(c.suspended), alert: c.suspended > 0 },
          { label: 'Free month ended', value: formatNumber(c.expired) },
          { label: 'Archived', value: formatNumber(c.archived) },
        ]}
      />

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
              onChange={(event) => setSearch(event.target.value)}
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
        </div>

        {error && <div className="error-banner" style={{ margin: 16 }}>{error}</div>}

        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Store owner</th>
                <th>Business</th>
                <th>Plan</th>
                <th>Billing</th>
                <th className="num">Branches</th>
                <th className="num">Staff</th>
                <th>Open items</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
              ) : data.subscribers.length === 0 ? (
                <tr><td colSpan={8}><div className="empty-state"><p className="muted">No subscribers match.</p></div></td></tr>
              ) : (
                data.subscribers.map((s) => (
                  <tr key={s.tenant_id} style={{ cursor: 'pointer' }} onClick={() => router.push(`/subscribers/${s.tenant_id}`)}>
                    <td>
                      <div className="cell-title">{s.owner_name || '—'}</div>
                      <div className="cell-sub">{s.owner_user_email || s.owner_email}</div>
                    </td>
                    <td>{s.business_name}</td>
                    <td><span className={`badge ${TIER_COLORS[s.subscription_tier] || 'badge-gray'}`}>{s.subscription_tier}</span></td>
                    <td>
                      <span className={`badge ${BILLING_BADGES[s.billing?.state] || 'badge-gray'}`} title={s.billing?.label}>
                        {s.billing?.label}
                      </span>
                    </td>
                    <td className="num">{s.branch_count}</td>
                    <td className="num">{s.staff_count}</td>
                    <td className="cell-sub">
                      {s.open_tickets > 0 && <div>{s.open_tickets} open ticket{s.open_tickets === 1 ? '' : 's'}</div>}
                      {s.open_violations > 0 && <div style={{ color: 'var(--danger)' }}>{s.open_violations} violation{s.open_violations === 1 ? '' : 's'}</div>}
                      {!s.open_tickets && !s.open_violations && '—'}
                    </td>
                    <td><span className={`badge ${SUBSCRIBER_BADGES[s.subscriber_status] || 'badge-gray'}`}>{s.status_label}</span></td>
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
    </AppShell>
  );
}
