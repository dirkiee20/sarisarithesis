const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { PORT, HOST, PATHS, SITE_URL } = require('./lib/env');
const { APPS, resolveApkSource, getReleaseMetadata, verifyDownloadTicket } = require('./lib/apk-catalog');
const {
  setAuthCookies,
  clearAuthCookies,
  callBackend,
  callAuthenticatedBackend,
  fetchPublicPlans,
  fetchPublicPolicies,
} = require('./lib/bff');
const { renderDocument } = require('./lib/layout');
const publicPages = require('./lib/pages/public-pages');
const commercePages = require('./lib/pages/commerce-pages');
const portalPages = require('./lib/pages/portal-pages');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function setSecurityHeaders(res, { noIndex = false } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (noIndex) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  setSecurityHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendHtml(res, statusCode, html, { noIndex = false } = {}) {
  setSecurityHeaders(res, { noIndex });
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': noIndex ? 'no-store' : 'no-cache',
    'Content-Length': Buffer.byteLength(html),
  });
  res.end(html);
}

function sendText(res, statusCode, contentType, body) {
  setSecurityHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': 'public, max-age=3600',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function parseByteRange(rangeHeader, totalSize) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;

  const startStr = match[1];
  const endStr = match[2];

  let start;
  let end;
  if (startStr === '' && endStr !== '') {
    const suffixLength = Number(endStr);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    end = endStr === '' ? totalSize - 1 : Number(endStr);
  }

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end >= totalSize ||
    start > end
  ) {
    return null;
  }

  return { start, end };
}

