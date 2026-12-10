'use client';
import { useState, useEffect } from 'react';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import Link from 'next/link';
import { BILLING_BADGES, formatCurrency, formatDate, formatNumber } from '@/lib/format';
import PaymentSubmissions from '@/components/PaymentSubmissions';
import Icon from '@/components/Icon';
import Pagination from '@/components/Pagination';

const TIER_COLORS   = { free: 'badge-gray', pro: 'badge-purple', enterprise: 'badge-green' };
const STATUS_COLORS = { active: 'badge-green', inactive: 'badge-gray', suspended: 'badge-red', cancelled: 'badge-amber' };


export default function SubscriptionsPage() {
  const [tenants, setTenants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState(null);
  const [submissions, setSubmissions] = useState([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const load = () =>
    Promise.all([
      api.getTenants({ limit: 100 }),
      api.getPlatformStats(),
      api.getPaymentSubmissions('pending'),
    ])
      .then(([t, s, p]) => {
        setTenants(t.tenants || []);
        setStats(s.stats || {});
        setSubmissions(p.submissions || []);
      })
      .catch(console.error)
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, []);

  const estimatedMRR =
    (stats?.pro_tenants || 0) * 299 +
    (stats?.enterprise_tenants || 0) * 999;

  const kpis = [
    { label: 'Monthly recurring revenue', value: formatCurrency(estimatedMRR, { decimals: 0 }), note: 'Estimated from paid plans' },
    { label: 'Pro', value: formatNumber(stats?.pro_tenants), note: '₱299 / month' },
    { label: 'Enterprise', value: formatNumber(stats?.enterprise_tenants), note: '₱999 / month' },
    { label: 'Free', value: formatNumber(stats?.free_tenants) },
    { label: 'Suspended', value: formatNumber(stats?.suspended_tenants), alert: Number(stats?.suspended_tenants) > 0 },
  ];

  const PAGE_SIZE = 15;
  const query = search.trim().toLowerCase();
  const filtered = query
    ? tenants.filter((t) => `${t.business_name} ${t.owner_email}`.toLowerCase().includes(query))
    : tenants;
  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <AppShell title="Subscriptions">
      <div className="kpi-grid">
        {kpis.map((kpi) => (
          <div key={kpi.label} className={`kpi-card ${kpi.alert ? 'alert' : ''}`}>
            <div className="kpi-value">{kpi.value}</div>
            <div className="kpi-label">{kpi.label}</div>
            {kpi.note && <div className="kpi-change">{kpi.note}</div>}
          </div>
        ))}
      </div>

      <PaymentSubmissions submissions={submissions} onChanged={load} />

      <div className="card flush">
        <div className="card-header" style={{ paddingBottom: 14 }}>
          <div className="card-title">All subscriptions</div>
          <div className="search-bar" style={{ width: 280 }}>
            <span className="search-icon"><Icon name="search" size={15} /></span>
            <input
              type="text"
              placeholder="Search stores"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
        </div>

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
              ) : (
                visible.map((t) => {
                  const price = t.subscription_tier === 'pro' ? 299
                    : t.subscription_tier === 'enterprise' ? 999 : 0;
                  return (
                    <tr key={t.id}>
                      <td>
                        <Link href={`/tenants/${t.id}`} className="cell-title">{t.business_name}</Link>
                        <div className="cell-sub">{t.owner_email}</div>
                      </td>
                      <td><span className={`badge ${TIER_COLORS[t.subscription_tier]}`}>{t.subscription_tier}</span></td>
                      <td><span className={`badge ${STATUS_COLORS[t.subscription_status]}`}>{t.subscription_status}</span></td>
                      <td>
                        {t.billing && t.billing.state !== 'free' ? (
                          <span className={`badge plain ${BILLING_BADGES[t.billing.state] || 'badge-gray'}`}>{t.billing.label}</span>
                        ) : <span className="muted">—</span>}
                      </td>
                      <td className="num">{price > 0 ? formatCurrency(price, { decimals: 0 }) : <span className="muted">—</span>}</td>
                      <td className="muted">{formatDate(t.created_at)}</td>
                      <td>
                        <TierQuickChange tenant={t} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageSize={PAGE_SIZE} total={filtered.length} totalPages={totalPages} onPage={setPage} />
      </div>
    </AppShell>
  );
}

function TierQuickChange({ tenant }) {
  const [tier, setTier] = useState(tenant.subscription_tier);
  const [saving, setSaving] = useState(false);

  const handleChange = async (newTier) => {
    setSaving(true);
    setTier(newTier);
    try {
      await api.updateTenantSubscription(tenant.id, { tier: newTier });
    } catch (err) {
      alert(err.message);
      setTier(tenant.subscription_tier);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="segmented" role="group" aria-label="Plan">
      {['free', 'pro', 'enterprise'].map((t) => (
        <button
          key={t}
          disabled={saving || tier === t}
          onClick={() => handleChange(t)}
          className={tier === t ? 'active' : ''}
        >
          {t}
        </button>
      ))}
    </div>
  );
}
