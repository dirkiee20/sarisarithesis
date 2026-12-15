'use client';

import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/format';
import { Modal, useCanManage } from '@/components/ui';
import Pagination from '@/components/Pagination';
import { BranchSelect, DateRange, daysAgoKey, manilaTodayKey } from '@/components/tenant/StoreFilters';

/**
 * A store's expenses, as the owner records them in the owner app. A super
 * admin can record one, correct it or delete it; the owner is told each time.
 */
export default function TenantExpenses({ tenantId, branches = [] }) {
  const canManage = useCanManage();
  const [filters, setFilters] = useState({ branchId: '', startDate: daysAgoKey(29), endDate: manilaTodayKey(), category: '', page: 1 });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);

  const load = useCallback(() => {
    api.getTenantExpenses(tenantId, { ...filters, limit: 25 })
      .then((d) => { setData(d); setError(''); })
      .catch((e) => setError(e.message));
  }, [tenantId, filters]);
  useEffect(load, [load]);

  const setFilter = (changes) => setFilters((f) => ({ ...f, ...changes, page: 1 }));
  const rows = data?.expenses || [];

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Expenses</div>
          <div className="card-subtitle">Expenses recorded in the owner app, and any the RetailPro team recorded or corrected.</div>
        </div>
        {canManage && <button className="btn btn-primary btn-sm" onClick={() => setEditing('new')}>Record expense</button>}
      </div>
      <div className="mini-stats">
        <div className="mini-stat"><strong>{formatCurrency(data?.totalAmount)}</strong><span>Total in these dates</span></div>
        <div className="mini-stat"><strong>{data?.pagination?.total ?? '—'}</strong><span>Expenses</span></div>
      </div>
      <div className="toolbar">
        <BranchSelect
          id="expense-branch"
          branches={branches}
          value={filters.branchId}
          onChange={(branchId) => setFilter({ branchId })}
          extra={<option value="shared">Shared by all branches</option>}
        />
        <DateRange filters={filters} setFilters={(fn) => setFilters((f) => ({ ...fn(f), page: 1 }))} />
        <div className="form-group">
          <label className="form-label" htmlFor="expense-category">Category</label>
          <select id="expense-category" className="form-select" value={filters.category} onChange={(e) => setFilter({ category: e.target.value })}>
            <option value="">All categories</option>
            {(data?.categories || []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>
      {error && <div className="error-banner">{error}</div>}
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Expense</th>
              <th>Category</th>
              <th>Branch</th>
              <th>Recorded by</th>
              <th className="num">Amount</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {!data ? (
              <tr><td colSpan={7}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 32 }}>No expenses in these dates.</td></tr>
            ) : rows.map((e) => (
              <tr key={e.id}>
                <td className="muted">{formatDate(e.expense_date)}</td>
                <td>
                  <div className="cell-title">{e.title}</div>
                  {e.description && <div className="cell-sub">{e.description}</div>}
                </td>
                <td>{e.category}</td>
                <td>{e.branch_name || <span className="muted">Shared</span>}</td>
                <td>
                  {e.recorded_by_name || '—'}
                  {e.by_admin && <span className="badge badge-blue" style={{ marginLeft: 6 }}>Admin</span>}
                </td>
                <td className="num" style={{ fontWeight: 600 }}>{formatCurrency(e.amount)}</td>
                {canManage && (
                  <td className="num"><button className="btn btn-ghost btn-sm" onClick={() => setEditing(e)}>Edit</button></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data?.pagination && (
        <Pagination
          page={data.pagination.page}
          pageSize={data.pagination.limit}
          total={data.pagination.total}
          totalPages={data.pagination.totalPages}
          onPage={(page) => setFilters((f) => ({ ...f, page }))}
        />
      )}
      {editing && (
        <ExpenseModal
          tenantId={tenantId}
          expense={editing === 'new' ? null : editing}
          branches={branches}
          categories={data?.categories || []}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}

/** A YYYY-MM-DD key for an expense date, whether it came as a date or an ISO time. */
function dayKey(value) {
  const text = String(value || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return new Date(Date.parse(text) + 8 * 3600000).toISOString().slice(0, 10);
}

function ExpenseModal({ tenantId, expense, branches, categories, onClose, onSaved }) {
  const adding = !expense;
  const [form, setForm] = useState({
    title: expense?.title || '',
    amount: expense ? String(Number(expense.amount)) : '',
    category: expense?.category || 'General',
    description: expense?.description || '',
    expenseDate: expense ? dayKey(expense.expense_date) : manilaTodayKey(),
    branchId: expense ? expense.branch_id || 'shared' : branches.find((b) => b.is_main)?.id || 'shared',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const run = async (work) => {
    setBusy(true);
    setError('');
    try {
      await work();
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  const body = { ...form, amount: Number(form.amount) };
  const ready = form.title.trim() && Number(form.amount) > 0;

  return (
    <Modal
      title={adding ? 'Record an expense' : `Edit "${expense.title}"`}
      onClose={onClose}
      actions={(
        <>
          {!adding && (
            <button
              className="btn btn-ghost"
              style={{ color: 'var(--danger)', marginRight: 'auto' }}
              disabled={busy}
              onClick={() => (confirmDelete
                ? run(() => api.deleteTenantExpense(tenantId, expense.id))
                : setConfirmDelete(true))}
            >
              {confirmDelete ? 'Yes, delete it' : 'Delete'}
            </button>
          )}
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={busy || !ready}
            onClick={() => run(() => (adding
              ? api.addTenantExpense(tenantId, body)
              : api.updateTenantExpense(tenantId, expense.id, body)))}
          >
            {busy ? 'Saving…' : adding ? 'Record' : 'Save'}
          </button>
        </>
      )}
    >
      <p className="muted" style={{ marginBottom: 12 }}>
        The owner gets a notice in the owner app, and the change is kept in the audit log.
      </p>
      <div className="form-group">
        <label className="form-label" htmlFor="exp-title">What it was for</label>
        <input id="exp-title" className="form-input" maxLength={200} value={form.title} onChange={set('title')} autoFocus />
      </div>
      <div className="form-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div className="form-group">
          <label className="form-label" htmlFor="exp-amount">Amount (₱)</label>
          <input id="exp-amount" type="number" min="0.01" step="0.01" className="form-input" value={form.amount} onChange={set('amount')} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="exp-date">Date</label>
          <input id="exp-date" type="date" className="form-input" value={form.expenseDate} onChange={set('expenseDate')} />
        </div>
      </div>
      <div className="form-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div className="form-group">
          <label className="form-label" htmlFor="exp-category">Category</label>
          <input id="exp-category" className="form-input" list="exp-categories" maxLength={60} value={form.category} onChange={set('category')} />
          <datalist id="exp-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="exp-branch">Branch</label>
          <select id="exp-branch" className="form-select" value={form.branchId} onChange={set('branchId')}>
            <option value="shared">Shared by all branches</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.is_active ? '' : ' (closed)'}</option>)}
          </select>
        </div>
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="exp-note">Note (optional)</label>
        <input id="exp-note" className="form-input" maxLength={500} value={form.description} onChange={set('description')} />
      </div>
      {confirmDelete && (
        <div className="warn-panel" style={{ marginBottom: 12 }}>
          Deleting removes this expense from the store&apos;s reports. Press Yes, delete it to go ahead.
        </div>
      )}
      {error && <div className="error-banner">{error}</div>}
    </Modal>
  );
}
