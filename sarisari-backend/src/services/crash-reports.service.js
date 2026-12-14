const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');

const APPS = new Set(['owner', 'cashier']);
const PLATFORMS = new Set(['android', 'ios', 'web', 'windows', 'macos', 'linux']);

const clip = (value, max) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
};

// Long numbers and tokens can carry personal data or secrets; crash reports
// never need them.
function scrub(text) {
  if (!text) return text;
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [removed]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]+/g, '[token removed]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email removed]')
    .replace(/\b\d{9,}\b/g, '[number removed]');
}

/**
 * The same crash from many phones groups under one fingerprint: the app, the
 * error's first line without numbers, and the first frame of app code.
 */
function fingerprint(app, message, stack) {
  const firstLine = String(message).split('\n')[0].replace(/\d+/g, '#').slice(0, 200);
  const frame =
    String(stack || '')
      .split('\n')
      .find((l) => /package:sarisari|lib\//.test(l)) || '';
  const frameKey = frame.replace(/:\d+(:\d+)?\)?\s*$/, '').trim().slice(0, 200);
  return crypto.createHash('sha1').update(`${app}|${firstLine}|${frameKey}`).digest('hex').slice(0, 16);
}

/** Who sent it, when the app was signed in. Never required. */
async function reporter(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return {};
  try {
    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    if (!decoded?.userId || decoded.type === 'platform_admin') return {};
    const r = await pool.query('SELECT id, tenant_id FROM users WHERE id = $1', [decoded.userId]);
    return r.rows[0] ? { userId: r.rows[0].id, tenantId: r.rows[0].tenant_id } : {};
  } catch {
    // An expired sign-in still lets the crash through, without a name on it.
    return {};
  }
}

function validate(body) {
  const app = clip(body?.app, 20);
  const message = clip(body?.message, 1000);
  if (!app || !APPS.has(app)) return { error: 'app must be owner or cashier' };
  if (!message) return { error: 'message is required' };
  const platform = clip(body?.platform, 20)?.toLowerCase();
  return {
    report: {
      app,
      message: scrub(message),
      stack: scrub(clip(body?.stack, 8000)),
      appVersion: clip(body?.appVersion, 40),
      platform: platform && PLATFORMS.has(platform) ? platform : 'other',
      fatal: body?.fatal === true,
    },
  };
}

async function record(req) {
  const { report, error } = validate(req.body);
  if (error) return { error };
  const who = await reporter(req);
  const print = fingerprint(report.app, report.message, report.stack);
  await pool.query(
    `INSERT INTO app_crashes (app, app_version, platform, fatal, message, stack, fingerprint, tenant_id, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [report.app, report.appVersion, report.platform, report.fatal, report.message, report.stack, print,
      who.tenantId || null, who.userId || null]
  );
  return { fingerprint: print };
}

/** For System Health: crashes grouped, newest first, and the latest reports. */
async function overview({ days = 7 } = {}) {
  const span = Math.min(Math.max(parseInt(days, 10) || 7, 1), 30);
  const groups = await pool.query(
    `SELECT fingerprint, app, MAX(message) AS message,
            COUNT(*)::int AS count,
            COUNT(DISTINCT COALESCE(user_id::text, id::text))::int AS people,
            COUNT(DISTINCT tenant_id)::int AS stores,
            BOOL_OR(fatal) AS fatal,
            ARRAY_REMOVE(ARRAY_AGG(DISTINCT app_version), NULL) AS versions,
            ARRAY_AGG(DISTINCT platform) AS platforms,
            MIN(created_at) AS first_at, MAX(created_at) AS last_at
     FROM app_crashes WHERE created_at > NOW() - make_interval(days => $1)
     GROUP BY fingerprint, app ORDER BY MAX(created_at) DESC LIMIT 50`,
    [span]
  );
  const latest = await pool.query(
    `SELECT c.id, c.app, c.app_version, c.platform, c.fatal, c.message, c.stack, c.fingerprint, c.created_at,
            t.business_name
     FROM app_crashes c LEFT JOIN tenants t ON t.id = c.tenant_id
     ORDER BY c.created_at DESC LIMIT 50`
  );
  const totals = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS last_24h,
            COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '1 hour')::int AS last_hour,
            COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours' AND app = 'owner')::int AS owner_24h,
            COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours' AND app = 'cashier')::int AS cashier_24h
     FROM app_crashes WHERE created_at > NOW() - INTERVAL '24 hours'`
  );
  return { days: span, totals: totals.rows[0], groups: groups.rows, latest: latest.rows };
}

module.exports = { record, overview, fingerprint, scrub, validate };
