const { escapeHtml } = require('../layout');

function renderLoginPage({ query }) {
  const plan = query.get('plan') || '';
  const months = query.get('months') || '1';
  const nextUrl = query.get('next') || (plan ? `/checkout?plan=${encodeURIComponent(plan)}&months=${encodeURIComponent(months)}` : '/portal');
  const emailHint = query.get('email') || '';

  return `
  <section class="auth-shell">
    <div class="auth-card" data-reveal>
      <span class="pill pill-brand">Shared Store Account</span>
      <h1 style="font-size:1.65rem;margin-top:12px;">Sign in to SariSari Pro</h1>
      <p class="form-hint" style="margin-top:6px;">Use the same email and password you use in the Cashier and Owner mobile apps.</p>

      <form id="login-form" class="form-stack" style="margin-top:22px;" data-next="${escapeHtml(nextUrl)}">
        <div id="auth-error" class="alert alert-error" hidden></div>
        <div class="form-field">
          <label class="form-label" for="login-email">Email</label>
          <input id="login-email" name="email" type="email" class="form-input" required autocomplete="email" value="${escapeHtml(emailHint)}">
        </div>
        <div class="form-field">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <label class="form-label" for="login-password">Password</label>
            <a href="/forgot-password" class="form-hint" style="color:var(--brand-600);font-weight:600;">Forgot password?</a>
          </div>
          <input id="login-password" name="password" type="password" class="form-input" required autocomplete="current-password">
        </div>
        <button type="submit" class="btn btn-primary btn-lg btn-block" id="login-submit">Sign In</button>
      </form>

      <p class="form-hint" style="margin-top:20px;text-align:center;">
        New to SariSari Pro?
        <a href="/register${plan ? `?plan=${encodeURIComponent(plan)}&months=${encodeURIComponent(months)}` : ''}" style="color:var(--brand-600);font-weight:600;">Create an account</a>
      </p>
    </div>
  </section>`;
}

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
        Your account works across this website, the Cashier app, and the Owner app.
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
        Already have an account?
        <a href="/login?plan=${encodeURIComponent(selectedPlan)}&months=${encodeURIComponent(months)}" style="color:var(--brand-600);font-weight:600;">Sign in</a>
      </p>
    </div>
  </section>`;
}

function renderForgotPasswordPage() {
  return `
  <section class="auth-shell">
    <div class="auth-card" data-reveal>
      <h1 style="font-size:1.55rem;">Reset your password</h1>
      <p class="form-hint" style="margin-top:6px;">Enter the email address linked to your SariSari Pro account.</p>
      <form id="forgot-form" class="form-stack" style="margin-top:20px;">
        <div id="auth-feedback" class="alert" hidden></div>
        <div class="form-field">
          <label class="form-label" for="forgot-email">Email Address</label>
          <input id="forgot-email" name="email" type="email" class="form-input" required autocomplete="email">
        </div>
        <button type="submit" class="btn btn-primary btn-lg btn-block">Request Reset Link</button>
      </form>
      <p class="form-hint" style="margin-top:18px;text-align:center;">
        Remembered it? <a href="/login" style="color:var(--brand-600);font-weight:600;">Back to sign in</a>
      </p>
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
    const returnUrl = `/checkout?plan=${encodeURIComponent(planTier)}&months=${encodeURIComponent(String(months))}`;
    return `
    <section class="section section-surface">
      <div class="container container-narrow">
        <div class="card" style="text-align:center;padding:40px;" data-reveal>
          <span class="pill pill-brand">Authentication Required</span>
          <h1 style="font-size:1.75rem;margin-top:12px;">Sign in or create your store account to continue checkout</h1>
          <p class="lead" style="margin-top:10px;">
            Your selected <strong>${escapeHtml(planTier.toUpperCase())}</strong> plan (${months} month${months === 1 ? '' : 's'}) will be preserved automatically.
          </p>
          <div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;margin-top:24px;">
            <a href="/register?plan=${encodeURIComponent(planTier)}&months=${encodeURIComponent(String(months))}" class="btn btn-primary btn-lg">Create Store Account</a>
            <a href="/login?plan=${encodeURIComponent(planTier)}&months=${encodeURIComponent(String(months))}&next=${encodeURIComponent(returnUrl)}" class="btn btn-secondary btn-lg">Sign In</a>
          </div>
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
        <p class="form-hint">Signed in as <strong>${escapeHtml(user.email)}</strong> (${escapeHtml(user.business_name || 'Store')})</p>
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
                   </div>

                   <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px;">
                     <button type="button" class="btn btn-primary btn-lg" id="co-submit-btn" style="flex:1;">Confirm &amp; Submit</button>
                     <button type="button" class="btn btn-secondary btn-lg" id="co-cancel-btn">Cancel</button>
                   </div>
                 </div>

                 <div id="checkout-recovery-area" hidden style="display:flex;gap:10px;flex-wrap:wrap;">
                   <button type="button" class="btn btn-primary" id="co-retry-btn">Try Checkout Again</button>
                   <a href="/portal/billing" class="btn btn-secondary">Go to Billing Portal</a>
                 </div>

                 <div id="checkout-success-area" hidden class="form-stack">
                   <div class="alert alert-success" id="co-success-box">
                     <strong id="co-success-title">Subscription Activated</strong>
                     <div id="co-success-desc" style="margin-top:4px;"></div>
                   </div>
                   <div style="display:flex;gap:10px;flex-wrap:wrap;">
                     <a href="/portal/downloads" class="btn btn-primary btn-lg" id="co-download-btn">Download Software</a>
                     <a href="/portal" class="btn btn-secondary btn-lg">Go to Customer Portal</a>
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
                   Server-calculated totals are authoritative. Paid subscriptions activate after server-side payment verification.
                 </p>
               </aside>
             </div>`
      }
    </div>
  </section>`;
}

module.exports = {
  renderLoginPage,
  renderRegisterPage,
  renderForgotPasswordPage,
  renderResetPasswordPage,
  renderCheckoutPage,
};
