// Email through Brevo's HTTP API (the free option that needs no domain).
// Brevo goes to a stand-in server here.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client, sql, registerStore, adminToken } = require('./helpers');

let server, api, admin, stub;
const emails = [];
let failNext = null;

test.before(async () => {
  stub = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url !== '/v3/smtp/email') {
        res.statusCode = 404;
        return res.end('{}');
      }
      if (failNext) {
        res.statusCode = failNext.status;
        const reply = failNext.body;
        failNext = null;
        return res.end(JSON.stringify(reply));
      }
      emails.push({ apiKey: req.headers['api-key'], ...JSON.parse(body) });
      res.statusCode = 201;
      res.end(JSON.stringify({ messageId: `<brevo-${emails.length}@smtp-relay.mailin.fr>` }));
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  server = await startServer({
    BREVO_API_KEY: 'xkeysib-test',
    EMAIL_FROM: 'RetailPro <retailpro.owner@gmail.com>',
    EMAIL_REPLY_TO: 'help@retailpro.test',
    EMAIL_API_URL: `http://127.0.0.1:${stub.address().port}/v3/smtp/email`,
  });
  api = client(server.base);
  admin = await adminToken(api);
});

test.after(async () => {
  await server?.stop();
  await new Promise((r) => stub.close(r));
});

test('forgot password emails the reset link through Brevo', async () => {
  const owner = await registerStore(api, 'Brevo');
  const before = emails.length;
  const r = await api('POST', '/api/auth/forgot-password', { body: { email: owner.email } });
  assert.equal(r.status, 200);
  assert.equal(r.data.delivery, 'email');

  const mail = emails.slice(before).find((m) => m.to[0].email === owner.email);
  assert.ok(mail, 'emailed to the owner');
  assert.equal(mail.apiKey, 'xkeysib-test');
  assert.deepEqual(mail.sender, { name: 'RetailPro', email: 'retailpro.owner@gmail.com' });
  assert.deepEqual(mail.replyTo, { email: 'help@retailpro.test' });
  assert.equal(mail.subject, 'Reset your RetailPro password');
  assert.match(mail.textContent, /https:\/\/website\.test\/reset-password\?token=[0-9a-f]{64}/);
  assert.match(mail.textContent, /30 minutes/);
  assert.match(mail.htmlContent, /<a href="https:\/\/website\.test\/reset-password\?token=/);

  const logged = await sql(`SELECT status, provider_id FROM email_log WHERE recipient = $1`, [owner.email]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].status, 'sent');
  assert.match(logged[0].provider_id, /^<brevo-/);
  const tickets = await sql(`SELECT 1 FROM support_requests WHERE email = $1`, [owner.email]);
  assert.equal(tickets.length, 0);

  // The emailed link works.
  const token = mail.textContent.match(/token=([0-9a-f]{64})/)[1];
  const reset = await api('POST', '/api/auth/reset-password', { body: { token, newPassword: 'brevo789' } });
  assert.equal(reset.status, 200);
});

test('if Brevo refuses the email, the request reaches the Support inbox', async () => {
  const owner = await registerStore(api, 'BrevoDown');
  failNext = { status: 401, body: { code: 'unauthorized', message: 'Unable to send email. Your SMTP account is not yet activated.' } };
  const r = await api('POST', '/api/auth/forgot-password', { body: { email: owner.email } });
  assert.equal(r.status, 200);
  assert.equal(r.data.delivery, 'email', 'the reply never says whether the account exists');

  const [ticket] = await sql(
    `SELECT message, contact_phone FROM support_requests WHERE email = $1 AND topic = 'password_reset'`,
    [owner.email]
  );
  assert.ok(ticket, 'a ticket so an admin can help');
  assert.equal(ticket.contact_phone, null);
  assert.match(ticket.message, /not yet activated/);
  const [logged] = await sql(`SELECT status, error FROM email_log WHERE recipient = $1`, [owner.email]);
  assert.equal(logged.status, 'failed');
});

test('System Health names the email service', async () => {
  const health = await api('GET', '/api/admin/system/health', { token: admin });
  assert.equal(health.status, 200);
  const row = health.data.components.find((c) => c.key === 'email');
  assert.equal(row.metrics.provider, 'Brevo');
  assert.match(row.detail, /Sent through Brevo/);
});
