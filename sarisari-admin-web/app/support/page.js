'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Icon from '@/components/Icon';
import { Kpis, Tabs, TICKET_STATUS, TICKET_PRIORITY, TICKET_CATEGORY, TICKET_SOURCES as SOURCES } from '@/components/ui';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const TABS = [
  { key: 'active', label: 'Active' },
  { key: 'open', label: 'Open' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'awaiting_customer', label: 'Awaiting customer' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'closed', label: 'Closed' },
  { key: 'all', label: 'All' },
];

const hours = (h) => (h === null || h === undefined ? '—' : h < 1 ? `${Math.round(h * 60)} min` : `${h} h`);

export default function SupportTicketsPage() {
  const router = useRouter();
  const [status, setStatus] = useState('active');
  const [category, setCategory] = useState('');
  const [priority, setPriority] = useState('');
  const [assigned, setAssigned] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState({ tickets: [], counts: {}, stats: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.getTickets({ status: status === 'all' ? '' : status, category, priority, assigned, search }));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [status, category, priority, assigned]);

  useEffect(() => {
    const timer = setTimeout(load, 400);
    return () => clearTimeout(timer);
  }, [search]);

  const c = data.counts || {};
  const s = data.stats || {};
  const allCount = Object.values(c).reduce((sum, n) => sum + n, 0);

  return (
    <AppShell title="Support Tickets">
      <Kpis
        items={[
          { label: 'Active tickets', value: s.active ?? 0 },
          { label: 'Not assigned', value: s.unassigned ?? 0, alert: s.unassigned > 0 },
          { label: 'Urgent', value: s.urgent ?? 0, alert: s.urgent > 0 },
          { label: 'Past first-reply target', value: s.response_overdue ?? 0, alert: s.response_overdue > 0 },
          { label: 'Average first reply (30 days)', value: hours(s.avg_first_response_hours_30d) },
          { label: 'Average resolution time (30 days)', value: hours(s.avg_resolution_hours_30d) },
        ]}
      />

      <Tabs
        tabs={TABS.map((t) => ({
          ...t,
          count: t.key === 'active' ? s.active ?? 0 : t.key === 'all' ? allCount : c[t.key] || 0,
        }))}
        value={status}
        onChange={setStatus}
      />

      <div className="card flush">
        <div className="card-toolbar">
          <div className="search-bar" style={{ flex: 1, minWidth: 220 }}>
            <span className="search-icon"><Icon name="search" size={15} /></span>
            <input
              type="text"
              placeholder="Search #ticket, subject, store or email"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <select className="form-select" style={{ width: 150 }} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {Object.entries(TICKET_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select className="form-select" style={{ width: 140 }} value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority">
            <option value="">All priorities</option>
            {Object.entries(TICKET_PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <select className="form-select" style={{ width: 150 }} value={assigned} onChange={(e) => setAssigned(e.target.value)} aria-label="Assigned">
            <option value="">Anyone</option>
            <option value="me">Assigned to me</option>
            <option value="unassigned">Not assigned</option>
          </select>
        </div>

        {error && <div className="error-banner" style={{ margin: 16 }}>{error}</div>}

        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Ticket</th>
                <th>From</th>
                <th>Category</th>
                <th>Priority</th>
                <th>Assigned to</th>
                <th>Status</th>
                <th>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7}><div className="spinner" style={{ margin: '24px auto' }} /></td></tr>
              ) : data.tickets.length === 0 ? (
                <tr><td colSpan={7}><div className="empty-state"><p className="muted">No tickets here.</p></div></td></tr>
              ) : (
                data.tickets.map((t) => (
                  <tr key={t.id} style={{ cursor: 'pointer' }} onClick={() => router.push(`/support/${t.id}`)}>
                    <td>
                      <div className="cell-title">#{t.ticket_no} {t.subject}</div>
                      <div className="cell-sub">
                        {SOURCES[t.source] || t.source}
                        {t.attachment_count > 0 && ` · ${t.attachment_count} file${t.attachment_count === 1 ? '' : 's'}`}
                        {t.response_overdue && <span style={{ color: 'var(--danger)' }}> · past reply target</span>}
                      </div>
                    </td>
                    <td>
                      <div>{t.business_name || t.name}</div>
                      <div className="cell-sub">{t.email}</div>
                    </td>
                    <td>{TICKET_CATEGORY[t.category] || t.category}</td>
                    <td><span className={`badge ${TICKET_PRIORITY[t.priority]?.badge}`}>{TICKET_PRIORITY[t.priority]?.label}</span></td>
                    <td>{t.assigned_admin_name || <span className="muted">Not assigned</span>}</td>
                    <td><span className={`badge ${TICKET_STATUS[t.status]?.badge}`}>{TICKET_STATUS[t.status]?.label}</span></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(t.last_activity_at || t.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
