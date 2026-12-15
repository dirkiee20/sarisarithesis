'use client';

import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { Modal, useCanManage } from '@/components/ui';
import { BranchSelect, DateRange, daysAgoKey, manilaTodayKey } from '@/components/tenant/StoreFilters';

/**
 * A store's shifts, as the owner sees them in the owner app: who was on
 * shift, sales, and how the cash count came out. A shift left open can be
 * closed here without a cash count, with the owner's lost-phone warning.
 */
export default function TenantShifts({ tenantId, branches = [] }) {
  const canManage = useCanManage();
  const [filters, setFilters] = useState({ branchId: '', startDate: daysAgoKey(13), endDate: manilaTodayKey() });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [closing, setClosing] = useState(null);

  const load = useCallback(() => {
    api.getTenantShifts(tenantId, filters).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message));
  }, [tenantId, filters]);
  useEffect(load, [load]);

  const totals = data?.totals || {};
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Shifts</div>
          <div className="card-subtitle">Open shifts first, then shifts started in the dates you pick.</div>
        </div>
      </div>
      <div className="mini-stats">
        <div className="mini-stat"><strong>{totals.shifts ?? '—'}</strong><span>Shifts</span></div>
        <div className="mini-stat"><strong>{totals.open ?? '—'}</strong><span>Open now</span></div>
        <div className="mini-stat"><strong style={{ color: 'var(--danger)' }}>{formatCurrency(totals.short)}</strong><span>Cash short</span></div>
        <div className="mini-stat"><strong>{formatCurrency(totals.over)}</strong><span>Cash over</span></div>
      </div>
      <div className="toolbar">
        <BranchSelect id="shift-branch" branches={branches} value={filters.branchId} onChange={(branchId) => setFilters((f) => ({ ...f, branchId }))} />
        <DateRange filters={filters} setFilters={setFilters} />
      </div>
      {error && <div className="error-banner">{error}</div>}
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Who</th>
              <th>Branch</th>
              <th>Started</th>
              <th>Ended</th>
              <th className="num">Sales</th>
              <th className="num">Expected cash</th>
              <th className="num">Counted</th>
              <th className="num">Difference</th>
              <th>Status</th>
              {canManage && <th aria-label="Actions" />}
            </tr>
          </thead>
          <tbody>
            {!data ? (
              <tr><td colSpan={10}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
            ) : data.shifts.length === 0 ? (
              <tr><td colSpan={10} className="muted" style={{ textAlign: 'center', padding: 32 }}>No shifts in these dates.</td></tr>
            ) : data.shifts.map((s) => (
              <tr key={s.id}>
                <td>
                  <div className="cell-title">{s.cashier_name || '—'}</div>
                  <div className="cell-sub">{s.shift_kind === 'manager' ? 'Manager' : 'Cashier'}</div>
                </td>
                <td>{s.branch_name}</td>
                <td className="muted">{formatDateTime(s.started_at)}</td>
                <td className="muted">
                  {s.ended_at ? formatDateTime(s.ended_at) : '—'}
                  {s.close_reason && <div className="cell-sub">{s.close_reason}</div>}
                </td>
                <td className="num">{formatCurrency(s.sales_total)}</td>
                <td className="num">{s.expected_cash == null ? '—' : formatCurrency(s.expected_cash)}</td>
                <td className="num">{s.counted_cash == null ? '—' : formatCurrency(s.counted_cash)}</td>
                <td className="num" style={{ color: s.cash_difference < 0 ? 'var(--danger)' : undefined }}>
                  {s.cash_difference == null ? '—' : formatCurrency(s.cash_difference)}
                </td>
                <td>
                  <span className={`badge ${s.status === 'open' ? 'badge-green' : 'badge-gray'}`}>{s.status === 'open' ? 'Open' : 'Closed'}</span>
                  {s.status === 'open' && s.selling && <div className="cell-sub">Has checkout</div>}
                </td>
                {canManage && (
                  <td className="num">
                    {s.status === 'open' && (
                      <button className="btn btn-ghost btn-sm" onClick={() => setClosing(s)}>Close shift</button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {closing && (
        <CloseShiftModal tenantId={tenantId} shift={closing} onClose={() => setClosing(null)} onClosed={load} />
      )}
    </div>
  );
}

/** The owner app's close-shift dialog, with its lost-phone warning. */
function CloseShiftModal({ tenantId, shift, onClose, onClosed }) {
  const phoneLost = shift.selling;
  const who = shift.cashier_name || 'The cashier';
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const close = async () => {
    setBusy(true);
    setError('');
    try {
      await api.closeTenantShift(tenantId, shift.id, { reason: reason.trim(), phoneLost });
      onClosed?.();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={phoneLost ? `Close ${who}'s shift without their phone?` : `Close ${who}'s shift?`}
      onClose={onClose}
      actions={(
        <>
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className="btn btn-primary"
            style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}
            disabled={busy || reason.trim().length < 5}
            onClick={close}
          >
            {busy ? 'Closing…' : phoneLost ? 'Close without phone' : 'Close shift'}
          </button>
        </>
      )}
    >
      {phoneLost ? (
        <>
          <div className="error-banner" data-testid="lost-phone-warning" style={{ marginBottom: 10 }}>
            {who}&apos;s phone still has checkout. Do this only if that phone is lost or not working. Sales it made
            offline and hasn&apos;t sent yet are missing from totals and stock until the phone goes online again, and
            then they are still added. If the phone never comes back, those sales are lost.
          </div>
          <p className="muted" style={{ marginBottom: 12 }}>
            The shift is recorded as closed by the RetailPro team without the selling phone, the cash won&apos;t be
            counted, and the next cashier at {shift.branch_name} can take checkout.
          </p>
        </>
      ) : (
        <p className="muted" style={{ marginBottom: 12 }}>
          Do this only if the cashier can&apos;t end it themselves, like they went home. The cash won&apos;t be counted,
          and the next cashier at {shift.branch_name} can start their shift.
        </p>
      )}
      <div className="form-group">
        <label className="form-label" htmlFor="close-reason">Reason</label>
        <input
          id="close-reason"
          className="form-input"
          maxLength={200}
          placeholder={phoneLost ? 'e.g. Owner called: phone was stolen' : 'e.g. Owner asked, cashier went home'}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          autoFocus
        />
      </div>
      <p className="muted" style={{ fontSize: 12 }}>The owner gets a notice with this reason, and it is kept in the audit log.</p>
      {error && <div className="error-banner" style={{ marginTop: 12 }}>{error}</div>}
    </Modal>
  );
}
