const { escapeHtml } = require('../layout');

const PORTAL_NAV = [
  { href: '/portal', label: 'Overview', key: 'overview' },
  { href: '/portal/subscription', label: 'Subscription', key: 'subscription' },
  { href: '/portal/billing', label: 'Billing & Invoices', key: 'billing' },
  { href: '/portal/downloads', label: 'Downloads', key: 'downloads' },
  { href: '/portal/devices', label: 'Devices & Sessions', key: 'devices' },
  { href: '/portal/settings', label: 'Account Settings', key: 'settings' },
  { href: '/portal/security', label: 'Security', key: 'security' },
  { href: '/portal/support', label: 'Support', key: 'support' },
];

function renderPortalPage({ activeSection, user }) {
  if (!user) {
    return `
    <section class="auth-shell">
      <div class="auth-card" style="text-align:center;">
        <h1>Sign in required</h1>
        <p class="form-hint" style="margin-top:8px;">Sign in to access your SariSari Pro customer portal.</p>
        <a href="/login?next=/portal" class="btn btn-primary btn-lg" style="margin-top:20px;">Sign In</a>
      </div>
    </section>`;
  }

  const sidebar = PORTAL_NAV.map(
    (item) =>
      `<a href="${item.href}" class="portal-nav-link${item.key === activeSection ? ' is-active' : ''}">${escapeHtml(item.label)}</a>`
  ).join('');

  return `
  <div class="portal-shell" id="portal-root"
       data-portal-section="${escapeHtml(activeSection)}"
       data-user-role="${escapeHtml(user.role)}"
       data-user-email="${escapeHtml(user.email)}"
       data-user-name="${escapeHtml(user.full_name)}"
       data-business-name="${escapeHtml(user.business_name || '')}">
    <aside class="portal-sidebar" aria-label="Customer portal navigation">
      ${sidebar}
    </aside>
    <div class="portal-main">
      <div id="portal-state-banner" class="alert" hidden style="margin-bottom:20px;"></div>
      <div id="portal-content">
        <div class="form-stack">
          <div class="skeleton" style="height:36px;width:240px;"></div>
          <div class="grid-3">
            <div class="skeleton" style="height:120px;"></div>
            <div class="skeleton" style="height:120px;"></div>
            <div class="skeleton" style="height:120px;"></div>
          </div>
          <div class="skeleton" style="height:220px;"></div>
        </div>
      </div>
    </div>
  </div>

  <!-- Printable Invoice Modal -->
  <div class="modal-backdrop" id="invoice-modal" hidden role="dialog" aria-modal="true" aria-labelledby="invoice-modal-title">
    <div class="modal-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
        <h2 id="invoice-modal-title" style="font-size:1.15rem;">Payment Receipt</h2>
        <button type="button" class="btn btn-ghost btn-sm" id="invoice-close-btn">Close</button>
      </div>
      <div id="invoice-modal-body" class="form-stack"></div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;">
        <button type="button" class="btn btn-secondary btn-sm" id="invoice-print-btn">Print Receipt</button>
      </div>
    </div>
  </div>`;
}

module.exports = {
  PORTAL_NAV,
  renderPortalPage,
};
