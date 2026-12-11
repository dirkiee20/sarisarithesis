const { SITE_URL } = require('./env');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PUBLIC_NAV = [
  { href: '/product', label: 'Product' },
  { href: '/features', label: 'Features' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/downloads', label: 'Downloads' },
  { href: '/help', label: 'Support' },
];

function renderHeader({ currentPath, user }) {
  const navLinks = PUBLIC_NAV.map((item) => {
    const active = currentPath === item.href || currentPath.startsWith(`${item.href}/`);
    return `<a href="${item.href}" class="nav-link${active ? ' is-active' : ''}">${escapeHtml(item.label)}</a>`;
  }).join('');

  const mobileLinks = PUBLIC_NAV.map((item) => {
    const active = currentPath === item.href || currentPath.startsWith(`${item.href}/`);
    return `<a href="${item.href}" class="${active ? 'is-active' : ''}">${escapeHtml(item.label)}</a>`;
  }).join('');

  const authActions = user
    ? `<a href="/portal" class="btn btn-secondary btn-sm">Customer Portal</a>
       <button type="button" class="btn btn-primary btn-sm" data-logout-btn>Sign Out</button>`
    : `<a href="/login" class="btn btn-ghost btn-sm">Sign In</a>
       <a href="/pricing" class="btn btn-primary btn-sm">Get Started</a>`;

  return `
  <div class="scroll-progress" aria-hidden="true"><div class="scroll-progress-bar" id="scroll-progress-bar"></div></div>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <header class="site-header" id="site-header">
    <div class="container nav-inner">
      <a href="/" class="brand-link" aria-label="SariSari Pro Home">
        <img src="/favicon.svg" alt="" width="32" height="32">
        <span>SariSari Pro</span>
      </a>
      <nav class="nav-links" aria-label="Main navigation">
        ${navLinks}
      </nav>
      <div class="nav-actions">
        ${authActions}
      </div>
      <button type="button" class="mobile-menu-btn" id="mobile-menu-btn" aria-expanded="false" aria-controls="mobile-drawer" aria-label="Toggle navigation menu">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path stroke-linecap="round" d="M4 7h16M4 12h16M4 17h16"/>
        </svg>
      </button>
    </div>
    <div class="mobile-drawer" id="mobile-drawer">
      <div class="mobile-drawer-links">
        ${mobileLinks}
        ${user ? '<a href="/portal">Customer Portal</a>' : '<a href="/login">Sign In</a>'}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        ${
          user
            ? '<a href="/portal/downloads" class="btn btn-primary btn-block">Download Apps</a>'
            : '<a href="/pricing" class="btn btn-primary btn-block">Get Started</a>'
        }
      </div>
    </div>
  </header>`;
}

function renderFooter() {
  return `
  <footer class="site-footer">
    <div class="container">
      <div class="footer-grid">
        <div>
          <a href="/" class="brand-link">
            <img src="/favicon.svg" alt="" width="28" height="28">
            <span>SariSari Pro</span>
          </a>
          <p class="form-hint" style="margin-top:12px;max-width:300px;line-height:1.6;">
            Offline-ready Android POS for store counters and live multi-branch analytics for Filipino sari-sari store owners.
          </p>
        </div>
        <div class="footer-col">
          <h4>Product</h4>
          <ul>
            <li><a href="/product">Product Overview</a></li>
            <li><a href="/features">Features</a></li>
            <li><a href="/pricing">Pricing &amp; Plans</a></li>
            <li><a href="/downloads">Download Center</a></li>
            <li><a href="/changelog">Changelog</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Support</h4>
          <ul>
            <li><a href="/help">Help Center</a></li>
            <li><a href="/faq">Frequently Asked Questions</a></li>
            <li><a href="/contact">Contact Support</a></li>
            <li><a href="/portal">Customer Portal</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Legal</h4>
          <ul>
            <li><a href="/legal/privacy">Privacy Policy</a></li>
            <li><a href="/legal/terms">Terms of Service</a></li>
            <li><a href="/legal/subscription-policy">Subscription &amp; Cancellation</a></li>
          </ul>
        </div>
      </div>
      <div class="footer-bottom">
        <span>&copy; ${new Date().getFullYear()} SariSari Pro. All rights reserved.</span>
        <span>Philippine VAT-inclusive subscription billing &bull; Android POS &amp; Owner Suite</span>
      </div>
    </div>
  </footer>`;
}

function renderDocument({
  title,
  description,
  canonicalPath = '/',
  noIndex = false,
  structuredData = null,
  currentPath = '/',
  user = null,
  bodyHtml,
  pageScript = '',
}) {
  const canonicalUrl = `${SITE_URL}${canonicalPath}`;
  const robotsMeta = noIndex
    ? '<meta name="robots" content="noindex, nofollow">'
    : '<meta name="robots" content="index, follow">';
  const jsonLd = structuredData
    ? `<script type="application/ld+json">${JSON.stringify(structuredData)}</script>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  ${robotsMeta}
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="SariSari Pro">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/design-system.css">
  ${jsonLd}
</head>
<body data-authenticated="${user ? 'true' : 'false'}">
  ${renderHeader({ currentPath, user })}
  <main id="main-content">${bodyHtml}</main>
  ${renderFooter()}
  <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
  <script src="/js/motion.js" defer></script>
  <script src="/js/app.js" defer></script>
  ${pageScript ? `<script src="${pageScript}" defer></script>` : ''}
</body>
</html>`;
}

module.exports = {
  escapeHtml,
  renderDocument,
};
