const crypto = require('crypto');
const pool = require('../config/database');

// Creates a one-time password reset token for a user. Only the SHA-256 hash
// is stored; the raw token is returned once so it can be put in a link.
// Any earlier unused token for the same user stops working.
async function createResetToken(userId, ttlMinutes = 30, db = pool, expectedEmail = null) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

  await db.query('DELETE FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL', [userId]);
  // Serialize issuance against manual email correction. A request started
  // before recovery must never create a usable link for the old inbox.
  const issued = await db.query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
     SELECT id, $2, $3 FROM users
     WHERE id=$1 AND ($4::text IS NULL OR email=$4) FOR SHARE`,
    [userId, tokenHash, expiresAt, expectedEmail]
  );
  if (!issued.rowCount) {
    throw Object.assign(new Error('The account changed. Verify the current email and try again.'), { status: 409 });
  }
  return { rawToken, expiresAt };
}

// Link to the customer website's reset page. WEBSITE_URL is the public
// address of sarisari-download-web; without it only the path is returned.
function resetLink(rawToken) {
  const base = String(process.env.WEBSITE_URL || '').replace(/\/+$/, '');
  return `${base}/reset-password?token=${rawToken}`;
}

/**
 * Emails a reset link to the account's own address when email is set up.
 * Returns { sent: true } or { sent: false, reason }; the link itself is not
 * kept anywhere.
 */
async function emailResetLink({ to, name, rawToken, validFor, requestedBy }) {
  const email = require('./email.service');
  const why =
    requestedBy === 'admin'
      ? 'The RetailPro support team created this link after checking your identity, at your request.'
      : 'Someone, hopefully you, asked to reset the password for this RetailPro account.';
  return email.send({
    kind: 'password_reset',
    to,
    subject: 'Reset your RetailPro password',
    text: [
      `Hi ${name || 'there'},`,
      '',
      why,
      '',
      `Open this link to choose a new password. It works once, for ${validFor}:`,
      resetLink(rawToken),
      '',
      'If you did not ask for this, ignore this email; your password stays the same.',
      'The RetailPro team never asks for your password.',
    ].join('\n'),
  });
}

module.exports = { createResetToken, resetLink, emailResetLink };
