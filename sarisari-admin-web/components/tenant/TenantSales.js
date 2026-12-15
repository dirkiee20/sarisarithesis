'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { BranchSelect, DateRange, daysAgoKey, manilaTodayKey } from '@/components/tenant/StoreFilters';

/**
 * The store's sales list: one row per cashier per day per branch, as the
 * cashier phones report them, with totals and the best sellers. Read only;
 * opening it is kept in the audit log.
 */
export default function TenantSales({ tenantId, branches = [] }) {
  const [filters, setFilters] = useState({ branchId: '', startDate: daysAgoKey(29), endDate: manilaTodayKey() });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setData(null);
    api.getTenantSales(tenantId, filters)
      .then((d) => { if (!cancelled) { setData(d); setError(''); } })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [tenantId, filters]);

  const t = data?.totals;
  const rows = data?.sales || [];
  const showBranch = branches.length > 1 && !filters.branchId;

  return (
    <>
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Sales</div>
            <div className="card-subtitle">Each cashier&apos;s day, as their phone reported it. Read only; opening this is kept in the audit log.</div>
          </div>
        </div>
        <div className="mini-stats">
          <div className="mini-stat"><strong>{formatCurrency(t?.revenue)}</strong><span>Sales</span></div>
          <div className="mini-stat"><strong>{formatCurrency(t?.grossProfit)}</strong><span>Gross profit</span></div>
          <div className="mini-stat"><strong>{formatNumber(t?.transactions)}</strong><span>Transactions</span></div>
          <div className="mini-stat"><strong>{formatNumber(t?.items)}</strong><span>Items sold</span></div>
          <div className="mini-stat"><strong>{formatCurrency(t?.cash)}</strong><span>Cash</span></div>
          <div className="mini-stat"><strong>{formatCurrency(t?.gcash)}</strong><span>GCash</span></div>
          <div className="mini-stat"><strong>{formatCurrency(t?.credit)}</strong><span>Utang</span></div>
        </div>
        <div className="toolbar">
          <BranchSelect id="sales-branch" branches={branches} value={filters.branchId} onChange={(branchId) => setFilters((f) => ({ ...f, branchId }))} />
          <DateRange filters={filters} setFilters={setFilters} />
        </div>
        {error && <div className="error-banner">{error}</div>}
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                {showBranch && <th>Branch</th>}
                <th>Cashier</th>
                <th className="num">Transactions</th>
                <th className="num">Items</th>
                <th className="num">Cash</th>
                <th className="num">GCash</th>
                <th className="num">Utang</th>
                <th className="num">Sales</th>
                <th className="num">Profit</th>
              </tr>
            </thead>
            <tbody>
              {!data && !error ? (
                <tr><td colSpan={10}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={10} className="muted" style={{ textAlign: 'center', padding: 32 }}>No sales reported in these dates.</td></tr>
              ) : rows.map((r) => (
                <tr key={r.id}>
                  <td className="muted">{formatDate(r.summary_date)}</td>
                  {showBranch && <td>{r.branch_name || '—'}</td>}
                  <td>{r.cashier_name}</td>
                  <td className="num">{formatNumber(r.transaction_count)}</td>
                  <td className="num">{formatNumber(r.items_sold_count)}</td>
                  <td className="num">{formatCurrency(r.cash_sales)}</td>
                  <td className="num">{formatCurrency(r.gcash_sales)}</td>
                  <td className="num">{formatCurrency(r.credit_sales)}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(r.revenue)}</td>
                  <td className="num">{formatCurrency(r.gross_profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length >= 500 && <div className="muted" style={{ padding: '8px 16px', fontSize: 12 }}>Showing the newest 500 rows. Pick fewer dates to see the rest.</div>}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-header">
          <div>
            <div className="card-title">Best sellers in these dates</div>
            <div className="card-subtitle">Each product&apos;s full stock history is under Products, in its details.</div>
          </div>
        </div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>Product</th><th>Category</th><th className="num">Units</th><th className="num">Sales</th></tr>
            </thead>
            <tbody>
              {(data?.topProducts || []).length === 0 ? (
                <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 24 }}>Nothing sold in these dates.</td></tr>
              ) : data.topProducts.map((p) => (
                <tr key={p.name}>
                  <td className="cell-title">{p.name}</td>
                  <td className="muted">{p.category || '—'}</td>
                  <td className="num">{formatNumber(p.units)}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(p.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
