'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import Icon from './Icon';

const NAV = [
  {
    section: 'Overview',
    items: [
      { href: '/dashboard', icon: 'dashboard', label: 'Dashboard' },
      { href: '/analytics', icon: 'chart', label: 'Analytics' },
    ],
  },
  {
    section: 'Customer management',
    items: [
      { href: '/subscribers', icon: 'user', label: 'Subscribers' },
      { href: '/tenants', icon: 'store', label: 'Stores' },
      { href: '/subscriptions', icon: 'card', label: 'Subscriptions' },
      { href: '/support', icon: 'inbox', label: 'Support Tickets' },
      { href: '/announcements', icon: 'megaphone', label: 'Announcements' },
    ],
  },
  {
    section: 'Platform management',
    items: [
      { href: '/policies', icon: 'shield', label: 'Rules & Plans' },
      { href: '/reports', icon: 'file', label: 'Reports' },
    ],
  },
  {
    section: 'System',
    items: [
      { href: '/system-health', icon: 'activity', label: 'System Health' },
      { href: '/backups', icon: 'database', label: 'Backup & Recovery' },
      { href: '/admin-accounts', icon: 'key', label: 'Admin Accounts' },
      { href: '/audit-log', icon: 'list', label: 'Audit Log' },
      { href: '/settings', icon: 'settings', label: 'Settings' },
    ],
  },
];

export default function Sidebar() {
  const pathname = usePathname();
  const { admin, logout } = useAuth();

  const initials = admin?.fullName
    ? admin.fullName.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
    : 'SA';

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <img src="/apple-icon.png" alt="" />
        <div className="sidebar-logo-text">
          <h2>Sarisari Pro</h2>
          <span>Admin</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        {NAV.map((group, i) => (
          <div key={group.section || i}>
            {group.section && <p className="nav-section-label">{group.section}</p>}
            {group.items.map((item) => {
              const active = pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  className={`nav-item ${active ? 'active' : ''}`}
                >
                  <Icon name={item.icon} size={17} />
                  <span className="nav-label">{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div className="sidebar-admin-card">
          <div className="admin-avatar">{initials}</div>
          <div className="admin-info">
            <p>{admin?.fullName || 'Platform Admin'}</p>
            <span>{admin?.role === 'support' ? 'Support' : 'Super admin'} · {admin?.email}</span>
          </div>
        </div>
        <button className="icon-btn" onClick={logout} title="Sign out" aria-label="Sign out">
          <Icon name="logout" size={16} />
        </button>
      </div>
    </aside>
  );
}
