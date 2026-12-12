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

  // Register Form
  const registerForm = document.getElementById('register-form');
  const registerPlan = document.getElementById('reg-plan');
  const registerSubmitLabel = () =>
    registerPlan?.value === 'free' ? 'Create Free Account' : 'Continue to Payment';
  if (registerForm) {
    const submitBtn = document.getElementById('register-submit');
    submitBtn.textContent = registerSubmitLabel();
    registerPlan?.addEventListener('change', () => {
      submitBtn.textContent = registerSubmitLabel();
    });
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
        trackEvent('register_completed', { tier });
        window.location.href =
          tier === 'free'
            ? '/welcome'
            : `/checkout?plan=${encodeURIComponent(tier)}&months=${encodeURIComponent(months)}`;
      } catch {
        errBox.textContent = 'Unable to reach registration service.';
        errBox.hidden = false;
      } finally {
        btn.disabled = false;
        btn.textContent = registerSubmitLabel();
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
      box.textContent = res.ok
        ? 'Request received. If this email has a SariSari Pro account, our team will send you a reset link by text or email, usually within one business day.'
        : data?.error || data?.errors?.[0]?.msg || 'Could not send the request.';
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
      box.textContent = res.ok
        ? 'Your password has been changed. Sign in to the SariSari Pro app with your new password.'
        : data?.error || data?.errors?.[0]?.msg || 'Could not reset the password.';
      box.hidden = false;
      if (res.ok) resetForm.querySelector('button[type=submit]').disabled = true;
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
