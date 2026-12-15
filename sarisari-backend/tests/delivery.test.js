// Phone crash reports, email and push. Email (Resend) and push (Google
// sign-in and Firebase Cloud Messaging) go to a stand-in server here.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let server, api, admin, stub;
const emails = [];
const pushes = [];
const deadTokens = new Set();

const waitFor = async (check, label, ms = 8000) => {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - started > ms) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

test.before(async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  stub = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/emails') {
        const mail = JSON.parse(body);
        emails.push({ auth: req.headers.authorization, ...mail });
        return res.end(JSON.stringify({ id: `em_${emails.length}` }));
      }
      if (req.url === '/token') {
        const form = new URLSearchParams(body);
        assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
        return res.end(JSON.stringify({ access_token: 'google-access', expires_in: 3600 }));
      }
      if (req.url === '/fcm') {
        const { message } = JSON.parse(body);
        if (deadTokens.has(message.token)) {
          res.statusCode = 404;
          return res.end(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }));
        }
        pushes.push({ auth: req.headers.authorization, ...message });
        return res.end(JSON.stringify({ name: 'projects/p/messages/1' }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${stub.address().port}`;
  server = await startServer({
    RESEND_API_KEY: 're_test_key',
    EMAIL_FROM: 'RetailPro <support@sarisari.test>',
    EMAIL_API_URL: `${base}/emails`,
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
      project_id: 'sarisari-test',
      client_email: 'push@sarisari-test.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
    GOOGLE_TOKEN_URL: `${base}/token`,
    FCM_API_URL: `${base}/fcm`,
    DELIVERY_EVERY_MS: '200',
  });
  api = client(server.base);
  admin = await adminToken(api);
});

test.after(async () => {
  await server?.stop();
  await new Promise((r) => stub.close(r));
});

test('a phone crash is recorded, scrubbed and grouped, signed in or not', async () => {
  const owner = await registerStore(api, 'Crash');
  const message = `Null check operator used on a null value ${unique()}`;
  const stack = `#0 ProductsTab.build (package:sarisari_pro/presentation/products_tab/products.dart:120:5)\n#1 Bearer abc.def.ghi owner@example.com`;

  const signedOut = await api('POST', '/api/crash-reports', {
    body: { app: 'cashier', message, stack, appVersion: '1.0.1+2', platform: 'android', fatal: true },
  });
  assert.equal(signedOut.status, 201);
  const signedIn = await api('POST', '/api/crash-reports', {
    token: owner.token,
    body: { app: 'cashier', message, stack: stack.replace('120:5', '121:9'), appVersion: '1.0.1+2', platform: 'android' },
  });
  assert.equal(signedIn.status, 201);
  assert.equal((await api('POST', '/api/crash-reports', { body: { app: 'other', message: 'x' } })).status, 400);
  assert.equal((await api('POST', '/api/crash-reports', { body: { app: 'owner' } })).status, 400);

  const rows = await sql('SELECT * FROM app_crashes WHERE message = $1 ORDER BY id', [message]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].tenant_id, null);
  assert.equal(rows[1].tenant_id, owner.tenantId);
  assert.equal(rows[0].fingerprint, rows[1].fingerprint, 'the same crash on another line groups together');
  assert.ok(!rows[0].stack.includes('abc.def.ghi') && !rows[0].stack.includes('owner@example.com'));

  const view = await api('GET', '/api/admin/system/crashes', { token: admin });
  assert.equal(view.status, 200);
  const group = view.data.groups.find((g) => g.fingerprint === rows[0].fingerprint);
  assert.equal(group.count, 2);
  assert.equal(group.fatal, true);
  assert.deepEqual(group.versions, ['1.0.1+2']);
  assert.ok(view.data.totals.cashier_24h >= 2);

  const health = await api('GET', '/api/admin/system/health', { token: admin });
  assert.ok(health.data.crashes.last_24h >= 2);
});

