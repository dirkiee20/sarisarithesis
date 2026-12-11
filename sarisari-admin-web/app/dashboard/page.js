'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import KpiCard from '@/components/KpiCard';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { COLORS, TIER_COLORS, baseOptions } from '@/lib/chart-theme';
import { dailySeries, percent } from '@/lib/series';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip } from 'chart.js';
import { Bar } from 'react-chartjs-2';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip);

const TIER_BADGES = { free: 'badge-gray', pro: 'badge-purple', enterprise: 'badge-green' };
const STATUS_BADGES = { active: 'badge-green', inactive: 'badge-gray', suspended: 'badge-red', cancelled: 'badge-amber' };

export default function DashboardPage() {
  const router = useRouter();
  const [stats, setStats] = useState(null);
  const [recent, setRecent] = useState([]);
  const [suspended, setSuspended] = useState([]);
  const [pendingPayments, setPendingPayments] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      api.getPlatformStats(),
      api.getTenants({ limit: 6 }),
      api.getTenants({ status: 'suspended', limit: 5 }),
      api.getPaymentSubmissions('pending').catch(() => ({ submissions: [] })),
    ])
      .then(([s, r, sus, pay]) => {
        setStats(s);
        setRecent(r.tenants || []);
        setSuspended(sus.tenants || []);
        setPendingPayments((pay.submissions || []).length);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <AppShell title="Dashboard">
        <div className="loading-spinner"><div className="spinner" /></div>
      </AppShell>
    );
  }

  const s = stats?.stats || {};
  const signups = dailySeries(stats?.signupTrend || [], 30);
  const total = Number(s.total_tenants || 0);
  const tiers = [
    { key: 'free', label: 'Free', count: Number(s.free_tenants || 0) },
    { key: 'pro', label: 'Pro', count: Number(s.pro_tenants || 0) },
    { key: 'enterprise', label: 'Enterprise', count: Number(s.enterprise_tenants || 0) },
  ];

  const kpis = [
    { label: 'Stores', value: formatNumber(total), note: `${formatNumber(s.new_tenants_30d)} new in 30 days`, href: '/tenants' },
    { label: 'Active stores', value: formatNumber(s.active_tenants), note: `${percent(s.active_tenants, total).toFixed(0)}% of all stores`, href: '/tenants?status=active' },
    { label: 'Users', value: formatNumber(s.total_users), href: '/users' },
    { label: 'Transactions', value: formatNumber(s.total_transactions), href: '/analytics' },
    { label: 'Store sales', value: formatCurrency(s.platform_total_revenue, { decimals: 0 }), note: 'All time', href: '/analytics' },
    { label: 'Suspended', value: formatNumber(s.suspended_tenants), alert: Number(s.suspended_tenants) > 0, href: '/tenants?status=suspended' },
  ];

  return (
    <AppShell title="Dashboard">
      {error && <div className="error-banner">{error}</div>}

      <div className="kpi-grid">
        {kpis.map((kpi) => <KpiCard key={kpi.label} {...kpi} />)}
      </div>

      <div className="grid-main-side section">
        <div className="card">
          <div className="card-header">
            <div className="card-title">New stores</div>
            <span className="muted">Last 30 days</span>
          </div>
          <div className="chart-container">
            <Bar
              data={{
                labels: signups.labels,
                datasets: [{ data: signups.data, backgroundColor: COLORS.accent, borderRadius: 3, maxBarThickness: 18 }],
              }}
              options={baseOptions()}
            />
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">Plans</div>
            <Link href="/subscriptions" className="btn btn-ghost btn-xs">View</Link>
          </div>
          <div className="share-bar">
            {tiers.map((t) => (
              <span key={t.key} style={{ width: `${percent(t.count, total)}%`, background: TIER_COLORS[t.key] }} />
            ))}
          </div>
          {tiers.map((t) => (
            <Link key={t.key} href={`/tenants?tier=${t.key}`} className="info-row">
              <span className="info-row-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="dot" style={{ color: TIER_COLORS[t.key], width: 8, height: 8 }} />
                {t.label}
              </span>
              <span className="info-row-value">
                {formatNumber(t.count)} <span className="muted">· {percent(t.count, total).toFixed(0)}%</span>
              </span>
            </Link>
          ))}
          <div className="info-row">
            <span className="info-row-label">Payments to confirm</span>
            <span className="info-row-value">
              {pendingPayments > 0
                ? <Link href="/subscriptions" className="badge badge-amber plain">{pendingPayments} waiting</Link>
                : 'None'}
            </span>
          </div>
        </div>
      </div>

      <div className="grid-main-side">
        <div className="card flush">
          <div className="card-header">
            <div className="card-title">Latest stores</div>
            <Link href="/tenants" className="btn btn-ghost btn-xs">All stores</Link>
          </div>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {recent.length === 0 ? (
                  <tr><td colSpan={4}><div className="empty-state"><h3>No stores yet</h3></div></td></tr>
                ) : recent.map((t) => (
                  <tr key={t.id} className="clickable" onClick={() => router.push(`/tenants/${t.id}`)}>
                    <td>
                      <Link href={`/tenants/${t.id}`} className="cell-title" onClick={(e) => e.stopPropagation()}>{t.business_name}</Link>
                      <div className="cell-sub">{t.owner_email}</div>
                    </td>
                    <td><span className={`badge ${TIER_BADGES[t.subscription_tier] || 'badge-gray'}`}>{t.subscription_tier}</span></td>
                    <td><span className={`badge ${STATUS_BADGES[t.subscription_status] || 'badge-gray'}`}>{t.subscription_status}</span></td>
                    <td className="muted">{formatDate(t.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">Suspended stores</div>
            {suspended.length > 0 && (
              <Link href="/tenants?status=suspended" className="btn btn-ghost btn-xs">View all</Link>
            )}
          </div>
          {suspended.length === 0 ? (
            <div className="muted" style={{ padding: '12px 0' }}>No suspended stores.</div>
          ) : suspended.map((t) => (
            <Link key={t.id} href={`/tenants/${t.id}`} className="info-row">
              <span style={{ minWidth: 0 }}>
                <div className="cell-title">{t.business_name}</div>
                <div className="cell-sub">{t.owner_email}</div>
              </span>
              <span className={`badge ${TIER_BADGES[t.subscription_tier] || 'badge-gray'}`}>{t.subscription_tier}</span>
            </Link>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
