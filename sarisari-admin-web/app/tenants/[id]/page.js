'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import PlanChangeModal from '@/components/PlanChangeModal';
import AiForecastPanel from '@/components/AiForecastPanel';
import RestockRecommendationsPanel from '@/components/RestockRecommendationsPanel';
import TenantProducts from '@/components/tenant/TenantProducts';
import TenantBilling from '@/components/tenant/TenantBilling';
import TenantTax from '@/components/tenant/TenantTax';
import TenantStaff from '@/components/tenant/TenantStaff';
import TenantSales from '@/components/tenant/TenantSales';
import TenantShifts from '@/components/tenant/TenantShifts';
import TenantExpenses from '@/components/tenant/TenantExpenses';
import TenantUtang from '@/components/tenant/TenantUtang';
import { BranchModal, StoreDetailsModal } from '@/components/tenant/StoreEditors';
import { useCanManage } from '@/components/ui';
import RoleComparison from '@/components/RoleComparison';
import api from '@/lib/api';
import Icon from '@/components/Icon';
import { BILLING_BADGES } from '@/lib/format';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'products', label: 'Products' },
  { key: 'sales', label: 'Sales' },
  { key: 'shifts', label: 'Shifts' },
  { key: 'expenses', label: 'Expenses' },
  { key: 'utang', label: 'Utang' },
  { key: 'billing', label: 'Billing' },
  { key: 'tax', label: 'Tax' },
];

const TIER_COLORS = {
  free: 'badge-gray',
  pro: 'badge-purple',
  enterprise: 'badge-green',
};

const STATUS_COLORS = {
  active: 'badge-green',
  inactive: 'badge-gray',
  suspended: 'badge-red',
  cancelled: 'badge-amber',
};

function formatDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatDateTime(value) {
  if (!value) return 'Never';
  return new Date(value).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatCurrency(value, options = {}) {
  const { compact = false, decimals = 2 } = options;

  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    notation: compact ? 'compact' : 'standard',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number(value || 0));
}

