const pool = require('../config/database');

/**
 * Sends email over an HTTPS API, because Railway's Free, Trial and Hobby
 * plans block outbound SMTP. Two services work:
 *
 * - Brevo (https://www.brevo.com): set BREVO_API_KEY. The free plan sends
 *   300 emails a day, and EMAIL_FROM can be a single sender verified with a
 *   code, such as a Gmail address, so no domain is needed.
 * - Resend (https://resend.com): set RESEND_API_KEY. EMAIL_FROM must be on a
 *   domain verified in Resend.
 *
 * EMAIL_FROM is "Name <address>" or just the address. EMAIL_PROVIDER picks
 * one when both keys are set. Without a key nothing is sent and admins pass
 * reset links on by hand, as before.
 *
 * Every send is logged without its body, so a reset link is never stored.
 */
const PROVIDERS = {
  brevo: { key: 'BREVO_API_KEY', url: 'https://api.brevo.com/v3/smtp/email', name: 'Brevo' },
  resend: { key: 'RESEND_API_KEY', url: 'https://api.resend.com/emails', name: 'Resend' },
};

/** 'brevo', 'resend' or null when email is off. */
function provider() {
  if (!process.env.EMAIL_FROM) return null;
  const chosen = String(process.env.EMAIL_PROVIDER || '').trim().toLowerCase();
  if (chosen) return PROVIDERS[chosen] && process.env[PROVIDERS[chosen].key] ? chosen : null;
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.RESEND_API_KEY) return 'resend';
  return null;
}

const API_URL = (p) => process.env.EMAIL_API_URL || PROVIDERS[p].url;

function configured() {
  return provider() !== null;
}

/** "RetailPro <a@b.com>" -> { name: 'RetailPro', email: 'a@b.com' } */
function parseAddress(value) {
  const text = String(value || '').trim();
  const m = text.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || undefined, email: m[2].trim() };
  return { email: text };
}

/** The JSON body and headers each service expects. */
function request(p, { to, subject, text, html }) {
  if (p === 'brevo') {
    const from = parseAddress(process.env.EMAIL_FROM);
    return {
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: {
        sender: from.name ? { name: from.name, email: from.email } : { email: from.email },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html,
        ...(process.env.EMAIL_REPLY_TO ? { replyTo: { email: parseAddress(process.env.EMAIL_REPLY_TO).email } } : {}),
      },
    };
  }
  return {
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: {
      from: process.env.EMAIL_FROM,
      to: [to],
      subject,
      text,
      html,
      ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
    },
  };
}

function maskEmail(email) {
  const [name, domain] = String(email || '').split('@');
  if (!domain) return '';
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(name.length - 2, 1))}@${domain}`;
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Plain text, with links made clickable in the HTML part. */
function toHtml(text) {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827">${body}<p style="color:#6b7280;font-size:12px">RetailPro</p></div>`;
}

async function log(kind, to, subject, status, error, providerId) {
  await pool
    .query(
      `INSERT INTO email_log (kind, recipient, subject, status, error, provider_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      [kind, String(to).toLowerCase().slice(0, 254), String(subject).slice(0, 200), status, error ? String(error).slice(0, 500) : null, providerId || null]
    )
    .catch(() => {});
}

/**
 * Sends one email. Never throws: returns { sent: true } or
 * { sent: false, reason }. reason is 'not_configured' when email is off.
 */
async function send({ kind, to, subject, text }) {
  const p = provider();
  if (!p) return { sent: false, reason: 'not_configured' };
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to))) return { sent: false, reason: 'no_address' };
  try {
    const { headers, body } = request(p, { to, subject, text, html: toHtml(text) });
    const res = await fetch(API_URL(p), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = data?.message || `${PROVIDERS[p].name} answered ${res.status}`;
      await log(kind, to, subject, 'failed', reason);
      return { sent: false, reason };
    }
    await log(kind, to, subject, 'sent', null, data?.id || data?.messageId);
    return { sent: true };
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'Email service did not answer in time' : err?.message || 'Email failed';
    await log(kind, to, subject, 'failed', reason);
    return { sent: false, reason };
  }
}

/** For System Health. */
async function status() {
  const p = provider();
  if (!p) {
    return { configured: false, provider: null, sent24h: 0, failed24h: 0, lastError: null };
  }
  const r = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
            COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
            (SELECT error FROM email_log WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1) AS last_error,
            (SELECT created_at FROM email_log WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1) AS last_error_at
     FROM email_log WHERE created_at > NOW() - INTERVAL '24 hours'`
  );
  const row = r.rows[0];
  return { configured: true, provider: PROVIDERS[p].name, sent24h: row.sent, failed24h: row.failed, lastError: row.last_error, lastErrorAt: row.last_error_at };
}

module.exports = { configured, provider, parseAddress, send, status, maskEmail, toHtml };
