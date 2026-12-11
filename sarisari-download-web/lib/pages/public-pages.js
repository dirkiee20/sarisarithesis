const { escapeHtml } = require('../layout');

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

function renderShowcaseWidget() {
  return `
  <div class="showcase-panel" id="product-showcase">
    <div class="showcase-toolbar">
      <div class="segmented-control" role="tablist" aria-label="Switch application preview">
        <button type="button" class="segmented-btn is-active" role="tab" aria-selected="true" data-showcase-mode="cashier">Cashier App</button>
        <button type="button" class="segmented-btn" role="tab" aria-selected="false" data-showcase-mode="owner">Owner App</button>
      </div>
      <span class="pill pill-success" id="showcase-sync-pill">Offline-ready POS</span>
    </div>

    <!-- Cashier Interactive App Frame -->
    <div class="app-frame" data-showcase-panel="cashier">
      <div class="app-frame-bar">
        <div>
          <strong style="display:block;font-size:0.9rem;">SariSari Pro — Counter POS</strong>
          <small>Main Branch &bull; Local SQLite + Summary Sync</small>
        </div>
        <span class="pill pill-brand">Cashier</span>
      </div>
      <div class="app-frame-body">
        <div class="mock-kpi-grid">
          <div class="mock-kpi">
            <div class="mock-kpi-label">Cart Total</div>
            <div class="mock-kpi-val tabular" id="demo-cart-total">₱76.00</div>
          </div>
          <div class="mock-kpi">
            <div class="mock-kpi-label">Items</div>
            <div class="mock-kpi-val tabular" id="demo-cart-count">3</div>
          </div>
        </div>
        <div class="mock-list" id="demo-cart-list">
          <div class="mock-row" data-demo-item data-price="18">
            <div>
              <strong>Lucky Me Pancit Canton</strong>
              <div class="form-hint">₱18.00 &bull; Stock: 42</div>
            </div>
            <div class="mock-row-actions">
              <button type="button" class="mock-qty-btn" data-qty-delta="-1" aria-label="Decrease Pancit Canton quantity">-</button>
              <span class="tabular" data-qty-val>2</span>
              <button type="button" class="mock-qty-btn" data-qty-delta="1" aria-label="Increase Pancit Canton quantity">+</button>
            </div>
          </div>
          <div class="mock-row" data-demo-item data-price="40">
            <div>
              <strong>Bear Brand Swak Pack</strong>
              <div class="form-hint">₱40.00 &bull; Stock: 19</div>
            </div>
            <div class="mock-row-actions">
              <button type="button" class="mock-qty-btn" data-qty-delta="-1" aria-label="Decrease Bear Brand quantity">-</button>
              <span class="tabular" data-qty-val>1</span>
              <button type="button" class="mock-qty-btn" data-qty-delta="1" aria-label="Increase Bear Brand quantity">+</button>
            </div>
          </div>
        </div>
        <div class="mock-checkout-bar">
          <div>
            <strong style="font-size:0.86rem;">Payment: <span id="demo-pay-method">Cash</span></strong>
            <div class="form-hint">Supports Cash, GCash, or Utang</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-secondary btn-sm" id="demo-cycle-pay">Switch Pay</button>
            <button type="button" class="btn btn-primary btn-sm" id="demo-complete-sale">Record Sale</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Owner Interactive App Frame -->
    <div class="app-frame" data-showcase-panel="owner" hidden>
      <div class="app-frame-bar">
        <div>
          <strong style="display:block;font-size:0.9rem;">SariSari Pro — Owner Live</strong>
          <small id="demo-branch-label">All Branches &bull; Real-time Summary Feed</small>
        </div>
        <select id="demo-branch-select" aria-label="Filter demo branch" class="form-select" style="width:auto;min-height:32px;padding:4px 10px;font-size:0.78rem;background:#1e293b;color:#fff;border-color:#334155;">
          <option value="all">All Branches</option>
          <option value="main">Main Branch</option>
          <option value="north">Public Market Stall</option>
        </select>
      </div>
      <div class="app-frame-body">
        <div class="mock-kpi-grid">
          <div class="mock-kpi">
            <div class="mock-kpi-label">Today's Revenue</div>
            <div class="mock-kpi-val tabular" id="demo-owner-rev">₱8,420</div>
          </div>
          <div class="mock-kpi">
            <div class="mock-kpi-label">Gross Profit</div>
            <div class="mock-kpi-val tabular" style="color:var(--emerald-600);" id="demo-owner-profit">₱1,940</div>
          </div>
        </div>
        <div class="mock-list">
          <div class="mock-row">
            <div>
              <strong>Transactions Today</strong>
              <div class="form-hint">Synced from active cashier phones</div>
            </div>
            <strong class="tabular" id="demo-owner-tx">64</strong>
          </div>
          <div class="mock-row">
            <div>
              <strong>Low-Stock Alerts</strong>
              <div class="form-hint">Items needing branch restock</div>
            </div>
            <span class="pill pill-warning tabular" id="demo-owner-alerts">5 items</span>
          </div>
        </div>
        <div class="mock-checkout-bar" style="background:var(--emerald-50);border-color:#a7f3d0;">
          <div>
            <strong style="font-size:0.86rem;">AI Owner Assistant</strong>
            <div class="form-hint" id="demo-owner-tip">Top mover: Beverages &amp; Instant Noodles</div>
          </div>
          <a href="/pricing" class="btn btn-emerald btn-sm">View Plans</a>
        </div>
      </div>
    </div>
    <p class="demo-caption">Interactive preview of the SariSari Pro Android interfaces (sample store values).</p>
  </div>`;
}

