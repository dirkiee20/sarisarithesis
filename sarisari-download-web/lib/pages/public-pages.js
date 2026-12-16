const { escapeHtml } = require('../layout');
const { renderHomePage, renderProductPage, renderFeaturesPage } = require('./landing-pages');
const { renderWindowsDownloads } = require('./windows-downloads');
const { renderWebApps } = require('./web-apps');

function checkSvg() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>`;
}

function formatMb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'External';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatPeso(amount) {
  return `₱${Number(amount || 0).toLocaleString('en-PH')}`;
}

function renderFeatureCell(action, tier) {
  const val = action.values?.[tier];
  if (action.type === 'feature') {
    return val
      ? `<span class="pill pill-success">Included</span>`
      : `<span class="form-hint">&mdash;</span>`;
  }
  if (val === null || val === undefined) return '<strong>Unlimited</strong>';
  if (val === 0) return `<span class="form-hint">&mdash;</span>`;
  return `<strong class="tabular">${escapeHtml(String(val))} ${escapeHtml(action.unit || '')}</strong>`;
}

function renderPricingPage({ plansData, user }) {
  const plans = plansData?.plans || [];
  const categories = plansData?.categories || [];
  const billingSteps = plansData?.billingPolicy?.steps || [];

  const cardsHtml = plans
    .map((plan) => {
      const isPro = plan.tier === 'pro';
      const limitItems = [];
      const maxProducts = plan.limits?.maxProducts;
      const maxUsers = plan.limits?.maxUsers;
      const maxBranches = plan.limits?.maxBranches;
      const historyDays = plan.limits?.reportHistoryDays;

      if (plan.tier === 'free') limitItems.push('Free for your first month, then choose Pro or Enterprise');
      limitItems.push(maxProducts === null ? 'Unlimited products' : `Up to ${maxProducts} products`);
      limitItems.push(maxUsers === null ? 'Unlimited user accounts' : `Up to ${maxUsers} user account${maxUsers === 1 ? '' : 's'}`);
      limitItems.push(maxBranches === null ? 'Unlimited branches' : `${maxBranches} branch${maxBranches === 1 ? '' : 'es'}`);
      limitItems.push(historyDays === null ? 'Unlimited report history' : `${historyDays}-day report history`);
      if (plan.features?.staff_accounts) limitItems.push('Staff & cashier accounts');
      if (plan.features?.ai_insights) limitItems.push('AI sales insights & forecasts');
      if (plan.features?.photo_restock) {
        limitItems.push(
          plan.limits?.photoScansPerMonth === null
            ? 'Unlimited photo scans (restock & new products)'
            : `${plan.limits.photoScansPerMonth} photo scans/month (restock & new products)`
        );
      }
      if (plan.features?.priority_support) limitItems.push('Priority support');

      const actionHref = user
        ? `/checkout?plan=${encodeURIComponent(plan.tier)}`
        : `/register?plan=${encodeURIComponent(plan.tier)}`;
      const ctaText =
        plan.tier === 'free'
          ? user
            ? 'Select Free Plan'
            : 'Start Free'
          : user
            ? `Choose ${plan.name}`
            : `Get ${plan.name}`;

      return `
      <article class="plan-card${isPro ? ' is-featured' : ''}" data-plan-card="${escapeHtml(plan.tier)}" data-monthly-price="${escapeHtml(String(plan.monthlyPrice))}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <h2 style="font-size:1.3rem;">${escapeHtml(plan.name)}</h2>
          ${isPro ? '<span class="pill pill-brand">Recommended</span>' : ''}
        </div>
        <p style="color:var(--ink-600);font-size:0.9rem;min-height:44px;">${escapeHtml(plan.description)}</p>
        <div class="plan-price-row">
          <span class="plan-price tabular" data-plan-total>${plan.monthlyPrice === 0 ? 'Free' : formatPeso(plan.monthlyPrice)}</span>
          <span class="plan-period" data-plan-period>${plan.monthlyPrice === 0 ? 'for 1 month' : '/ 1 month'}</span>
        </div>
        <p class="form-hint" data-plan-vat>${plan.monthlyPrice === 0 ? 'No payment for the first month' : plan.vatIncluded ? 'Includes 12% VAT' : plan.monthlyTotal ? `Plus 12% VAT: ${formatPeso(plan.monthlyTotal)} a month` : 'Plus 12% VAT'}</p>
        <ul class="plan-features">
          ${limitItems.map((item) => `<li>${checkSvg()}<span>${escapeHtml(item)}</span></li>`).join('')}
        </ul>
        <a href="${actionHref}" class="btn ${isPro ? 'btn-primary' : 'btn-secondary'} btn-block" data-plan-cta="${escapeHtml(plan.tier)}">
          ${escapeHtml(ctaText)}
        </a>
      </article>`;
    })
    .join('');

  const matrixRows = categories
    .map((cat) => {
      const header = `<tr><th colspan="4" style="background:var(--surface-2);color:var(--ink-950);">${escapeHtml(cat.category)}</th></tr>`;
      const rows = (cat.actions || [])
        .map(
          (a) => `
          <tr>
            <td>${escapeHtml(a.label)}</td>
            <td>${renderFeatureCell(a, 'free')}</td>
            <td>${renderFeatureCell(a, 'pro')}</td>
            <td>${renderFeatureCell(a, 'enterprise')}</td>
          </tr>`
        )
        .join('');
      return header + rows;
    })
    .join('');

  return `
  <section class="section section-surface">
    <div class="container">
      <div class="section-header centered" data-reveal>
        <span class="pill pill-brand">Transparent Philippine Pricing</span>
        <h1 class="display-title" style="margin-top:14px;">Choose the plan that fits your store</h1>
        <p class="lead">Authoritative plan limits and pricing synced directly from our billing platform.</p>
      </div>

      <div class="pricing-controls" data-reveal>
        <span class="form-label">Billing duration:</span>
        <div class="segmented-control" role="group" aria-label="Select billing duration">
          <button type="button" class="segmented-btn is-active" data-months="1">1 Month</button>
          <button type="button" class="segmented-btn" data-months="3">3 Months</button>
          <button type="button" class="segmented-btn" data-months="6">6 Months</button>
          <button type="button" class="segmented-btn" data-months="12">12 Months</button>
        </div>
      </div>

      <div class="pricing-grid" data-reveal>
        ${cardsHtml}
      </div>
    </div>
  </section>

  <section class="section">
    <div class="container">
      <div class="section-header" data-reveal>
        <h2 class="section-title">Full plan comparison</h2>
        <p class="lead">Every feature and usage quota enforced by the platform.</p>
      </div>
      <div class="table-wrap" data-reveal>
        <table class="data-table">
          <thead>
            <tr>
              <th>Capability</th>
              <th>Free</th>
              <th>Pro</th>
              <th>Enterprise</th>
            </tr>
          </thead>
          <tbody>
            ${matrixRows}
          </tbody>
        </table>
      </div>
    </div>
  </section>

  <section class="section section-surface">
    <div class="container">
      <div class="section-header" data-reveal>
        <h2 class="section-title">Billing &amp; renewal terms</h2>
        <p class="lead">Clear rules published directly from our billing policy.</p>
      </div>
      <div class="grid-2" data-reveal>
        ${billingSteps
          .map(
            (s) => `
          <div class="card">
            <span class="pill pill-neutral">${escapeHtml(s.code)} &bull; ${escapeHtml(s.when)}</span>
            <h3 style="margin-top:10px;font-size:1.05rem;">${escapeHtml(s.title)}</h3>
            <p style="margin-top:8px;color:var(--ink-600);font-size:0.9rem;">${escapeHtml(s.rule)}</p>
          </div>`
          )
          .join('')}
      </div>
    </div>
  </section>`;
}

function renderDownloadsPage({ releases }) {
  const cashier = releases.cashier;
  const owner = releases.owner;

  const accessBanner = `
      <div class="alert alert-info" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">
        <div>
          <strong>Free to download, no sign-in needed</strong>
          <div>Install the apps, then sign in with your store account. New here? Create a store account first; the first month is free.</div>
        </div>
        <a href="/pricing" class="btn btn-primary btn-sm">Create Store Account</a>
      </div>`;

  const renderAppDownloadCard = (app) => `
    <article class="card" style="display:flex;flex-direction:column;gap:16px;">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
        <div>
          <span class="pill ${app.id === 'owner' ? 'pill-success' : 'pill-brand'}">${escapeHtml(app.audience)}</span>
          <h2 style="font-size:1.3rem;margin-top:8px;">${escapeHtml(app.name)}</h2>
          <p class="form-hint"><code>${escapeHtml(app.packageId)}</code></p>
        </div>
        <span class="pill ${app.available ? 'pill-success' : 'pill-danger'}">${app.available ? 'Stable v' + escapeHtml(app.version) : 'Unavailable'}</span>
      </div>
      <div class="grid-2" style="gap:10px;background:var(--surface-1);padding:12px;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);">
        <div><div class="form-hint">File Size</div><strong class="tabular">${escapeHtml(formatMb(app.sizeBytes))}</strong></div>
        <div><div class="form-hint">Platform</div><strong>${escapeHtml(app.minOs)}</strong></div>
        <div><div class="form-hint">Release Date</div><strong>${escapeHtml(app.releaseDate)}</strong></div>
        <div><div class="form-hint">Architecture</div><strong>Universal APK</strong></div>
      </div>
      ${
        app.sha256
          ? `<div style="font-size:0.78rem;background:var(--surface-1);padding:8px 10px;border-radius:var(--radius-xs);border:1px solid var(--border-subtle);display:flex;align-items:center;gap:8px;">
               <strong>SHA-256</strong>
               <code style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${escapeHtml(app.sha256)}</code>
               <button type="button" class="btn btn-ghost btn-sm" data-copy-text="${escapeHtml(app.sha256)}" data-copy-label="SHA-256">Copy</button>
             </div>`
          : ''
      }
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:auto;">
        ${
          !app.available
            ? `<button type="button" class="btn btn-secondary btn-block" disabled>Build coming soon</button>`
            : `<a href="${escapeHtml(app.downloadPath)}" class="btn ${app.id === 'owner' ? 'btn-emerald' : 'btn-primary'} btn-block" download>Download ${escapeHtml(app.shortName)} APK</a>`
        }
      </div>
    </article>`;

  return `
  <section class="section section-surface">
    <div class="container">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">Download Center</span>
        <h1 class="display-title" style="margin-top:14px;">RetailPro for Android</h1>
        <p class="lead">Official APK installers with SHA-256 checksums. Currently released for Android smartphones and tablets (<span id="detected-os-label">detecting device...</span>).</p>
      </div>

      <div style="margin-bottom:24px;" data-reveal>
        ${accessBanner}
      </div>

      <div class="grid-2" data-reveal>
        ${renderAppDownloadCard(cashier)}
        ${renderAppDownloadCard(owner)}
      </div>
    </div>
  </section>
  ${renderWindowsDownloads(releases)}
  ${renderWebApps()}

  <section class="section">
    <div class="container">
      <div class="section-header" data-reveal>
        <h2 class="section-title">Installation Guide</h2>
        <p class="lead">Install on your counter and owner Android phones in under two minutes.</p>
      </div>
      <div class="grid-3" data-reveal>
        <div class="card">
          <span class="pill pill-brand">Step 1</span>
          <h3 style="margin-top:10px;">Download the APK</h3>
          <p class="form-hint" style="margin-top:6px;">Tap Download for the Cashier app (counter phone) or the Owner app (your phone).</p>
        </div>
        <div class="card">
          <span class="pill pill-brand">Step 2</span>
          <h3 style="margin-top:10px;">Allow Android Install</h3>
          <p class="form-hint" style="margin-top:6px;">Open the downloaded <code>.apk</code> file. Enable "Allow from this source" in Android Settings if prompted.</p>
        </div>
        <div class="card">
          <span class="pill pill-brand">Step 3</span>
          <h3 style="margin-top:10px;">Sign In &amp; Sync</h3>
          <p class="form-hint" style="margin-top:6px;">Sign in with the email and password of your store account. Your plan shows under Account &rarr; Plan &amp; Upgrade in the Owner app.</p>
        </div>
      </div>
      <p style="margin-top:24px;text-align:center;" class="form-hint">
        Looking for release details? <a href="/changelog" style="color:var(--brand-600);font-weight:600;">Read the Changelog &rarr;</a>
      </p>
    </div>
  </section>`;
}

function renderChangelogPage() {
  return `
  <section class="section section-surface">
    <div class="container container-narrow">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">Release Notes</span>
        <h1 class="display-title" style="margin-top:14px;">Changelog</h1>
        <p class="lead">Verified release history for RetailPro Android applications and platform services.</p>
      </div>
      <article class="card" data-reveal>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div>
            <h2>Version 1.0.7</h2>
            <p class="form-hint">Released December 17, 2026 &bull; Stable Channel</p>
          </div>
          <span class="pill pill-success">Latest</span>
        </div>
        <p class="form-hint">Install over 1.0.6 to keep your local data. Run a test print before the first sale.</p>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Cashier detects compatible built-in SUNMI printers and prints receipts without Wi-Fi. Open Sales and tap the printer icon to test or change printers.</span></li>
          <li>${checkSvg()}<span>Owner can print sales reports by branch and date on 58 mm or 80 mm paper. Test the printer under Products → Discounts &amp; receipts.</span></li>
          <li>${checkSvg()}<span>Both apps support the Android print dialog. Cashier also supports network receipt printers.</span></li>
        </ul>
      </article>
      <article class="card" data-reveal style="margin-top:24px;">
        <div style="margin-bottom:16px;">
          <h2>Version 1.0.6</h2>
          <p class="form-hint">Released December 17, 2026 &bull; Stable Channel</p>
        </div>
        <p class="form-hint">Install over 1.0.5 without uninstalling. Sync pending work before changing staff roles.</p>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Inventory Staff can maintain products and stock. Cashiers can sell without inventory editing access.</span></li>
          <li>${checkSvg()}<span>Managers can add branch staff, assign tasks and manage inventory permissions.</span></li>
          <li>${checkSvg()}<span>Owners can target offers by barcode and run Buy 1 Take 1 promotions. Receipts show the subtotal, applicable discounts, VAT and total.</span></li>
          <li>${checkSvg()}<span>Product scans preserve existing barcodes and help prevent duplicate registrations.</span></li>
        </ul>
      </article>
      <article class="card" data-reveal style="margin-top:24px;">
        <div style="margin-bottom:16px;">
          <h2>Version 1.0.5</h2>
          <p class="form-hint">Released December 16, 2026 &bull; Stable Channel</p>
        </div>
        <p class="form-hint">Install the update over version 1.0.4 to keep your local data.</p>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Both apps fill in product categories with OpenAI when available and generate barcodes and QR codes for new products.</span></li>
          <li>${checkSvg()}<span>Owners can set product taxes, discounts and receipt preferences, customize staff permissions, assign tasks and review activity.</span></li>
          <li>${checkSvg()}<span>Staff can complete tasks, scan product QR codes, apply eligible discounts and print receipts on compatible network thermal printers.</span></li>
        </ul>
      </article>
      <article class="card" data-reveal style="margin-top:24px;">
        <div style="margin-bottom:16px;">
          <h2>Version 1.0.4</h2>
          <p class="form-hint">Released December 16, 2026 &bull; Stable Channel</p>
        </div>
        <p class="form-hint">Version 1.0.4 installs over 1.0.3, so there is no need to uninstall first.</p>
        <h3 style="font-size:1rem;margin-top:16px;">RetailPro — Cashier (<code>com.sarisari_pro.app</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>The on-phone photo model now knows Coca-Cola Mismo and the three Nature's Spring sizes (350ml, 500ml and 1L), and can name other water brands</span></li>
          <li>${checkSvg()}<span>Products the model wasn't trained on are not added offline; when the phone is online, the cloud identifies them instead</span></li>
          <li>${checkSvg()}<span>The AI Cashier Assistant answers from the store's own data, with the built-in rules first and the AI only as a backup</span></li>
          <li>${checkSvg()}<span>A redesigned restock-by-photo screen</span></li>
        </ul>
        <h3 style="font-size:1rem;margin-top:24px;">RetailPro — Owner (<code>com.sarisaripro.sarisari_owner</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Restock by photo uses the on-phone model first, and the cloud only for products the model doesn't know</span></li>
          <li>${checkSvg()}<span>Prices can be set per branch, and a product can be removed from one branch only</span></li>
        </ul>
      </article>
      <article class="card" data-reveal style="margin-top:24px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div>
            <h2>Version 1.0.2</h2>
            <p class="form-hint">Released December 15, 2026 &bull; Stable Channel</p>
          </div>
        </div>
        <p class="form-hint">Version 1.0.2 installs over 1.0.1, so there is no need to uninstall first.</p>
        <h3 style="font-size:1rem;margin-top:16px;">RetailPro — Cashier (<code>com.sarisari_pro.app</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>New name and icon: the app is now RetailPro</span></li>
          <li>${checkSvg()}<span>Notices from the RetailPro team, such as planned maintenance, show at the counter</span></li>
        </ul>
        <h3 style="font-size:1rem;margin-top:24px;">RetailPro — Owner (<code>com.sarisaripro.sarisari_owner</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>New name and icon: the app is now RetailPro Owner</span></li>
          <li>${checkSvg()}<span>Phone notifications for support replies and notices from the RetailPro team</span></li>
          <li>${checkSvg()}<span>Help &amp; support: message the RetailPro team and follow your tickets in the app</span></li>
        </ul>
      </article>
      <article class="card" data-reveal style="margin-top:24px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div>
            <h2>Version 1.0.1</h2>
            <p class="form-hint">Released December 12, 2026 &bull; Stable Channel</p>
          </div>
        </div>
        <p class="form-hint">If version 1.0.0 is on your phone, uninstall it before installing 1.0.1. Version 1.0.1 is signed with the store's own release key, so Android can't install it over 1.0.0. Uninstalling deletes what the app keeps on the phone, including sales not yet synced to the server, so sync first.</p>
        <h3 style="font-size:1rem;margin-top:16px;">RetailPro — Cashier (<code>com.sarisari_pro.app</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>A receipt for each sale, with a sales history list, printing and PDF</span></li>
          <li>${checkSvg()}<span>Adding a product by photo fills in the prices it knows: the saved price of a matching product, or the SRP printed on the pack</span></li>
          <li>${checkSvg()}<span>The RetailPro icon on the sign-in screen</span></li>
        </ul>
        <h3 style="font-size:1rem;margin-top:24px;">RetailPro — Owner (<code>com.sarisaripro.sarisari_owner</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Owners can enter their store's tax details (TIN, RDO code, COR and business permit numbers)</span></li>
          <li>${checkSvg()}<span>Adding a product by photo fills in the prices it knows: the saved price of a matching product, or the SRP printed on the pack</span></li>
        </ul>
      </article>
      <article class="card" data-reveal style="margin-top:24px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div>
            <h2>Version 1.0.0</h2>
            <p class="form-hint">Released December 10, 2026 &bull; Stable Channel</p>
          </div>
        </div>
        <h3 style="font-size:1rem;margin-top:16px;">RetailPro — Cashier (<code>com.sarisari_pro.app</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Offline-first SQLite POS checkout with barcode scanning and utang recording</span></li>
          <li>${checkSvg()}<span>Branch-aware live sync and daily summary batching</span></li>
          <li>${checkSvg()}<span>Shift tracking, operating expenses, and AI Cashier Assistant</span></li>
        </ul>
        <h3 style="font-size:1rem;margin-top:24px;">RetailPro — Owner (<code>com.sarisaripro.sarisari_owner</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Live revenue, gross profit, and multi-branch overview dashboard</span></li>
          <li>${checkSvg()}<span>Product catalog add/edit/delete and branch stock adjustment flows</span></li>
          <li>${checkSvg()}<span>Staff management, analytics reports, and website-connected subscription sync</span></li>
        </ul>
      </article>
    </div>
  </section>`;
}

const FAQ_ITEMS = [
  {
    q: 'Which app should I install on my store counter phone vs my personal phone?',
    a: 'Install RetailPro — Cashier on your store counter phone(s) for ringing up sales, scanning barcodes, and working offline. Install RetailPro — Owner on your own phone to monitor live branch performance, adjust stock, and manage staff.',
  },
  {
    q: 'Do I have to pay inside the mobile app?',
    a: 'You can pay in either place. On this website, pick a plan, create your store account and submit your GCash, Maya or bank payment. In the Owner app, go to Account → Plan & Upgrade. Either way, sign in to the apps with the same email and your plan unlocks once the payment is confirmed.',
  },
  {
    q: 'What happens if our store internet goes down?',
    a: 'The Cashier app stores products, prices, utang balances, and sales locally in SQLite so counter operations continue normally offline. When connectivity returns, daily summaries sync to the cloud.',
  },
  {
    q: 'Do subscription prices include VAT?',
    a: 'No. 12% Philippine VAT is added on top of the plan price; the Pricing page shows each plan with VAT. Each confirmed payment has an invoice in the Owner app (Billing & payments) that shows the VAT.',
    dynamic: 'vat',
  },
  {
    q: 'How long is the Free plan?',
    a: 'One month from sign-up. After that the store pauses until you choose Pro or Enterprise: the Owner app opens only the payment screen and the Cashier app keeps selling offline but stops syncing. Nothing is deleted, and paying opens everything again.',
  },
  {
    q: 'What happens if a paid subscription becomes overdue?',
    a: 'Stores receive a grace period with full access. After it, cloud features (Owner dashboard, sync, AI insights) pause while offline Cashier sales keep working, and later the store moves to the Free plan. The free month is used once, so the store stays paused until it pays; all data is kept.',
    dynamic: 'overdue',
  },
];

/**
 * The FAQ with today's prices and late-payment days, which admins can
 * change. Without plan data the answers stay general.
 */
function faqItems(plansData) {
  const plans = plansData?.plans || [];
  const billing = plansData?.billingPolicy;
  return FAQ_ITEMS.map((item) => {
    if (item.dynamic === 'vat') {
      const paid = plans.filter((plan) => plan.monthlyPrice > 0 && plan.monthlyTotal);
      if (!paid.length) return item;
      const rate = plansData.vatRate || 12;
      if (plansData.vatMode === 'none') {
        return { ...item, a: `No VAT is charged: ${paid.map((p) => `${p.name} is ${formatPeso(p.monthlyPrice)} a month`).join(', and ')}.` };
      }
      if (plansData.vatIncluded) {
        return { ...item, a: `Yes. ${rate}% Philippine VAT is inside the price: ${paid.map((p) => `${p.name} is ${formatPeso(p.monthlyTotal)} a month, of which ${formatPeso(p.monthlyVat)} is VAT`).join(', and ')}. Each confirmed payment has an invoice in the Owner app (Billing & payments) that shows the VAT.` };
      }
      return {
        ...item,
        a: `No. ${rate}% Philippine VAT is added on top: ${paid
          .map((p) => `${p.name} is ${formatPeso(p.monthlyPrice)} + ${formatPeso(p.monthlyVat)} VAT = ${formatPeso(p.monthlyTotal)} a month`)
          .join(', and ')}. Each confirmed payment has an invoice in the Owner app (Billing & payments) that shows the VAT.`,
      };
    }
    if (item.dynamic === 'overdue' && billing?.suspendAfterDays && billing?.downgradeAfterDays) {
      const grace = billing.graceDays > 0 ? `Stores receive a ${billing.graceDays}-day grace period with full access. ` : '';
      return {
        ...item,
        a: `${grace}From day ${billing.suspendAfterDays} to ${billing.downgradeAfterDays - 1}, cloud features (Owner dashboard, sync, AI insights) pause while offline Cashier sales keep working. At day ${billing.downgradeAfterDays}+, the store moves to the Free plan. The free month is used once, so the store stays paused until it pays; all data is kept.`,
      };
    }
    return item;
  });
}

function renderFaqAccordion(plansData) {
  return `
  <div class="accordion-list">
    ${faqItems(plansData).map(
      (item, idx) => `
      <div class="accordion-item">
        <button type="button" class="accordion-trigger" aria-expanded="${idx === 0 ? 'true' : 'false'}" data-accordion-btn>
          <span>${escapeHtml(item.q)}</span>
          <span aria-hidden="true">${idx === 0 ? '−' : '+'}</span>
        </button>
        <div class="accordion-panel" ${idx === 0 ? '' : 'hidden'}>${escapeHtml(item.a)}</div>
      </div>`
    ).join('')}
  </div>`;
}

function renderHelpPage({ plansData } = {}) {
  return `
  <section class="section section-surface">
    <div class="container container-narrow">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">Help Center</span>
        <h1 class="display-title" style="margin-top:14px;">Support &amp; Documentation</h1>
        <p class="lead">Everything you need to set up RetailPro across your counter and owner phones.</p>
      </div>
      <div class="grid-3" data-reveal>
        <a href="/downloads" class="card card-interactive">
          <h3>Installing the APKs</h3>
          <p class="form-hint" style="margin-top:6px;">Step-by-step Android installation and SHA-256 verification.</p>
        </a>
        <a href="/faq" class="card card-interactive">
          <h3>Billing &amp; Plans FAQ</h3>
          <p class="form-hint" style="margin-top:6px;">Answers on VAT, grace periods, upgrades, and offline mode.</p>
        </a>
        <a href="/contact" class="card card-interactive">
          <h3>Contact Support</h3>
          <p class="form-hint" style="margin-top:6px;">Reach our support team for account or payment verification help.</p>
        </a>
      </div>
      <div style="margin-top:40px;" data-reveal>
        <h2 style="font-size:1.3rem;margin-bottom:16px;">Top Questions</h2>
        ${renderFaqAccordion(plansData)}
      </div>
    </div>
  </section>`;
}

function renderFaqPage({ plansData } = {}) {
  return `
  <section class="section section-surface">
    <div class="container container-narrow">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">FAQ</span>
        <h1 class="display-title" style="margin-top:14px;">Frequently Asked Questions</h1>
        <p class="lead">Clear answers about plans, payments, offline reliability, and Android setup.</p>
      </div>
      <div data-reveal>${renderFaqAccordion(plansData)}</div>
    </div>
  </section>`;
}

function renderContactPage({ user }) {
  return `
  <section class="section section-surface">
    <div class="container container-narrow">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">Support</span>
        <h1 class="display-title" style="margin-top:14px;">Contact Support</h1>
        <p class="lead">Have a question about plans, payment confirmation, or store setup? Send a message below.</p>
      </div>
      <div class="card" data-reveal>
        <form id="support-form" class="form-stack">
          <div id="support-feedback" class="alert" hidden></div>
          <div class="grid-2">
            <div class="form-field">
              <label class="form-label" for="sup-name">Your Name</label>
              <input id="sup-name" name="name" class="form-input" required value="${escapeHtml(user?.full_name || '')}">
            </div>
            <div class="form-field">
              <label class="form-label" for="sup-email">Email Address</label>
              <input id="sup-email" name="email" type="email" class="form-input" required value="${escapeHtml(user?.email || '')}">
            </div>
          </div>
          <div class="grid-2">
            <div class="form-field">
              <label class="form-label" for="sup-topic">Topic</label>
              <select id="sup-topic" name="topic" class="form-select">
                <option value="billing">Billing &amp; Payment Verification</option>
                <option value="downloads">APK Download &amp; Installation</option>
                <option value="account">Account &amp; Branch Setup</option>
                <option value="general">General Inquiry</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="sup-subject">Subject</label>
              <input id="sup-subject" name="subject" class="form-input" required minlength="3" placeholder="Brief summary">
            </div>
          </div>
          <div class="form-field">
            <label class="form-label" for="sup-message">Message</label>
            <textarea id="sup-message" name="message" class="form-textarea" required minlength="10" placeholder="Include your store name or payment reference if applicable."></textarea>
          </div>
          <button type="submit" class="btn btn-primary btn-lg">Send Support Request</button>
        </form>
      </div>
    </div>
  </section>`;
}

function renderLegalPage({ kind, policies }) {
  if (kind === 'privacy') {
    return `
    <section class="section section-surface">
      <div class="container container-narrow">
        <h1 class="display-title">Privacy Policy</h1>
        <p class="lead" style="margin-top:12px;">How RetailPro handles store, staff, and billing data.</p>
        <div class="card form-stack" style="margin-top:28px;">
          <h3>1. Summary-Only Store Data</h3>
          <p>The Cashier app stores individual retail line items locally on the store device and syncs aggregate daily sales, expense, and inventory summaries to the cloud platform for owner reporting.</p>
          <h3>2. Account &amp; Billing Records</h3>
          <p>We store your store profile, owner and staff login credentials (passwords hashed with bcrypt), subscription status, and payment receipts for billing compliance and support.</p>
          <h3>3. Privacy-Conscious Web Analytics</h3>
          <p>Public website funnel metrics never collect passwords, authentication tokens, or payment credentials.</p>
        </div>
      </div>
    </section>`;
  }
  if (kind === 'terms') {
    const rules = policies?.violations || [];
    return `
    <section class="section section-surface">
      <div class="container container-narrow">
        <h1 class="display-title">Terms of Service</h1>
        <p class="lead" style="margin-top:12px;">Platform usage rules and fair-use enforcement policies.</p>
        <div class="card form-stack" style="margin-top:28px;">
          <h3>Platform Rules &amp; Compliance</h3>
          ${rules
            .map(
              (r) => `
            <div style="padding-top:12px;border-top:1px solid var(--border-subtle);">
              <strong>${escapeHtml(r.code)}: ${escapeHtml(r.title)}</strong>
              <p class="form-hint" style="margin-top:4px;">${escapeHtml(r.description)}</p>
            </div>`
            )
            .join('')}
        </div>
      </div>
    </section>`;
  }

  const steps = policies?.billing?.steps || [];
  return `
  <section class="section section-surface">
    <div class="container container-narrow">
      <h1 class="display-title">Subscription &amp; Cancellation Policy</h1>
      <p class="lead" style="margin-top:12px;">Authoritative billing timeline, grace period, and cancellation rules.</p>
      <div class="card form-stack" style="margin-top:28px;">
        ${steps
          .map(
            (s) => `
          <div style="padding-top:12px;border-top:1px solid var(--border-subtle);">
            <strong>${escapeHtml(s.code)} &mdash; ${escapeHtml(s.title)} (${escapeHtml(s.when)})</strong>
            <p class="form-hint" style="margin-top:4px;">${escapeHtml(s.rule)}</p>
          </div>`
          )
          .join('')}
        <div style="padding-top:12px;border-top:1px solid var(--border-subtle);">
          <strong>Cancellation &amp; Downgrades</strong>
          <p class="form-hint" style="margin-top:4px;">You may turn off renewal from the Owner app at any time. The Free plan is available for one month per store. Store data is preserved if a plan ends.</p>
        </div>
      </div>
    </div>
  </section>`;
}

module.exports = {
  renderHomePage,
  renderProductPage,
  renderFeaturesPage,
  renderPricingPage,
  renderDownloadsPage,
  renderChangelogPage,
  renderHelpPage,
  renderFaqPage,
  renderContactPage,
  renderLegalPage,
};
