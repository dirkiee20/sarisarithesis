// Starts the website with the backend unreachable and checks that public
// pages render, private areas stay closed and files are not exposed.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.BACKEND_API_URL = 'http://127.0.0.1:9'; // nothing listens here
process.env.DOWNLOAD_SIGNING_SECRET = 'test-download-secret';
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
  '/contact', '/login', '/register', '/forgot-password', '/reset-password?token=abc',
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

test('robots.txt keeps the portal and checkout out of search engines', async () => {
  const text = await (await get('/robots.txt')).text();
  assert.match(text, /Disallow: \/portal/);
  assert.match(text, /Disallow: \/checkout/);
});

test('portal needs a signed-in session', async () => {
  const res = await get('/portal');
  assert.ok([302, 303, 401].includes(res.status), `got ${res.status}`);
});

test('portal API needs a signed-in session', async () => {
  const res = await get('/api/bff/subscription');
  assert.equal(res.status, 401);
});

test('APK download without a ticket is refused', async () => {
  const res = await get('/downloads/sarisari-owner.apk');
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.code, 'DOWNLOAD_UNAUTHORIZED');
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
