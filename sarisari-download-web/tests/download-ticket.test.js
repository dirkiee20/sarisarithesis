// Signed APK download tickets: the backend signs, this website verifies.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

process.env.DOWNLOAD_SIGNING_SECRET = 'test-download-secret';
const { verifyDownloadTicket } = require('../lib/apk-catalog');

// Same format as signDownloadTicket in sarisari-backend/src/routes/releases.routes.js
function sign(payload, secret = process.env.DOWNLOAD_SIGNING_SECRET) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

const inFiveMinutes = () => Math.floor(Date.now() / 1000) + 300;

test('accepts a fresh ticket for the right app', () => {
  const result = verifyDownloadTicket(sign({ app: 'owner', exp: inFiveMinutes() }), 'owner');
  assert.equal(result.valid, true);
  assert.equal(result.payload.app, 'owner');
});

test('rejects a ticket issued for the other app', () => {
  const result = verifyDownloadTicket(sign({ app: 'cashier', exp: inFiveMinutes() }), 'owner');
  assert.equal(result.valid, false);
  assert.match(result.reason, /does not match/);
});

test('rejects an expired ticket', () => {
  const result = verifyDownloadTicket(sign({ app: 'owner', exp: Math.floor(Date.now() / 1000) - 1 }), 'owner');
  assert.equal(result.valid, false);
  assert.match(result.reason, /expired/);
});

test('rejects a ticket signed with another secret', () => {
  const result = verifyDownloadTicket(sign({ app: 'owner', exp: inFiveMinutes() }, 'wrong-secret'), 'owner');
  assert.equal(result.valid, false);
  assert.match(result.reason, /signature/);
});

test('rejects a ticket whose payload was edited after signing', () => {
  const [, sig] = sign({ app: 'owner', exp: inFiveMinutes() }).split('.');
  const forged = Buffer.from(JSON.stringify({ app: 'owner', exp: inFiveMinutes() + 86400 })).toString('base64url');
  assert.equal(verifyDownloadTicket(`${forged}.${sig}`, 'owner').valid, false);
});

test('rejects missing and malformed tickets', () => {
  assert.equal(verifyDownloadTicket(undefined, 'owner').valid, false);
  assert.equal(verifyDownloadTicket('', 'owner').valid, false);
  assert.equal(verifyDownloadTicket('no-dot-here', 'owner').valid, false);
  assert.equal(verifyDownloadTicket('a.b.c', 'owner').valid, false);
});
