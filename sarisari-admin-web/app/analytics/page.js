'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import KpiCard from '@/components/KpiCard';
import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import AiForecastPanel from '@/components/AiForecastPanel';
import RestockRecommendationsPanel from '@/components/RestockRecommendationsPanel';
import api from '@/lib/api';
import { usePlanTerms } from '@/lib/plans';
import { formatCurrency, formatNumber } from '@/lib/format';
import { COLORS, STATUS_COLORS, TIER_COLORS, baseOptions } from '@/lib/chart-theme';
import { monthlySeries, percent } from '@/lib/series';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Tooltip } from 'chart.js';
import { Bar } from 'react-chartjs-2';

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip);

// Shipped prices, used until the saved plan prices load.
const FALLBACK_PRICING = { free: 0, pro: 299, enterprise: 999 };
const TIERS = [
  { key: 'free', label: 'Free' },
  { key: 'pro', label: 'Pro' },
  { key: 'enterprise', label: 'Enterprise' },
];
const STATUSES = [
  { key: 'active', label: 'Active' },
  { key: 'inactive', label: 'Inactive' },
  { key: 'suspended', label: 'Suspended' },
  { key: 'cancelled', label: 'Cancelled' },
];
const TIER_BADGES = { free: 'badge-gray', pro: 'badge-purple', enterprise: 'badge-green' };
const STATUS_BADGES = { active: 'badge-green', inactive: 'badge-gray', suspended: 'badge-red', cancelled: 'badge-amber' };

function ShareRows({ rows, total, colors, format = formatNumber, hrefFor }) {
  return (
    <>
      <div className="share-bar">
        {rows.map((r) => (
          <span key={r.key} style={{ width: `${percent(r.value, total)}%`, background: colors[r.key] }} />
        ))}
      </div>
      {rows.map((r) => {
        const Row = hrefFor ? Link : 'div';
        return (
        <Row key={r.key} className="info-row" {...(hrefFor ? { href: hrefFor(r) } : {})}>
          <span className="info-row-label" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="dot" style={{ color: colors[r.key], width: 8, height: 8 }} />
            {r.label}
          </span>
          <span className="info-row-value">
            {format(r.value)} <span className="muted">· {percent(r.value, total).toFixed(0)}%</span>
          </span>
        </Row>
        );
      })}
    </>
  );
}

