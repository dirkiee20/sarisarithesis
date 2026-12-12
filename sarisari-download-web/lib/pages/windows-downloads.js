// Windows downloads on the Download Center: the cashier and owner apps for
// a PC. Kept in its own file so the downloads page layout can change
// without touching these cards.
const { escapeHtml } = require('../layout');

function formatMb(bytes) {
  if (!bytes) return 'Size shown after release';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderWindowsCard(app, offlineNote) {
  if (!app) return '';
  const button = app.available
    ? `<a href="${escapeHtml(app.downloadPath)}" class="btn ${app.id === 'ownerWindows' ? 'btn-emerald' : 'btn-primary'} btn-block" download data-windows-download="${escapeHtml(app.id)}">Download ${escapeHtml(app.shortName)} for Windows</a>`
    : `<button type="button" class="btn btn-secondary btn-block" disabled>Windows build coming soon</button>`;

  return `
    <article class="card" style="display:flex;flex-direction:column;gap:14px;">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
        <div>
          <span class="pill ${app.id === 'ownerWindows' ? 'pill-success' : 'pill-brand'}">${escapeHtml(app.audience)}</span>
          <h3 style="font-size:1.15rem;margin-top:8px;">${escapeHtml(app.name)}</h3>
        </div>
        <span class="pill ${app.available ? 'pill-success' : 'pill-neutral'}">${app.available ? 'v' + escapeHtml(app.version) : 'Coming soon'}</span>
      </div>
      <div class="grid-2" style="gap:10px;background:var(--surface-1);padding:12px;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);">
        <div><div class="form-hint">File Size</div><strong class="tabular">${escapeHtml(formatMb(app.sizeBytes))}</strong></div>
        <div><div class="form-hint">Works on</div><strong>${escapeHtml(app.minOs)}</strong></div>
      </div>
      <p class="form-hint">${escapeHtml(offlineNote)}</p>
      ${
        app.sha256
          ? `<div style="font-size:0.78rem;background:var(--surface-1);padding:8px 10px;border-radius:var(--radius-xs);border:1px solid var(--border-subtle);display:flex;align-items:center;gap:8px;">
               <strong>SHA-256</strong>
               <code style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${escapeHtml(app.sha256)}</code>
             </div>`
          : ''
      }
      <div style="margin-top:auto;">${button}</div>
    </article>`;
}

function renderWindowsDownloads(releases = {}) {
  const { cashierWindows, ownerWindows } = releases;
  if (!cashierWindows && !ownerWindows) return '';
  return `
  <section class="section" id="windows">
    <div class="container">
      <div class="section-header" data-reveal>
        <span class="pill pill-brand">New &bull; Windows</span>
        <h2 class="section-title" style="margin-top:12px;">SariSari Pro for Windows</h2>
        <p class="lead">The same Cashier and Owner apps on a counter PC or laptop. Sign in with the same store account.</p>
      </div>
      <div class="grid-2" data-reveal>
        ${renderWindowsCard(cashierWindows, 'Works offline like the phone app: sales are saved on the PC and sync when the internet is back. Use a USB barcode scanner; product photos are chosen from files.')}
        ${renderWindowsCard(ownerWindows, 'Like the phone app, it shows your stores’ figures from the server, so it needs the internet.')}
      </div>
      <p class="form-hint" style="margin-top:16px;text-align:center;">
        Run the downloaded setup file. If Windows shows &ldquo;Windows protected your PC&rdquo;, choose More info, then Run anyway. No administrator rights are needed.
      </p>
    </div>
  </section>`;
}

module.exports = { renderWindowsDownloads };
