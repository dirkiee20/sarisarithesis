'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import Icon from '@/components/Icon';
import Pagination from '@/components/Pagination';

const ROLE_COLORS = {
  owner: 'badge-purple',
  manager: 'badge-blue',
  staff: 'badge-gray',
  cashier: 'badge-gray',
};

function formatNumber(value) {
  return Number(value || 0).toLocaleString('en-PH');
}

function formatDate(value) {
  if (!value) return '—';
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
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function UsersPage() {
  const [users, setUsers] = useState([]);
  const [stats, setStats] = useState({});
  const [pagination, setPagination] = useState({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const params = { page, limit: 15 };
      if (search) params.search = search;
      if (roleFilter) params.role = roleFilter;
      if (statusFilter) params.status = statusFilter;

      const data = await api.getUsers(params);
      setUsers(data.users || []);
      setStats(data.stats || {});
      setPagination(data.pagination || {});
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, [page, roleFilter, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      fetchUsers();
    }, 400);

    return () => clearTimeout(timer);
  }, [search]);

  const kpis = [
    { label: 'Users', value: formatNumber(stats.total_users) },
    { label: 'Active', value: formatNumber(stats.active_users) },
    { label: 'Signed in, last 7 days', value: formatNumber(stats.recent_logins_7d) },
    { label: 'Owners', value: formatNumber(stats.owners) },
    { label: 'Managers', value: formatNumber(stats.managers) },
    { label: 'Staff & cashiers', value: formatNumber(Number(stats.staff || 0) + Number(stats.cashiers || 0)) },
    { label: 'Inactive', value: formatNumber(stats.inactive_users), alert: Number(stats.inactive_users) > 0 },
  ];

  return (
    <AppShell title="Users">
      <div className="kpi-grid">
        {kpis.map((kpi) => (
          <div key={kpi.label} className={`kpi-card ${kpi.alert ? 'alert' : ''}`}>
            <div className="kpi-value">{kpi.value}</div>
            <div className="kpi-label">{kpi.label}</div>
          </div>
        ))}
      </div>

      <div className="card flush">
        <div className="card-toolbar">
          <div className="search-bar" style={{ flex: 1, minWidth: 220 }}>
            <span className="search-icon"><Icon name="search" size={15} /></span>
            <input
              type="text"
              placeholder="Search name, email or store"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <select
            className="form-select"
            value={roleFilter}
            onChange={(event) => { setRoleFilter(event.target.value); setPage(1); }}
            style={{ width: 150 }}
            aria-label="Role"
          >
            <option value="">All roles</option>
            <option value="owner">Owner</option>
            <option value="manager">Manager</option>
            <option value="staff">Staff</option>
            <option value="cashier">Cashier</option>
          </select>
          <select
            className="form-select"
            value={statusFilter}
            onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}
            style={{ width: 150 }}
            aria-label="Status"
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>

        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Status</th>
                <th>Store</th>
                <th>Plan</th>
                <th>Last sign-in</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ padding: 48 }}>
                    <div className="spinner" style={{ margin: '0 auto' }} />
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty-state"><h3>No users found</h3></div>
                  </td>
                </tr>
              ) : (
                users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="cell-title">{user.full_name}</div>
                      <div className="cell-sub">{user.email}</div>
                    </td>
                    <td>
                      <span className={`badge ${ROLE_COLORS[user.role] || 'badge-gray'}`}>{user.role}</span>
                    </td>
                    <td>
                      <span className={`badge ${user.is_active ? 'badge-green' : 'badge-red'}`}>
                        {user.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <Link href={`/tenants/${user.tenant_id}`} className="cell-title">{user.business_name}</Link>
                    </td>
                    <td>
                      <span className={`badge ${
                        user.subscription_tier === 'enterprise'
                          ? 'badge-green'
                          : user.subscription_tier === 'pro'
                            ? 'badge-purple'
                            : 'badge-gray'
                      }`}>
                        {user.subscription_tier}
                      </span>
                    </td>
                    <td className="muted">{formatDateTime(user.last_login_at)}</td>
                    <td className="muted">{formatDate(user.created_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <Pagination page={page} pageSize={15} total={pagination.total || 0} totalPages={pagination.totalPages} onPage={setPage} />
      </div>
    </AppShell>
  );
}
