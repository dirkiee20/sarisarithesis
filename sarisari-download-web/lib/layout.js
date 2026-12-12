const { SITE_URL } = require('./env');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const LOGO_SVG = `<svg width="34" height="34" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><rect width="64" height="64" rx="15" fill="#4338CA"/><path d="M18 24.5L22 17H42L46 24.5" stroke="#fff" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 24.5H48V28.5C48 31.3 45.8 33.5 43 33.5C40.2 33.5 38 31.3 38 28.5C38 31.3 35.8 33.5 33 33.5H31C28.2 33.5 26 31.3 26 28.5C26 31.3 23.8 33.5 21 33.5C18.2 33.5 16 31.3 16 28.5Z" fill="#F4B63F"/><path d="M20 35V46C20 47 21 48 22 48H42C43 48 44 47 44 46V35" stroke="#fff" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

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

  const actions = `<a href="/downloads" class="btn btn-secondary">Download apps</a>
       <a href="/register?plan=free" class="btn btn-ink">Start free</a>`;

  return `
  <div class="scroll-progress" aria-hidden="true"><div class="scroll-progress-bar" id="scroll-progress-bar"></div></div>
  <a href="#main-content" class="skip-link">Skip to main content</a>
  <header class="site-header" id="site-header">
    <div class="container nav-inner">
      <a href="/" class="brand-link" aria-label="SariSari Pro home">
        ${LOGO_SVG}
        <span>SariSari Pro</span>
      </a>
      <nav class="nav-links" aria-label="Main navigation">
        ${navLinks}
      </nav>
      <div class="nav-actions">
        ${actions}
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
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <a href="/downloads" class="btn btn-secondary btn-block">Download apps</a>
        <a href="/register?plan=free" class="btn btn-ink btn-block">Start free</a>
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
            ${LOGO_SVG}
            <span>SariSari Pro</span>
          </a>
          <p class="footer-about">A counter app and an owner app for sari-sari stores in the Philippines.</p>
        </div>
        <div class="footer-col">
          <h4>Product</h4>
          <ul>
            <li><a href="/product">Product</a></li>
            <li><a href="/features">Features</a></li>
            <li><a href="/pricing">Pricing</a></li>
            <li><a href="/downloads">Downloads</a></li>
            <li><a href="/changelog">Changelog</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Help</h4>
          <ul>
            <li><a href="/help">Help center</a></li>
            <li><a href="/faq">Questions</a></li>
            <li><a href="/contact">Contact us</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Legal</h4>
          <ul>
            <li><a href="/legal/privacy">Privacy</a></li>
            <li><a href="/legal/terms">Terms</a></li>
            <li><a href="/legal/subscription-policy">Subscription and cancellation</a></li>
          </ul>
        </div>
      </div>
      <div class="footer-bottom">
        <span>&copy; ${new Date().getFullYear()} SariSari Pro</span>
        <span>Prices in Philippine pesos, 12% VAT included</span>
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
  <meta name="theme-color" content="#F7F4EC">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Instrument+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/design-system.css">
  ${jsonLd}
</head>
<body>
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
