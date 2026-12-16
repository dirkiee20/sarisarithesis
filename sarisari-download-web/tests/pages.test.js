// Starts the website with the backend unreachable and checks that public
// pages render, old sign-in pages redirect and files are not exposed.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.BACKEND_API_URL = 'http://127.0.0.1:9'; // nothing listens here
const { server } = require('../server');

let base;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

const get = (path, opts) => fetch(base + path, { redirect: 'manual', ...opts });

const PUBLIC_PAGES = [
  '/', '/product', '/features', '/pricing', '/downloads', '/changelog', '/help', '/faq',
  '/contact', '/register', '/welcome', '/checkout', '/forgot-password', '/reset-password?token=abc',
];

for (const path of PUBLIC_PAGES) {
  test(`public page ${path} renders`, async () => {
    const res = await get(path);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<title>[^<]+<\/title>/);
    assert.match(html, /design-system\.css/);
  });
}

test('health check answers', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
});

test('robots.txt keeps checkout and sign-up pages out of search engines', async () => {
  const text = await (await get('/robots.txt')).text();
  assert.match(text, /Disallow: \/checkout/);
  assert.match(text, /Disallow: \/register/);
});

test('the old sign-in and portal pages redirect to downloads', async () => {
  for (const path of ['/login', '/portal', '/portal/billing']) {
    const res = await get(path);
    assert.equal(res.status, 302, `${path} gave ${res.status}`);
    assert.equal(res.headers.get('location'), '/downloads');
  }
});

test('only checkout calls pass through to the backend', async () => {
  for (const path of ['/api/bff/subscription', '/api/bff/auth/me', '/api/bff/admin/users']) {
    const res = await get(path);
    assert.equal(res.status, 404, `${path} gave ${res.status}`);
  }
});

test('APK downloads need no sign-in', async () => {
  const res = await get('/downloads/sarisari-owner.apk');
  // 200 when the file is bundled, 302 when hosted elsewhere, 404 when no build exists yet.
  assert.ok([200, 302, 404].includes(res.status), `got ${res.status}`);
  assert.notEqual(res.status, 401);
  assert.notEqual(res.status, 403);
  await res.body?.cancel();
});

test('downloads page links straight to the installers', async () => {
  const html = await (await get('/downloads')).text();
  assert.doesNotMatch(html, /Sign In to Download/);
  assert.doesNotMatch(html, /\/portal/);
});

test('the downloads folder cannot be browsed directly', async () => {
  const res = await get('/downloads/anything.apk');
  assert.equal(res.status, 403);
});

test('path traversal does not reach server files', async () => {
  for (const path of ['/../server.js', '/%2e%2e/server.js', '/css/../../server.js']) {
    const res = await get(path);
    const text = await res.text();
    assert.ok(!text.includes('require(\'http\')') && !text.includes('createServer'), `${path} leaked source`);
  }
});

test('old prototype page is gone', async () => {
  const res = await get('/index.html');
  assert.notEqual(res.status, 200);
});

test('pages send basic security headers', async () => {
  const res = await get('/');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(res.headers.get('x-frame-options') || res.headers.get('content-security-policy'));
});

