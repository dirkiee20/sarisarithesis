const { escapeHtml } = require('../layout');

function renderRegisterPage({ query, plansData }) {
  const selectedPlan = ['free', 'pro', 'enterprise'].includes(query.get('plan'))
    ? query.get('plan')
    : 'pro';
  const months = query.get('months') || '1';
  const plans = plansData?.plans || [];

  return `
  <section class="auth-shell">
    <div class="auth-card" style="max-width:520px;" data-reveal>
      <span class="pill pill-brand">Step 1 of 2 &bull; Create Store Account</span>
      <h1 style="font-size:1.65rem;margin-top:12px;">Create your SariSari Pro account</h1>
      <p class="form-hint" style="margin-top:6px;">
        You will sign in to the SariSari Pro Owner app with this email and password.
        Your first month is free and starts right away; a paid plan unlocks once your payment is confirmed.
      </p>

      <form id="register-form" class="form-stack" style="margin-top:22px;" data-months="${escapeHtml(months)}">
        <div id="auth-error" class="alert alert-error" hidden></div>
        <div class="form-field">
          <label class="form-label" for="reg-plan">Selected Subscription Plan</label>
          <select id="reg-plan" name="subscriptionTier" class="form-select">
            ${plans
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.tier)}" ${p.tier === selectedPlan ? 'selected' : ''}>${escapeHtml(p.name)} — ${p.monthlyPrice === 0 ? 'Free' : `₱${p.monthlyPrice}/month (VAT included)`}</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="grid-2">
          <div class="form-field">
            <label class="form-label" for="reg-business">Store / Business Name</label>
            <input id="reg-business" name="businessName" class="form-input" required placeholder="Aling Maria Store">
          </div>
          <div class="form-field">
            <label class="form-label" for="reg-owner">Owner Full Name</label>
            <input id="reg-owner" name="ownerName" class="form-input" required placeholder="Maria Santos">
          </div>
        </div>
        <div class="grid-2">
          <div class="form-field">
            <label class="form-label" for="reg-email">Email</label>
            <input id="reg-email" name="email" type="email" class="form-input" required autocomplete="email">
          </div>
          <div class="form-field">
            <label class="form-label" for="reg-phone">Mobile Number (optional)</label>
            <input id="reg-phone" name="phone" class="form-input" placeholder="09XX XXX XXXX">
          </div>
        </div>
        <div class="grid-2">
          <div class="form-field">
            <label class="form-label" for="reg-password">Password</label>
            <input id="reg-password" name="password" type="password" class="form-input" required minlength="6" autocomplete="new-password">
          </div>
          <div class="form-field">
            <label class="form-label" for="reg-confirm">Confirm Password</label>
            <input id="reg-confirm" name="confirmPassword" type="password" class="form-input" required minlength="6" autocomplete="new-password">
          </div>
        </div>
        <p class="form-hint">
          By creating an account, you agree to our
          <a href="/legal/terms" style="color:var(--brand-600);">Terms of Service</a> and
          <a href="/legal/subscription-policy" style="color:var(--brand-600);">Subscription Policy</a>.
        </p>
        <button type="submit" class="btn btn-primary btn-lg btn-block" id="register-submit">Continue to Checkout</button>
      </form>

      <p class="form-hint" style="margin-top:20px;text-align:center;">
        Already have a store account? Renew or upgrade in the Owner app:
        <strong>Account &rarr; Plan &amp; Upgrade</strong>.
      </p>
    </div>
  </section>`;
}

function renderForgotPasswordPage() {
  return `
  <section class="auth-shell">
    <div class="auth-card" data-reveal>
      <h1 style="font-size:1.55rem;">Reset your password</h1>
      <p class="form-hint" style="margin-top:6px;">Enter the email you use to sign in to the SariSari Pro apps. Our team will send you a reset link.</p>
      <form id="forgot-form" class="form-stack" style="margin-top:20px;">
        <div id="auth-feedback" class="alert" hidden></div>
        <div class="form-field">
          <label class="form-label" for="forgot-email">Email Address</label>
          <input id="forgot-email" name="email" type="email" class="form-input" required autocomplete="email">
        </div>
        <button type="submit" class="btn btn-primary btn-lg btn-block">Request Reset Link</button>
      </form>
    </div>
  </section>`;
}

function renderResetPasswordPage({ query }) {
  const token = query.get('token') || '';
  return `
  <section class="auth-shell">
    <div class="auth-card" data-reveal>
      <h1 style="font-size:1.55rem;">Choose a new password</h1>
      <p class="form-hint" style="margin-top:6px;">Enter a new password of at least 6 characters.</p>
      <form id="reset-form" class="form-stack" style="margin-top:20px;">
        <div id="auth-feedback" class="alert" hidden></div>
        <div class="form-field">
          <label class="form-label" for="reset-token">Reset Token</label>
          <input id="reset-token" name="token" class="form-input" required value="${escapeHtml(token)}">
        </div>
        <div class="form-field">
          <label class="form-label" for="reset-password">New Password</label>
          <input id="reset-password" name="newPassword" type="password" class="form-input" required minlength="6" autocomplete="new-password">
        </div>
        <button type="submit" class="btn btn-primary btn-lg btn-block">Update Password</button>
      </form>
    </div>
  </section>`;
}

