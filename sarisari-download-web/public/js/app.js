(function initApp() {
  const sessionKey = 'ss_analytics_sid';
  let sid = '';
  try {
    sid = sessionStorage.getItem(sessionKey) || '';
    if (!sid) {
      sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem(sessionKey, sid);
    }
  } catch {
    sid = 'anon';
  }

  function trackEvent(eventName, properties = {}) {
    try {
      fetch('/api/bff/public/analytics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventName,
          pagePath: window.location.pathname,
          sessionId: sid,
          properties,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Ignore analytics failures
    }
  }

  window.sarisariTrack = trackEvent;

  // Logout
  document.querySelectorAll('[data-logout-btn]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch('/api/bff/auth/logout', { method: 'POST' });
      window.location.href = '/';
    });
  });

  // Copy buttons
  document.querySelectorAll('[data-copy-text]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.getAttribute('data-copy-text');
      const label = btn.getAttribute('data-copy-label') || 'Value';
      try {
        await navigator.clipboard.writeText(text);
        window.sarisariToast?.(`${label} copied`);
      } catch {
        window.sarisariToast?.('Copy failed');
      }
    });
  });

  // Showcase switcher & interactive POS / Owner controls
  const showcaseRoot = document.getElementById('product-showcase');
  if (showcaseRoot) {
    const modeBtns = showcaseRoot.querySelectorAll('[data-showcase-mode]');
    const panels = showcaseRoot.querySelectorAll('[data-showcase-panel]');
    const syncPill = document.getElementById('showcase-sync-pill');

    modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-showcase-mode');
        modeBtns.forEach((b) => {
          const active = b === btn;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        panels.forEach((p) => {
          p.hidden = p.getAttribute('data-showcase-panel') !== mode;
        });
        if (syncPill) {
          syncPill.textContent = mode === 'owner' ? 'Live Cloud Sync' : 'Offline-ready POS';
        }
        trackEvent('product_explore', { mode });
      });
    });

    function recalcDemoCart() {
      let total = 0;
      let count = 0;
      showcaseRoot.querySelectorAll('[data-demo-item]').forEach((row) => {
        const price = Number(row.getAttribute('data-price') || 0);
        const qtyEl = row.querySelector('[data-qty-val]');
        const qty = Number(qtyEl?.textContent || 0);
        total += price * qty;
        count += qty;
      });
      const totalEl = document.getElementById('demo-cart-total');
      const countEl = document.getElementById('demo-cart-count');
      if (totalEl) totalEl.textContent = `₱${total.toFixed(2)}`;
      if (countEl) countEl.textContent = String(count);
    }

    showcaseRoot.querySelectorAll('[data-qty-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('[data-demo-item]');
        const qtyEl = row?.querySelector('[data-qty-val]');
        if (!qtyEl) return;
        const delta = Number(btn.getAttribute('data-qty-delta') || 0);
        const next = Math.max(0, Math.min(20, Number(qtyEl.textContent || 0) + delta));
        qtyEl.textContent = String(next);
        recalcDemoCart();
      });
    });

    const payMethods = ['Cash', 'GCash', 'Utang (Credit)'];
    let payIdx = 0;
    document.getElementById('demo-cycle-pay')?.addEventListener('click', () => {
      payIdx = (payIdx + 1) % payMethods.length;
      const el = document.getElementById('demo-pay-method');
      if (el) el.textContent = payMethods[payIdx];
    });

    document.getElementById('demo-complete-sale')?.addEventListener('click', () => {
      window.sarisariToast?.(`Sample ${payMethods[payIdx]} sale recorded locally`);
    });

    const branchData = {
      all: { rev: '₱8,420', profit: '₱1,940', tx: '64', alerts: '5 items', label: 'All Branches • Real-time Summary Feed' },
      main: { rev: '₱5,180', profit: '₱1,210', tx: '41', alerts: '2 items', label: 'Main Branch • Synced just now' },
      north: { rev: '₱3,240', profit: '₱730', tx: '23', alerts: '3 items', label: 'Public Market Stall • Synced 4m ago' },
    };
    document.getElementById('demo-branch-select')?.addEventListener('change', (e) => {
      const info = branchData[e.target.value] || branchData.all;
      const rev = document.getElementById('demo-owner-rev');
      const profit = document.getElementById('demo-owner-profit');
      const tx = document.getElementById('demo-owner-tx');
      const alerts = document.getElementById('demo-owner-alerts');
      const label = document.getElementById('demo-branch-label');
      if (rev) rev.textContent = info.rev;
      if (profit) profit.textContent = info.profit;
      if (tx) tx.textContent = info.tx;
      if (alerts) alerts.textContent = info.alerts;
      if (label) label.textContent = info.label;
    });
  }

  // Workflow tabs on homepage
  const wfData = {
    counter: {
      badge: 'Cashier App • Counter',
      title: 'Never lose a sale when Wi-Fi drops',
      desc: 'Every product, price, utang balance, and transaction is stored locally on the counter phone using SQLite. When connectivity returns, daily summaries sync cleanly to the cloud.',
      bullets: [
        'Camera barcode scanning and quick category filters',
        'Customer utang (credit) ledger with payment tracking',
        'Shift open/close cash reconciliation and operating expenses',
      ],
    },
    sync: {
      badge: 'Cloud Architecture • Privacy-First',
      title: 'Compact daily summaries instead of heavy raw logs',
      desc: 'Cashier devices send idempotent branch-scoped summaries of sales, payment splits (Cash, GCash, Credit), expenses, and current stock counts.',
      bullets: [
        'Works reliably over low-bandwidth mobile data',
        'Prevents duplicate totals with client batch IDs',
        'Keeps individual retail receipts local on the store device',
      ],
    },
    owner: {
      badge: 'Owner App • Multi-Branch',
      title: 'Stay connected to every store from one screen',
      desc: 'Switch between branches or inspect combined totals. Add or update products, adjust branch stock, and invite cashier or manager accounts within your plan limits.',
      bullets: [
        'Live revenue, gross profit, and transaction trend charts',
        'Branch switcher for per-store inventory and staff oversight',
        'AI Owner Assistant and exportable business reports',
      ],
    },
    entitlements: {
      badge: 'Website + Apps • Connected',
      title: 'Purchase once on the web, unlock everywhere',
      desc: 'Select your subscription, submit payment verification, and manage invoices in the Customer Portal. Both Android apps read your active plan automatically on sign-in.',
      bullets: [
        'Single account across website, Cashier app, and Owner app',
        'Server-verified signed APK downloads with SHA-256 checksums',
        'Automatic entitlement refresh with offline caching for cashiers',
      ],
    },
  };

  const wfTabs = document.querySelectorAll('[data-wf-tab]');
  if (wfTabs.length > 0) {
    wfTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const key = tab.getAttribute('data-wf-tab');
        const item = wfData[key];
        if (!item) return;
        wfTabs.forEach((t) => {
          const active = t === tab;
          t.classList.toggle('is-active', active);
          t.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const badge = document.getElementById('wf-badge');
        const title = document.getElementById('wf-title');
        const desc = document.getElementById('wf-desc');
        const bullets = document.getElementById('wf-bullets');
        if (badge) badge.textContent = item.badge;
        if (title) title.textContent = item.title;
        if (desc) desc.textContent = item.desc;
        if (bullets) {
          bullets.innerHTML = item.bullets
            .map(
              (b) =>
                `<li><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg><span>${b}</span></li>`
            )
            .join('');
        }
      });
    });
  }

  // Pricing duration switcher
  const durationBtns = document.querySelectorAll('[data-months]');
  if (durationBtns.length > 0) {
    trackEvent('pricing_view');
    durationBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const months = Number(btn.getAttribute('data-months') || 1);
        durationBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
        document.querySelectorAll('[data-plan-card]').forEach((card) => {
          const tier = card.getAttribute('data-plan-card');
          const monthly = Number(card.getAttribute('data-monthly-price') || 0);
          const priceEl = card.querySelector('[data-plan-total]');
          const periodEl = card.querySelector('[data-plan-period]');
          const ctaEl = card.querySelector('[data-plan-cta]');

          if (priceEl && periodEl) {
            if (monthly === 0) {
              priceEl.textContent = 'Free';
              periodEl.textContent = 'forever';
            } else {
              priceEl.textContent = `₱${(monthly * months).toLocaleString('en-PH')}`;
              periodEl.textContent = `/ ${months} month${months === 1 ? '' : 's'}`;
            }
          }
          if (ctaEl) {
            const url = new URL(ctaEl.getAttribute('href'), window.location.origin);
            url.searchParams.set('months', String(months));
            ctaEl.setAttribute('href', `${url.pathname}${url.search}`);
          }
          if (tier === 'pro') {
            trackEvent('plan_selected', { months });
          }
        });
      });
    });
  }

  // OS detection on /downloads
  const osEl = document.getElementById('detected-os-label');
  if (osEl) {
    const ua = navigator.userAgent || '';
    let os = 'Desktop / Other';
    if (/Android/i.test(ua)) os = 'Android detected — ready for direct APK install';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS detected — Android device required for APK install';
    else if (/Windows/i.test(ua)) os = 'Windows detected — transfer or open link on your Android phone';
    else if (/Mac/i.test(ua)) os = 'macOS detected — transfer or open link on your Android phone';
    else if (/Linux/i.test(ua)) os = 'Linux detected — transfer or open link on your Android phone';
    osEl.textContent = os;
  }

  // Authorized download buttons
  document.querySelectorAll('[data-authorized-download]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const appId = btn.getAttribute('data-authorized-download');
      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Authorizing download...';
      try {
        const res = await fetch(`/api/bff/releases/${encodeURIComponent(appId)}/authorize`, {
          method: 'POST',
        });
        const data = await res.json();
        if (!res.ok) {
          window.sarisariToast?.(data?.error || 'Download authorization failed');
          return;
        }
        trackEvent('download_authorized', { appId });
        window.sarisariToast?.('Authorized! Starting APK download...');
        window.location.href = data.downloadUrl;
      } catch {
        window.sarisariToast?.('Unable to authorize download right now');
      } finally {
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  });

  // Activate Free Plan CTA on /downloads
  document.getElementById('activate-free-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await fetch('/api/bff/subscription/activate-free', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        window.sarisariToast?.(data?.error || 'Could not activate Free plan');
        btn.disabled = false;
        return;
      }
      window.location.reload();
    } catch {
      window.sarisariToast?.('Network error');
      btn.disabled = false;
    }
  });

  // Login Form
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('auth-error');
      const btn = document.getElementById('login-submit');
      errBox.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Signing in...';

      const formData = new FormData(loginForm);
      try {
        const res = await fetch('/api/bff/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: formData.get('email'),
            password: formData.get('password'),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          errBox.textContent = data?.error || 'Invalid email or password';
          errBox.hidden = false;
          return;
        }
        const nextUrl = loginForm.getAttribute('data-next') || '/portal';
        window.location.href = nextUrl.startsWith('/') ? nextUrl : '/portal';
      } catch {
        errBox.textContent = 'Unable to connect to authentication server.';
        errBox.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In';
      }
    });
  }

  // Register Form
  const registerForm = document.getElementById('register-form');
  if (registerForm) {
    trackEvent('register_started');
    registerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('auth-error');
      const btn = document.getElementById('register-submit');
      errBox.hidden = true;

      const formData = new FormData(registerForm);
      if (formData.get('password') !== formData.get('confirmPassword')) {
        errBox.textContent = 'Passwords do not match.';
        errBox.hidden = false;
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Creating account...';
      const tier = String(formData.get('subscriptionTier') || 'pro');
      const months = registerForm.getAttribute('data-months') || '1';

      try {
        const res = await fetch('/api/bff/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            businessName: formData.get('businessName'),
            ownerName: formData.get('ownerName'),
            email: formData.get('email'),
            phone: formData.get('phone') || undefined,
            password: formData.get('password'),
            subscriptionTier: tier,
            websiteFlow: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          errBox.textContent =
            data?.error ||
            data?.errors?.[0]?.msg ||
            'Could not create account.';
          errBox.hidden = false;
          return;
        }
        window.location.href = `/checkout?plan=${encodeURIComponent(tier)}&months=${encodeURIComponent(months)}`;
      } catch {
        errBox.textContent = 'Unable to reach registration service.';
        errBox.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Continue to Checkout';
      }
    });
  }

  // Forgot & Reset password forms
  const forgotForm = document.getElementById('forgot-form');
  if (forgotForm) {
    forgotForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('auth-feedback');
      const email = new FormData(forgotForm).get('email');
      const res = await fetch('/api/bff/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      box.className = `alert ${res.ok ? 'alert-success' : 'alert-error'}`;
      box.textContent = data?.message || data?.error || 'Request submitted.';
      box.hidden = false;
    });
  }

  const resetForm = document.getElementById('reset-form');
  if (resetForm) {
    resetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('auth-feedback');
      const fd = new FormData(resetForm);
      const res = await fetch('/api/bff/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: fd.get('token'),
          newPassword: fd.get('newPassword'),
        }),
      });
      const data = await res.json();
      box.className = `alert ${res.ok ? 'alert-success' : 'alert-error'}`;
      box.textContent = data?.message || data?.error || 'Done.';
      box.hidden = false;
    });
  }

  // Support Form
  const supportForm = document.getElementById('support-form');
  if (supportForm) {
    supportForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('support-feedback');
      const fd = new FormData(supportForm);
      const res = await fetch('/api/bff/public/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fd.get('name'),
          email: fd.get('email'),
          topic: fd.get('topic'),
          subject: fd.get('subject'),
          message: fd.get('message'),
        }),
      });
      const data = await res.json();
      box.className = `alert ${res.ok ? 'alert-success' : 'alert-error'}`;
      box.textContent =
        data?.message || data?.error || data?.errors?.[0]?.msg || 'Submitted.';
      box.hidden = false;
      if (res.ok) supportForm.reset();
    });
  }
})();
