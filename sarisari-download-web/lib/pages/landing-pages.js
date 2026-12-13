// Home, Product and Features pages. They show the real Cashier and Owner app
// screens in phone frames (see screens.js) instead of drawn mock-ups.
const { escapeHtml } = require('../layout');
const { renderPhone } = require('./screens');

const CHECK = '<svg class="lp-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';

function formatPeso(amount) {
  return `₱${Number(amount || 0).toLocaleString('en-PH')}`;
}

// Used when the backend cannot be reached; mirrors sarisari-backend/src/config/plans.js.
const FALLBACK_PLANS = [
  { tier: 'free', name: 'Free', monthlyPrice: 0, limits: { maxProducts: 50, maxUsers: 1, maxBranches: 1, reportHistoryDays: 30, photoScansPerMonth: 0 }, features: {} },
  { tier: 'pro', name: 'Pro', monthlyPrice: 299, limits: { maxProducts: null, maxUsers: 5, maxBranches: 3, reportHistoryDays: 365, photoScansPerMonth: 100 }, features: { staff_accounts: true, ai_insights: true, photo_restock: true } },
  { tier: 'enterprise', name: 'Enterprise', monthlyPrice: 999, limits: { maxProducts: null, maxUsers: null, maxBranches: null, reportHistoryDays: null, photoScansPerMonth: null }, features: { staff_accounts: true, ai_insights: true, photo_restock: true, priority_support: true } },
];

const PLAN_NOTES = {
  free: 'Every new store starts here while you set it up. After a month, choose Pro or Enterprise.',
  pro: 'For a busy store with a cashier or two and up to three branches.',
  enterprise: 'For bigger stores and teams that want priority support.',
};

function getPlans(plansData) {
  const plans = plansData?.plans?.length ? plansData.plans : FALLBACK_PLANS;
  return ['free', 'pro', 'enterprise'].map((tier) => plans.find((p) => p.tier === tier)).filter(Boolean);
}

function proPriceText(plansData) {
  const pro = getPlans(plansData).find((p) => p.tier === 'pro');
  return formatPeso(pro ? pro.monthlyPrice : 299);
}

function limitText(value, unit) {
  if (value === null || value === undefined) return 'Unlimited';
  return unit ? `${value} ${unit}` : String(value);
}

function renderPlanCards(plansData) {
  return getPlans(plansData)
    .map((plan) => {
      const l = plan.limits || {};
      const f = plan.features || {};
      const rows = [
        ['Products', limitText(l.maxProducts)],
        ['User accounts', limitText(l.maxUsers)],
        ['Branches', limitText(l.maxBranches)],
        ['Report history', l.reportHistoryDays === null ? 'Unlimited' : `${l.reportHistoryDays} days`],
        ['Photo scans', f.photo_restock ? (l.photoScansPerMonth === null ? 'Unlimited' : `${l.photoScansPerMonth} a month`) : 'No'],
        ['Store Assistant', f.ai_insights ? 'Yes' : 'No'],
      ];
      if (f.priority_support) rows.push(['Priority support', 'Yes']);
      const featured = plan.tier === 'pro';
      const isFree = plan.monthlyPrice === 0;
      return `
      <article class="lp-plan${featured ? ' is-featured' : ''}">
        <div class="lp-plan-head">
          <h3>${escapeHtml(plan.name)}</h3>
          ${featured ? '<span class="lp-tag">MOST STORES</span>' : ''}
        </div>
        <p class="lp-plan-price"><strong>${escapeHtml(formatPeso(plan.monthlyPrice))}</strong> <span>${isFree ? 'first month' : 'a month'}</span></p>
        <p class="lp-plan-note">${escapeHtml(PLAN_NOTES[plan.tier] || plan.description || '')}</p>
        <ul class="lp-receipt">
          ${rows.map(([a, b]) => `<li><span>${escapeHtml(a)}</span><span>${escapeHtml(b)}</span></li>`).join('')}
        </ul>
        <a href="/register?plan=${encodeURIComponent(plan.tier)}" class="btn btn-lg ${featured ? 'btn-primary' : 'btn-ink'}">${isFree ? 'Start free' : `Get ${escapeHtml(plan.name)}`}</a>
      </article>`;
    })
    .join('');
}