function renderHomePage({ plansData }) {
  const proPlan = plansData?.plans?.find((p) => p.tier === 'pro');
  const proPrice = proPlan ? formatPeso(proPlan.monthlyPrice) : '₱299';

  return `
  <section class="hero-section">
    <div class="container hero-grid">
      <div class="hero-copy" data-reveal>
        <div class="eyebrow">
          <span class="status-dot" aria-hidden="true"></span>
          Two Connected Android Apps &bull; One Store Account
        </div>
        <h1 class="display-title">Run your counter offline. Oversee every branch live.</h1>
        <p class="lead">
          SariSari Pro pairs a fast, offline-first <strong>Cashier POS app</strong> for your store
          counter with a live <strong>Owner analytics app</strong> for your phone. Subscribe on the
          website, download both Android APKs, and sign in with one account.
        </p>
        <div class="hero-cta-row">
          <a href="/pricing" class="btn btn-primary btn-lg">View Plans &amp; Pricing</a>
          <a href="/product" class="btn btn-secondary btn-lg">Explore Product</a>
        </div>
        <div class="hero-facts">
          <div class="hero-fact">
            <strong>Starts Free &bull; Pro ${escapeHtml(proPrice)}/mo</strong>
            <span>12% VAT-inclusive PHP billing</span>
          </div>
          <div class="hero-fact">
            <strong>Offline-First POS</strong>
            <span>Local SQLite keeps selling anytime</span>
          </div>
          <div class="hero-fact">
            <strong>Summary-Only Sync</strong>
            <span>Private, lightweight cloud reporting</span>
          </div>
        </div>
      </div>
      <div data-reveal>
        ${renderShowcaseWidget()}
      </div>
    </div>
  </section>

  <section class="section">
    <div class="container">
      <div class="section-header" data-reveal>
        <h2 class="section-title">How the ecosystem fits together</h2>
        <p class="lead">Explore each stage of daily store operations from counter checkout to multi-branch oversight.</p>
      </div>
      <div class="workflow-shell" data-reveal>
        <div class="workflow-tabs" role="tablist" aria-label="Product workflow stages">
          <button type="button" class="workflow-tab is-active" data-wf-tab="counter" role="tab" aria-selected="true">
            <strong>01. Fast Counter Checkout</strong>
            <span>Scan barcodes, build carts, record Cash, GCash, or Utang in seconds—even offline.</span>
          </button>
          <button type="button" class="workflow-tab" data-wf-tab="sync" role="tab" aria-selected="false">
            <strong>02. Summary-Only Cloud Sync</strong>
            <span>Cashier phones send compact daily revenue, cost, profit, and stock snapshots per branch.</span>
          </button>
          <button type="button" class="workflow-tab" data-wf-tab="owner" role="tab" aria-selected="false">
            <strong>03. Owner Live Visibility</strong>
            <span>Track branch revenue, adjust stock, manage staff roles, and review reports from anywhere.</span>
          </button>
          <button type="button" class="workflow-tab" data-wf-tab="entitlements" role="tab" aria-selected="false">
            <strong>04. Website-First Licensing</strong>
            <span>Manage your subscription, invoices, and APK downloads from one portal—apps sync automatically.</span>
          </button>
        </div>
        <div class="editorial-panel" id="workflow-detail-panel">
          <span class="pill pill-brand" id="wf-badge">Cashier App &bull; Counter</span>
          <h3 style="margin-top:12px;font-size:1.3rem;" id="wf-title">Never lose a sale when Wi-Fi drops</h3>
          <p class="lead" style="font-size:0.95rem;margin-top:10px;" id="wf-desc">
            Every product, price, utang balance, and transaction is stored locally on the counter phone using SQLite. When connectivity returns, daily summaries sync cleanly to the cloud.
          </p>
          <ul class="split-list" id="wf-bullets">
            <li>${checkSvg()}<span>Camera barcode scanning and quick category filters</span></li>
            <li>${checkSvg()}<span>Customer utang (credit) ledger with payment tracking</span></li>
            <li>${checkSvg()}<span>Shift open/close cash reconciliation and operating expenses</span></li>
          </ul>
        </div>
      </div>
    </div>
  </section>

  <section class="section section-surface">
    <div class="container split-grid">
      <div data-reveal>
        <span class="pill pill-success">Built for Philippine Retail</span>
        <h2 class="section-title" style="margin-top:12px;">Designed around real sari-sari store workflows</h2>
        <p class="lead" style="margin-top:12px;">
          Stop tracking utang on paper notebooks or guessing which branch needs restocking.
          Give cashiers a focused POS tool and keep full owner control on your own device.
        </p>
        <ul class="split-list">
          <li>${checkSvg()}<span><strong>Role separation:</strong> Cashiers ring up sales on the Cashier app; Owners manage branches, pricing, and staff on the Owner app.</span></li>
          <li>${checkSvg()}<span><strong>Resilient grace period:</strong> Even during billing grace or suspension, offline counter sales continue uninterrupted.</span></li>
          <li>${checkSvg()}<span><strong>Clear Philippine tax compliance:</strong> Subscription prices include 12% VAT with downloadable payment receipts.</span></li>
        </ul>
      </div>
      <div class="editorial-panel" data-reveal>
        <h3 style="font-size:1.1rem;margin-bottom:16px;">Customer Onboarding in 4 Steps</h3>
        <div class="form-stack">
          <div class="mock-row"><div><strong>1. Choose a plan</strong><div class="form-hint">Compare Free, Pro, and Enterprise limits</div></div><span class="pill pill-neutral">Pricing</span></div>
          <div class="mock-row"><div><strong>2. Create account &amp; pay</strong><div class="form-hint">One account works on web and both apps</div></div><span class="pill pill-neutral">Checkout</span></div>
          <div class="mock-row"><div><strong>3. Download Android APKs</strong><div class="form-hint">Authorized installers with SHA-256 verification</div></div><span class="pill pill-neutral">Downloads</span></div>
          <div class="mock-row"><div><strong>4. Sign in &amp; start selling</strong><div class="form-hint">Purchased features unlock automatically</div></div><span class="pill pill-success">Active</span></div>
        </div>
      </div>
    </div>
  </section>

  <section class="section">
    <div class="container">
      <div class="card" style="padding:40px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px;" data-reveal>
        <div style="max-width:580px;">
          <h2 class="section-title">Ready to modernize your store?</h2>
          <p class="lead" style="margin-top:8px;">Start on the Free plan or upgrade to Pro or Enterprise anytime from your customer portal.</p>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:12px;">
          <a href="/pricing" class="btn btn-primary btn-lg">Compare Plans</a>
          <a href="/downloads" class="btn btn-secondary btn-lg">Download Center</a>
        </div>
      </div>
    </div>
  </section>`;
}

