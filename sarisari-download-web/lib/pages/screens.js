// Real app screenshots (540×1169, sample store "Tindahan ni Juan") shown
// inside a phone frame. Each screenshot is the app screen only, so the frame
// adds an Android status bar above it and a navigation bar below it, in the
// colours of the screen's own top and bottom edges.
const { escapeHtml } = require('../layout');

const SCREENS = {
  'cashier-adjust': { top: '#767676', bottom: '#ffffff' },
  'cashier-analytics': {},
  'cashier-assistant': {},
  'cashier-checkout': {},
  'cashier-customer': { bottom: '#fafcfe' },
  'cashier-endshift': { bottom: '#fafcfe' },
  'cashier-expenses': {},
  'cashier-login': { top: '#0f172b', bottom: '#0f172b' },
  'cashier-products': {},
  'cashier-products-2': {},
  'cashier-shift': { bottom: '#fafcfe' },
  'cashier-stock': {},
  'cashier-utang': { bottom: '#fafcfe' },
  'owner-analytics': {},
  'owner-assistant': {},
  'owner-billing': { bottom: '#f9fbfc' },
  'owner-branches': { bottom: '#f9fbfc' },
  'owner-expenses': {},
  'owner-home': { top: '#0f172b' },
  'owner-home-2': {},
  'owner-login': { top: '#0f172b', bottom: '#f9fbfc' },
  'owner-plans': {},
  'owner-products': {},
  'owner-reports': {},
  'owner-shifts': { bottom: '#f9fbfc' },
  'owner-staff': {},
  'owner-utang': { bottom: '#f9fbfc' },
};

function isDark(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b < 160;
}

const STATUS_ICONS = `<svg viewBox="0 0 64 16" aria-hidden="true" focusable="false">
  <path d="M1 13h2.5v2H1zM5 10h2.5v5H5zM9 7h2.5v8H9zM13 3h2.5v12H13z" fill="currentColor"/>
  <path d="M28 14.5l-2.2-2.6a3.4 3.4 0 0 1 4.4 0zM23.4 9.6a7 7 0 0 1 9.2 0l-1.5 1.8a4.7 4.7 0 0 0-6.2 0zM21 6.8a10.6 10.6 0 0 1 14 0l-1.5 1.8a8.3 8.3 0 0 0-11 0z" fill="currentColor"/>
  <rect x="41.5" y="3.5" width="18" height="10" rx="2.5" fill="none" stroke="currentColor" stroke-opacity=".5"/>
  <rect x="43.5" y="5.5" width="11" height="6" rx="1.2" fill="currentColor"/>
  <path d="M61 7v3a1.5 1.5 0 0 0 0-3z" fill="currentColor" fill-opacity=".5"/>
</svg>`;

const NAV_ICONS = `<svg viewBox="0 0 120 16" aria-hidden="true" focusable="false">
  <path d="M27 2.5L18 8l9 5.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
  <circle cx="60" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"/>
  <rect x="91" y="2.5" width="11" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/>
</svg>`;

/**
 * One phone with a whole screenshot inside.
 * @param {string} name  screenshot name from SCREENS
 * @param {string} alt   what the screen shows
 * @param {object} [opts] className adds classes, tag "eager" turns off lazy loading
 */
function renderPhone(name, alt, { className = '', eager = false } = {}) {
  const screen = SCREENS[name];
  if (!screen) throw new Error(`Unknown screenshot: ${name}`);
  const top = screen.top || '#ffffff';
  const bottom = screen.bottom || '#ffffff';
  return `<div class="phone${className ? ` ${className}` : ''}">
    <div class="phone-screen">
      <div class="phone-status${isDark(top) ? ' is-dark' : ''}" style="background:${top}" aria-hidden="true">
        <span class="phone-time">9:41</span>${STATUS_ICONS}
      </div>
      <img src="/img/screens/${name}.webp" alt="${escapeHtml(alt)}" width="540" height="1169"${eager ? '' : ' loading="lazy"'} decoding="async">
      <div class="phone-nav${isDark(bottom) ? ' is-dark' : ''}" style="background:${bottom}" aria-hidden="true">${NAV_ICONS}</div>
    </div>
  </div>`;
}

module.exports = { SCREENS, renderPhone };
