'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import { AddProductModal, EditProductModal } from '@/components/tenant/BranchProductModal';
import api from '@/lib/api';
import { formatCurrency, formatDateTime, formatNumber } from '@/lib/format';

const STOCK_BADGES = {
  ok: ['badge-green', 'In stock'],
  low: ['badge-amber', 'Low stock'],
  out: ['badge-red', 'Out of stock'],
};

const margin = (p) => (p.selling_price > 0 ? ((p.selling_price - p.cost_price) / p.selling_price) * 100 : 0);

/**
 * One branch of a store: its products with this branch's stock. An admin can
 * change them here the way the owner app does.
 */
export default function BranchProductsPage() {
  const { id, branchId } = useParams();
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [stock, setStock] = useState('');
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.getBranchProducts(id, branchId));
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, branchId]);

  useEffect(() => {
    load();
  }, [load]);

  const products = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.products || []).filter((p) =>
      (!needle || p.name.toLowerCase().includes(needle) || (p.barcode || '').toLowerCase().includes(needle))
      && (!category || p.category === category)
      && (!stock || p.stock_status === stock));
  }, [data, search, category, stock]);

  const done = (message) => {
    setNotice(message);
    load();
  };

  const parent = { href: `/tenants/${id}`, label: data?.store?.name || 'Store' };

  if (loading) {
    return (
      <AppShell title="Branch" parent={parent}>
        <div className="loading-spinner"><div className="spinner" /></div>
      </AppShell>
    );
  }

  if (!data) {
    return (
      <AppShell title="Branch" parent={parent}>
        <div className="error-banner">{error || 'Branch not found.'}</div>
        <button className="btn btn-ghost" onClick={() => router.push(`/tenants/${id}`)}>Back to the store</button>
      </AppShell>
    );
  }

  const { branch, totals } = data;
  const open = branch.isActive;

  return (
    <AppShell
      title={branch.name}
      parent={parent}
      actions={(
        <>
          {branch.isMain && <span className="badge badge-gray">Main</span>}
          <span className={`badge ${open ? 'badge-green' : 'badge-gray'}`}>{open ? 'Open' : 'Closed'}</span>
          <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)} disabled={!open}>
            <Icon name="plus" /> Add product
          </button>
        </>
      )}
    >
      <div className="info-panel" style={{ marginBottom: 16 }}>
        You can change this store’s products like the owner can. Names, prices and pictures are the same in
        every branch, so a change here changes them everywhere. Stock is this branch’s own. The store’s phones
        get changes on their next sync, and the owner gets a notice saying the SariSari Pro team made them.
        VAT is set for the whole store on its <a href={`/tenants/${id}?tab=tax`}>Tax tab</a>.
      </div>

      {!open && (
        <div className="warn-panel" style={{ marginBottom: 16 }}>
          This branch is closed. You can still change product details, but not its stock.
        </div>
      )}
      {notice && (
        <div className="note-panel" style={{ marginBottom: 16 }} role="status">
          {notice}{' '}
          <button className="btn btn-ghost btn-xs" onClick={() => setNotice('')}>Dismiss</button>
        </div>
      )}
      {error && <div className="error-banner">{error}</div>}

      <div className="mini-stats">
        <div className="mini-stat"><strong>{formatNumber(totals.products)}</strong><span>Products{data.productLimit ? ` (plan allows ${data.productLimit})` : ''}</span></div>
        <div className="mini-stat"><strong>{formatNumber(totals.units)}</strong><span>Units in stock here</span></div>
        <div className="mini-stat"><strong>{formatCurrency(totals.retailValue)}</strong><span>Stock value (retail)</span></div>
        <div className="mini-stat"><strong style={{ color: 'var(--warning)' }}>{formatNumber(totals.lowStock)}</strong><span>Low stock (≤ {data.lowStockThreshold})</span></div>
        <div className="mini-stat"><strong style={{ color: 'var(--danger)' }}>{formatNumber(totals.outOfStock)}</strong><span>Out of stock</span></div>
        <div className="mini-stat"><strong>{formatNumber(totals.unitsSold30d)}</strong><span>Units sold, 30 days</span></div>
      </div>

      <div className="card flush">
        <div className="toolbar" style={{ padding: '14px 16px 0' }}>
          <div className="form-group" style={{ flex: '1 1 220px' }}>
            <label className="form-label" htmlFor="bp-search">Search</label>
            <input id="bp-search" className="form-input" placeholder="Name or barcode" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="bp-category">Category</label>
            <select id="bp-category" className="form-select" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="bp-stock">Stock</label>
            <select id="bp-stock" className="form-select" value={stock} onChange={(e) => setStock(e.target.value)}>
              <option value="">All</option>
              <option value="low">Low stock</option>
              <option value="out">Out of stock</option>
            </select>
          </div>
        </div>

        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th className="num">Cost</th>
                <th className="num">Price</th>
                <th className="num">Margin</th>
                <th className="num">Stock here</th>
                <th>Status</th>
                <th className="num">Sold, 30 days</th>
                <th>Last changed</th>
                <th aria-label="Edit" />
              </tr>
            </thead>
            <tbody>
              {products.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', padding: 40, color: 'var(--text-secondary)' }}>
                    {data.products.length ? 'No products match these filters.' : 'This store has no products yet.'}
                  </td>
                </tr>
              ) : products.map((p) => {
                const [badge, label] = STOCK_BADGES[p.stock_status];
                return (
                  <tr key={p.id} className="clickable" onClick={() => setEditing(p)}>
                    <td>
                      <div className="cell-title">{p.name}</div>
                      {p.barcode && <div className="cell-sub">{p.barcode}</div>}
                    </td>
                    <td className="muted">{p.category}</td>
                    <td className="num">{formatCurrency(p.cost_price)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(p.selling_price)}</td>
                    <td className="num muted">{margin(p).toFixed(0)}%</td>
                    <td className="num" style={{ fontWeight: 700 }}>
                      {formatNumber(p.stock)}
                      {!p.tracked && <div className="cell-sub">Not stocked here</div>}
                    </td>
                    <td><span className={`badge ${badge}`}>{label}</span></td>
                    <td className="num">{formatNumber(p.units_sold_30d)}</td>
                    <td>
                      <div className="cell-sub" style={{ marginTop: 0 }}>
                        {p.last_changed.admin
                          ? <span className="badge badge-purple">Admin · {p.last_changed.by}</span>
                          : (p.last_changed.by || '—')}
                      </div>
                      <div className="cell-sub">{formatDateTime(p.last_changed.at)}</div>
                    </td>
                    <td className="num"><Icon name="chevronRight" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <EditProductModal
          tenantId={id}
          branch={branch}
          summary={editing}
          categories={data.categories}
          onClose={() => setEditing(null)}
          onChanged={(message) => done(message)}
          onDeleted={(message) => {
            setEditing(null);
            done(message);
          }}
        />
      )}
      {adding && (
        <AddProductModal
          tenantId={id}
          branch={branch}
          categories={data.categories}
          onClose={() => setAdding(false)}
          onAdded={(message) => {
            setAdding(false);
            done(message);
          }}
        />
      )}
    </AppShell>
  );
}