function renderProductPage() {
  return `
  <section class="section section-surface">
    <div class="container">
      <div class="section-header centered" data-reveal>
        <span class="pill pill-brand">Product Architecture</span>
        <h1 class="display-title" style="margin-top:14px;">One connected platform for counters and owners</h1>
        <p class="lead">SariSari Pro separates daily counter speed from business oversight so every phone stays fast, focused, and secure.</p>
      </div>
      <div class="grid-3" data-reveal>
        <article class="card">
          <span class="pill pill-brand">App 1 &bull; Android</span>
          <h2 style="font-size:1.25rem;margin-top:12px;">SariSari Pro — Cashier</h2>
          <p class="form-hint" style="margin-top:4px;">Package: <code>com.sarisari_pro.app</code></p>
          <p style="margin-top:12px;color:var(--ink-600);font-size:0.92rem;">Runs on the store counter phone. Uses local SQLite storage for instant checkout, barcode scanning, stock checks, shifts, and customer utang.</p>
        </article>
        <article class="card">
          <span class="pill pill-success">App 2 &bull; Android</span>
          <h2 style="font-size:1.25rem;margin-top:12px;">SariSari Pro — Owner</h2>
          <p class="form-hint" style="margin-top:4px;">Package: <code>com.sarisaripro.sarisari_owner</code></p>
          <p style="margin-top:12px;color:var(--ink-600);font-size:0.92rem;">Runs on the owner's phone. Connects live to the cloud API for multi-branch sales, gross profit, product pricing, branch stock adjustments, and staff accounts.</p>
        </article>
        <article class="card">
          <span class="pill pill-neutral">Web Platform</span>
          <h2 style="font-size:1.25rem;margin-top:12px;">Website &amp; Customer Portal</h2>
          <p class="form-hint" style="margin-top:4px;">Single authoritative billing &amp; distribution</p>
          <p style="margin-top:12px;color:var(--ink-600);font-size:0.92rem;">Subscribe, submit payments, download receipts, manage active sessions, and access signed Android APK installers in one place.</p>
        </article>
      </div>
    </div>
  </section>

  <section class="section">
    <div class="container split-grid">
      <div data-reveal>
        <h2 class="section-title">Summary-only cloud architecture</h2>
        <p class="lead" style="margin-top:12px;">
          Instead of flooding slow mobile connections with every line item, the Cashier app aggregates daily sales, payment splits (Cash, GCash, Utang), expenses, and inventory levels into compact summaries.
        </p>
        <ul class="split-list">
          <li>${checkSvg()}<span>Lower mobile data usage for stores on prepaid LTE</span></li>
          <li>${checkSvg()}<span>Idempotent sync batches prevent double-counting</span></li>
          <li>${checkSvg()}<span>Branch-scoped permissions keep staff limited to their assigned branch</span></li>
        </ul>
      </div>
      <div data-reveal>
        ${renderShowcaseWidget()}
      </div>
    </div>
  </section>`;
}

