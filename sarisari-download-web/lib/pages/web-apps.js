// Web versions of the Cashier and Owner apps, hosted as their own Railway
// services. Shown on the Download Center and linked from the home page.
// CASHIER_WEB_URL / OWNER_WEB_URL move the links if the services move.
const { escapeHtml } = require('../layout');

function cleanUrl(value, fallback) {
  const text = String(value || '').trim();
  try {
    const url = new URL(text);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href.replace(/\/+$/, '');
  } catch (_error) {
    // fall through to the default
  }
  return fallback;
}

const WEB_APPS = {
  cashier: {
    id: 'cashierWeb',
    name: 'Cashier app',
    audience: 'For the counter',
    url: cleanUrl(process.env.CASHIER_WEB_URL, 'https://sarisari-cashier-web-production.up.railway.app'),
    note: 'Sell, take utang and check stock from any browser. The web version needs the internet; for selling offline, use the Android or Windows app.',
  },
  owner: {
    id: 'ownerWeb',
    name: 'Owner app',
    audience: 'For the owner',
    url: cleanUrl(process.env.OWNER_WEB_URL, 'https://sarisari-owner-web-production.up.railway.app'),
    note: 'See sales, profit, stock, staff and reports for all your branches from any browser.',
  },
};

function renderWebAppCard(app) {
  const isOwner = app.id === 'ownerWeb';
  return `
    <article class="card" style="display:flex;flex-direction:column;gap:14px;">
      <div>
        <span class="pill ${isOwner ? 'pill-success' : 'pill-brand'}">${escapeHtml(app.audience)}</span>
        <h3 style="font-size:1.15rem;margin-top:8px;">${escapeHtml(app.name)} on the web</h3>
      </div>
      <p class="form-hint">${escapeHtml(app.note)}</p>
      <div style="margin-top:auto;">
        <a href="${escapeHtml(app.url)}" class="btn ${isOwner ? 'btn-emerald' : 'btn-primary'} btn-block" target="_blank" rel="noopener" data-web-app="${escapeHtml(app.id)}">Open ${escapeHtml(app.name)} in browser</a>
      </div>
    </article>`;
}

function renderWebApps() {
  return `
  <section class="section section-surface" id="web">
    <div class="container">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">No install &bull; Web</span>
        <h2 class="section-title" style="margin-top:12px;">Open SariSari Pro in your browser</h2>
        <p class="lead">Use the same apps on any computer, tablet or phone with Chrome, Edge, Safari or Firefox. Sign in with the same store account.</p>
      </div>
      <div class="grid-2" data-reveal>
        ${renderWebAppCard(WEB_APPS.cashier)}
        ${renderWebAppCard(WEB_APPS.owner)}
      </div>
    </div>
  </section>`;
}

module.exports = { WEB_APPS, renderWebApps, cleanUrl };
