// Browser origins: the hosted web apps and the sites in CORS_ORIGINS are let
// in, and nobody else is.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOriginChecker, parseOriginList } = require('../src/config/cors');
const { startServer } = require('./helpers');

const CASHIER = 'https://sarisari-cashier-web-production.up.railway.app';
const OWNER = 'https://sarisari-owner-web-production.up.railway.app';

test('CORS_ORIGINS entries are trimmed to plain origins', () => {
  assert.deepEqual(
    parseOriginList(` ${CASHIER}/ , ${OWNER.toUpperCase()}/login,,not a url, ftp://x.example `),
    [CASHIER, OWNER]
  );
});

test('the hosted web apps pass in production without any setting', () => {
  const allowed = createOriginChecker({ NODE_ENV: 'production' });
  assert.equal(allowed(CASHIER), true);
  assert.equal(allowed(OWNER), true);
  assert.equal(allowed('http://localhost:4321'), false);
});

test('only listed origins pass in production', () => {
  const EXTRA = 'https://admin.example.com';
  const allowed = createOriginChecker({ NODE_ENV: 'production', CORS_ORIGINS: `${EXTRA}/` });
  assert.equal(allowed(EXTRA), true);
  assert.equal(allowed('https://evil.up.railway.app'), false);
  assert.equal(allowed(`${CASHIER}.evil.example`), false);
  assert.equal(allowed('http://192.168.1.5:3000'), false);
  assert.equal(createOriginChecker({ NODE_ENV: 'production' })(EXTRA), false);
});

test('the server answers a web app preflight only for a listed origin', async () => {
  const LISTED = 'https://web.example.com';
  const server = await startServer({ CORS_ORIGINS: `${LISTED}/` });
  try {
    const preflight = (origin) =>
      fetch(`${server.base}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,content-type',
        },
      });

    const ok = await preflight(LISTED);
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('access-control-allow-origin'), LISTED);
    assert.match(ok.headers.get('access-control-allow-headers') || '', /authorization/i);

    const hosted = await preflight(OWNER);
    assert.equal(hosted.headers.get('access-control-allow-origin'), OWNER);

    const other = await preflight('https://evil.example.com');
    assert.equal(other.headers.get('access-control-allow-origin'), null);
  } finally {
    server.stop();
  }
});
