'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import Sidebar from './Sidebar';

/**
 * Page frame: sidebar, a top bar with the page title, and the page body.
 * `parent` ({ href, label }) shows a breadcrumb before the title.
 */
export default function AppShell({ title, parent, actions, children }) {
  const { admin, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !admin) {
      router.push('/login');
    }
  }, [admin, loading, router]);

  if (loading) {
    return (
      <div className="loading-spinner" style={{ minHeight: '100vh' }}>
        <div className="spinner" />
      </div>
    );
  }

  if (!admin) return null;

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-content">
        <header className="topbar">
          <div className="topbar-title">
            {parent && (
              <>
                <Link href={parent.href} className="breadcrumb-link">{parent.label}</Link>
                <span className="breadcrumb-sep">/</span>
              </>
            )}
            <h1>{title}</h1>
          </div>
          {actions && <div className="topbar-actions">{actions}</div>}
        </header>

        <div className="page-body animate-in">
          {children}
        </div>
      </div>
    </div>
  );
}