test('account recovery emails the link to the owner; the admin never sees it', async () => {
  const owner = await registerStore(api, 'MailReset');
  const before = emails.length;
  const r = await api('POST', `/api/admin/subscribers/${owner.tenantId}/recovery-link`, {
    token: admin,
    body: { verificationNote: 'Called the registered number and matched the business permit.' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sent, true);
  assert.equal(r.data.url, undefined, 'no link for the admin when email works');
  const mail = emails.slice(before).find((m) => m.to[0] === owner.email);
  assert.ok(mail, 'emailed to the owner');
  assert.equal(mail.auth, 'Bearer re_test_key');
  assert.match(mail.text, /https:\/\/website\.test\/reset-password\?token=[0-9a-f]{64}/);
  assert.match(mail.text, /24 hours/);
  const logged = await sql(`SELECT * FROM email_log WHERE recipient = $1 AND kind = 'password_reset'`, [owner.email]);
  assert.equal(logged.length, 1);
  assert.ok(!JSON.stringify(logged).includes('reset-password'), 'the link is never stored');
});

test('forgot password emails the link instead of opening a support ticket', async () => {
  const owner = await registerStore(api, 'Forgot');
  const before = emails.length;
  const r = await api('POST', '/api/auth/forgot-password', { body: { email: owner.email } });
  assert.equal(r.status, 200);
  const mail = emails.slice(before).find((m) => m.to[0] === owner.email);
  assert.match(mail.text, /30 minutes/);
  const tickets = await sql(`SELECT 1 FROM support_requests WHERE email = $1 AND topic = 'password_reset'`, [owner.email]);
  assert.equal(tickets.length, 0);
  assert.equal(r.data.delivery, 'email');

  // Owner apps from before this change always send a phone number. That
  // alone still emails the link and asks nobody to call.
  const old = await api('POST', '/api/auth/forgot-password', {
    body: { email: owner.email, phone: '0917 123 4567', storeName: 'Forgot Store' },
  });
  assert.equal(old.data.delivery, 'email');
  assert.equal(emails.slice(before).filter((m) => m.to[0] === owner.email).length, 2);
  assert.equal((await sql(`SELECT 1 FROM support_requests WHERE email = $1`, [owner.email])).length, 0);
});

test('choosing phone sends no email, and the admin texts the link instead', async () => {
  const owner = await registerStore(api, 'PhoneChoice');
  const before = emails.length;
  const r = await api('POST', '/api/auth/forgot-password', {
    body: { email: owner.email, method: 'phone', phone: '0917 123 4567', storeName: 'Phone Store' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.delivery, 'phone');
  const [ticket] = await sql(
    `SELECT id, contact_phone, message FROM support_requests WHERE email = $1 AND topic = 'password_reset'`,
    [owner.email]
  );
  assert.equal(ticket.contact_phone, '0917 123 4567');
  assert.match(ticket.message, /chose to be called or texted/);

  const link = await api('POST', `/api/admin/support/${ticket.id}/reset-link`, { token: admin });
  assert.equal(link.status, 200);
  assert.equal(link.data.sent, false);
  assert.match(link.data.url, /reset-password\?token=[0-9a-f]{64}/);
  assert.equal(emails.slice(before).filter((m) => m.to[0] === owner.email).length, 0, 'nothing emailed');
});

test('a support reply reaches the owner by push and email, and a guest by email', async () => {
  const owner = await registerStore(api, 'Pushy');
  const deviceToken = `fcm-${unique()}-${'x'.repeat(30)}`;
  const reg = await api('POST', '/api/push/devices', { token: owner.token, body: { token: deviceToken, platform: 'android' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));

  const created = await api('POST', '/api/support/tickets', {
    token: owner.token,
    body: { subject: 'Sync stopped', message: 'Branch sales are not showing since this morning.', category: 'technical' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const ticketId = created.data.ticket.id;
  const reply = await api('POST', `/api/admin/support/${ticketId}/messages`, {
    token: admin,
    body: { body: 'Please check the phone date and time.' },
  });
  assert.equal(reply.status, 201);

  const push = await waitFor(() => pushes.find((p) => p.token === deviceToken), 'the push');
  assert.equal(push.auth, 'Bearer google-access');
  assert.match(push.notification.title, /Support replied to ticket #\d+/);
  assert.equal(push.data.kind, 'ticket_reply');
  assert.equal(push.data.ticketId, ticketId);
  const mail = await waitFor(() => emails.find((m) => m.to[0] === owner.email && /Support replied/.test(m.subject)), 'the email');
  assert.match(mail.text, /Help & support/);
  assert.ok(!mail.text.includes('phone date'), 'the reply text stays in the app for store owners');

  // A guest from the website gets the reply itself by email.
  const guestEmail = `guest-${unique()}@test.local`;
  const guest = await api('POST', '/api/public/support', {
    body: { name: 'Guest Person', email: guestEmail, subject: 'Pricing question', message: 'How much is the Pro plan per month?' },
  });
  assert.equal(guest.status, 201);
  await api('POST', `/api/admin/support/${guest.data.ticket.id}/messages`, { token: admin, body: { body: 'Pro is listed on our website.' } });
  const guestMail = await waitFor(() => emails.find((m) => m.to[0] === guestEmail), 'the guest email');
  assert.match(guestMail.text, /Pro is listed on our website/);

  // Internal notes are never sent.
  await api('POST', `/api/admin/support/${guest.data.ticket.id}/messages`, {
    token: admin,
    body: { body: 'Internal: likely a reseller.', internal: true },
  });
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(!emails.some((m) => m.text.includes('likely a reseller')));
});

test('a removed app stops getting pushes, and sign-out removes the phone', async () => {
  const owner = await registerStore(api, 'DeadPhone');
  const dead = `fcm-dead-${unique()}-${'y'.repeat(30)}`;
  const live = `fcm-live-${unique()}-${'z'.repeat(30)}`;
  deadTokens.add(dead);
  await api('POST', '/api/push/devices', { token: owner.token, body: { token: dead } });
  await api('POST', '/api/push/devices', { token: owner.token, body: { token: live } });
  await sql(`INSERT INTO owner_notifications (tenant_id, kind, data) VALUES ($1, 'transfer_closed', '{"status":"declined"}')`, [
    owner.tenantId,
  ]);
  await waitFor(() => pushes.find((p) => p.token === live), 'the push to the live phone');
  const rows = await waitFor(async () => {
    const r = await sql('SELECT disabled_at FROM push_devices WHERE token = $1', [dead]);
    return r[0]?.disabled_at ? r : null;
  }, 'the dead token to be turned off');
  assert.ok(rows[0].disabled_at);

  const out = await api('DELETE', '/api/push/devices', { token: owner.token, body: { token: live } });
  assert.equal(out.status, 200);
  assert.equal((await sql('SELECT 1 FROM push_devices WHERE token = $1', [live])).length, 0);

  // Staff can't sign up for owner pushes.
  await setPlan(api, admin, owner.tenantId, 'pro');
  const ownerToken = (await login(api, owner.email, owner.password)).data.accessToken;
  const staffEmail = `staff-${unique()}@test.local`;
  const staff = await api('POST', '/api/users/invite', {
    token: ownerToken,
    body: { email: staffEmail, fullName: 'Staff One', password: 'secret123', role: 'cashier' },
  });
  assert.equal(staff.status, 201, JSON.stringify(staff.data));
  const t = (await login(api, staffEmail, 'secret123')).data.accessToken;
  assert.equal((await api('POST', '/api/push/devices', { token: t, body: { token: `fcm-${'s'.repeat(40)}` } })).status, 403);
});

test('announcements go out by push once, to the stores in the audience', async () => {
  const owner = await registerStore(api, 'Announce');
  const deviceToken = `fcm-ann-${unique()}-${'a'.repeat(30)}`;
  await api('POST', '/api/push/devices', { token: owner.token, body: { token: deviceToken } });
  const title = `Maintenance ${unique()}`;
  const created = await api('POST', '/api/admin/announcements', {
    token: admin,
    body: {
      title, type: 'maintenance', audience: 'selected', tenantIds: [owner.tenantId],
      message: 'Sync pauses from 1 to 2 AM.', priority: 'important', display: 'both',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  await waitFor(() => pushes.find((p) => p.token === deviceToken && p.notification.title === title), 'the announcement push');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(pushes.filter((p) => p.token === deviceToken && p.notification.title === title).length, 1);
});

test('System Health reports push and email from what was sent', async () => {
  const health = await api('GET', '/api/admin/system/health', { token: admin });
  const byKey = Object.fromEntries(health.data.components.map((c) => [c.key, c]));
  assert.equal(byKey.email.metrics.configured, true);
  assert.ok(byKey.email.metrics.sent24h >= 1);
  assert.equal(byKey.push.metrics.configured, true);
  assert.ok(byKey.push.metrics.sent24h >= 1);
});

test('a plan or rule change notice is pushed with its own title', async () => {
  const owner = await registerStore(api, 'PlanPush');
  const deviceToken = `fcm-plan-${unique()}-${'p'.repeat(30)}`;
  await api('POST', '/api/push/devices', { token: owner.token, body: { token: deviceToken } });
  await sql(
    `INSERT INTO owner_notifications (tenant_id, kind, data) VALUES ($1, 'rule_change', $2)`,
    [owner.tenantId, { effectiveOn: '2027-01-15', announcedOn: '2026-12-14', changes: ['Repeat offenses: 3 strikes'] }]
  );
  const push = await waitFor(() => pushes.find((p) => p.token === deviceToken), 'the rule change push');
  assert.match(push.notification.title, /Store rules change on Jan 15, 2027/);
  assert.equal(push.data.kind, 'rule_change');
});
