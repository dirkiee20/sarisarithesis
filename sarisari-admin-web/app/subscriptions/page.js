'use client';
import { useState, useEffect } from 'react';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import Link from 'next/link';
import { useCanManage } from '@/components/ui';
import KpiCard from '@/components/KpiCard';
import { BILLING_BADGES, formatCurrency, formatDate, formatNumber } from '@/lib/format';
import PaymentSubmissions from '@/components/PaymentSubmissions';
import Icon from '@/components/Icon';
import Pagination from '@/components/Pagination';
import PlanChangeModal from '@/components/PlanChangeModal';
import { planPriceLabel, usePlanTerms } from '@/lib/plans';

const TIER_COLORS   = { free: 'badge-gray', pro: 'badge-purple', enterprise: 'badge-green' };
const STATUS_COLORS = { active: 'badge-green', inactive: 'badge-gray', suspended: 'badge-red', cancelled: 'badge-amber' };


export default function SubscriptionsPage() {
  const canManage = useCanManage();
  const [billing, setBilling] = useState('');
  const [total, setTotal] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [tenants, setTenants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState(null);
  const [submissions, setSubmissions] = useState([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [change, setChange] = useState(null); // { tenant, tier }
  const terms = usePlanTerms();

  const PAGE_SIZE = 15;
  const load = () => setRevision((value) => value + 1);
  useEffect(() => {
    let cancelled = false;
    setSummaryError('');
    Promise.all([api.getPlatformStats(), api.getPaymentSubmissions('pending')])
      .then(([s, p]) => {
        if (cancelled) return;
        setStats(s.stats || {});
        setSubmissions(p.submissions || []);
      })
      .catch((err) => { if (!cancelled) setSummaryError(err.message); });
    return () => { cancelled = true; };
  }, [revision]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const result = await api.getTenants({ page, limit: PAGE_SIZE, search: search.trim(), billing });
        if (cancelled) return;
        setTenants(result.tenants);
        setTotal(result.pagination.total);
        if (page > 1 && !result.tenants.length) setPage(Math.max(result.pagination.totalPages, 1));
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, search ? 300 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [page, search, billing, revision]);

  const priceOf = (tier) => terms?.plans?.[tier]?.monthlyPrice || 0;
  const estimatedMRR =
    (stats?.pro_tenants || 0) * priceOf('pro') +
    (stats?.enterprise_tenants || 0) * priceOf('enterprise');

  const kpis = [
    { label: 'Monthly recurring revenue', value: formatCurrency(estimatedMRR, { decimals: 0 }), note: 'Estimated from paid plans' },
    { label: 'Pro', value: formatNumber(stats?.pro_tenants), note: planPriceLabel(terms?.plans?.pro), href: '/tenants?tier=pro' },
    { label: 'Enterprise', value: formatNumber(stats?.enterprise_tenants), note: planPriceLabel(terms?.plans?.enterprise), href: '/tenants?tier=enterprise' },
    { label: 'Free', value: formatNumber(stats?.free_tenants), note: 'One free month per store', href: '/tenants?tier=free' },
    { label: 'Suspended', value: formatNumber(stats?.suspended_tenants), alert: Number(stats?.suspended_tenants) > 0, href: '/tenants?status=suspended' },
  ];

  return (
    <AppShell title="Subscriptions" actions={
      <Link href="/reports?type=subscriptions" className="btn btn-ghost btn-sm">Payment history</Link>
    }>
      {summaryError && <div className="error-banner">{summaryError}</div>}
      <div className="kpi-grid">
        {kpis.map((kpi) => <KpiCard key={kpi.label} {...kpi} />)}
      </div>

      <PaymentSubmissions submissions={submissions} onChanged={load} />

      <div className="card flush">
        <div className="card-header" style={{ paddingBottom: 14, flexWrap: 'wrap' }}>
          <select className="form-select" aria-label="Billing filter" style={{ width: 240 }}
            value={billing} onChange={(e) => { setBilling(e.target.value); setPage(1); }}>
            <option value="">All subscriptions</option>
            <option value="active">Active paid plans</option>
            <option value="upcoming">Renewals due within 30 days</option>
            <option value="overdue">Past due</option>
          </select>
          <div className="search-bar" style={{ width: 280, maxWidth: '100%' }}>
            <span className="search-icon"><Icon name="search" size={15} /></span>
            <input
              type="text"
              placeholder="Search stores"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
        </div>

        {error && <div className="error-banner">{error}</div>}
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Store</th>
                <th>Plan</th>
                <th>Status</th>
                <th>Billing</th>
                <th className="num">Monthly</th>
                <th>Since</th>
                <th>Change plan</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ padding: 48 }}>
                    <div className="spinner" style={{ margin: '0 auto' }} />
                  </td>
                </tr>
              ) : error ? null : tenants.length === 0 ? (
                <tr><td colSpan={7} className="muted">No subscriptions match.</td></tr>
              ) : (
                tenants.map((t) => {
                  const price = priceOf(t.subscription_tier);
                  return (
                    <tr key={t.id}>
                      <td>
                        <Link href={`/tenants/${t.id}?tab=billing`} className="cell-title">{t.business_name}</Link>
                        <div className="cell-sub">{t.owner_email}</div>
                      </td>
                      <td><span className={`badge ${TIER_COLORS[t.subscription_tier]}`}>{t.subscription_tier}</span></td>
                      <td><span className={`badge ${STATUS_COLORS[t.subscription_status]}`}>{t.subscription_status}</span></td>
                      <td>
                        {t.billing ? (
                          <span className={`badge plain ${BILLING_BADGES[t.billing.state] || 'badge-gray'}`}>{t.billing.label}</span>
                        ) : <span className="muted">—</span>}
                        {t.billing?.nextDueDate && <div className="cell-sub">Due {formatDate(t.billing.nextDueDate)}</div>}
                      </td>
                      <td className="num">{price > 0 ? formatCurrency(price, { decimals: 0 }) : <span className="muted">—</span>}</td>
                      <td className="muted">{formatDate(t.created_at)}</td>
                      <td>
                        {canManage && !t.archived_at
                          ? <TierQuickChange tenant={t} onPick={(tier) => setChange({ tenant: t, tier })} />
                          : t.archived_at ? 'Archived' : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageSize={PAGE_SIZE} total={total} totalPages={Math.ceil(total / PAGE_SIZE)} onPage={setPage} />
      </div>

      {change && (
        <PlanChangeModal
          tenant={change.tenant}
          initialTier={change.tier}
          onClose={() => setChange(null)}
          onSaved={() => { setChange(null); load(); }}
        />
      )}
    </AppShell>
  );
}

function TierQuickChange({ tenant, onPick }) {
  return (
    <div className="segmented" role="group" aria-label="Plan">
      {['free', 'pro', 'enterprise'].map((t) => (
        <button
          key={t}
          disabled={tenant.subscription_tier === t}
          onClick={() => onPick(t)}
          className={tenant.subscription_tier === t ? 'active' : ''}
        >
          {t}
        </button>
      ))}
    </div>
  );
}
