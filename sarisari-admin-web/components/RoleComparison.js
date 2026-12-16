'use client';

import { useState } from 'react';

// What a cashier and a manager can do in the cashier app, side by side.
// Keep this in step with the cashier app's StaffRole, the owner app's
// role_comparison.dart and the server's role checks.
const ROWS = [
  ['Sell and take payments', true, true],
  ['Sell together when both are online', true, true],
  ['Sell offline', true, 'Solo shift only'],
  ['Record utang and payments', true, true],
  ['Start and end their own shift', true, true],
  ['See stock levels', 'View only', true],
  ['Restock or adjust stock', false, true],
  ['Add or edit products and prices', false, true],
  ['See cost prices and profit', false, true],
  ['Analytics', 'Today only', 'Any dates'],
  ['Revenue, payments, top products', 'Today only', true],
  ['Gross profit, expenses, net income', false, true],
  ['Generate reports', "Today's sales", 'All reports'],
  ['Record expenses', false, true],
  ["See and end other staff's shifts", false, true],
  ['Assistant answers', 'Own sales today', 'Whole branch'],
];

function Cell({ value }) {
  if (value === true) return <span className="badge badge-green">Yes</span>;
  if (value === false) return <span className="badge badge-gray">No</span>;
  return <span className="badge badge-amber">{value}</span>;
}

export default function RoleComparison({ collapsible = false }) {
  const [open, setOpen] = useState(!collapsible);
  return (
    <div className="card flush" style={{ marginTop: 16 }}>
      <div className="card-header" style={{ paddingBottom: 14 }}>
        <div>
          <div className="card-title">Cashier and manager</div>
          <div className="card-subtitle">Inventory Staff manage products and stock without checkout or reports. Managers can create branch staff accounts and assign tasks. Owners can do everything. Both can sell together online. If a cashier joins an offline manager, checkout waits for the manager to sync. After that, only the cashier can sell offline.</div>
        </div>
        {collapsible && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      {open && (
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Can they…</th>
                <th>Cashier</th>
                <th>Manager</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([what, cashier, manager]) => (
                <tr key={what}>
                  <td>{what}</td>
                  <td><Cell value={cashier} /></td>
                  <td><Cell value={manager} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
