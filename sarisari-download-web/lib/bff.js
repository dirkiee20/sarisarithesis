const fs = require('node:fs');
const { BACKEND_API_URL, PATHS } = require('./env');

const ACCESS_COOKIE = 'ss_access';
const REFRESH_COOKIE = 'ss_refresh';

function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
  }
  return map;
}

function buildCookieString(name, value, maxAgeSeconds) {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (process.env.NODE_ENV === 'production') {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

function setAuthCookies(res, accessToken, refreshToken) {
  const cookies = [];
  if (accessToken) {
    cookies.push(buildCookieString(ACCESS_COOKIE, accessToken, 60 * 60));
  }
  if (refreshToken) {
    cookies.push(buildCookieString(REFRESH_COOKIE, refreshToken, 7 * 24 * 60 * 60));
  }
  if (cookies.length > 0) {
    res.setHeader('Set-Cookie', cookies);
  }
}

function clearAuthCookies(res) {
  res.setHeader('Set-Cookie', [
    buildCookieString(ACCESS_COOKIE, '', 0),
    buildCookieString(REFRESH_COOKIE, '', 0),
  ]);
}

async function callBackend(pathname, { method = 'GET', body, token, headers = {} } = {}) {
  const url = `${BACKEND_API_URL}${pathname}`;
  const reqHeaders = {
    Accept: 'application/json',
    ...headers,
  };
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function callAuthenticatedBackend(req, res, pathname, options = {}) {
  const cookies = parseCookies(req.headers.cookie);
  let accessToken = cookies[ACCESS_COOKIE];
  const refreshToken = cookies[REFRESH_COOKIE];

  if (!accessToken && !refreshToken) {
    return { ok: false, status: 401, data: { error: 'Not signed in' } };
  }

  if (accessToken) {
    const first = await callBackend(pathname, { ...options, token: accessToken });
    if (first.status !== 401 || !refreshToken) {
      return first;
    }
  }

  if (!refreshToken) {
    clearAuthCookies(res);
    return { ok: false, status: 401, data: { error: 'Session expired' } };
  }

  const refreshed = await callBackend('/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken },
  });

  if (!refreshed.ok || !refreshed.data?.accessToken) {
    clearAuthCookies(res);
    return { ok: false, status: 401, data: { error: 'Session expired. Please sign in again.' } };
  }

  accessToken = refreshed.data.accessToken;
  setAuthCookies(res, accessToken, refreshed.data.refreshToken || refreshToken);
  return callBackend(pathname, { ...options, token: accessToken });
}

function readAuthoritativeFallbackPlans() {
  if (!fs.existsSync(PATHS.backendPlansFile) || !fs.existsSync(PATHS.backendPoliciesFile)) {
    return null;
  }
  const { PLANS, TIERS, planMatrix } = require(PATHS.backendPlansFile);
  const {
    BILLING_POLICY,
    DEFAULT_TAX_SETTINGS,
    PENALTY_ACTIONS,
    TAX_TYPES,
    VIOLATION_RULES,
  } = require(PATHS.backendPoliciesFile);

  const matrix = planMatrix();
  return {
    plansPayload: {
      currency: 'PHP',
      vatIncluded: DEFAULT_TAX_SETTINGS.subscriptionPricesIncludeVat,
      vatMode: DEFAULT_TAX_SETTINGS.subscriptionVatMode,
      vatRate: DEFAULT_TAX_SETTINGS.vatRate,
      plans: TIERS.map((tier) => ({
        ...PLANS[tier],
        annualTotal: PLANS[tier].monthlyPrice * 12,
        monthlyTotal: Math.round(PLANS[tier].monthlyPrice * (100 + DEFAULT_TAX_SETTINGS.vatRate)) / 100,
        vatMode: DEFAULT_TAX_SETTINGS.subscriptionVatMode,
        vatIncluded: DEFAULT_TAX_SETTINGS.subscriptionPricesIncludeVat,
        vatRate: DEFAULT_TAX_SETTINGS.vatRate,
      })),
      categories: matrix.categories,
      billingPolicy: BILLING_POLICY,
    },
    policiesPayload: {
      billing: BILLING_POLICY,
      violations: VIOLATION_RULES.map((rule) => ({
        ...rule,
        penalties: rule.penalties.map((key) => PENALTY_ACTIONS[key].label),
      })),
      taxTypes: TAX_TYPES,
      taxDefaults: {
        subscriptionPricesIncludeVat: DEFAULT_TAX_SETTINGS.subscriptionPricesIncludeVat,
        vatRate: DEFAULT_TAX_SETTINGS.vatRate,
      },
    },
  };
}

async function fetchPublicPlans() {
  try {
    const res = await callBackend('/api/public/plans');
    if (res.ok && res.data?.plans) return res.data;
  } catch {
    // Fallback to shared monorepo config when backend server is offline
  }
  const fallback = readAuthoritativeFallbackPlans();
  return fallback ? fallback.plansPayload : null;
}

async function fetchPublicPolicies() {
  try {
    const res = await callBackend('/api/public/policies');
    if (res.ok && res.data?.billing) return res.data;
  } catch {
    // Fallback to shared monorepo config when backend server is offline
  }
  const fallback = readAuthoritativeFallbackPlans();
  return fallback ? fallback.policiesPayload : null;
}

module.exports = {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  parseCookies,
  setAuthCookies,
  clearAuthCookies,
  callBackend,
  callAuthenticatedBackend,
  fetchPublicPlans,
  fetchPublicPolicies,
};
