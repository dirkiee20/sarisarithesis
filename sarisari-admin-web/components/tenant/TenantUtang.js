'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { Modal } from '@/components/ui';
import { BranchSelect } from '@/components/tenant/StoreFilters';

/**
 * Who owes the store (utang), read-only. Opening the list or a customer's
 * history is kept in the audit log, because it is the store's private data.
 */
export default function TenantUtang({ tenantId, branches = [] }) {
  const [branchId, setBranchId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [showSettled, setShowSettled] = useState(false);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    api.getTenantUtang(tenantId, { branchId })
      .then((d) => { if (!cancelled) { setData(d); setError(''); } })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [tenantId, branchId]);

  const totals = data?.totals;
  const customers = (data?.customers || []).filter((c) => showSettled || c.balance > 0);
  const showBranch = branches.length > 1 && !branchId;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Utang</div>
          <div className="card-subtitle">Customers who buy on credit, and what they still owe. Read only; opening this is kept in the audit log.</div>
        </div>
      </div>
      <div className="mini-stats">
        <div className="mini-stat"><strong>{formatCurrency(totals?.outstanding)}</strong><span>Still owed</span></div>
        <div className="mini-stat"><strong>{totals?.customersOwing ?? '—'}</strong><span>Customers owing</span></div>
        <div className="mini-stat"><strong>{totals?.overLimit ?? '—'}</strong><span>Over their limit</span></div>
        <div className="mini-stat"><strong>{formatCurrency(totals?.givenThisMonth)}</strong><span>Given this month</span></div>
        <div className="mini-stat"><strong>{formatCurrency(totals?.collectedThisMonth)}</strong><span>Collected this month</span></div>
      </div>
      <div className="toolbar">
        <BranchSelect id="utang-branch" branches={branches} value={branchId} onChange={setBranchId} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input type="checkbox" checked={showSettled} onChange={(e) => setShowSettled(e.target.checked)} />
          Show customers who owe nothing
        </label>
      </div>
      {error && <div className="error-banner">{error}</div>}
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Customer</th>
              {showBranch && <th>Branch</th>}
              <th className="num">Owes</th>
              <th className="num">Limit</th>
              <th>Last payment</th>
              <th>Last activity</th>
            </tr>
          </thead>
          <tbody>
            {!data && !error ? (
              <tr><td colSpan={6}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
            ) : customers.length === 0 ? (
              <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 32 }}>No one owes this store anything.</td></tr>
            ) : customers.map((c) => {
              const over = c.credit_limit && c.balance > c.credit_limit;
              return (
                <tr key={c.id} className="clickable" onClick={() => setOpen(c)}>
                  <td>
                    <div className="cell-title">{c.name}{c.is_archived && <span className="badge badge-gray" style={{ marginLeft: 6 }}>Archived</span>}</div>
                    {c.contact && <div className="cell-sub">{c.contact}</div>}
                  </td>
                  {showBranch && <td>{c.branch_name || '—'}</td>}
                  <td className="num" style={{ fontWeight: 600, color: over ? 'var(--danger)' : undefined }}>{formatCurrency(c.balance)}</td>
                  <td className="num muted">{c.credit_limit ? formatCurrency(c.credit_limit) : 'None'}</td>
                  <td className="muted">
                    {c.last_payment_at ? `${formatDateTime(c.last_payment_at)}` : 'Never'}
                    {c.days_since_payment != null && c.balance > 0 && c.days_since_payment >= 30 && (
                      <span className="badge badge-amber" style={{ marginLeft: 6 }}>{c.days_since_payment} days</span>
                    )}
                  </td>
                  <td className="muted">{formatDateTime(c.last_activity_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {open && <UtangHistoryModal tenantId={tenantId} customer={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function UtangHistoryModal({ tenantId, customer, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getTenantUtangCustomer(tenantId, customer.id).then(setData).catch((e) => setError(e.message));
  }, [tenantId, customer.id]);

  return (
    <Modal
      title={`${customer.name}'s utang`}
      wide
      onClose={onClose}
      actions={<button className="btn btn-ghost" onClick={onClose}>Close</button>}
    >
      <div className="mini-stats" style={{ marginBottom: 12 }}>
        <div className="mini-stat"><strong>{formatCurrency(customer.balance)}</strong><span>Owes now</span></div>
        <div className="mini-stat"><strong>{customer.credit_limit ? formatCurrency(customer.credit_limit) : 'None'}</strong><span>Credit limit</span></div>
        {data?.customer?.branch_name && <div className="mini-stat"><strong>{data.customer.branch_name}</strong><span>Branch</span></div>}
      </div>
      {customer.note && <div className="note-panel" style={{ marginBottom: 12 }}>{customer.note}</div>}
      {error && <div className="error-banner">{error}</div>}
      {!data && !error && <div className="spinner" style={{ margin: '24px auto' }} />}
      {data && (
        <div className="table-wrapper" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table>
            <thead>
              <tr><th>When</th><th>What</th><th>Cashier</th><th className="num">Amount</th><th className="num">Still unpaid</th></tr>
            </thead>
            <tbody>
              {data.entries.length === 0 && (
                <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 24 }}>No credit or payments yet.</td></tr>
              )}
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td className="muted">{formatDateTime(e.occurred_at)}</td>
                  <td>
                    {e.entry_type === 'credit' ? (
                      <>
                        <span className="badge badge-amber">Credit</span>
                        {e.items?.length > 0 && (
                          <div className="cell-sub">{e.items.map((i) => `${i.quantity}× ${i.product_name || i.name}`).join(', ')}</div>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="badge badge-green">Payment</span>
                        {e.payment_method && <span className="muted" style={{ marginLeft: 6 }}>{e.payment_method === 'gcash' ? 'GCash' : e.payment_method}</span>}
                      </>
                    )}
                    {e.note && <div className="cell-sub">{e.note}</div>}
                  </td>
                  <td>{e.cashier_name || '—'}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{e.entry_type === 'payment' ? '−' : ''}{formatCurrency(e.amount)}</td>
                  <td className="num">{e.entry_type === 'credit' ? (e.unpaid > 0 ? formatCurrency(e.unpaid) : <span className="muted">Paid</span>) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
