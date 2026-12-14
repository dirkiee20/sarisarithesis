const pool = require('../config/database');

/**
 * Sends email through Resend's HTTP API (https://resend.com). Set
 * RESEND_API_KEY and EMAIL_FROM (an address on a domain verified in Resend)
 * to turn it on. Without them nothing is sent and the app keeps working the
 * way it did: admins pass reset links on by hand.
 *
 * Every send is logged without its body, so a reset link is never stored.
 */
const API_URL = () => process.env.EMAIL_API_URL || 'https://api.resend.com/emails';

function configured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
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
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111827">${body}<p style="color:#6b7280;font-size:12px">SariSari Pro</p></div>`;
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
  if (!configured()) return { sent: false, reason: 'not_configured' };
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to))) return { sent: false, reason: 'no_address' };
  try {
    const res = await fetch(API_URL(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [to],
        subject,
        text,
        html: toHtml(text),
        ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
      }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = data?.message || `Email service answered ${res.status}`;
      await log(kind, to, subject, 'failed', reason);
      return { sent: false, reason };
    }
    await log(kind, to, subject, 'sent', null, data?.id);
    return { sent: true };
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'Email service did not answer in time' : err?.message || 'Email failed';
    await log(kind, to, subject, 'failed', reason);
    return { sent: false, reason };
  }
}

/** For System Health. */
async function status() {
  if (!configured()) {
    return { configured: false, sent24h: 0, failed24h: 0, lastError: null };
  }
  const r = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
            COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
            (SELECT error FROM email_log WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1) AS last_error,
            (SELECT created_at FROM email_log WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1) AS last_error_at
     FROM email_log WHERE created_at > NOW() - INTERVAL '24 hours'`
  );
  const row = r.rows[0];
  return { configured: true, sent24h: row.sent, failed24h: row.failed, lastError: row.last_error, lastErrorAt: row.last_error_at };
}

module.exports = { configured, send, status, maskEmail, toHtml };