function renderFeaturesPage() {
  return `
  <section class="section section-surface">
    <div class="container">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">Capabilities</span>
        <h1 class="display-title" style="margin-top:14px;">Built for daily sales and long-term control</h1>
        <p class="lead">Every feature in SariSari Pro maps directly to a real store need—from fast checkout to AI-assisted restocking.</p>
      </div>

      <div class="grid-2" data-reveal>
        <div class="card">
          <h3>POS Checkout &amp; Barcode Scanning</h3>
          <p style="color:var(--ink-600);margin-top:8px;font-size:0.92rem;">Scan barcodes using the phone camera, search products quickly, adjust quantities, and record Cash, GCash, or Utang sales with automatic stock deduction.</p>
        </div>
        <div class="card">
          <h3>Utang &amp; Receivables Tracking</h3>
          <p style="color:var(--ink-600);margin-top:8px;font-size:0.92rem;">Replace paper credit notebooks. Record customer balances at checkout in the Cashier app and review store-wide receivables in the Owner app.</p>
        </div>
        <div class="card">
          <h3>Multi-Branch &amp; Staff Accounts</h3>
          <p style="color:var(--ink-600);margin-top:8px;font-size:0.92rem;">Add branches and assign manager, staff, or cashier accounts under your plan limits. View per-branch revenue, profit, and low-stock alerts.</p>
        </div>
        <div class="card">
          <h3>Shift Cash Counts &amp; Operating Expenses</h3>
          <p style="color:var(--ink-600);margin-top:8px;font-size:0.92rem;">Track cashier shifts and log daily operating expenses (rent, utilities, supplies) so gross and net profitability stay accurate.</p>
        </div>
        <div class="card">
          <h3>AI Sales Insights &amp; Assistants</h3>
          <p style="color:var(--ink-600);margin-top:8px;font-size:0.92rem;">Pro and Enterprise stores unlock AI sales insights, restock forecasts, and built-in Cashier &amp; Owner assistants.</p>
        </div>
        <div class="card">
          <h3>Photo Restock Recognition</h3>
          <p style="color:var(--ink-600);margin-top:8px;font-size:0.92rem;">On supported plans, snap a photo of incoming stock to match items against your catalog and restock faster.</p>
        </div>
      </div>

      <div style="margin-top:36px;text-align:center;" data-reveal>
        <a href="/pricing" class="btn btn-primary btn-lg">See Plan Limits &amp; Pricing</a>
      </div>
    </div>
  </section>`;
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

      limitItems.push(maxProducts === null ? 'Unlimited products' : `Up to ${maxProducts} products`);
      limitItems.push(maxUsers === null ? 'Unlimited user accounts' : `Up to ${maxUsers} user account${maxUsers === 1 ? '' : 's'}`);
      limitItems.push(maxBranches === null ? 'Unlimited branches' : `${maxBranches} branch${maxBranches === 1 ? '' : 'es'}`);
      limitItems.push(historyDays === null ? 'Unlimited report history' : `${historyDays}-day report history`);
      if (plan.features?.staff_accounts) limitItems.push('Staff & cashier accounts');
      if (plan.features?.ai_insights) limitItems.push('AI sales insights & forecasts');
      if (plan.features?.photo_restock) {
        limitItems.push(
          plan.limits?.photoScansPerMonth === null
            ? 'Unlimited photo restock scans'
            : `${plan.limits.photoScansPerMonth} photo scans/month`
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
          <span class="plan-period" data-plan-period>${plan.monthlyPrice === 0 ? 'forever' : '/ 1 month'}</span>
        </div>
        <p class="form-hint" data-plan-vat>${plan.monthlyPrice === 0 ? 'No payment required' : 'Includes 12% VAT'}</p>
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
        <p class="lead">Authoritative plan limits and VAT-inclusive pricing synced directly from our billing platform.</p>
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

function renderDownloadsPage({ releases, user, entitlement }) {
  const cashier = releases.cashier;
  const owner = releases.owner;

  let accessBanner = '';
  const canDownload = Boolean(user && entitlement?.eligible);

  if (!user) {
    accessBanner = `
      <div class="alert alert-info" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">
        <div>
          <strong>Sign in to download authorized installers</strong>
          <div>Sign in with your SariSari Pro account or choose a plan (starting Free) to unlock signed APK downloads.</div>
        </div>
        <div style="display:flex;gap:10px;">
          <a href="/login?next=/downloads" class="btn btn-secondary btn-sm">Sign In</a>
          <a href="/pricing" class="btn btn-primary btn-sm">Choose Plan</a>
        </div>
      </div>`;
  } else if (entitlement?.state === 'pending_payment') {
    accessBanner = `
      <div class="alert alert-warning" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">
        <div>
          <strong>Payment verification in progress</strong>
          <div>${escapeHtml(entitlement.reason)} You can check your status in Billing or activate the Free plan anytime.</div>
        </div>
        <a href="/portal/billing" class="btn btn-secondary btn-sm">View Payment Status</a>
      </div>`;
  } else if (entitlement?.state === 'expired' || entitlement?.state === 'cancelled') {
    accessBanner = `
      <div class="alert alert-error" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">
        <div>
          <strong>Subscription renewal required</strong>
          <div>${escapeHtml(entitlement.reason)}</div>
        </div>
        <a href="/checkout?plan=pro" class="btn btn-primary btn-sm">Renew Subscription</a>
      </div>`;
  } else if (entitlement?.state === 'no_subscription') {
    accessBanner = `
      <div class="alert alert-warning" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">
        <div>
          <strong>Complete your plan setup to unlock downloads</strong>
          <div>${escapeHtml(entitlement.reason)}</div>
        </div>
        <div style="display:flex;gap:10px;">
          <button type="button" class="btn btn-secondary btn-sm" id="activate-free-btn">Activate Free Plan</button>
          <a href="/pricing" class="btn btn-primary btn-sm">Buy Pro / Enterprise</a>
        </div>
      </div>`;
  } else {
    accessBanner = `
      <div class="alert alert-success" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">
        <div>
          <strong>Account verified (${escapeHtml(String(entitlement.tier || 'free').toUpperCase())} plan)</strong>
          <div>Signed download links are ready for your Android devices.</div>
        </div>
        <a href="/portal" class="btn btn-secondary btn-sm">Open Customer Portal</a>
      </div>`;
  }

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
            : canDownload
              ? `<button type="button" class="btn ${app.id === 'owner' ? 'btn-emerald' : 'btn-primary'} btn-block" data-authorized-download="${escapeHtml(app.id)}">Download ${escapeHtml(app.shortName)} APK</button>`
              : `<a href="${user ? '/pricing' : '/login?next=/downloads'}" class="btn btn-secondary btn-block">${user ? 'Complete Plan to Download' : 'Sign In to Download'}</a>`
        }
      </div>
    </article>`;

  return `
  <section class="section section-surface">
    <div class="container">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">Download Center</span>
        <h1 class="display-title" style="margin-top:14px;">SariSari Pro for Android</h1>
        <p class="lead">Official signed APK installers verified with SHA-256 checksums. Currently released for Android smartphones and tablets (<span id="detected-os-label">detecting device...</span>).</p>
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
          <p class="form-hint" style="margin-top:6px;">Sign in on this website with your subscribed account and tap Download for Cashier or Owner.</p>
        </div>
        <div class="card">
          <span class="pill pill-brand">Step 2</span>
          <h3 style="margin-top:10px;">Allow Android Install</h3>
          <p class="form-hint" style="margin-top:6px;">Open the downloaded <code>.apk</code> file. Enable "Allow from this source" in Android Settings if prompted.</p>
        </div>
        <div class="card">
          <span class="pill pill-brand">Step 3</span>
          <h3 style="margin-top:10px;">Sign In &amp; Sync</h3>
          <p class="form-hint" style="margin-top:6px;">Sign in with the exact email and password you created on the website. Your plan unlocks automatically.</p>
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
        <p class="lead">Verified release history for SariSari Pro Android applications and platform services.</p>
      </div>
      <article class="card" data-reveal>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;">
          <div>
            <h2>Version 1.0.0</h2>
            <p class="form-hint">Released December 10, 2026 &bull; Stable Channel</p>
          </div>
          <span class="pill pill-success">Latest</span>
        </div>
        <h3 style="font-size:1rem;margin-top:16px;">SariSari Pro — Cashier (<code>com.sarisari_pro.app</code>)</h3>
        <ul class="split-list" style="margin-top:10px;">
          <li>${checkSvg()}<span>Offline-first SQLite POS checkout with barcode scanning and utang recording</span></li>
          <li>${checkSvg()}<span>Branch-aware live sync and daily summary batching</span></li>
          <li>${checkSvg()}<span>Shift tracking, operating expenses, and AI Cashier Assistant</span></li>
        </ul>
        <h3 style="font-size:1rem;margin-top:24px;">SariSari Pro — Owner (<code>com.sarisaripro.sarisari_owner</code>)</h3>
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
    a: 'Install SariSari Pro — Cashier on your store counter phone(s) for ringing up sales, scanning barcodes, and working offline. Install SariSari Pro — Owner on your own phone to monitor live branch performance, adjust stock, and manage staff.',
  },
  {
    q: 'Do I have to pay inside the mobile app?',
    a: 'No. Under our website-first model, you select your plan, register or sign in, and complete checkout here on the website. Once active, signing into the mobile apps automatically unlocks your purchased features.',
  },
  {
    q: 'What happens if our store internet goes down?',
    a: 'The Cashier app stores products, prices, utang balances, and sales locally in SQLite so counter operations continue normally offline. When connectivity returns, daily summaries sync to the cloud.',
  },
  {
    q: 'Are subscription prices inclusive of VAT?',
    a: 'Yes. Pro (₱299/month) and Enterprise (₱999/month) already include 12% Philippine VAT. Verified receipts in your Customer Portal itemize the net amount and VAT.',
  },
  {
    q: 'What happens if a paid subscription becomes overdue?',
    a: 'Stores receive a 7-day grace period with full access. From day 8 to 30, cloud features (Owner dashboard, sync, AI insights) pause while offline Cashier sales keep working. At day 31+, the store moves to the Free plan and retains all historical data.',
  },
];

function renderFaqAccordion() {
  return `
  <div class="accordion-list">
    ${FAQ_ITEMS.map(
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

function renderHelpPage() {
  return `
  <section class="section section-surface">
    <div class="container container-narrow">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">Help Center</span>
        <h1 class="display-title" style="margin-top:14px;">Support &amp; Documentation</h1>
        <p class="lead">Everything you need to set up SariSari Pro across your counter and owner phones.</p>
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
        ${renderFaqAccordion()}
      </div>
    </div>
  </section>`;
}

function renderFaqPage() {
  return `
  <section class="section section-surface">
    <div class="container container-narrow">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">FAQ</span>
        <h1 class="display-title" style="margin-top:14px;">Frequently Asked Questions</h1>
        <p class="lead">Clear answers about plans, payments, offline reliability, and Android setup.</p>
      </div>
      <div data-reveal>${renderFaqAccordion()}</div>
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
        <p class="lead" style="margin-top:12px;">How SariSari Pro handles store, staff, and billing data.</p>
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
          <p class="form-hint" style="margin-top:4px;">You may turn off renewal or move to the Free plan from your Customer Portal at any time. Store data is preserved on downgrade.</p>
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
