'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { EditProductModal } from './BranchProductModal';
import { formatCurrency, formatDate, formatDateTime, formatNumber } from '@/lib/format';

const STOCK_BADGES = {
  ok: ['badge-green', 'In stock'],
  low: ['badge-amber', 'Low stock'],
  out: ['badge-red', 'Out of stock'],
};

export default function TenantProducts({ tenantId, branches = [], onChanged }) {
  const [filters, setFilters] = useState({ search: '', category: '', stock: '', branchId: '' });
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setFilters((f) => ({ ...f, search })), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setData(null);
    api
      .getTenantProducts(tenantId, filters)
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setError('');
        }
      })
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [tenantId, filters, revision]);

  const refresh = (message) => {
    setNotice(message);
    setRevision((value) => value + 1);
    onChanged?.();
  };
  const branch = editing && branches.find((b) => b.id === editing.branch_id);

  const totals = data?.totals || {};
  const products = data?.products || [];

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Products</div>
          {data?.lastReportedAt && (
            <div className="card-subtitle">Synced {formatDateTime(data.lastReportedAt)}</div>
          )}
        </div>
      </div>

      <div className="mini-stats">
        <div className="mini-stat"><strong>{formatNumber(totals.productCount)}</strong><span>Products</span></div>
        <div className="mini-stat"><strong>{formatNumber(totals.totalUnits)}</strong><span>Units in stock</span></div>
        <div className="mini-stat"><strong>{formatCurrency(totals.stockValue)}</strong><span>Stock value (retail)</span></div>
        <div className="mini-stat"><strong style={{ color: 'var(--warning)' }}>{formatNumber(totals.lowStock)}</strong><span>Low stock</span></div>
        <div className="mini-stat"><strong style={{ color: 'var(--danger)' }}>{formatNumber(totals.outOfStock)}</strong><span>Out of stock</span></div>
        <div className="mini-stat"><strong>{formatCurrency(totals.revenue30d)}</strong><span>Sales, last 30 days</span></div>
      </div>

      <div className="toolbar">
        {branches.length > 1 && (
          <div className="form-group">
            <label className="form-label" htmlFor="product-branch">Branch</label>
            <select
              id="product-branch"
              className="form-select"
              value={filters.branchId}
              onChange={(e) => setFilters((f) => ({ ...f, category: '', branchId: e.target.value }))}
            >
              <option value="">All branches (stock added up)</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}{b.is_active ? '' : ' (closed)'}</option>
              ))}
            </select>
          </div>
        )}
        <div className="form-group" style={{ flex: '1 1 220px' }}>
          <label className="form-label" htmlFor="product-search">Search</label>
          <input
            id="product-search"
            className="form-input"
            placeholder="Product name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="product-category">Category</label>
          <select
            id="product-category"
            className="form-select"
            value={filters.category}
            onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))}
          >
            <option value="">All categories</option>
            {(data?.categories || []).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="product-stock">Stock</label>
          <select
            id="product-stock"
            className="form-select"
            value={filters.stock}
            onChange={(e) => setFilters((f) => ({ ...f, stock: e.target.value }))}
          >
            <option value="">All</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
          </select>
        </div>
      </div>

      {notice && <div className="note-panel" role="status">{notice}</div>}
      {error && <div className="error-banner">{error}</div>}

      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Category</th>
              <th className="num">Price</th>
              <th className="num">Stock</th>
              <th>Status</th>
              <th className="num">Stock value</th>
              <th className="num">Sold (30d)</th>
              <th className="num">Sales (30d)</th>
              <th>Last sold</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={9} style={{ textAlign: 'center', padding: 40 }}><div className="spinner" style={{ margin: '0 auto' }} /></td></tr>
            ) : products.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ textAlign: 'center', padding: 40, color: 'var(--text-secondary)' }}>
                  {filters.search || filters.category || filters.stock
                    ? 'No products match these filters.'
                    : filters.branchId ? 'This branch has no products yet.' : 'No products yet.'}
                </td>
              </tr>
            ) : (
              products.map((p) => {
                const [badge, label] = STOCK_BADGES[p.stock_status] || STOCK_BADGES.ok;
                return (
                  <tr key={p.product_key} className="clickable" onClick={() => setEditing(p)}>
                    <td>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={(event) => {
                        event.stopPropagation();
                        setEditing(p);
                      }}>{p.product_name}</button>
                    </td>
                    <td className="muted">{p.category}</td>
                    <td className="num">{formatCurrency(p.selling_price)}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{formatNumber(p.stock_on_hand)}</td>
                    <td><span className={`badge ${badge}`}>{label}</span></td>
                    <td className="num">{formatCurrency(p.stock_value)}</td>
                    <td className="num">{formatNumber(p.units_sold_30d)}</td>
                    <td className="num">{formatCurrency(p.revenue_30d)}</td>
                    <td className="muted">{p.last_sold_at ? formatDate(p.last_sold_at) : '—'}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {editing && branch && (
        <EditProductModal
          tenantId={tenantId}
          branch={{ id: branch.id, name: branch.name, isActive: branch.is_active }}
          summary={{ ...editing, name: editing.product_name, stock: editing.branch_stock }}
          categories={data?.categories || []}
          onClose={() => setEditing(null)}
          onChanged={refresh}
          onDeleted={(message) => { setEditing(null); refresh(message); }}
        />
      )}
      {editing && !branch && (
        <div className="modal-overlay" onClick={() => setEditing(null)}>
          <div className="modal" role="dialog" aria-label="Product details" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">{editing.product_name}</div>
              <button className="modal-close" aria-label="Close" onClick={() => setEditing(null)}>×</button>
            </div>
            <p>{editing.category} · {formatCurrency(editing.selling_price)}</p>
            <p>{formatNumber(editing.stock_on_hand)} units · {formatCurrency(editing.stock_value)} retail value</p>
            <p>Last 30 days · {formatNumber(editing.units_sold_30d)} sold · {formatCurrency(editing.revenue_30d)} sales</p>
            <p className="muted">Cashier summary only. Editing requires a live product record.</p>
          </div>
        </div>
      )}
    </div>
  );
}