function renderCheckoutPage({ query, user, plansData }) {
  const planTier = ['free', 'pro', 'enterprise'].includes(query.get('plan'))
    ? query.get('plan')
    : 'pro';
  const months = Math.min(12, Math.max(1, Number(query.get('months') || 1) || 1));
  const sessionId = query.get('session') || '';
  const plans = plansData?.plans || [];

  if (!user) {
    return `
    <section class="section section-surface">
      <div class="container container-narrow">
        <div class="card" style="text-align:center;padding:40px;" data-reveal>
          <span class="pill pill-brand">${escapeHtml(planTier.toUpperCase())} plan</span>
          <h1 style="font-size:1.75rem;margin-top:12px;">Create your store account to continue</h1>
          <p class="lead" style="margin-top:10px;">
            New to SariSari Pro? Create your account, then pay for your plan on the next step.
          </p>
          <div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;margin-top:24px;">
            <a href="/register?plan=${encodeURIComponent(planTier)}&months=${encodeURIComponent(String(months))}" class="btn btn-primary btn-lg">Create Store Account</a>
          </div>
          <p class="form-hint" style="margin-top:22px;">
            Already have a store account? Renew or upgrade in the Owner app:
            <strong>Account &rarr; Plan &amp; Upgrade</strong>.
          </p>
        </div>
      </div>
    </section>`;
  }

  return `
  <section class="section section-compact">
    <div class="container" id="checkout-root"
         data-initial-plan="${escapeHtml(planTier)}"
         data-initial-months="${escapeHtml(String(months))}"
         data-initial-session="${escapeHtml(sessionId)}"
         data-user-role="${escapeHtml(user.role || 'owner')}">
      <div style="margin-bottom:24px;">
        <span class="pill pill-brand">Secure Website Checkout</span>
        <h1 style="font-size:1.85rem;margin-top:10px;">Complete your subscription</h1>
        <p class="form-hint">Store account <strong>${escapeHtml(user.business_name || 'Store')}</strong> &bull; ${escapeHtml(user.email)}</p>
      </div>

      ${
        user.role !== 'owner'
          ? `<div class="alert alert-error">Only the store owner account can purchase or change subscriptions.</div>`
          : `<div class="split-grid" style="align-items:start;">
               <div class="card form-stack" id="checkout-left">
                 <div id="checkout-status-banner" class="alert" hidden></div>

                 <div id="checkout-form-area" class="form-stack">
                   <div class="grid-2">
                     <div class="form-field">
                       <label class="form-label" for="co-plan">Subscription Plan</label>
                       <select id="co-plan" class="form-select">
                         ${plans
                           .map(
                             (p) =>
                               `<option value="${escapeHtml(p.tier)}" ${p.tier === planTier ? 'selected' : ''}>${escapeHtml(p.name)} (${p.monthlyPrice === 0 ? 'Free' : `₱${p.monthlyPrice}/mo`})</option>`
                           )
                           .join('')}
                       </select>
                     </div>
                     <div class="form-field" id="co-months-wrap">
                       <label class="form-label" for="co-months">Duration</label>
                       <select id="co-months" class="form-select">
                         <option value="1" ${months === 1 ? 'selected' : ''}>1 Month</option>
                         <option value="3" ${months === 3 ? 'selected' : ''}>3 Months</option>
                         <option value="6" ${months === 6 ? 'selected' : ''}>6 Months</option>
                         <option value="12" ${months === 12 ? 'selected' : ''}>12 Months</option>
                       </select>
                     </div>
                   </div>

                   <div id="co-paid-fields" class="form-stack">
                     <div class="form-field">
                       <label class="form-label" for="co-method">Payment Method</label>
                       <select id="co-method" class="form-select">
                         <option value="gcash">GCash</option>
                         <option value="maya">Maya</option>
                         <option value="bank transfer">Bank Transfer</option>
                       </select>
                     </div>

                     <div class="card" style="background:var(--surface-1);padding:16px;" id="co-instructions-box">
                       <strong style="font-size:0.88rem;">Payment Instructions</strong>
                       <p class="form-hint" id="co-how-to-pay" style="margin-top:6px;">Loading platform payment details...</p>
                     </div>

                     <div class="grid-2">
                       <div class="form-field">
                         <label class="form-label" for="co-reference">Receipt Reference Number</label>
                         <input id="co-reference" class="form-input" placeholder="e.g. 901234567890" minlength="4" maxlength="60">
                       </div>
                       <div class="form-field">
                         <label class="form-label" for="co-paid-on">Payment Date</label>
                         <input id="co-paid-on" type="date" class="form-input">
                       </div>
                     </div>

                     <div class="form-field">
                       <label class="form-label" for="co-receipt">Screenshot of your payment</label>
                       <input id="co-receipt" type="file" class="form-input" accept="image/jpeg,image/png,image/webp">
                       <p class="form-hint" id="co-receipt-hint">Upload the GCash, Maya or bank confirmation screen that shows the amount and reference number.</p>
                       <img id="co-receipt-preview" alt="Payment screenshot preview" hidden
                            style="margin-top:8px;max-width:220px;max-height:260px;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);">
                     </div>
                   </div>

                   <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px;">
                     <button type="button" class="btn btn-primary btn-lg" id="co-submit-btn" style="flex:1;">Confirm &amp; Submit</button>
                     <button type="button" class="btn btn-secondary btn-lg" id="co-cancel-btn">Cancel</button>
                   </div>
                 </div>

                 <div id="checkout-recovery-area" hidden class="form-stack">
                   <div style="display:flex;gap:10px;flex-wrap:wrap;">
                     <button type="button" class="btn btn-primary" id="co-retry-btn">Try Checkout Again</button>
                     <a href="/downloads" class="btn btn-secondary">Download the Apps</a>
                   </div>
                   <p class="form-hint">Your store account is ready with one free month. You can also pay later in the Owner app: Account &rarr; Plan &amp; Upgrade.</p>
                 </div>

                 <div id="checkout-success-area" hidden class="form-stack">
                   <div class="alert alert-success" id="co-success-box">
                     <strong id="co-success-title">Subscription Activated</strong>
                     <div id="co-success-desc" style="margin-top:4px;"></div>
                   </div>
                   <ol class="form-hint" style="margin:0;padding-left:20px;line-height:1.8;">
                     <li>Download the SariSari Pro Owner app (and the Cashier app for your counter).</li>
                     <li>Sign in with <strong>${escapeHtml(user.email)}</strong> and the password you just created.</li>
                     <li>Your plan and payment status show in the app under Account &rarr; Plan &amp; Upgrade.</li>
                   </ol>
                   <div style="display:flex;gap:10px;flex-wrap:wrap;">
                     <a href="/downloads" class="btn btn-primary btn-lg">Download the Apps</a>
                   </div>
                 </div>
               </div>

               <aside class="card form-stack">
                 <h2 style="font-size:1.1rem;">Order Summary</h2>
                 <div class="mock-row">
                   <span>Plan</span>
                   <strong id="co-sum-plan">-</strong>
                 </div>
                 <div class="mock-row">
                   <span>Billing Cycle</span>
                   <strong id="co-sum-cycle">-</strong>
                 </div>
                 <div class="mock-row">
                   <span>Net Amount</span>
                   <span class="tabular" id="co-sum-net">₱0.00</span>
                 </div>
                 <div class="mock-row">
                   <span>Included VAT (12%)</span>
                   <span class="tabular" id="co-sum-vat">₱0.00</span>
                 </div>
                 <div class="mock-row" style="background:var(--brand-50);border-color:var(--brand-100);">
                   <strong>Total Payable</strong>
                   <strong class="tabular" style="font-size:1.1rem;" id="co-sum-total">₱0.00</strong>
                 </div>
                 <p class="form-hint">
                   Your plan starts as soon as our team confirms the payment, usually within one business day. Until then the store runs on Free.
                 </p>
               </aside>
             </div>`
      }
    </div>
  </section>`;
}

function renderWelcomePage() {
  return `
  <section class="auth-shell">
    <div class="auth-card" style="max-width:520px;" data-reveal>
      <span class="pill pill-success">Account created</span>
      <h1 style="font-size:1.65rem;margin-top:12px;">Your store is ready: your first month is free</h1>
      <ol class="form-hint" style="margin:18px 0 0;padding-left:20px;line-height:1.9;">
        <li>Download the SariSari Pro Owner app, and the Cashier app for your counter phone.</li>
        <li>Sign in with the email and password you just created.</li>
        <li>Before the month ends, choose Pro or Enterprise in the Owner app: Account &rarr; Plan &amp; Upgrade. Otherwise the store pauses until it pays.</li>
      </ol>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:22px;">
        <a href="/downloads" class="btn btn-primary btn-lg">Download the Apps</a>
        <a href="/help" class="btn btn-secondary btn-lg">Setup Guide</a>
      </div>
    </div>
  </section>`;
}

module.exports = {
  renderRegisterPage,
  renderForgotPasswordPage,
  renderResetPasswordPage,
  renderCheckoutPage,
  renderWelcomePage,
};