function renderPair(a, altA, b, altB) {
  return `<div class="lp-pair">
    ${renderPhone(a, altA, { className: 'lp-pair-back' })}
    ${renderPhone(b, altB, { className: 'lp-pair-front' })}
  </div>`;
}

const TOUR_STEPS = [
  {
    id: 'step-shift',
    chip: 'Shift',
    title: 'Start the shift with a cash count.',
    text: 'Before the first sale, the cashier counts the coins and bills in the drawer. At closing the app shows what should be there, so the end-of-day count takes a minute.',
    points: ['Starting cash saved for every shift', 'Cash, GCash and utang totals at closing', 'Expenses paid from the drawer are taken off'],
    pics: ['cashier-shift', 'Cashier app: Start your shift, with a box for the cash in the drawer', 'cashier-endshift', 'Cashier app: My shift, showing the cash that should be in the drawer'],
  },
  {
    id: 'step-sell',
    chip: 'Sell',
    title: 'Tap the items. The app works out the change.',
    text: 'Products show with their price and how many are left. Tap to add them to the cart or scan the barcode with the camera. Choose Cash, GCash or Credit, type what the customer handed over, and the change is on screen.',
    points: ['Search by name or filter by category', 'Stock goes down with every sale', 'Keeps selling with no signal, then syncs when it is back'],
    pics: ['cashier-products', 'Cashier app: Products, with prices, stock and margin', 'cashier-checkout', 'Cashier app: Checkout with three items, a total of 79 pesos and Cash selected'],
  },
  {
    id: 'step-utang',
    chip: 'Utang',
    title: 'The utang notebook, without the notebook.',
    text: 'Sell on credit and pick who is buying. Every customer has a running balance and a list of payments, and the owner sees the total the store is owed.',
    points: ['Total owed at a glance, ₱926.00 in the sample store', 'Record a payment, even a partial one', 'Find customers with no payment in 30 days'],
    pics: ['cashier-utang', 'Cashier app: Utang, with 926 pesos owed by three customers', 'cashier-customer', 'Cashier app: one customer’s utang record and payments'],
  },
  {
    id: 'step-stock',
    chip: 'Stock',
    title: 'See what is running low before the shelf is empty.',
    text: 'The Stock tab lists every product with its count, with filters for In stock, Low stock and Out of stock. When a delivery arrives, adjust the count in two taps.',
    points: ['Low-stock alerts for the cashier and the owner', 'Every adjustment has a reason: delivery, damage or a recount', 'On Pro: restock by taking a photo of the delivery'],
    pics: ['cashier-stock', 'Cashier app: Stock, with counts for each product', 'cashier-adjust', 'Cashier app: Adjust stock sheet'],
  },
  {
    id: 'step-owner',
    chip: 'Owner',
    title: 'The whole store on the owner’s phone.',
    text: 'Sales, profit, expenses and the number of sales today, for one branch or all of them. Reports compare this week with last week, after expenses.',
    points: ['Switch between branches or see them together', 'Net profit after cost of goods and expenses', 'Each cashier’s sales this week on the Staff screen'],
    pics: ['owner-home', 'Owner app: Home, with 3,840 pesos revenue and 758 pesos profit today', 'owner-reports', 'Owner app: Reports, with net profit and daily sales for the week'],
  },
  {
    id: 'step-assistant',
    chip: 'Assistant',
    title: 'Ask the store how it is doing.',
    text: 'The Store Assistant reads today’s numbers and answers in plain words: what sold, what needs restocking, which products earn too little. It comes with Pro and Enterprise.',
    points: ['Quick questions: sales today, low stock, top items', 'A cashier version for the counter', 'Restock forecasts based on recent sales'],
    pics: ['owner-assistant', 'Owner app: Store Assistant with a summary of today', 'cashier-assistant', 'Cashier app: Cashier Assistant'],
  },
];