function serveAuthorizedApk(req, res, appConfig, query) {
  const ticket = query.get('ticket');
  const check = verifyDownloadTicket(ticket, appConfig.id);
  if (!check.valid) {
    sendJson(res, 403, {
      error: check.reason,
      code: 'DOWNLOAD_UNAUTHORIZED',
      loginUrl: '/login?next=/downloads',
    });
    return;
  }

  const source = resolveApkSource(appConfig);
  setSecurityHeaders(res, { noIndex: true });

  if (source.type === 'redirect') {
    res.writeHead(302, {
      Location: source.url,
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }

  if (source.type !== 'file') {
    sendJson(res, 404, {
      error: `${appConfig.name} APK is not currently available on the server.`,
    });
    return;
  }

  const totalSize = source.sizeBytes;
  const baseHeaders = {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="${appConfig.downloadFilename}"`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const parsed = parseByteRange(rangeHeader, totalSize);
    if (!parsed) {
      res.writeHead(416, {
        ...baseHeaders,
        'Content-Range': `bytes */${totalSize}`,
      });
      res.end();
      return;
    }

    const chunkSize = parsed.end - parsed.start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
      'Content-Length': chunkSize,
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(source.filePath, {
      start: parsed.start,
      end: parsed.end,
    });
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': totalSize,
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(source.filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

function serveStaticFile(req, res, pathname) {
  if (pathname.startsWith('/downloads/')) {
    sendJson(res, 403, { error: 'Direct file access is disabled.' });
    return true;
  }

  const safeRelative = pathname.replace(/^\/+/, '');
  if (!safeRelative) return false;

  const resolved = path.resolve(PATHS.publicDir, safeRelative);
  if (!resolved.startsWith(PATHS.publicDir + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return true;
  }

  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return false;
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(resolved);

  setSecurityHeaders(res);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': 'public, max-age=3600',
  });

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  fs.createReadStream(resolved).pipe(res);
  return true;
}

async function getCurrentSessionUser(req, res) {
  try {
    const result = await callAuthenticatedBackend(req, res, '/api/auth/me');
    if (result.ok && result.data?.user) {
      return result.data.user;
    }
  } catch {
    // Backend unavailable or unauthenticated
  }
  return null;
}

async function handleBffApi(req, res, pathname, query) {
  if (pathname === '/api/bff/public/plans' && req.method === 'GET') {
    const plans = await fetchPublicPlans();
    return sendJson(res, plans ? 200 : 503, plans || { error: 'Plans unavailable' });
  }

  if (pathname === '/api/bff/public/policies' && req.method === 'GET') {
    const policies = await fetchPublicPolicies();
    return sendJson(res, policies ? 200 : 503, policies || { error: 'Policies unavailable' });
  }

  if (pathname === '/api/bff/public/support' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await callBackend('/api/public/support', { method: 'POST', body });
    return sendJson(res, result.status, result.data);
  }

  if (pathname === '/api/bff/public/analytics' && req.method === 'POST') {
    const body = await readJsonBody(req);
    try {
      await callBackend('/api/public/analytics', { method: 'POST', body });
    } catch {
      // Ignore analytics failures when backend offline
    }
    setSecurityHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname === '/api/bff/auth/login' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await callBackend('/api/auth/login', {
      method: 'POST',
      body,
      headers: { 'User-Agent': req.headers['user-agent'] || 'SariSari Web' },
    });
    if (result.ok && result.data?.accessToken) {
      setAuthCookies(res, result.data.accessToken, result.data.refreshToken);
      const { accessToken: _a, refreshToken: _r, ...safePayload } = result.data;
      return sendJson(res, result.status, safePayload);
    }
    return sendJson(res, result.status, result.data);
  }

  if (pathname === '/api/bff/auth/register' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await callBackend('/api/auth/register', {
      method: 'POST',
      body,
      headers: { 'User-Agent': req.headers['user-agent'] || 'SariSari Web' },
    });
    if (result.ok && result.data?.accessToken) {
      setAuthCookies(res, result.data.accessToken, result.data.refreshToken);
      const { accessToken: _a, refreshToken: _r, ...safePayload } = result.data;
      return sendJson(res, result.status, safePayload);
    }
    return sendJson(res, result.status, result.data);
  }

  if (pathname === '/api/bff/auth/logout' && req.method === 'POST') {
    await callAuthenticatedBackend(req, res, '/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    clearAuthCookies(res);
    return sendJson(res, 200, { message: 'Signed out' });
  }

  if (pathname === '/api/bff/auth/forgot-password' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await callBackend('/api/auth/forgot-password', { method: 'POST', body });
    return sendJson(res, result.status, result.data);
  }

  if (pathname === '/api/bff/auth/reset-password' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await callBackend('/api/auth/reset-password', { method: 'POST', body });
    return sendJson(res, result.status, result.data);
  }

  const backendPath =
    pathname.replace(/^\/api\/bff/, '/api') +
    (query.toString() ? `?${query.toString()}` : '');
  const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJsonBody(req) : undefined;
  const result = await callAuthenticatedBackend(req, res, backendPath, {
    method: req.method,
    body,
    headers: { 'User-Agent': req.headers['user-agent'] || 'SariSari Web' },
  });
  return sendJson(res, result.status, result.data);
}

const PORTAL_SECTIONS = {
  '/portal': 'overview',
  '/portal/subscription': 'subscription',
  '/portal/billing': 'billing',
  '/portal/downloads': 'downloads',
  '/portal/devices': 'devices',
  '/portal/settings': 'settings',
  '/portal/security': 'security',
  '/portal/support': 'support',
};

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(requestUrl.pathname).replace(/\/+$/, '') || '/';
  const query = requestUrl.searchParams;

  try {
    if (pathname === '/health') {
      return sendJson(res, 200, {
        status: 'ok',
        app: 'SariSari Pro Commercial Website & Download Center',
        timestamp: new Date().toISOString(),
      });
    }

    if (pathname === '/robots.txt') {
      return sendText(
        res,
        200,
        'text/plain; charset=utf-8',
        `User-agent: *\nAllow: /\nDisallow: /portal\nDisallow: /checkout\nDisallow: /login\nDisallow: /register\nDisallow: /forgot-password\nDisallow: /reset-password\nDisallow: /api/\nSitemap: ${SITE_URL}/sitemap.xml\n`
      );
    }

    if (pathname === '/sitemap.xml') {
      const publicRoutes = [
        '/',
        '/product',
        '/features',
        '/pricing',
        '/downloads',
        '/changelog',
        '/help',
        '/faq',
        '/contact',
        '/legal/privacy',
        '/legal/terms',
        '/legal/subscription-policy',
      ];
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${publicRoutes
        .map((r) => `  <url><loc>${SITE_URL}${r}</loc></url>`)
        .join('\n')}\n</urlset>\n`;
      return sendText(res, 200, 'application/xml; charset=utf-8', xml);
    }

    if (pathname === '/api/releases/catalog' || pathname === '/api/releases') {
      const [cashier, owner] = await Promise.all([
        getReleaseMetadata(APPS.cashier),
        getReleaseMetadata(APPS.owner),
      ]);
      return sendJson(res, 200, { apps: { cashier, owner } });
    }

    if (pathname === '/downloads/sarisari-cashier.apk') {
      return serveAuthorizedApk(req, res, APPS.cashier, query);
    }

    if (pathname === '/downloads/sarisari-owner.apk') {
      return serveAuthorizedApk(req, res, APPS.owner, query);
    }

    if (pathname.startsWith('/api/bff/')) {
      return await handleBffApi(req, res, pathname, query);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    if (pathname !== '/' && serveStaticFile(req, res, pathname)) {
      return;
    }

    const user = await getCurrentSessionUser(req, res);

    if (pathname === '/') {
      const plansData = await fetchPublicPlans();
      const html = renderDocument({
        title: 'SariSari Pro — Offline POS & Live Owner Analytics for Sari-Sari Stores',
        description: 'Official SariSari Pro software platform. Compare plans, subscribe, manage your store account, and download the Cashier and Owner Android apps.',
        canonicalPath: '/',
        currentPath: pathname,
        user,
        structuredData: {
          '@context': 'https://schema.org',
          '@type': 'SoftwareApplication',
          name: 'SariSari Pro',
          operatingSystem: 'Android',
          applicationCategory: 'BusinessApplication',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'PHP' },
        },
        bodyHtml: publicPages.renderHomePage({ plansData }),
      });
      return sendHtml(res, 200, html);
    }

    if (pathname === '/product') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Product Overview — SariSari Pro',
          description: 'How the SariSari Pro Cashier app, Owner app, and summary-only cloud sync work together.',
          canonicalPath: '/product',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderProductPage(),
        })
      );
    }

    if (pathname === '/features') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Features — SariSari Pro',
          description: 'Barcode POS checkout, utang ledger, multi-branch control, expenses, and AI restock insights.',
          canonicalPath: '/features',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderFeaturesPage(),
        })
      );
    }

    if (pathname === '/pricing') {
      const plansData = await fetchPublicPlans();
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Pricing & Plans — SariSari Pro',
          description: 'Compare Free, Pro, and Enterprise plans with VAT-inclusive PHP billing and transparent limits.',
          canonicalPath: '/pricing',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderPricingPage({ plansData, user }),
        })
      );
    }

    if (pathname === '/downloads') {
      const [cashier, owner] = await Promise.all([
        getReleaseMetadata(APPS.cashier),
        getReleaseMetadata(APPS.owner),
      ]);
      let entitlement = null;
      if (user) {
        const entRes = await callAuthenticatedBackend(req, res, '/api/releases/entitlement').catch(() => null);
        entitlement = entRes?.ok ? entRes.data?.entitlement : null;
      }
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Download Center — SariSari Pro Android APKs',
          description: 'Download authorized Android APK installers for SariSari Pro Cashier and Owner apps.',
          canonicalPath: '/downloads',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderDownloadsPage({
            releases: { cashier, owner },
            user,
            entitlement,
          }),
        })
      );
    }

    if (pathname === '/changelog') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Changelog & Release Notes — SariSari Pro',
          description: 'Release history and improvements for SariSari Pro Cashier and Owner apps.',
          canonicalPath: '/changelog',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderChangelogPage(),
        })
      );
    }

    if (pathname === '/help') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Help Center — SariSari Pro',
          description: 'Guides and support documentation for SariSari Pro.',
          canonicalPath: '/help',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderHelpPage(),
        })
      );
    }

    if (pathname === '/faq') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Frequently Asked Questions — SariSari Pro',
          description: 'Answers about plans, VAT pricing, offline mode, and Android APK installation.',
          canonicalPath: '/faq',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderFaqPage(),
        })
      );
    }

    if (pathname === '/contact') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Contact Support — SariSari Pro',
          description: 'Contact the SariSari Pro team for billing, account, or installation assistance.',
          canonicalPath: '/contact',
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderContactPage({ user }),
        })
      );
    }

    if (pathname === '/legal/privacy' || pathname === '/legal/terms' || pathname === '/legal/subscription-policy') {
      const policies = await fetchPublicPolicies();
      const kind =
        pathname === '/legal/privacy'
          ? 'privacy'
          : pathname === '/legal/terms'
            ? 'terms'
            : 'subscription';
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Legal — SariSari Pro',
          description: 'SariSari Pro policies and terms.',
          canonicalPath: pathname,
          currentPath: pathname,
          user,
          bodyHtml: publicPages.renderLegalPage({ kind, policies }),
        })
      );
    }

    if (pathname === '/login') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Sign In — SariSari Pro',
          description: 'Sign in to your SariSari Pro account.',
          canonicalPath: '/login',
          noIndex: true,
          currentPath: pathname,
          user,
          bodyHtml: commercePages.renderLoginPage({ query }),
        }),
        { noIndex: true }
      );
    }

    if (pathname === '/register') {
      const plansData = await fetchPublicPlans();
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Create Account — SariSari Pro',
          description: 'Register a SariSari Pro store account.',
          canonicalPath: '/register',
          noIndex: true,
          currentPath: pathname,
          user,
          bodyHtml: commercePages.renderRegisterPage({ query, plansData }),
        }),
        { noIndex: true }
      );
    }

    if (pathname === '/forgot-password') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Forgot Password — SariSari Pro',
          description: 'Recover access to your SariSari Pro account.',
          canonicalPath: '/forgot-password',
          noIndex: true,
          currentPath: pathname,
          user,
          bodyHtml: commercePages.renderForgotPasswordPage(),
        }),
        { noIndex: true }
      );
    }

    if (pathname === '/reset-password') {
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Reset Password — SariSari Pro',
          description: 'Set a new password for your SariSari Pro account.',
          canonicalPath: '/reset-password',
          noIndex: true,
          currentPath: pathname,
          user,
          bodyHtml: commercePages.renderResetPasswordPage({ query }),
        }),
        { noIndex: true }
      );
    }

    if (pathname === '/checkout') {
      const plansData = await fetchPublicPlans();
      return sendHtml(
        res,
        200,
        renderDocument({
          title: 'Checkout — SariSari Pro',
          description: 'Complete your SariSari Pro subscription checkout.',
          canonicalPath: '/checkout',
          noIndex: true,
          currentPath: pathname,
          user,
          bodyHtml: commercePages.renderCheckoutPage({ query, user, plansData }),
          pageScript: '/js/checkout.js',
        }),
        { noIndex: true }
      );
    }

    if (PORTAL_SECTIONS[pathname]) {
      return sendHtml(
        res,
        user ? 200 : 401,
        renderDocument({
          title: 'Customer Portal — SariSari Pro',
          description: 'Manage your SariSari Pro subscription, billing, devices, and downloads.',
          canonicalPath: pathname,
          noIndex: true,
          currentPath: pathname,
          user,
          bodyHtml: portalPages.renderPortalPage({
            activeSection: PORTAL_SECTIONS[pathname],
            user,
          }),
          pageScript: '/js/portal.js',
        }),
        { noIndex: true }
      );
    }

    return sendHtml(
      res,
      404,
      renderDocument({
        title: 'Page Not Found — SariSari Pro',
        description: 'The requested page could not be found.',
        canonicalPath: pathname,
        noIndex: true,
        currentPath: pathname,
        user,
        bodyHtml: `<section class="auth-shell"><div class="auth-card" style="text-align:center;"><h1>404 &mdash; Page not found</h1><p class="form-hint" style="margin-top:8px;">The page you requested does not exist.</p><a href="/" class="btn btn-primary" style="margin-top:20px;">Back to Homepage</a></div></section>`,
      }),
      { noIndex: true }
    );
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Internal server error' });
    } else {
      res.end();
    }
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('==========================================');
    console.log('   SARISARI PRO COMMERCIAL WEB PLATFORM');
    console.log('==========================================');
    console.log(`Listening on http://localhost:${PORT}`);
    console.log(`Cashier APK: ${resolveApkSource(APPS.cashier).type}`);
    console.log(`Owner APK:   ${resolveApkSource(APPS.owner).type}`);
    console.log('');
  });
}

module.exports = { server, APPS, resolveApkSource };