test('home, product and features show real app screens in phone frames', async () => {
  for (const path of ['/', '/product', '/features']) {
    const html = await (await get(path)).text();
    const shots = html.match(/src="\/img\/screens\/[a-z0-9-]+\.webp"/g) || [];
    assert.ok(shots.length >= 4, `${path} shows ${shots.length} screenshots`);
    // Every phone has a status bar above the screenshot and a navigation bar below it.
    const phones = html.match(/<div class="phone[ "]/g) || [];
    assert.equal(phones.length, shots.length, `${path}: phones and screenshots differ`);
    assert.equal((html.match(/class="phone-status/g) || []).length, shots.length);
    assert.equal((html.match(/class="phone-nav/g) || []).length, shots.length);
    assert.doesNotMatch(html, /product-showcase|Interactive preview/);
  }
});

test('every screenshot on the pages exists and is served as an image', async () => {
  const seen = new Set();
  for (const path of ['/', '/product', '/features']) {
    const html = await (await get(path)).text();
    for (const m of html.matchAll(/src="(\/img\/screens\/[a-z0-9-]+\.webp)"/g)) seen.add(m[1]);
  }
  for (const src of seen) {
    const res = await get(src);
    assert.equal(res.status, 200, `${src} gave ${res.status}`);
    assert.equal(res.headers.get('content-type'), 'image/webp');
    await res.body?.cancel();
  }
});

test('home page plans fall back to the standard prices when the backend is down', async () => {
  const html = await (await get('/')).text();
  assert.match(html, /₱299/);
  assert.match(html, /₱999/);
  assert.match(html, /href="\/register\?plan=pro"/);
});

test('Windows installers download without sign-in', async () => {
  for (const path of ['/downloads/sarisari-cashier-windows.exe', '/downloads/sarisari-owner-windows.exe']) {
    const res = await get(path);
    // 200 when the file is bundled, 302 when hosted elsewhere, 404 when no build exists yet.
    assert.ok([200, 302, 404].includes(res.status), `${path} got ${res.status}`);
    await res.body?.cancel();
  }
});

test('downloads page has the Windows apps', async () => {
  const html = await (await get('/downloads')).text();
  assert.match(html, /RetailPro for Windows/);
  assert.match(html, /Cashier for Windows/);
  assert.match(html, /Owner for Windows/);
  const catalog = await (await get('/api/releases')).json();
  assert.equal(catalog.apps.cashierWindows.platform, 'Windows');
  assert.equal(catalog.apps.ownerWindows.downloadPath, '/downloads/sarisari-owner-windows.exe');
});

test('a Windows download link turns on when its release link is set', async () => {
  process.env.CASHIER_WINDOWS_URL = 'https://example.com/SariSari-Pro-Cashier-Windows-Setup.exe';
  try {
    const res = await get('/downloads/sarisari-cashier-windows.exe');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), process.env.CASHIER_WINDOWS_URL);
    const html = await (await get('/downloads')).text();
    assert.match(html, /href="\/downloads\/sarisari-cashier-windows\.exe"/);
  } finally {
    delete process.env.CASHIER_WINDOWS_URL;
  }
});

test('Android download metadata matches each app version and the changelog', async () => {
  const { ANDROID_RELEASE } = require('../lib/apk-catalog');
  const catalog = await (await get('/api/releases')).json();
  for (const id of ['cashier', 'owner']) {
    const app = catalog.apps[id];
    assert.equal(app.version, ANDROID_RELEASE.version);
    assert.ok(app.downloadFilename.endsWith('-v' + ANDROID_RELEASE.version + '.apk'));
  }
  assert.ok((await (await get('/changelog')).text()).includes('Version ' + ANDROID_RELEASE.version));
});

test('Windows downloads use the GitHub release links by default', async () => {
  const { WINDOWS_RELEASE } = require('../lib/apk-catalog');
  const base = `https://github.com/dirkiee20/sarisarithesis/releases/download/v${WINDOWS_RELEASE.version}`;
  for (const [path, file] of [
    ['/downloads/sarisari-cashier-windows.exe', 'SariSari-Pro-Cashier-Windows-Setup.exe'],
    ['/downloads/sarisari-owner-windows.exe', 'SariSari-Pro-Owner-Windows-Setup.exe'],
  ]) {
    const res = await get(path);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), `${base}/${file}`);
  }
  const catalog = await (await get('/api/releases')).json();
  assert.equal(catalog.apps.cashierWindows.available, true);
  assert.equal(catalog.apps.ownerWindows.available, true);
});

test('the Download Center links to both web apps', async () => {
  const html = await (await get('/downloads')).text();
  assert.match(html, /id="web"/);
  assert.match(html, /href="https:\/\/sarisari-cashier-web-production\.up\.railway\.app"[^>]*target="_blank" rel="noopener"[^>]*>Open Cashier app in browser</);
  assert.match(html, /href="https:\/\/sarisari-owner-web-production\.up\.railway\.app"[^>]*target="_blank" rel="noopener"[^>]*>Open Owner app in browser</);
});

test('the home page points to the web apps', async () => {
  const html = await (await get('/')).text();
  assert.match(html, /href="\/downloads#web"/);
});

test('web app links fall back to the live addresses on a bad setting', () => {
  const { cleanUrl } = require('../lib/pages/web-apps');
  assert.equal(cleanUrl('https://example.test/', 'x'), 'https://example.test');
  assert.equal(cleanUrl('javascript:alert(1)', 'https://fallback.test'), 'https://fallback.test');
  assert.equal(cleanUrl('', 'https://fallback.test'), 'https://fallback.test');
});