function renderTour({ headingTag = 'h2', title, lead }) {
  const chips = TOUR_STEPS.map((s) => `<a href="#${s.id}" class="lp-chip">${escapeHtml(s.chip)}</a>`).join('');
  const steps = TOUR_STEPS.map((s, i) => `
      <section id="${s.id}" class="lp-step${i % 2 ? ' is-reverse' : ''}">
        <div class="lp-step-copy">
          <p class="lp-kicker">${String(i + 1).padStart(2, '0')} · ${escapeHtml(s.chip)}</p>
          <h3>${escapeHtml(s.title)}</h3>
          <p>${escapeHtml(s.text)}</p>
          <ul class="lp-points">${s.points.map((p) => `<li>${CHECK}<span>${escapeHtml(p)}</span></li>`).join('')}</ul>
        </div>
        <div class="lp-stage ${i % 2 ? 'ledger-ink' : 'ledger-paper'}">
          ${renderPair(...s.pics)}
        </div>
      </section>`).join('');
  return `
  <section id="tour" class="lp-section">
    <div class="container">
      <div class="lp-intro">
        <${headingTag} class="lp-h2">${title}</${headingTag}>
        <p class="lp-lead">${lead}</p>
      </div>
      <nav class="lp-chips" aria-label="Jump to a step">${chips}</nav>
      <div class="lp-steps">${steps}</div>
    </div>
  </section>`;
}

function renderGallery({ title, lead, items }) {
  return `
  <section class="lp-dark">
    <div class="container">
      <h2 class="lp-h2">${title}</h2>
      <p class="lp-lead">${lead}</p>
      <div class="lp-gallery">
        ${items.map(([name, cap, alt]) => `<figure>${renderPhone(name, alt)}<figcaption>${escapeHtml(cap)}</figcaption></figure>`).join('')}
      </div>
    </div>
  </section>`;
}

function renderDownloadBand() {
  return `
  <section id="download" class="lp-band ledger-ink">
    <div class="container lp-band-inner">
      <div>
        <h2 class="lp-h2">Get the two apps</h2>
        <p class="lp-lead">Free to download for Android. Put the Cashier app on the counter phone and the Owner app on yours.</p>
      </div>
      <div class="lp-band-actions">
        <a href="/downloads/sarisari-cashier.apk" class="btn btn-lg btn-marigold">Cashier app (APK)</a>
        <a href="/downloads/sarisari-owner.apk" class="btn btn-lg btn-light">Owner app (APK)</a>
        <a href="/downloads#web" class="lp-band-link">Or open them in your browser</a>
        <a href="/downloads" class="lp-band-link">Versions, sizes and checksums</a>
      </div>
    </div>
  </section>`;
}

const START_STEPS = [
  ['Pick a plan', 'Free for the first month, or go straight to Pro or Enterprise.'],
  ['Create your store account', 'Your email and a password. Paid plans send a GCash, Maya or bank payment reference.'],
  ['Download the two apps', 'Android APK files, free to download, no sign-in needed.'],
  ['Sign in and sell', 'Use the same email and password on the Cashier and Owner apps.'],
];

