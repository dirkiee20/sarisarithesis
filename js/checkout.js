(function initCheckout() {
  const root = document.getElementById('checkout-root');
  if (!root || root.getAttribute('data-user-role') !== 'owner') return;

  const planSelect = document.getElementById('co-plan');
  const monthsSelect = document.getElementById('co-months');
  const monthsWrap = document.getElementById('co-months-wrap');
  const methodSelect = document.getElementById('co-method');
  const paidFields = document.getElementById('co-paid-fields');
  const howToPayEl = document.getElementById('co-how-to-pay');
  const refInput = document.getElementById('co-reference');
  const dateInput = document.getElementById('co-paid-on');
  const submitBtn = document.getElementById('co-submit-btn');
  const receiptInput = document.getElementById('co-receipt');
  const receiptPreview = document.getElementById('co-receipt-preview');
  const receiptHint = document.getElementById('co-receipt-hint');
  let receiptImage = '';

  // Shrink the screenshot in the browser (max 1600px, JPEG) so uploads stay
  // small on mobile data. Returns a data URL.
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read the file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('That file is not an image we can read.'));
        img.onload = () => {
          const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  receiptInput?.addEventListener('change', async () => {
    receiptImage = '';
    if (receiptPreview) receiptPreview.hidden = true;
    const file = receiptInput.files && receiptInput.files[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      showBanner('error', 'Choose a JPG, PNG or WebP screenshot.');
      receiptInput.value = '';
      return;
    }
    try {
      receiptImage = await shrinkImage(file);
      if (receiptPreview) {
        receiptPreview.src = receiptImage;
        receiptPreview.hidden = false;
      }
      if (receiptHint) receiptHint.textContent = `${file.name} attached.`;
    } catch (err) {
      showBanner('error', err.message);
      receiptInput.value = '';
    }
  });
  const cancelBtn = document.getElementById('co-cancel-btn');
  const retryBtn = document.getElementById('co-retry-btn');

  const banner = document.getElementById('checkout-status-banner');
  const formArea = document.getElementById('checkout-form-area');
  const recoveryArea = document.getElementById('checkout-recovery-area');
  const successArea = document.getElementById('checkout-success-area');
  const successTitle = document.getElementById('co-success-title');
  const successDesc = document.getElementById('co-success-desc');

  const sumPlan = document.getElementById('co-sum-plan');
  const sumCycle = document.getElementById('co-sum-cycle');
  const sumNet = document.getElementById('co-sum-net');
  const sumVat = document.getElementById('co-sum-vat');
  const sumTotal = document.getElementById('co-sum-total');

  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }

  let currentSession = null;
  let currentHowToPay = null;

  function showBanner(kind, html) {
    banner.className = `alert alert-${kind}`;
    banner.innerHTML = html;
    banner.hidden = false;
  }

  function formatMoney(v) {
    return `₱${Number(v || 0).toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function renderHowToPay(how, method) {
    if (!howToPayEl || !how) return;
    const lines = [];
    if (method === 'gcash' && how.gcashNumber) {
      lines.push(`<strong>GCash:</strong> ${how.gcashName || 'SariSari Pro'} &bull; <code>${how.gcashNumber}</code>`);
    } else if (method === 'bank transfer' && how.bankAccountNumber) {
      lines.push(`<strong>${how.bankName || 'Bank'}:</strong> ${how.bankAccountName || 'SariSari Pro'} &bull; <code>${how.bankAccountNumber}</code>`);
    } else {
      if (how.gcashNumber) lines.push(`<strong>GCash:</strong> ${how.gcashName} (${how.gcashNumber})`);
      if (how.bankAccountNumber) lines.push(`<strong>${how.bankName || 'Bank'}:</strong> ${how.bankAccountName} (${how.bankAccountNumber})`);
    }
    if (lines.length === 0) {
      lines.push('Platform payment account details are managed by your administrator. Follow the instructions below or contact support.');
    }
    if (how.instructions) {
      lines.push(how.instructions);
    }
    howToPayEl.innerHTML = lines.join('<br>');
  }

  function renderSession(payload) {
    const s = payload.session;
    currentSession = s;
    currentHowToPay = payload.howToPay;

    const isFree = s.tier === 'free';
    if (monthsWrap) monthsWrap.hidden = isFree;
    if (paidFields) paidFields.hidden = isFree;

    sumPlan.textContent = s.planName;
    sumCycle.textContent = isFree
      ? 'Free Tier'
      : `${s.months} month${s.months === 1 ? '' : 's'} (${s.billingCycle})`;
    sumNet.textContent = formatMoney(s.netAmount);
    sumVat.textContent = formatMoney(s.vatAmount);
    sumTotal.textContent = formatMoney(s.totalAmount);

    renderHowToPay(currentHowToPay, methodSelect?.value || s.paymentMethod);

    banner.hidden = true;
    recoveryArea.hidden = true;
    successArea.hidden = true;
    formArea.hidden = true;

    if (s.status === 'open') {
      formArea.hidden = false;
      submitBtn.textContent = isFree
        ? 'Activate Free Plan'
        : `Submit Payment (${formatMoney(s.totalAmount)})`;
      return;
    }

    if (s.status === 'pending_verification') {
      successArea.hidden = false;
      setSuccessTone('warning');
      successTitle.textContent = 'Payment received — verification pending';
      successDesc.textContent = `Reference ${s.submissionReference || '-'} for ${formatMoney(s.totalAmount)} (${s.planName}, ${s.months} month${s.months === 1 ? '' : 's'}) is awaiting confirmation, usually within one business day. You can sign in to the app now: the store runs on Free until then, and the app shows the payment status under Account.`;
      return;
    }

    if (s.status === 'completed') {
      successArea.hidden = false;
      setSuccessTone('success');
      successTitle.textContent = `${s.planName} Plan Active`;
      successDesc.textContent =
        s.tier === 'free'
          ? 'Your free month is active. Download the Android apps and sign in with your account.'
          : `Payment confirmed for ${s.planName} (${s.months} month${s.months === 1 ? '' : 's'}).`;
      window.sarisariTrack?.('checkout_completed', { tier: s.tier, months: s.months });
      return;
    }

    if (s.status === 'expired' || s.status === 'cancelled' || s.status === 'failed') {
      const reason =
        s.failureReason ||
        (s.status === 'expired'
          ? 'This checkout session expired.'
          : s.status === 'cancelled'
            ? 'This checkout session was cancelled.'
            : 'Payment verification was rejected or failed.');
      showBanner('error', `<strong>Checkout ${s.status}</strong><div>${reason}</div>`);
      recoveryArea.hidden = false;
    }
  }

  function setSuccessTone(tone) {
    const box = document.getElementById('co-success-box');
    if (box) box.className = `alert alert-${tone}`;
  }

  async function createSession(tier, months, method) {
    const idempotencyKey = `web-${tier}-${months}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const res = await fetch('/api/bff/checkout/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tier,
        months,
        paymentMethod: method,
        idempotencyKey,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      showBanner('error', data?.error || 'Could not start checkout session.');
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set('plan', tier);
    url.searchParams.set('months', String(months));
    url.searchParams.set('session', data.session.id);
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    renderSession(data);
    window.sarisariTrack?.('checkout_initiated', { tier, months });
  }

  async function loadInitial() {
    const existingId = root.getAttribute('data-initial-session');
    if (existingId) {
      const res = await fetch(`/api/bff/checkout/sessions/${encodeURIComponent(existingId)}`);
      if (res.ok) {
        renderSession(await res.json());
        return;
      }
    }
    const tier = planSelect?.value || root.getAttribute('data-initial-plan') || 'pro';
    const months = Number(monthsSelect?.value || root.getAttribute('data-initial-months') || 1);
    const method = methodSelect?.value || 'gcash';
    await createSession(tier, months, method);
  }

  planSelect?.addEventListener('change', () => {
    createSession(planSelect.value, Number(monthsSelect.value), methodSelect.value);
  });

  monthsSelect?.addEventListener('change', () => {
    createSession(planSelect.value, Number(monthsSelect.value), methodSelect.value);
  });

  methodSelect?.addEventListener('change', () => {
    renderHowToPay(currentHowToPay, methodSelect.value);
  });

  submitBtn?.addEventListener('click', async () => {
    if (!currentSession) return;
    if (currentSession.tier !== 'free') {
      const ref = (refInput.value || '').trim();
      if (ref.length < 4) {
        showBanner('error', 'Enter the reference number from your payment receipt (at least 4 characters).');
        refInput.focus();
        return;
      }
      if (!receiptImage) {
        showBanner('error', 'Attach a screenshot of your payment so we can confirm it.');
        receiptInput?.focus();
        return;
      }
    }

    submitBtn.disabled = true;
    const orig = submitBtn.textContent;
    submitBtn.textContent = 'Processing...';
    try {
      const res = await fetch(
        `/api/bff/checkout/sessions/${encodeURIComponent(currentSession.id)}/submit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paymentMethod: methodSelect.value,
            reference: refInput.value.trim(),
            paidOn: dateInput.value,
            receiptImage: currentSession.tier !== 'free' ? receiptImage : undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        showBanner('error', data?.error || 'Could not submit checkout.');
        window.sarisariTrack?.('checkout_failed', { tier: currentSession.tier });
        return;
      }
      window.sarisariTrack?.('checkout_submitted', { tier: currentSession.tier });
      renderSession(data);
    } catch {
      showBanner('error', 'Network error while submitting payment.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = orig;
    }
  });

  cancelBtn?.addEventListener('click', async () => {
    if (!currentSession) return;
    const res = await fetch(
      `/api/bff/checkout/sessions/${encodeURIComponent(currentSession.id)}/cancel`,
      { method: 'POST' }
    );
    if (res.ok) {
      renderSession(await res.json());
      window.sarisariTrack?.('checkout_abandoned', { tier: currentSession.tier });
    }
  });

  retryBtn?.addEventListener('click', async () => {
    if (!currentSession) return;
    const res = await fetch(
      `/api/bff/checkout/sessions/${encodeURIComponent(currentSession.id)}/retry`,
      { method: 'POST' }
    );
    if (res.ok) {
      renderSession(await res.json());
    }
  });

  loadInitial();
})();
