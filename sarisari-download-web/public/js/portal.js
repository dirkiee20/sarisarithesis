(function initPortal() {
  const root = document.getElementById('portal-root');
  if (!root) return;

  const section = root.getAttribute('data-portal-section') || 'overview';
  const userRole = root.getAttribute('data-user-role') || 'owner';
  const userEmail = root.getAttribute('data-user-email') || '';
  const userName = root.getAttribute('data-user-name') || '';
  const businessName = root.getAttribute('data-business-name') || '';

  const contentEl = document.getElementById('portal-content');
  const bannerEl = document.getElementById('portal-state-banner');
  const invoiceModal = document.getElementById('invoice-modal');
  const invoiceBody = document.getElementById('invoice-modal-body');

  document.getElementById('invoice-close-btn')?.addEventListener('click', () => {
    invoiceModal.hidden = true;
  });
  document.getElementById('invoice-print-btn')?.addEventListener('click', () => {
    window.print();
  });

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function peso(v) {
    return `₱${Number(v || 0).toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  function renderAccountBanner(sub) {
    if (!bannerEl || !sub) return;
    bannerEl.hidden = true;

    if (sub.status === 'inactive') {
      bannerEl.className = 'alert alert-warning';
      bannerEl.innerHTML =
        sub.latestSubmission?.status === 'pending'
          ? `<strong>Payment verification pending</strong> &mdash; Reference <code>${esc(sub.latestSubmission.reference)}</code> (${peso(sub.latestSubmission.amount)}) is waiting for confirmation. <a href="/portal/billing" style="text-decoration:underline;font-weight:600;">View billing</a>`
          : `<strong>No active subscription yet</strong> &mdash; Complete checkout for Pro/Enterprise or activate the Free plan to unlock downloads. <a href="/checkout?plan=pro" style="text-decoration:underline;font-weight:600;">Complete setup</a>`;
      bannerEl.hidden = false;
    } else if (sub.status === 'suspended') {
      bannerEl.className = 'alert alert-error';
      bannerEl.innerHTML = `<strong>Store suspended (${esc(sub.suspensionReason || 'manual')})</strong> &mdash; ${esc(sub.billing?.label || 'Pay overdue balance to restore cloud access.')} <a href="/checkout?plan=${esc(sub.plan?.tier === 'free' ? 'pro' : sub.plan?.tier)}" style="text-decoration:underline;font-weight:600;">Pay &amp; reactivate</a>`;
      bannerEl.hidden = false;
    } else if (sub.status === 'cancelled') {
      bannerEl.className = 'alert alert-error';
      bannerEl.innerHTML = `<strong>Account closed</strong> &mdash; Contact support for assistance.`;
      bannerEl.hidden = false;
    } else if (sub.billing?.state === 'grace' || sub.billing?.state === 'overdue') {
      bannerEl.className = 'alert alert-warning';
      bannerEl.innerHTML = `<strong>${esc(sub.billing.label)}</strong> &mdash; <a href="/checkout?plan=${esc(sub.plan?.tier)}" style="text-decoration:underline;font-weight:600;">Renew now</a>`;
      bannerEl.hidden = false;
    }
  }

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
      throw new Error('Unauthorized');
    }
    if (!res.ok) {
      throw new Error(data?.error || 'Request failed');
    }
    return data;
  }

  async function renderOverview() {
    const [sub, activity, releases] = await Promise.all([
      apiJson('/api/bff/subscription'),
      apiJson('/api/bff/subscription/activity').catch(() => ({ events: [], downloads: [] })),
      apiJson('/api/releases/catalog').catch(() => ({ apps: {} })),
    ]);
    renderAccountBanner(sub);

    const cashierVer = releases?.apps?.cashier?.version || '1.0.0';
    const ownerVer = releases?.apps?.owner?.version || '1.0.0';

    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Welcome back, ${esc(userName || 'Owner')}</h1>
          <p class="form-hint">${esc(businessName)} &bull; ${esc(userEmail)}</p>
        </div>
        <a href="/portal/downloads" class="btn btn-primary">Download Apps</a>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="form-hint">Current Subscription</div>
          <h2 style="font-size:1.4rem;margin-top:6px;">${esc(sub.plan?.name || 'Free')} Plan</h2>
          <p class="form-hint" style="margin-top:4px;">Status: <strong style="color:var(--ink-950);">${esc(sub.status)}</strong></p>
        </div>
        <div class="card">
          <div class="form-hint">Next Renewal / Due Date</div>
          <h2 style="font-size:1.4rem;margin-top:6px;">${esc(sub.billing?.nextDueDate ? fmtDate(sub.billing.nextDueDate) : 'No renewal due')}</h2>
          <p class="form-hint" style="margin-top:4px;">${esc(sub.billing?.label || 'Active')}</p>
        </div>
        <div class="card">
          <div class="form-hint">Latest Software Version</div>
          <h2 style="font-size:1.4rem;margin-top:6px;">v${esc(cashierVer)} / v${esc(ownerVer)}</h2>
          <p class="form-hint" style="margin-top:4px;">Cashier &amp; Owner Android APKs</p>
        </div>
      </div>

      <div class="card" style="margin-top:24px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <h2 style="font-size:1.1rem;">Recent Account Activity</h2>
          <a href="/portal/subscription" class="form-hint" style="color:var(--brand-600);font-weight:600;">Manage Plan &rarr;</a>
        </div>
        ${
          activity.events?.length
            ? `<div class="mock-list">${activity.events
                .slice(0, 5)
                .map(
                  (ev) => `
                  <div class="mock-row">
                    <div>
                      <strong>${esc(ev.event_type.replace(/_/g, ' '))}</strong>
                      <div class="form-hint">${esc(ev.reason || '')}</div>
                    </div>
                    <span class="form-hint">${fmtDate(ev.created_at)}</span>
                  </div>`
                )
                .join('')}</div>`
            : `<p class="form-hint">No status changes recorded yet.</p>`
        }
      </div>`;
  }

  async function renderSubscription() {
    const [sub, activity] = await Promise.all([
      apiJson('/api/bff/subscription'),
      apiJson('/api/bff/subscription/activity').catch(() => ({ events: [] })),
    ]);
    renderAccountBanner(sub);

    const limits = sub.plan?.limits || {};
    const maxUsers = limits.maxUsers;
    const usersUsed = sub.usage?.users || 1;
    const userPct = maxUsers ? Math.min(100, Math.round((usersUsed / maxUsers) * 100)) : 20;

    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Subscription Management</h1>
          <p class="form-hint">Changes made here automatically sync with your Cashier and Owner apps.</p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          ${
            userRole === 'owner'
              ? `<a href="/checkout?plan=${esc(sub.plan?.tier === 'free' ? 'pro' : sub.plan?.tier)}" class="btn btn-primary">${sub.plan?.tier === 'free' ? 'Upgrade Plan' : 'Renew / Change Plan'}</a>`
              : ''
          }
        </div>
      </div>

      <div class="grid-2">
        <div class="card form-stack">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h2>${esc(sub.plan?.name || 'Free')} Plan</h2>
            <span class="pill ${sub.status === 'active' ? 'pill-success' : 'pill-warning'}">${esc(sub.status)}</span>
          </div>
          <p class="form-hint">${sub.plan?.monthlyPrice === 0 ? 'Free forever' : `${peso(sub.plan.monthlyPrice)} / month (12% VAT included)`}</p>
          <div class="mock-row"><span>Started</span><strong>${fmtDate(sub.startedAt)}</strong></div>
          <div class="mock-row"><span>Next Due Date</span><strong>${sub.billing?.nextDueDate ? fmtDate(sub.billing.nextDueDate) : '—'}</strong></div>

          ${
            userRole === 'owner' && sub.plan?.tier !== 'free'
              ? `<div class="mock-row">
                   <div>
                     <strong>Renewal Preference</strong>
                     <div class="form-hint">Keep renewal enabled on due date</div>
                   </div>
                   <button type="button" class="btn btn-secondary btn-sm" id="toggle-auto-renew" data-current="${sub.autoRenew ? 'true' : 'false'}">
                     ${sub.autoRenew ? 'Enabled (Turn Off)' : 'Disabled (Turn On)'}
                   </button>
                 </div>
                 <div style="display:flex;gap:10px;flex-wrap:wrap;">
                   <button type="button" class="btn btn-danger-outline btn-sm" id="cancel-renewal-btn">Cancel at Period End</button>
                   <button type="button" class="btn btn-ghost btn-sm" id="downgrade-free-btn">Downgrade to Free Now</button>
                 </div>`
              : ''
          }
        </div>

        <div class="card form-stack">
          <h2>Plan Usage &amp; Quotas</h2>
          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.86rem;">
              <span>Team Accounts</span>
              <strong class="tabular">${usersUsed} / ${maxUsers === null ? 'Unlimited' : maxUsers}</strong>
            </div>
            <div class="meter-track"><div class="meter-fill" style="width:${userPct}%"></div></div>
          </div>
          <div class="mock-row"><span>Product Catalog Limit</span><strong>${limits.maxProducts === null ? 'Unlimited' : limits.maxProducts}</strong></div>
          <div class="mock-row"><span>Branches Limit</span><strong>${limits.maxBranches === null ? 'Unlimited' : limits.maxBranches}</strong></div>
          <div class="mock-row"><span>Report History</span><strong>${limits.reportHistoryDays === null ? 'Unlimited' : `${limits.reportHistoryDays} days`}</strong></div>
          <div class="mock-row"><span>Photo Restock Scans (Month)</span><strong>${sub.usage?.photoScansThisMonth || 0} / ${limits.photoScansPerMonth === null ? 'Unlimited' : limits.photoScansPerMonth}</strong></div>
        </div>
      </div>

      <div class="card" style="margin-top:24px;">
        <h2 style="font-size:1.1rem;margin-bottom:14px;">Subscription History</h2>
        ${
          activity.events?.length
            ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Event</th><th>Change</th><th>Reason</th><th>Date</th></tr></thead><tbody>
                ${activity.events
                  .map(
                    (e) => `<tr>
                      <td><strong>${esc(e.event_type)}</strong></td>
                      <td>${esc(e.from_tier || '-')} &rarr; ${esc(e.to_tier || '-')}</td>
                      <td>${esc(e.reason || '—')}</td>
                      <td>${fmtDate(e.created_at)}</td>
                    </tr>`
                  )
                  .join('')}
               </tbody></table></div>`
            : `<p class="form-hint">No subscription transitions recorded yet.</p>`
        }
      </div>`;

    document.getElementById('toggle-auto-renew')?.addEventListener('click', async (e) => {
      const curr = e.currentTarget.getAttribute('data-current') === 'true';
      await apiJson('/api/bff/subscription/auto-renew', {
        method: 'PUT',
        body: JSON.stringify({ autoRenew: !curr }),
      });
      window.sarisariToast?.('Renewal preference updated');
      renderSubscription();
    });

    document.getElementById('cancel-renewal-btn')?.addEventListener('click', async () => {
      await apiJson('/api/bff/subscription/cancel', {
        method: 'POST',
        body: JSON.stringify({ immediate: false }),
      });
      window.sarisariToast?.('Renewal cancelled at end of period');
      renderSubscription();
    });

    document.getElementById('downgrade-free-btn')?.addEventListener('click', async () => {
      if (!window.confirm('Move immediately to the Free plan? Paid features will stop right away, but store data is kept.')) return;
      await apiJson('/api/bff/subscription/cancel', {
        method: 'POST',
        body: JSON.stringify({ immediate: true }),
      });
      window.sarisariToast?.('Moved to Free plan');
      renderSubscription();
    });
  }

  async function renderBilling() {
    if (userRole !== 'owner') {
      contentEl.innerHTML = `<div class="alert alert-info">Only the store owner can view billing records and invoices.</div>`;
      return;
    }
    const [sub, history] = await Promise.all([
      apiJson('/api/bff/subscription'),
      apiJson('/api/bff/subscription/payments'),
    ]);
    renderAccountBanner(sub);

    const payments = history.payments || [];
    const submissions = history.submissions || [];

    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Billing &amp; Payment History</h1>
          <p class="form-hint">Verified subscription payments, VAT receipts, and pending payment reviews.</p>
        </div>
        <a href="/checkout?plan=${esc(sub.plan?.tier === 'free' ? 'pro' : sub.plan?.tier)}" class="btn btn-primary">Make a Payment</a>
      </div>

      <div class="card">
        <h2 style="font-size:1.1rem;margin-bottom:14px;">Confirmed Receipts</h2>
        ${
          payments.length
            ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Plan</th><th>Period</th><th>Method</th><th>Amount</th><th>Receipt</th></tr></thead><tbody>
                ${payments
                  .map(
                    (p) => `<tr>
                      <td>${fmtDate(p.paid_at)}</td>
                      <td><strong>${esc(String(p.tier).toUpperCase())}</strong> (${p.months} mo)</td>
                      <td>${fmtDate(p.period_start)} &ndash; ${fmtDate(p.period_end)}</td>
                      <td>${esc(p.method)}</td>
                      <td class="tabular"><strong>${peso(p.amount)}</strong></td>
                      <td><button type="button" class="btn btn-secondary btn-sm" data-invoice-id="${esc(p.id)}">View Receipt</button></td>
                    </tr>`
                  )
                  .join('')}
               </tbody></table></div>`
            : `<p class="form-hint">No confirmed payments yet.</p>`
        }
      </div>

      <div class="card" style="margin-top:24px;">
        <h2 style="font-size:1.1rem;margin-bottom:14px;">Submitted Payment References</h2>
        ${
          submissions.length
            ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Submitted</th><th>Plan</th><th>Method</th><th>Reference</th><th>Amount</th><th>Status</th></tr></thead><tbody>
                ${submissions
                  .map(
                    (s) => `<tr>
                      <td>${fmtDate(s.created_at)}</td>
                      <td>${esc(String(s.tier).toUpperCase())} (${s.months} mo)</td>
                      <td>${esc(s.method)}</td>
                      <td><code>${esc(s.reference)}</code></td>
                      <td class="tabular">${peso(s.amount)}</td>
                      <td><span class="pill ${s.status === 'confirmed' ? 'pill-success' : s.status === 'rejected' ? 'pill-danger' : 'pill-warning'}">${esc(s.status)}</span></td>
                    </tr>`
                  )
                  .join('')}
               </tbody></table></div>`
            : `<p class="form-hint">No payment reference submissions yet.</p>`
        }
      </div>`;

    contentEl.querySelectorAll('[data-invoice-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-invoice-id');
        const data = await apiJson(`/api/bff/subscription/invoices/${encodeURIComponent(id)}`);
        const inv = data.invoice;
        const p = inv.payment;
        invoiceBody.innerHTML = `
          <div class="mock-row"><span>Receipt Number</span><strong><code>${esc(inv.invoiceNumber)}</code></strong></div>
          <div class="mock-row"><span>Issuer</span><strong>${esc(inv.issuer.name)}</strong></div>
          <div class="mock-row"><span>Customer</span><strong>${esc(inv.customer.business_name)} (${esc(inv.customer.owner_email)})</strong></div>
          <div class="mock-row"><span>Plan &amp; Period</span><strong>${esc(String(p.tier).toUpperCase())} (${p.months} mo) &bull; ${fmtDate(p.period_start)} to ${fmtDate(p.period_end)}</strong></div>
          <div class="mock-row"><span>Payment Method / Ref</span><span>${esc(p.method)} &bull; <code>${esc(p.reference || '—')}</code></span></div>
          <div class="mock-row"><span>Net Amount</span><span class="tabular">${peso(p.net_amount)}</span></div>
          <div class="mock-row"><span>12% VAT</span><span class="tabular">${peso(p.vat_amount)}</span></div>
          <div class="mock-row" style="background:var(--brand-50);"><strong>Total Paid</strong><strong class="tabular">${peso(p.amount)}</strong></div>
        `;
        invoiceModal.hidden = false;
      });
    });
  }

  async function renderDownloads() {
    const [sub, entRes, relRes, actRes] = await Promise.all([
      apiJson('/api/bff/subscription'),
      apiJson('/api/bff/releases/entitlement'),
      apiJson('/api/releases/catalog'),
      apiJson('/api/bff/subscription/activity').catch(() => ({ downloads: [] })),
    ]);
    renderAccountBanner(sub);

    const ent = entRes.entitlement;
    const apps = [relRes.apps?.cashier, relRes.apps?.owner].filter(Boolean);

    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Authorized Software Downloads</h1>
          <p class="form-hint">Signed download links expire after 5 minutes and are logged for security.</p>
        </div>
        <a href="/changelog" class="btn btn-secondary btn-sm">Release Notes</a>
      </div>

      <div class="grid-2">
        ${apps
          .map(
            (a) => `
          <div class="card form-stack">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;">
              <div>
                <span class="pill ${a.id === 'owner' ? 'pill-success' : 'pill-brand'}">${esc(a.audience)}</span>
                <h2 style="font-size:1.25rem;margin-top:8px;">${esc(a.name)}</h2>
                <p class="form-hint"><code>${esc(a.packageId)}</code> &bull; v${esc(a.version)}</p>
              </div>
              <span class="pill pill-neutral">${a.sizeBytes ? `${(a.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : a.available ? 'Hosted' : 'Not uploaded'}</span>
            </div>
            ${a.sha256 ? `<p class="form-hint" style="word-break:break-all;">SHA-256: <code>${esc(a.sha256)}</code></p>` : ''}
            ${
              !a.available
                ? `<button type="button" class="btn btn-secondary" disabled>Build coming soon</button>`
                : ent.eligible
                  ? `<button type="button" class="btn ${a.id === 'owner' ? 'btn-emerald' : 'btn-primary'}" data-portal-dl="${esc(a.id)}">Download ${esc(a.shortName)} APK</button>`
                  : `<a href="/checkout?plan=pro" class="btn btn-secondary">Subscription Required</a>`
            }
          </div>`
          )
          .join('')}
      </div>

      <div class="card" style="margin-top:24px;">
        <h2 style="font-size:1.1rem;margin-bottom:14px;">Recent Download Authorizations</h2>
        ${
          actRes.downloads?.length
            ? `<div class="mock-list">${actRes.downloads
                .map(
                  (d) => `<div class="mock-row">
                    <div><strong>${esc(d.app_id)} v${esc(d.version)}</strong> <span class="pill pill-neutral">${esc(d.tier)}</span></div>
                    <span class="form-hint">${fmtDate(d.created_at)}</span>
                  </div>`
                )
                .join('')}</div>`
            : `<p class="form-hint">No downloads authorized yet.</p>`
        }
      </div>`;

    contentEl.querySelectorAll('[data-portal-dl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const appId = btn.getAttribute('data-portal-dl');
        btn.disabled = true;
        try {
          const auth = await apiJson(`/api/bff/releases/${encodeURIComponent(appId)}/authorize`, {
            method: 'POST',
          });
          window.sarisariToast?.('Starting authorized APK download...');
          window.location.href = auth.downloadUrl;
        } catch (err) {
          window.sarisariToast?.(err.message);
        } finally {
          btn.disabled = false;
        }
      });
    });
  }

  async function renderDevices() {
    const [sub, data] = await Promise.all([
      apiJson('/api/bff/subscription'),
      apiJson('/api/bff/subscription/devices'),
    ]);
    renderAccountBanner(sub);

    const posDevices = data.posDevices || [];
    const sessions = data.sessions || [];

    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Devices &amp; Active Sessions</h1>
          <p class="form-hint">POS devices syncing summaries for your store and your active login sessions.</p>
        </div>
      </div>

      <div class="card">
        <h2 style="font-size:1.1rem;margin-bottom:14px;">Reporting Counter Devices</h2>
        ${
          posDevices.length
            ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Device / Key</th><th>Cashier</th><th>Branch</th><th>Syncs</th><th>Last Sync</th></tr></thead><tbody>
                ${posDevices
                  .map(
                    (d) => `<tr>
                      <td><code>${esc(d.device_identifier)}</code></td>
                      <td>${esc(d.cashier_name || '—')}</td>
                      <td>${esc(d.branch_name || 'Main Branch')}</td>
                      <td class="tabular">${d.sync_count}</td>
                      <td>${fmtDate(d.last_sync_at)}</td>
                    </tr>`
                  )
                  .join('')}
               </tbody></table></div>`
            : `<p class="form-hint">No cashier sync activity recorded yet.</p>`
        }
      </div>

      <div class="card" style="margin-top:24px;">
        <h2 style="font-size:1.1rem;margin-bottom:14px;">Active Account Sessions</h2>
        ${
          sessions.length
            ? `<div class="mock-list">${sessions
                .map(
                  (s) => `<div class="mock-row">
                    <div>
                      <strong>${esc(s.device_label || 'Web / Mobile Client')}</strong>
                      <div class="form-hint">Signed in ${fmtDate(s.created_at)} &bull; Expires ${fmtDate(s.expires_at)}</div>
                    </div>
                    <button type="button" class="btn btn-danger-outline btn-sm" data-revoke-session="${esc(s.id)}">Revoke</button>
                  </div>`
                )
                .join('')}</div>`
            : `<p class="form-hint">No active refresh sessions found.</p>`
        }
      </div>`;

    contentEl.querySelectorAll('[data-revoke-session]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-revoke-session');
        await apiJson(`/api/bff/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
        window.sarisariToast?.('Session revoked');
        renderDevices();
      });
    });
  }

  async function renderSettings() {
    const me = await apiJson('/api/bff/auth/me');
    const u = me.user;

    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Account Settings</h1>
          <p class="form-hint">Update your display name and business contact details.</p>
        </div>
      </div>

      <div class="grid-2">
        <form class="card form-stack" id="portal-profile-form">
          <h2 style="font-size:1.1rem;">Personal Profile</h2>
          <div class="form-field">
            <label class="form-label" for="p-fullname">Full Name</label>
            <input id="p-fullname" class="form-input" required value="${esc(u.full_name)}">
          </div>
          <div class="form-field">
            <label class="form-label" for="p-email">Email</label>
            <input id="p-email" class="form-input" disabled value="${esc(u.email)}">
          </div>
          <button type="submit" class="btn btn-primary">Save Profile</button>
        </form>

        ${
          userRole === 'owner'
            ? `<form class="card form-stack" id="portal-store-form">
                 <h2 style="font-size:1.1rem;">Store Details</h2>
                 <div class="form-field">
                   <label class="form-label" for="s-biz">Business Name</label>
                   <input id="s-biz" class="form-input" required value="${esc(u.business_name || '')}">
                 </div>
                 <div class="form-field">
                   <label class="form-label" for="s-phone">Phone</label>
                   <input id="s-phone" class="form-input" value="${esc(u.phone || '')}">
                 </div>
                 <div class="form-field">
                   <label class="form-label" for="s-addr">Address</label>
                   <input id="s-addr" class="form-input" value="${esc(u.address || '')}">
                 </div>
                 <button type="submit" class="btn btn-primary">Save Store Info</button>
               </form>`
            : ''
        }
      </div>`;

    document.getElementById('portal-profile-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiJson('/api/bff/users/me/profile', {
        method: 'PUT',
        body: JSON.stringify({ fullName: document.getElementById('p-fullname').value.trim() }),
      });
      window.sarisariToast?.('Profile saved');
    });

    document.getElementById('portal-store-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiJson('/api/bff/users/me/store', {
        method: 'PUT',
        body: JSON.stringify({
          businessName: document.getElementById('s-biz').value.trim(),
          phone: document.getElementById('s-phone').value.trim(),
          address: document.getElementById('s-addr').value.trim(),
        }),
      });
      window.sarisariToast?.('Store info saved');
    });
  }

  async function renderSecurity() {
    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Security Settings</h1>
          <p class="form-hint">Update your password across the website and mobile apps.</p>
        </div>
        <a href="/portal/devices" class="btn btn-secondary btn-sm">Review Active Sessions</a>
      </div>

      <form class="card form-stack" id="portal-password-form" style="max-width:480px;">
        <div id="sec-msg" class="alert" hidden></div>
        <div class="form-field">
          <label class="form-label" for="sec-curr">Current Password</label>
          <input id="sec-curr" type="password" class="form-input" required>
        </div>
        <div class="form-field">
          <label class="form-label" for="sec-new">New Password</label>
          <input id="sec-new" type="password" class="form-input" required minlength="6">
        </div>
        <button type="submit" class="btn btn-primary">Update Password</button>
      </form>`;

    document.getElementById('portal-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('sec-msg');
      try {
        await apiJson('/api/bff/users/me/profile', {
          method: 'PUT',
          body: JSON.stringify({
            currentPassword: document.getElementById('sec-curr').value,
            newPassword: document.getElementById('sec-new').value,
          }),
        });
        box.className = 'alert alert-success';
        box.textContent = 'Password updated successfully.';
        box.hidden = false;
        e.target.reset();
      } catch (err) {
        box.className = 'alert alert-error';
        box.textContent = err.message;
        box.hidden = false;
      }
    });
  }

  async function renderSupport() {
    const data = await apiJson('/api/bff/subscription/support').catch(() => ({ tickets: [] }));
    const tickets = data.tickets || [];

    contentEl.innerHTML = `
      <div class="portal-header">
        <div>
          <h1 style="font-size:1.65rem;">Customer Support</h1>
          <p class="form-hint">Send an authenticated support request tied to your store account.</p>
        </div>
      </div>

      <div class="grid-2">
        <form class="card form-stack" id="portal-support-form">
          <h2 style="font-size:1.1rem;">Open a Ticket</h2>
          <div class="form-field">
            <label class="form-label" for="ps-topic">Topic</label>
            <select id="ps-topic" class="form-select">
              <option value="billing">Billing &amp; Payment</option>
              <option value="downloads">APK &amp; Installation</option>
              <option value="account">Account &amp; Staff</option>
              <option value="general">General</option>
            </select>
          </div>
          <div class="form-field">
            <label class="form-label" for="ps-subject">Subject</label>
            <input id="ps-subject" class="form-input" required minlength="3">
          </div>
          <div class="form-field">
            <label class="form-label" for="ps-message">Details</label>
            <textarea id="ps-message" class="form-textarea" required minlength="10"></textarea>
          </div>
          <button type="submit" class="btn btn-primary">Submit Ticket</button>
        </form>

        <div class="card form-stack">
          <h2 style="font-size:1.1rem;">Recent Tickets</h2>
          ${
            tickets.length
              ? tickets
                  .map(
                    (t) => `<div class="mock-row">
                      <div>
                        <strong>${esc(t.subject)}</strong>
                        <div class="form-hint">${esc(t.topic)} &bull; ${fmtDate(t.created_at)}</div>
                      </div>
                      <span class="pill pill-neutral">${esc(t.status)}</span>
                    </div>`
                  )
                  .join('')
              : `<p class="form-hint">No support tickets submitted yet.</p>`
          }
        </div>
      </div>`;

    document.getElementById('portal-support-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiJson('/api/bff/subscription/support', {
        method: 'POST',
        body: JSON.stringify({
          topic: document.getElementById('ps-topic').value,
          subject: document.getElementById('ps-subject').value.trim(),
          message: document.getElementById('ps-message').value.trim(),
        }),
      });
      window.sarisariToast?.('Support ticket submitted');
      renderSupport();
    });
  }

  const handlers = {
    overview: renderOverview,
    subscription: renderSubscription,
    billing: renderBilling,
    downloads: renderDownloads,
    devices: renderDevices,
    settings: renderSettings,
    security: renderSecurity,
    support: renderSupport,
  };

  Promise.resolve((handlers[section] || renderOverview)()).catch((err) => {
    if (err?.message === 'Unauthorized') return;
    contentEl.innerHTML = `<div class="alert alert-error"><strong>Unable to load portal data</strong><div>${esc(err?.message || 'Try refreshing the page.')}</div></div>`;
  });
})();