function renderHomePage({ plansData }) {
  const proPrice = proPriceText(plansData);
  return `
  <section class="lp-hero">
    <div class="container lp-hero-grid">
      <div class="lp-hero-copy">
        <p class="lp-eyebrow">PARA SA TINDAHAN · FOR SARI-SARI STORES</p>
        <h1 class="lp-h1">Sell at the counter. <span class="mark">Check the store</span> from anywhere.</h1>
        <p class="lp-lead">SariSari Pro is two Android apps on one store account. Your cashier rings up sales on the Cashier app, with or without signal. You follow sales, stock and utang on the Owner app.</p>
        <div class="lp-cta-row">
          <a href="/register?plan=free" class="btn btn-lg btn-primary">Start free for a month</a>
          <a href="#tour" class="btn btn-lg btn-secondary">See the apps</a>
        </div>
        <p class="lp-small">After the free month, Pro is ${escapeHtml(proPrice)} a month plus 12% VAT.</p>
      </div>
      <div>
        <div class="lp-hero-stage ledger-ink">
          <div class="lp-hero-phone is-left">
            ${renderPhone('cashier-products', 'Cashier app: Products screen with prices and stock of a sample store', { eager: true })}
            <span class="lp-tag">CASHIER APP</span>
          </div>
          <div class="lp-hero-phone is-right">
            ${renderPhone('owner-home', 'Owner app: Home dashboard with today’s revenue, profit and branches', { eager: true })}
            <span class="lp-tag is-light">OWNER APP</span>
          </div>
        </div>
        <p class="lp-caption">Real screens from the apps, filled with a sample store called Tindahan ni Juan.</p>
      </div>
    </div>
  </section>

  <section class="lp-facts-wrap">
    <div class="container">
      <div class="lp-facts">
        <div><p class="lp-fact-title">Sells with no signal</p><p>Sales are saved on the counter phone and sent when the internet is back.</p></div>
        <div><p class="lp-fact-title">Cash, GCash or utang</p><p>Every sale keeps how it was paid, so the drawer count adds up.</p></div>
        <div><p class="lp-fact-title">One account, many branches</p><p>Up to three branches on Pro, each with its own stock and staff.</p></div>
      </div>
    </div>
  </section>

  ${renderTour({ title: 'A day at the store, screen by screen', lead: 'From opening the drawer to checking profit at night. Every picture below is the app itself.' })}

  ${renderGallery({
    title: 'More from the Owner app',
    lead: 'Branches, staff accounts, products, utang and your plan, all from the owner’s phone.',
    items: [
      ['owner-branches', 'Branches', 'Owner app: Branches, with sales and stock alerts for each'],
      ['owner-staff', 'Staff', 'Owner app: Staff, with each cashier’s sales this week'],
      ['owner-products', 'Products', 'Owner app: Products, with stock for each'],
      ['owner-utang', 'Utang', 'Owner app: Utang across the store'],
      ['owner-billing', 'Plan and payments', 'Owner app: Billing and Payments, with the Pro plan'],
    ],
  })}

  <section id="pricing" class="lp-section">
    <div class="container">
      <div class="lp-intro">
        <h2 class="lp-h2">Start free. Pay when the store is ready.</h2>
        <p class="lp-lead">Prices are before 12% VAT, which is added when you pay. Pay by GCash, Maya or bank transfer, here on the website or later in the Owner app.</p>
      </div>
      <div class="lp-plans">${renderPlanCards(plansData)}</div>
      <p class="lp-small"><a href="/pricing">Compare every feature by plan</a></p>
    </div>
  </section>

  <section id="start" class="lp-section lp-section-tight">
    <div class="container">
      <h2 class="lp-h2">Up and selling in four steps</h2>
      <ol class="lp-start">
        ${START_STEPS.map(([t, d], i) => `<li><p class="lp-kicker">Step ${i + 1}</p><h3>${escapeHtml(t)}</h3><p>${escapeHtml(d)}</p></li>`).join('')}
      </ol>
    </div>
  </section>

  ${renderDownloadBand()}`;
}

