'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import Icon from '@/components/Icon';
import Pagination from '@/components/Pagination';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';

const TIER_COLORS = { free: 'badge-gray', pro: 'badge-purple', enterprise: 'badge-green' };
const STATUS_COLORS = { active: 'badge-green', inactive: 'badge-gray', suspended: 'badge-red', cancelled: 'badge-amber' };


export default function TenantsPage() {
  const router = useRouter();
  const [tenants, setTenants] = useState([]);
  const [pagination, setPagination] = useState({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null); // { tenant }

  const fetchTenants = async () => {
    setLoading(true);
    try {
      const params = { page, limit: 15 };
      if (search) params.search = search;
      if (tierFilter) params.tier = tierFilter;
      if (statusFilter) params.status = statusFilter;
      const data = await api.getTenants(params);
      setTenants(data.tenants || []);
      setPagination(data.pagination || {});
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('status');
    if (fromUrl) setStatusFilter(fromUrl);
  }, []);

  useEffect(() => { fetchTenants(); }, [page, tierFilter, statusFilter]);

  // Debounce search
  useEffect(() => {
    const t = setTimeout(() => { setPage(1); fetchTenants(); }, 400);
    return () => clearTimeout(t);
  }, [search]);

  const handleSubscriptionUpdate = async (tenantId, updates) => {
    try {
      await api.updateTenantSubscription(tenantId, updates);
      setModal(null);
      fetchTenants();
    } catch (err) {
      alert(err.message);
    }
  };

  const total = pagination.total || 0;

  return (
    <AppShell title="Stores">
      <div className="card flush">
        <div className="card-toolbar">
          <div className="search-bar" style={{ flex: 1, minWidth: 220 }}>
            <span className="search-icon"><Icon name="search" size={15} /></span>
            <input
              type="text"
              placeholder="Search stores or owner email"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="form-select"
            value={tierFilter}
            onChange={(e) => { setTierFilter(e.target.value); setPage(1); }}
            style={{ width: 150 }}
            aria-label="Plan"
          >
            <option value="">All plans</option>
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="enterprise">Enterprise</option>
          </select>
          <select
            className="form-select"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            style={{ width: 150 }}
            aria-label="Status"
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="suspended">Suspended</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Store</th>
                <th>Plan</th>
                <th>Status</th>
                <th className="num">Products</th>
                <th className="num">Transactions</th>
                <th className="num">Sales</th>
                <th>Joined</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ padding: 48 }}>
                    <div className="spinner" style={{ margin: '0 auto' }} />
                  </td>
                </tr>
              ) : tenants.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="empty-state"><h3>No stores found</h3></div>
                  </td>
                </tr>
              ) : (
                tenants.map((t) => (
                  <tr key={t.id} className="clickable" onClick={() => router.push(`/tenants/${t.id}`)}>
                    <td>
                      <div className="cell-title">{t.business_name}</div>
                      <div className="cell-sub">
                        {t.owner_email}
                        {Number(t.branch_count) > 1 ? ` · ${t.branch_count} branches` : ''}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${TIER_COLORS[t.subscription_tier] || 'badge-gray'}`}>
                        {t.subscription_tier}
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${STATUS_COLORS[t.subscription_status] || 'badge-gray'}`}>
                        {t.subscription_status}
                      </span>
                    </td>
                    <td className="num">{formatNumber(t.product_count)}</td>
                    <td className="num">{formatNumber(t.transaction_count)}</td>
                    <td className="num">{formatCurrency(t.total_revenue)}</td>
                    <td className="muted">{formatDate(t.created_at)}</td>
                    <td>
                      <div className="cell-actions">
                        <button
                          className="btn btn-ghost btn-xs"
                          onClick={(e) => { e.stopPropagation(); setModal(t); }}
                        >
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <Pagination page={page} pageSize={15} total={total} totalPages={pagination.totalPages} onPage={setPage} />
      </div>

      {modal && (
        <SubscriptionModal
          tenant={modal}
          onClose={() => setModal(null)}
          onSave={(updates) => handleSubscriptionUpdate(modal.id, updates)}
        />
      )}
    </AppShell>
  );
}

function SubscriptionModal({ tenant, onClose, onSave }) {
  const [tier, setTier] = useState(tenant.subscription_tier);
  const [status, setStatus] = useState(tenant.subscription_status);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try { await onSave({ tier, status }); }
    finally { setSaving(false); }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">Manage subscription</div>
          <button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>

        <div style={{ marginBottom: 18 }}>
          <div className="cell-title">{tenant.business_name}</div>
          <div className="cell-sub">{tenant.owner_email}</div>
        </div>

        <div className="form-group">
          <label className="form-label">Plan</label>
          <select className="form-select" value={tier} onChange={(e) => setTier(e.target.value)}>
            <option value="free">Free</option>
            <option value="pro">Pro · ₱299/month</option>
            <option value="enterprise">Enterprise · ₱999/month</option>
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Status</label>
          <select className="form-select" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="suspended">Suspended</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        {status === 'suspended' && (
          <div className="warn-panel" style={{ marginBottom: 16 }}>
            The store loses access immediately.
          </div>
        )}

        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
