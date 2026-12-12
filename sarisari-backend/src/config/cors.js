// Which browser origins may call the API.
//
// Local development addresses and the hosted cashier and owner web apps are
// always allowed. Other live sites are added with the CORS_ORIGINS variable:
// a comma-separated list of full origins, for example
//   CORS_ORIGINS=https://admin.example.com,https://other.example.com
// Only exact origins are accepted; there are no wildcards.

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:4000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
  'http://127.0.0.1:4000',
  'http://127.0.0.1:5173',
];

// The cashier and owner web apps hosted on Railway, always allowed.
const HOSTED_WEB_APP_ORIGINS = [
  'https://sarisari-cashier-web-production.up.railway.app',
  'https://sarisari-owner-web-production.up.railway.app',
];

// A browser sends the origin as scheme://host[:port] in lower case with no
// path or trailing slash. Entries pasted with a slash or a path at the end,
// or in mixed case, are trimmed to that form so they still match.
function normalizeOrigin(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin.toLowerCase();
  } catch (_error) {
    return null;
  }
}

function parseOriginList(value) {
  return String(value || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
}

function isPrivateDevOrigin(origin, nodeEnv) {
  if (nodeEnv === 'production') return false;

  try {
    const { protocol, hostname, port } = new URL(origin);
    const allowedPort = ['3000', '3001', '4000', '5173'].includes(port);
    const isPrivateAddress =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname);

    return protocol === 'http:' && allowedPort && isPrivateAddress;
  } catch (_error) {
    return false;
  }
}

function createOriginChecker(env = process.env) {
  const allowed = new Set([
    ...DEFAULT_ALLOWED_ORIGINS,
    ...HOSTED_WEB_APP_ORIGINS,
    ...parseOriginList(env.CORS_ORIGINS),
  ]);
  return function isAllowedOrigin(origin) {
    return allowed.has(origin) || isPrivateDevOrigin(origin, env.NODE_ENV);
  };
}

module.exports = {
  DEFAULT_ALLOWED_ORIGINS,
  HOSTED_WEB_APP_ORIGINS,
  createOriginChecker,
  normalizeOrigin,
  parseOriginList,
};