export default function TenantDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const [showDelete, setShowDelete] = useState(false);
  const [data, setData] = useState(null);
  const [aiInsights, setAiInsights] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [policies, setPolicies] = useState(null);
  const [editingDetails, setEditingDetails] = useState(false);
  const [editingBranch, setEditingBranch] = useState(null);
  const canManage = useCanManage();

  useEffect(() => {
    api.getPolicies().then(setPolicies).catch(console.error);
  }, []);

  // ?tab=tax (from a branch's products page) opens that tab.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some((t) => t.key === requested)) setTab(requested);
  }, []);

  const reloadTenant = async () => {
    try {
      setData(await api.getTenantById(id));
    } catch (err) {
      alert(err.message);
    }
  };

  useEffect(() => {
    let cancelled = false;

    async function fetchData() {
      setLoading(true);

      try {
        const [tenantData, aiData] = await Promise.all([
          api.getTenantById(id),
          api.getTenantAiInsights(id),
        ]);

        if (cancelled) return;

        setData(tenantData);
        setAiInsights(aiData);
        setError('');
      } catch (err) {
        if (cancelled) return;
        console.error(err);
        setError(err.message || 'Unable to load tenant details.');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    fetchData();

    return () => {
      cancelled = true;
    };
  }, [id]);

  const handleSubscriptionSaved = async () => {
    setShowModal(false);
    setData(await api.getTenantById(id));
  };

  if (loading) {
    return (
      <AppShell title="Store" parent={{ href: '/tenants', label: 'Stores' }}>
        <div className="loading-spinner">
          <div className="spinner" />
        </div>
      </AppShell>
    );
  }

  if (error) {
    return (
      <AppShell title="Store" parent={{ href: '/tenants', label: 'Stores' }}>
        <div className="error-banner">{error}</div>
      </AppShell>
    );
  }

  if (!data) {
    return (
      <AppShell title="Not found" parent={{ href: '/tenants', label: 'Stores' }}>
        <div className="empty-state">
          <h3>Store not found</h3>
        </div>
      </AppShell>
    );
  }

  const { tenant, users, stats, billing } = data;
  const openViolations = (data.violations || []).filter((v) => v.status === 'open').length;
  const branches = data.branches || [];

  const kpis = [
    { label: 'Products', value: Number(stats?.products || 0).toLocaleString('en-PH') },
    { label: 'Transactions', value: Number(stats?.transactions || 0).toLocaleString('en-PH') },
    { label: 'Sales', value: formatCurrency(stats?.total_revenue) },
    { label: 'Expenses', value: formatCurrency(stats?.expenses) },
  ];

  return (
    <AppShell
      title={tenant.business_name}
      parent={{ href: '/tenants', label: 'Stores' }}
      actions={(
        <>
          <span className={`badge ${TIER_COLORS[tenant.subscription_tier] || 'badge-gray'}`}>{tenant.subscription_tier}</span>
          <span className={`badge ${STATUS_COLORS[tenant.subscription_status] || 'badge-gray'}`}>{tenant.subscription_status}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setShowModal(true)}>Change plan</button>
          <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => setShowDelete(true)}>Delete</button>
        </>
      )}
    >
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            className={`tab ${tab === t.key ? 'active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
            {t.key === 'products' && stats?.products ? <span className="tab-count">{stats.products}</span> : null}
            {t.key === 'billing' && openViolations > 0 ? <span className="tab-count" style={{ background: 'var(--danger-dim)', color: 'var(--danger)' }}>{openViolations}</span> : null}
          </button>
        ))}
      </div>

      {tab === 'products' && <TenantProducts tenantId={tenant.id} branches={branches} />}
      {tab === 'billing' && <TenantBilling data={data} policies={policies} onChanged={reloadTenant} />}
      {tab === 'tax' && <TenantTax tenant={tenant} onChanged={reloadTenant} />}
      {tab === 'sales' && <TenantSales tenantId={tenant.id} branches={branches} />}
      {tab === 'shifts' && <TenantShifts tenantId={tenant.id} branches={branches} />}
      {tab === 'expenses' && <TenantExpenses tenantId={tenant.id} branches={branches} />}
      {tab === 'utang' && <TenantUtang tenantId={tenant.id} branches={branches} />}

      {tab === 'overview' && (<>
        <div className="kpi-grid">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="kpi-card">
              <div className="kpi-value">{kpi.value}</div>
              <div className="kpi-label">{kpi.label}</div>
            </div>
          ))}
        </div>

        <div className="grid-main-side section">
          <AiForecastPanel forecast={aiInsights?.forecast} />

          <div className="card">
            <div className="card-header">
              <div className="card-title">Details</div>
              {canManage && (
                <button className="btn btn-ghost btn-sm" onClick={() => setEditingDetails(true)}>Edit</button>
              )}
            </div>
            <div className="detail-grid" style={{ gridTemplateColumns: '1fr' }}>
              {[
                { label: 'Store name', value: tenant.business_name },
                { label: 'Owner email', value: tenant.owner_email || '—' },
                { label: 'Phone', value: tenant.phone || '—' },
                { label: 'Address', value: tenant.address || '—' },
                {
                  label: 'Billing',
                  value: billing
                    ? <span className={`badge plain ${BILLING_BADGES[billing.state] || 'badge-gray'}`}>{billing.label}</span>
                    : 'Free plan',
                },
                { label: 'Joined', value: formatDate(tenant.created_at) },
                { label: 'Store ID', value: <code>{tenant.id}</code> },
              ].map((item) => (
                <div key={item.label} className="detail-item">
                  <label>{item.label}</label>
                  <p>{item.value}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="section">
          <RestockRecommendationsPanel restock={aiInsights?.restock} limit={10} />
        </div>

        <div className="card flush section">
          <div className="card-header" style={{ paddingBottom: 14 }}>
            <div>
              <div className="card-title">Branches</div>
              <div className="card-subtitle">Open a branch to see and change its products, prices and stock.</div>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="muted">{branches.filter((b) => b.is_active).length} open of {branches.length}</span>
              {canManage && (
                <button className="btn btn-primary btn-sm" onClick={() => setEditingBranch('new')}>Add branch</button>
              )}
            </div>
          </div>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Status</th>
                  <th className="num">Staff</th>
                  <th className="num">Sales, 30 days</th>
                  <th className="num">Sales, all time</th>
                  <th>Last sync</th>
                  <th>Opened</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => (
                  <tr
                    key={b.id}
                    className="clickable"
                    onClick={() => router.push(`/tenants/${tenant.id}/branches/${b.id}`)}
                  >
                    <td>
                      <div className="cell-title">
                        <Link
                          href={`/tenants/${tenant.id}/branches/${b.id}`}
                          className="cell-link"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {b.name}
                        </Link>
                        {b.is_main && <span className="badge badge-gray" style={{ marginLeft: 6 }}>Main</span>}
                      </div>
                      {b.address && <div className="cell-sub">{b.address}</div>}
                    </td>
                    <td>
                      <span className={`badge ${b.is_active ? 'badge-green' : 'badge-gray'}`}>
                        {b.is_active ? 'Open' : 'Closed'}
                      </span>
                    </td>
                    <td className="num">{b.staff_count}</td>
                    <td className="num">{formatCurrency(b.revenue_30d)}</td>
                    <td className="num">{formatCurrency(b.total_revenue)}</td>
                    <td className="muted">{formatDateTime(b.last_sync_at)}</td>
                    <td className="muted">{formatDate(b.created_at)}</td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>
                      {canManage && (
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ marginRight: 6 }}
                          onClick={(event) => { event.stopPropagation(); setEditingBranch(b); }}
                        >
                          Edit
                        </button>
                      )}
                      <Icon name="chevronRight" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <TenantStaff tenantId={tenant.id} users={users || []} branches={branches} onChanged={reloadTenant} />

        <RoleComparison collapsible />
      </>)}

      {editingDetails && (
        <StoreDetailsModal tenant={tenant} onClose={() => setEditingDetails(false)} onSaved={reloadTenant} />
      )}
      {editingBranch && (
        <BranchModal
          tenantId={tenant.id}
          branch={editingBranch === 'new' ? null : editingBranch}
          onClose={() => setEditingBranch(null)}
          onSaved={reloadTenant}
        />
      )}

      {showDelete && (
        <DeleteStoreModal
          tenant={tenant}
          users={users?.length || 0}
          branches={branches.length}
          onClose={() => setShowDelete(false)}
          onDeleted={() => router.replace('/tenants')}
        />
      )}

      {showModal && (
        <PlanChangeModal
          tenant={tenant}
          onClose={() => setShowModal(false)}
          onSaved={handleSubscriptionSaved}
        />
      )}
    </AppShell>
  );
}

function DeleteStoreModal({ tenant, users, branches, onClose, onDeleted }) {
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const matches = typed.trim() === tenant.business_name.trim();

  const remove = async () => {
    setDeleting(true);
    setError('');
    try {
      await api.deleteTenant(tenant.id, typed.trim());
      onDeleted();
    } catch (err) {
      setError(err.message);
      setDeleting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={deleting ? undefined : onClose}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">Delete store</div>
          <button className="modal-close" onClick={onClose} aria-label="Close" disabled={deleting}>
            <Icon name="close" />
          </button>
        </div>

        <div className="warn-panel" style={{ marginBottom: 16 }}>
          This permanently removes <strong>{tenant.business_name}</strong>: {users} staff account{users === 1 ? '' : 's'},{' '}
          {branches} branch{branches === 1 ? '' : 'es'}, and all products, stock, sales, utang, shifts and billing records.
          It cannot be undone.
        </div>

        <div className="form-group">
          <label className="form-label">Type the store name to confirm</label>
          <input
            className="form-input"
            value={typed}
            placeholder={tenant.business_name}
            onChange={(event) => setTyped(event.target.value)}
            autoFocus
          />
        </div>

        {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose} disabled={deleting}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}
            disabled={!matches || deleting}
            onClick={remove}
          >
            {deleting ? 'Deleting' : 'Delete store'}
          </button>
        </div>
      </div>
    </div>
  );
}