function renderProductPage() {
  return `
  <section class="lp-hero lp-hero-page">
    <div class="container">
      <div class="lp-intro">
        <p class="lp-eyebrow">TWO APPS · ONE STORE ACCOUNT</p>
        <h1 class="lp-h1">One app for the counter. <span class="mark">One for the owner.</span></h1>
        <p class="lp-lead">The cashier and the owner do different jobs, so each gets an app made for that job. Both sign in to the same store account, so a sale at the counter shows up on the owner’s phone.</p>
      </div>
    </div>
  </section>

  <section class="lp-section lp-section-tight">
    <div class="container">
      <div class="lp-app">
        <div class="lp-app-copy">
          <p class="lp-kicker">APP 1 · ON THE COUNTER PHONE</p>
          <h2 class="lp-h2">SariSari Pro Cashier</h2>
          <p class="lp-lead">For ringing up sales. Products, prices and utang are kept on the phone, so the counter keeps selling when the signal drops.</p>
          <ul class="lp-points">
            <li>${CHECK}<span>Tap or scan items and take Cash, GCash or utang</span></li>
            <li>${CHECK}<span>Count the drawer at the start and end of each shift</span></li>
            <li>${CHECK}<span>Check and adjust stock when deliveries arrive</span></li>
          </ul>
        </div>
        <div class="lp-stage ledger-paper lp-trio">
          ${renderPhone('cashier-products', 'Cashier app: Products, with prices, stock and margin')}
          ${renderPhone('cashier-checkout', 'Cashier app: Checkout with three items and Cash selected')}
          ${renderPhone('cashier-stock', 'Cashier app: Stock, with counts for each product')}
        </div>
      </div>

      <div class="lp-app is-reverse">
        <div class="lp-app-copy">
          <p class="lp-kicker">APP 2 · ON THE OWNER’S PHONE</p>
          <h2 class="lp-h2">SariSari Pro Owner</h2>
          <p class="lp-lead">For running the business from anywhere. It shows the latest sales from every branch and lets you change prices, stock and staff accounts.</p>
          <ul class="lp-points">
            <li>${CHECK}<span>Today’s revenue, profit and number of sales</span></li>
            <li>${CHECK}<span>Reports after expenses, by branch or for the whole store</span></li>
            <li>${CHECK}<span>Add branches and cashier accounts within your plan</span></li>
          </ul>
        </div>
        <div class="lp-stage ledger-ink lp-trio">
          ${renderPhone('owner-home', 'Owner app: Home, with today’s revenue, profit and branches')}
          ${renderPhone('owner-reports', 'Owner app: Reports, with net profit and daily sales for the week')}
          ${renderPhone('owner-branches', 'Owner app: Branches, with sales and stock alerts for each')}
        </div>
      </div>
    </div>
  </section>

  <section class="lp-section lp-section-tight">
    <div class="container">
      <div class="lp-intro">
        <h2 class="lp-h2">How the two apps share data</h2>
        <p class="lp-lead">The Cashier app does not send every receipt line over a slow connection. It sends short summaries of each day instead.</p>
      </div>
      <div class="lp-facts">
        <div><p class="lp-fact-title">Daily summaries</p><p>Sales, payment types, expenses and stock levels for each branch.</p></div>
        <div><p class="lp-fact-title">Less mobile data</p><p>Small uploads that suit stores on prepaid LTE.</p></div>
        <div><p class="lp-fact-title">No double counting</p><p>Each summary is sent once, even if the upload is retried.</p></div>
        <div><p class="lp-fact-title">Staff see their branch</p><p>Cashier accounts only reach the branch they are assigned to.</p></div>
      </div>
    </div>
  </section>

  ${renderDownloadBand()}`;
}

function renderFeaturesPage() {
  return `
  <section class="lp-hero lp-hero-page">
    <div class="container">
      <div class="lp-intro">
        <p class="lp-eyebrow">FEATURES</p>
        <h1 class="lp-h1">Everything the store does in a day, <span class="mark">in two apps.</span></h1>
        <p class="lp-lead">Each feature below is shown with the screen it lives on, from the sample store Tindahan ni Juan.</p>
      </div>
    </div>
  </section>

  ${renderTour({ title: 'The daily work', lead: 'Shifts, sales, utang, stock and the owner’s view, in the order a store day goes.' })}

  ${renderGallery({
    title: 'And the rest',
    lead: 'Expenses, shift history and plans.',
    items: [
      ['owner-expenses', 'Expenses', 'Owner app: Expenses, with totals for this month, this week and today'],
      ['owner-shifts', 'Shift history', 'Owner app: Shifts, with who is on shift now and each count over the last 14 days'],
      ['cashier-expenses', 'Expenses at the counter', 'Cashier app: Expenses paid from the drawer this month'],
      ['owner-plans', 'Plans', 'Owner app: Choose a plan, with what Free and Pro include'],
    ],
  })}

  <section class="lp-section lp-section-tight">
    <div class="container lp-cta-block">
      <h2 class="lp-h2">See what each plan includes</h2>
      <div class="lp-cta-row">
        <a href="/pricing" class="btn btn-lg btn-primary">Compare plans</a>
        <a href="/downloads" class="btn btn-lg btn-secondary">Download the apps</a>
      </div>
    </div>
  </section>`;
}

module.exports = {
  renderHomePage,
  renderProductPage,
  renderFeaturesPage,
};