export default function AnalyticsPage() {
  const terms = usePlanTerms();
  const PLAN_PRICING = terms
    ? Object.fromEntries(Object.entries(terms.plans).map(([tier, plan]) => [tier, Number(plan.monthlyPrice) || 0]))
    : FALLBACK_PRICING;
  const router = useRouter();
  const [stats, setStats] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [aiOverview, setAiOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getPlatformStats(), api.getAllTenants({ limit: 100 }), api.getAdminAiOverview()])
      .then(([platformData, allTenants, aiData]) => {
        if (cancelled) return;
        setStats(platformData);
        setTenants(allTenants);
        setAiOverview(aiData);
      })
      .catch((err) => !cancelled && setError(err.message || 'Unable to load analytics.'))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, []);

  if (loading || error) {
    return (
      <AppShell title="Analytics">
        {error ? <div className="error-banner">{error}</div> : <div className="loading-spinner"><div className="spinner" /></div>}
      </AppShell>
    );
  }

  const s = stats?.stats || {};
  const totalTenants = Number(s.total_tenants || 0);
  const paidTenants = Number(s.pro_tenants || 0) + Number(s.enterprise_tenants || 0);
  const totalRevenue = Number(s.platform_total_revenue || 0);
  const mrr = Number(s.pro_tenants || 0) * PLAN_PRICING.pro + Number(s.enterprise_tenants || 0) * PLAN_PRICING.enterprise;

  const kpis = [
    { label: 'Store sales', value: formatCurrency(totalRevenue, { decimals: 0 }), note: 'All time', href: '#top-stores' },
    { label: 'Monthly recurring revenue', value: formatCurrency(mrr, { decimals: 0 }), note: `${formatNumber(paidTenants)} paid stores`, href: '/subscriptions' },
    { label: 'Paid conversion', value: `${percent(paidTenants, totalTenants).toFixed(1)}%`, href: '/subscriptions' },
    { label: 'Active rate', value: `${percent(s.active_tenants, totalTenants).toFixed(1)}%`, href: '/tenants?status=active' },
    { label: 'Sales per store', value: formatCurrency(totalTenants ? totalRevenue / totalTenants : 0, { decimals: 0 }), href: '#top-stores' },
    { label: 'Transactions per store', value: (totalTenants ? Number(s.total_transactions || 0) / totalTenants : 0).toFixed(1), href: '#top-stores' },
  ];

  const tierRows = TIERS.map((t) => ({ ...t, value: tenants.filter((x) => x.subscription_tier === t.key).length }));
  const tierRevenueRows = TIERS.map((t) => ({
    ...t,
    value: tenants.filter((x) => x.subscription_tier === t.key).reduce((sum, x) => sum + Number(x.total_revenue || 0), 0),
  }));
  const statusRows = STATUSES.map((st) => ({ ...st, value: tenants.filter((x) => x.subscription_status === st.key).length }));
  const signups = monthlySeries(tenants, 6);
  const topStores = [...tenants]
    .sort((a, b) => Number(b.total_revenue || 0) - Number(a.total_revenue || 0)
      || Number(b.transaction_count || 0) - Number(a.transaction_count || 0))
    .slice(0, 8);

  return (
    <AppShell title="Analytics">
      <div className="kpi-grid">
        {kpis.map((kpi) => <KpiCard key={kpi.label} {...kpi} />)}
      </div>

      <div className="grid-main-side section">
        <AiForecastPanel forecast={aiOverview?.forecast} title="Platform sales forecast" />

        <div className="card">
          <div className="card-header">
            <div className="card-title">Stores by plan</div>
          </div>
          <ShareRows rows={tierRows} total={tenants.length} colors={TIER_COLORS} hrefFor={(r) => `/tenants?tier=${r.key}`} />

          <div className="card-header" style={{ marginTop: 24 }}>
            <div className="card-title">Sales by plan</div>
          </div>
          <ShareRows
            rows={tierRevenueRows}
            total={tierRevenueRows.reduce((sum, r) => sum + r.value, 0)}
            colors={TIER_COLORS}
            format={(v) => formatCurrency(v, { decimals: 0 })}
            hrefFor={(r) => `/tenants?tier=${r.key}`}
          />
        </div>
      </div>

      <div className="grid-main-side section">
        <div className="card">
          <div className="card-header">
            <div className="card-title">New stores</div>
            <span className="muted">Last 6 months</span>
          </div>
          <div className="chart-container">
            <Bar
              data={{
                labels: signups.labels,
                datasets: [{ data: signups.data, backgroundColor: COLORS.accent, borderRadius: 4, maxBarThickness: 40 }],
              }}
              options={baseOptions()}
            />
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">Account status</div>
          </div>
          <ShareRows rows={statusRows} total={tenants.length} colors={STATUS_COLORS} hrefFor={(r) => `/tenants?status=${r.key}`} />
        </div>
      </div>

      <div className="card flush section" id="top-stores">
        <div className="card-header" style={{ paddingBottom: 14 }}>
          <div className="card-title">Top stores</div>
          <span className="muted">By sales</span>
        </div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th style={{ width: 48 }}>#</th>
                <th>Store</th>
                <th>Plan</th>
                <th>Status</th>
                <th className="num">Transactions</th>
                <th className="num">Sales</th>
              </tr>
            </thead>
            <tbody>
              {topStores.map((t, i) => (
                <tr key={t.id} className="clickable" onClick={() => router.push(`/tenants/${t.id}`)}>
                  <td className="muted">{i + 1}</td>
                  <td>
                    <Link href={`/tenants/${t.id}`} className="cell-title" onClick={(e) => e.stopPropagation()}>{t.business_name}</Link>
                    <div className="cell-sub">{t.owner_email}</div>
                  </td>
                  <td><span className={`badge ${TIER_BADGES[t.subscription_tier] || 'badge-gray'}`}>{t.subscription_tier}</span></td>
                  <td><span className={`badge ${STATUS_BADGES[t.subscription_status] || 'badge-gray'}`}>{t.subscription_status}</span></td>
                  <td className="num">{formatNumber(t.transaction_count)}</td>
                  <td className="num" style={{ fontWeight: 500 }}>{formatCurrency(t.total_revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <RestockRecommendationsPanel restock={aiOverview?.restock} showTenant limit={10} />
    </AppShell>
  );
}
