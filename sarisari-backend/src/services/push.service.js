const jwt = require('jsonwebtoken');
const pool = require('../config/database');

/**
 * Push notifications to the Owner app through Firebase Cloud Messaging
 * (HTTP v1). Set FIREBASE_SERVICE_ACCOUNT to the service account key JSON
 * (as is, or base64) from the Firebase project to turn it on. Without it
 * nothing is sent; owners still see every notice in the app.
 */
const TOKEN_URL = () => process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const FCM_URL = (project) =>
  process.env.FCM_API_URL || `https://fcm.googleapis.com/v1/projects/${project}/messages:send`;

let cachedAccount;
function serviceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  if (cachedAccount && cachedAccount.raw === raw) return cachedAccount.value;
  let value = null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(text);
    if (parsed.client_email && parsed.private_key && parsed.project_id) value = parsed;
  } catch {
    value = null;
  }
  cachedAccount = { raw, value };
  return value;
}

function configured() {
  return serviceAccount() !== null;
}

let accessToken = null;
async function getAccessToken(account) {
  if (accessToken && accessToken.expiresAt > Date.now() + 60000) return accessToken.value;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    {
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: account.token_uri || TOKEN_URL(),
      iat: now,
      exp: now + 3600,
    },
    account.private_key,
    { algorithm: 'RS256' }
  );
  const res = await fetch(TOKEN_URL(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(data.error_description || data.error || 'Could not sign in to Firebase');
  accessToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
  return accessToken.value;
}

/** A phone signs up for pushes after sign-in. One token, one person. */
async function registerDevice(user, body = {}) {
  const token = String(body.token || '').trim();
  if (token.length < 20 || token.length > 4096) return { error: 'A device token is required.' };
  const platform = ['android', 'ios', 'web'].includes(body.platform) ? body.platform : 'android';
  await pool.query(
    `INSERT INTO push_devices (token, user_id, tenant_id, app, platform)
     VALUES ($1, $2, $3, 'owner', $4)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, tenant_id = EXCLUDED.tenant_id,
       platform = EXCLUDED.platform, last_seen_at = NOW(), disabled_at = NULL, failure_reason = NULL`,
    [token, user.id, user.tenant_id, platform]
  );
  return { ok: true };
}

/** On sign-out: this phone stops getting this person's pushes. */
async function unregisterDevice(user, body = {}) {
  const token = String(body.token || '').trim();
  if (!token) return { ok: true };
  await pool.query('DELETE FROM push_devices WHERE token = $1 AND user_id = $2', [token, user.id]);
  return { ok: true };
}

async function log(status, error) {
  await pool.query('INSERT INTO push_log (status, error) VALUES ($1, $2)', [status, error ? String(error).slice(0, 500) : null]).catch(() => {});
}

/**
 * Sends one push to every active owner phone of a store. Never throws.
 * data carries only ids, never the notice text beyond its title and body.
 */
async function sendToStoreOwners(tenantId, { title, body, data = {} }) {
  const account = serviceAccount();
  if (!account) return { sent: 0, reason: 'not_configured' };
  const devices = await pool.query(
    `SELECT d.token FROM push_devices d JOIN users u ON u.id = d.user_id
     WHERE d.tenant_id = $1 AND d.disabled_at IS NULL AND u.role = 'owner' AND u.is_active = TRUE`,
    [tenantId]
  );
  if (devices.rows.length === 0) return { sent: 0, reason: 'no_devices' };
  let token;
  try {
    token = await getAccessToken(account);
  } catch (err) {
    await log('failed', err.message);
    return { sent: 0, reason: err.message };
  }
  const stringData = Object.fromEntries(Object.entries(data).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
  let sent = 0;
  for (const { token: deviceToken } of devices.rows) {
    try {
      const res = await fetch(FCM_URL(account.project_id), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: deviceToken,
            notification: { title: String(title).slice(0, 120), body: String(body).slice(0, 240) },
            data: stringData,
            android: { priority: 'high', notification: { channel_id: 'sarisari_notices' } },
          },
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        sent += 1;
        await log('sent');
        continue;
      }
      const err = await res.json().catch(() => ({}));
      const code = err?.error?.details?.find?.((d) => d.errorCode)?.errorCode || err?.error?.status || `HTTP ${res.status}`;
      // The app was removed or the token replaced: stop sending to it.
      if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') {
        await pool.query('UPDATE push_devices SET disabled_at = NOW(), failure_reason = $2 WHERE token = $1', [deviceToken, code]);
      }
      await log('failed', code);
    } catch (e) {
      await log('failed', e.message);
    }
  }
  return { sent };
}

async function status() {
  const devices = await pool.query(`SELECT COUNT(*) FILTER (WHERE disabled_at IS NULL)::int AS active FROM push_devices`);
  if (!configured()) return { configured: false, devices: devices.rows[0].active, sent24h: 0, failed24h: 0 };
  const r = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE status = 'sent')::int AS sent, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
            (SELECT error FROM push_log WHERE status = 'failed' ORDER BY created_at DESC LIMIT 1) AS last_error
     FROM push_log WHERE created_at > NOW() - INTERVAL '24 hours'`
  );
  return { configured: true, devices: devices.rows[0].active, sent24h: r.rows[0].sent, failed24h: r.rows[0].failed, lastError: r.rows[0].last_error };
}

module.exports = { configured, registerDevice, unregisterDevice, sendToStoreOwners, status };
