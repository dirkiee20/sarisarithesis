// Admin platform modules: Subscribers, Support tickets, Announcements,
// ownership transfers, admin roles, the audit log and System health.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, sql, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let server, api, admin;
test.before(async () => {
  server = await startServer();
  api = client(server.base);
  admin = await adminToken(api);
});
test.after(() => server.stop());

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');

async function proStoreWithManager(label) {
  const owner = await registerStore(api, label);
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
  const managerEmail = `manager-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email: managerEmail, fullName: 'Maria Manager', password: 'secret123', role: 'manager' },
  });
  assert.equal(invited.status, 201, JSON.stringify(invited.data));
  const manager = { email: managerEmail, password: 'secret123' };
  manager.token = (await login(api, managerEmail, 'secret123')).data.accessToken;
  manager.id = (await sql('SELECT id FROM users WHERE email = $1', [managerEmail]))[0].id;
  return { owner, manager };
}

// ── Subscribers ──────────────────────────────────────────────────────────

test('subscribers list and profile read the same store records', async () => {
  const owner = await registerStore(api, 'Subscriber');
  const list = await api('GET', `/api/admin/subscribers?search=${encodeURIComponent(owner.email)}`, { token: admin });
  assert.equal(list.status, 200);
  const row = list.data.subscribers.find((s) => s.tenant_id === owner.tenantId);
  assert.ok(row, 'new store is listed');
  assert.equal(row.subscriber_status, 'active');
  assert.equal(row.status_label, 'Active');
  assert.equal(row.branch_count, 1);
  assert.ok(list.data.counts.active >= 1);

  const profile = await api('GET', `/api/admin/subscribers/${owner.tenantId}`, { token: admin });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.owner.email, owner.email);
  assert.equal(profile.data.plan.tier, 'free');
  assert.ok(Array.isArray(profile.data.branches) && profile.data.branches.length === 1);
  assert.ok(Array.isArray(profile.data.events));
  assert.equal(profile.data.actions.suspend, true);
  // Never a password or hash.
  assert.ok(!JSON.stringify(profile.data).includes('password_hash'));

  assert.equal((await api('GET', `/api/admin/subscribers/${crypto.randomUUID()}`, { token: admin })).status, 404);
  assert.equal((await api('GET', '/api/admin/subscribers', { token: owner.token })).status, 403);
});

test('Stores combines account and billing filters with store metrics, including upcoming renewals', async () => {
  const owner = await registerStore(api, 'Directory');
  await setPlan(api, admin, owner.tenantId, 'pro');
  const get = async (path) => {
    const res = await api('GET', `/api/admin/${path}&search=${encodeURIComponent(owner.email)}`, { token: admin });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data;
  };
  const due = 'subscribers?includeMetrics=true&status=past_due&accountStatus=active&tier=pro';
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE - 1 WHERE id = $1', [owner.tenantId]);
  const list = await get(due);
  assert.equal(list.pagination.total, 1);
  const [store] = list.subscribers;
  assert.equal(store.tenant_id, owner.tenantId);
  assert.equal(store.owner_user_email, owner.email);
  for (const key of ['product_count', 'transaction_count', 'total_revenue']) assert.equal(Number(store[key]), 0);
  assert.equal((await get('tenants?billing=overdue')).pagination.total, 1);
  assert.equal((await get('tenants?billing=upcoming')).pagination.total, 0);
  await sql('UPDATE tenants SET next_due_date = CURRENT_DATE + 30 WHERE id = $1', [owner.tenantId]);
  assert.equal((await get(due)).pagination.total, 0);
  assert.equal((await get('tenants?billing=upcoming')).pagination.total, 1);
  assert.equal((await get('tenants?billing=active')).pagination.total, 1);
  assert.equal((await get('tenants?billing=overdue')).pagination.total, 0);
});

test('suspend and restore follow the subscription rules', async () => {
  const owner = await registerStore(api, 'Suspend');
  const noReason = await api('POST', `/api/admin/subscribers/${owner.tenantId}/suspend`, { token: admin, body: {} });
  assert.equal(noReason.status, 422);

  const suspended = await api('POST', `/api/admin/subscribers/${owner.tenantId}/suspend`, {
    token: admin,
    body: { reason: 'Owner asked to pause the store' },
  });
  assert.equal(suspended.status, 200);
  const blocked = await api('GET', '/api/live/changes?since=0', { token: owner.token });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.code, 'STORE_SUSPENDED');

  const restored = await api('POST', `/api/admin/subscribers/${owner.tenantId}/restore`, {
    token: admin,
    body: { reason: 'Owner is back' },
  });
  assert.equal(restored.status, 200);

  // A store suspended for non-payment comes back by paying, not by a button.
  await sql(`UPDATE tenants SET subscription_status = 'suspended', suspension_reason = 'non_payment' WHERE id = $1`, [owner.tenantId]);
  const refused = await api('POST', `/api/admin/subscribers/${owner.tenantId}/restore`, {
    token: admin,
    body: { reason: 'Trying to skip payment' },
  });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, 'RESTORE_NOT_ALLOWED');
  assert.match(refused.data.error, /payment/i);

  const events = await sql(`SELECT event_type FROM tenant_status_events WHERE tenant_id = $1`, [owner.tenantId]);
  assert.ok(events.some((e) => e.event_type === 'suspended'));
  assert.ok(events.some((e) => e.event_type === 'restored'));
});

test('archive keeps the records, closes access, and can be undone', async () => {
  const owner = await registerStore(api, 'Archive');
  const wrongName = await api('POST', `/api/admin/subscribers/${owner.tenantId}/archive`, {
    token: admin,
    body: { reason: 'Store closed for good', confirm: 'not the name' },
  });
  assert.equal(wrongName.status, 400);
  const name = (await sql('SELECT business_name FROM tenants WHERE id = $1', [owner.tenantId]))[0].business_name;
  const archived = await api('POST', `/api/admin/subscribers/${owner.tenantId}/archive`, {
    token: admin,
    body: { reason: 'Store closed for good', confirm: name },
  });
  assert.equal(archived.status, 200);
  const closed = await api('GET', '/api/live/changes?since=0', { token: owner.token });
  assert.equal(closed.data.code, 'STORE_CANCELLED');
  // Still there, just archived.
  assert.equal((await sql('SELECT COUNT(*)::int AS n FROM users WHERE tenant_id = $1', [owner.tenantId]))[0].n, 1);
  const list = await api('GET', `/api/admin/subscribers?status=archived&search=${encodeURIComponent(owner.email)}`, { token: admin });
  assert.ok(list.data.subscribers.some((s) => s.tenant_id === owner.tenantId));

  const back = await api('POST', `/api/admin/subscribers/${owner.tenantId}/unarchive`, {
    token: admin,
    body: { reason: 'Reopened' },
  });
  assert.equal(back.status, 200);
  assert.equal(back.data.status, 'active');
  const fresh = (await login(api, owner.email, owner.password)).data.accessToken;
  assert.equal((await api('GET', '/api/live/changes?since=0', { token: fresh })).status, 200);
});

test('account recovery sends a reset link only after an identity check is written down', async () => {
  const owner = await registerStore(api, 'Recover');
  const noNote = await api('POST', `/api/admin/subscribers/${owner.tenantId}/recovery-link`, { token: admin, body: {} });
  assert.equal(noNote.status, 422);
  const link = await api('POST', `/api/admin/subscribers/${owner.tenantId}/recovery-link`, {
    token: admin,
    body: { verificationNote: 'Called the registered number; owner confirmed business permit no.' },
  });
  assert.equal(link.status, 200);
  assert.equal(link.data.email, owner.email);
  assert.match(link.data.url, /^https:\/\/website\.test\//);
  // The admin never sets the password; the owner does, with the link.
  const token = new URL(link.data.url).searchParams.get('token') || link.data.url.split('/').pop();
  assert.ok(token.length > 20);
  const audit = await sql(
    `SELECT action, summary, details::text AS details FROM admin_audit_log WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1`,
    [owner.tenantId]
  );
  assert.equal(audit[0].action, 'subscriber.recovery_link_created');
  assert.match(audit[0].summary, /Identity check/);
});

// ── Support tickets ──────────────────────────────────────────────────────

test('a support ticket goes from open to closed, and only its store sees it', async () => {
  const owner = await registerStore(api, 'Ticket');
  const other = await registerStore(api, 'Other');

  const created = await api('POST', '/api/support/tickets', {
    token: owner.token,
    body: {
      category: 'technical',
      priority: 'high',
      subject: 'Sales not syncing',
      message: 'The cashier phone says sync failed since this morning.',
      attachments: [{ filename: 'screen.png', mime: 'image/png', data: PNG }],
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const ticket = created.data.ticket;
  assert.equal(ticket.status, 'open');
  assert.ok(Number(ticket.ticket_no) > 0);
  const attachmentId = created.data.messages[0].attachments[0].id;

  // A file that claims to be a picture but isn't is refused.
  const fake = await api('POST', '/api/support/tickets', {
    token: owner.token,
    body: {
      subject: 'Fake file',
      message: 'This attachment is not really a picture.',
      attachments: [{ filename: 'x.png', mime: 'image/png', data: Buffer.from('hello').toString('base64') }],
    },
  });
  assert.equal(fake.status, 400);

  // Other stores can't see it or its file.
  assert.equal((await api('GET', `/api/support/tickets/${ticket.id}`, { token: other.token })).status, 404);
  assert.equal((await api('GET', `/api/support/attachments/${attachmentId}`, { token: other.token })).status, 404);
  const own = await fetch(`${server.base}/api/support/attachments/${attachmentId}`, {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  assert.equal(own.status, 200);
  assert.equal(own.headers.get('content-type'), 'image/png');

  // Admin list shows it, with figures.
  const list = await api('GET', '/api/admin/support?status=active', { token: admin });
  assert.ok(list.data.tickets.some((t) => t.id === ticket.id));
  assert.ok(typeof list.data.stats === 'object');

  // Assign to me, add an internal note, then reply.
  const me = (await api('GET', '/api/admin/me', { token: admin })).data.admin;
  const assigned = await api('PATCH', `/api/admin/support/${ticket.id}`, {
    token: admin,
    body: { assignedAdminId: me.id, status: 'assigned' },
  });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  assert.equal(assigned.data.ticket.status, 'assigned');
  await api('POST', `/api/admin/support/${ticket.id}/messages`, {
    token: admin,
    body: { body: 'Checked logs: the phone token expired.', internal: true },
  });
  const reply = await api('POST', `/api/admin/support/${ticket.id}/messages`, {
    token: admin,
    body: { body: 'Please sign out and sign in again on the cashier phone.' },
  });
  assert.equal(reply.status, 201);

  const ownerView = await api('GET', `/api/support/tickets/${ticket.id}`, { token: owner.token });
  assert.equal(ownerView.data.ticket.status, 'awaiting_customer');
  assert.ok(!ownerView.data.messages.some((m) => m.internal), 'internal notes stay with support');
  assert.ok(ownerView.data.messages.some((m) => m.author_name === 'RetailPro Support'));
  const notices = await api('GET', '/api/notifications', { token: owner.token });
  assert.ok(notices.data.notifications.some((n) => n.kind === 'ticket_reply'));

  // The owner answers; support resolves with remarks.
  const answer = await api('POST', `/api/support/tickets/${ticket.id}/messages`, {
    token: owner.token,
    body: { body: 'Did that, still failing.' },
  });
  assert.equal(answer.data.ticket.status, 'in_progress');
  const resolved = await api('PATCH', `/api/admin/support/${ticket.id}`, {
    token: admin,
    body: { status: 'resolved', resolutionRemarks: 'Reset the device binding; sync works again.' },
  });
  assert.equal(resolved.data.ticket.status, 'resolved');
  assert.ok(resolved.data.ticket.resolution_hours !== null);

  // The owner reopens by replying, then closes once it's really fixed.
  const reopened = await api('POST', `/api/support/tickets/${ticket.id}/messages`, {
    token: owner.token,
    body: { body: 'It failed again after lunch.' },
  });
  assert.equal(reopened.data.ticket.status, 'in_progress');
  await api('PATCH', `/api/admin/support/${ticket.id}`, {
    token: admin,
    body: { status: 'resolved', resolutionRemarks: 'Updated the app; confirmed with the owner.' },
  });
  const closed = await api('POST', `/api/support/tickets/${ticket.id}/close`, { token: owner.token });
  assert.equal(closed.data.ticket.status, 'closed');
  const late = await api('POST', `/api/support/tickets/${ticket.id}/messages`, {
    token: owner.token,
    body: { body: 'One more thing.' },
  });
  assert.equal(late.status, 409);
  assert.equal(late.data.code, 'TICKET_CLOSED');

  const detail = await api('GET', `/api/admin/support/${ticket.id}`, { token: admin });
  assert.equal(detail.data.ticket.reopened_count, 1);
  assert.ok(detail.data.messages.some((m) => m.internal));
  assert.ok(detail.data.history.length >= 3);
});

// ── Announcements ────────────────────────────────────────────────────────

test('announcements reach their audience, count reads, and stop when ended', async () => {
  const free = await registerStore(api, 'AnnFree');
  const { owner: pro, manager } = await proStoreWithManager('AnnPro');

  const bad = await api('POST', '/api/admin/announcements', { token: admin, body: { title: 'x' } });
  assert.equal(bad.status, 422);

  const created = await api('POST', '/api/admin/announcements', {
    token: admin,
    body: {
      title: `Maintenance ${unique()}`,
      type: 'maintenance',
      audience: 'pro',
      message: 'Sync pauses Sunday 1-2 AM. Sales recorded offline are kept.',
      priority: 'important',
      display: 'both',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const a = created.data.announcement;
  assert.equal(a.show_in_cashier, true, 'maintenance shows at the counter by default');

  const forPro = await api('GET', '/api/announcements', { token: pro.token });
  assert.ok(forPro.data.announcements.some((x) => x.id === a.id));
  const forFree = await api('GET', '/api/announcements', { token: free.token });
  assert.ok(!forFree.data.announcements.some((x) => x.id === a.id));
  const counter = await api('GET', '/api/announcements/cashier', { token: manager.token });
  assert.ok(counter.data.announcements.some((x) => x.id === a.id));

  // It also shows in the owner's notifications, and reading it counts once.
  const notices = await api('GET', '/api/notifications', { token: pro.token });
  const notice = notices.data.notifications.find((n) => n.kind === 'announcement' && n.announcement?.id === a.id);
  assert.ok(notice, JSON.stringify(notices.data.notifications.slice(0, 2)));
  assert.equal((await api('POST', `/api/announcements/${a.id}/read`, { token: pro.token })).status, 200);
  assert.equal((await api('POST', `/api/announcements/${a.id}/read`, { token: free.token })).status, 404);
  const listed = await api('GET', '/api/admin/announcements', { token: admin });
  const row = listed.data.announcements.find((x) => x.id === a.id);
  assert.equal(row.read_count, 1);
  assert.ok(row.audience_count >= 1);
  const readers = await api('GET', `/api/admin/announcements/${a.id}/readers`, { token: admin });
  assert.equal(readers.data.readers[0].tenant_id, pro.tenantId);

  // Selected stores only.
  const selected = await api('POST', '/api/admin/announcements', {
    token: admin,
    body: { title: 'Just for you', type: 'general', audience: 'selected', tenantIds: [free.tenantId], message: 'Hello to one store only.' },
  });
  assert.equal(selected.status, 201, JSON.stringify(selected.data));
  assert.ok((await api('GET', '/api/announcements', { token: free.token })).data.announcements.some((x) => x.id === selected.data.announcement.id));
  assert.ok(!(await api('GET', '/api/announcements', { token: pro.token })).data.announcements.some((x) => x.id === selected.data.announcement.id));

  const ended = await api('POST', `/api/admin/announcements/${a.id}/cancel`, { token: admin });
  assert.equal(ended.data.announcement.status, 'ended');
  assert.ok(!(await api('GET', '/api/announcements', { token: pro.token })).data.announcements.some((x) => x.id === a.id));
  assert.equal((await api('PATCH', `/api/admin/announcements/${a.id}`, { token: admin, body: { title: 'Changed' } })).status, 409);
});

// ── Ownership transfer ───────────────────────────────────────────────────

test('ownership moves only after the owner approves and the new owner accepts', async () => {
  const { owner, manager } = await proStoreWithManager('Transfer');

  const short = await api('POST', `/api/admin/subscribers/${owner.tenantId}/transfers`, {
    token: admin,
    body: { toUserId: manager.id, verificationNote: 'ok' },
  });
  assert.equal(short.status, 422);

  const requested = await api('POST', `/api/admin/subscribers/${owner.tenantId}/transfers`, {
    token: admin,
    body: { toUserId: manager.id, verificationNote: 'Deed of sale and IDs checked by video call with both.' },
  });
  assert.equal(requested.status, 201, JSON.stringify(requested.data));
  const id = requested.data.transfer.id;
  assert.equal(
    (await api('POST', `/api/admin/subscribers/${owner.tenantId}/transfers`, {
      token: admin,
      body: { toUserId: manager.id, verificationNote: 'A second request for the same store.' },
    })).status,
    409
  );

  // Both see it; the admin's verification note is not shown to them.
  const ownerSees = await api('GET', '/api/ownership-transfers/open', { token: owner.token });
  assert.equal(ownerSees.data.side, 'owner');
  assert.equal(ownerSees.data.transfer.verificationNote, undefined);
  const managerSees = await api('GET', '/api/ownership-transfers/open', { token: manager.token });
  assert.equal(managerSees.data.side, 'new_owner');

  // Wrong password, wrong side: refused.
  assert.equal((await api('POST', `/api/ownership-transfers/${id}/approve`, { token: owner.token, body: { password: 'nope' } })).status, 403);
  assert.equal((await api('POST', `/api/ownership-transfers/${id}/approve`, { token: manager.token, body: { password: 'secret123' } })).status, 403);

  const approved = await api('POST', `/api/ownership-transfers/${id}/approve`, { token: owner.token, body: { password: owner.password } });
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.transfer.status, 'owner_approved');
  // Not yet: still the owner.
  assert.equal((await sql('SELECT role FROM users WHERE id = $1', [owner.userId]))[0].role, 'owner');

  const accepted = await api('POST', `/api/ownership-transfers/${id}/accept`, { token: manager.token, body: { password: manager.password } });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.transfer.status, 'completed');
  assert.equal((await sql('SELECT role FROM users WHERE id = $1', [owner.userId]))[0].role, 'manager');
  assert.equal((await sql('SELECT role FROM users WHERE id = $1', [manager.id]))[0].role, 'owner');
  assert.equal((await sql('SELECT owner_email FROM tenants WHERE id = $1', [owner.tenantId]))[0].owner_email, manager.email);
  const relog = await login(api, manager.email, manager.password);
  assert.equal(relog.data.user.role, 'owner');
});

// ── Admin roles and audit log ────────────────────────────────────────────

test('support admins can work tickets but not change stores; every change is logged', async () => {
  const email = `support-${unique()}@test.local`;
  const weak = await api('POST', '/api/admin/accounts', {
    token: admin,
    body: { email, fullName: 'Sam Support', role: 'support', password: 'short' },
  });
  assert.equal(weak.status, 422);
  const added = await api('POST', '/api/admin/accounts', {
    token: admin,
    body: { email, fullName: 'Sam Support', role: 'support', password: 'Support2026pass' },
  });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  const signedIn = await api('POST', '/api/admin/auth/login', { body: { email, password: 'Support2026pass' } });
  assert.equal(signedIn.data.admin.role, 'support');
  const sup = signedIn.data.token;

  const owner = await registerStore(api, 'Roles');
  assert.equal((await api('POST', `/api/admin/subscribers/${owner.tenantId}/owner-password`, { token: sup, body: {} })).status, 403);
  assert.equal((await api('GET', `/api/admin/subscribers/${owner.tenantId}`, { token: sup })).status, 200);
  const suspend = await api('POST', `/api/admin/subscribers/${owner.tenantId}/suspend`, { token: sup, body: { reason: 'Testing roles' } });
  assert.equal(suspend.status, 403);
  assert.equal(suspend.data.code, 'ADMIN_ROLE_REQUIRED');
  assert.equal((await api('PATCH', `/api/admin/tenants/${owner.tenantId}/subscription`, { token: sup, body: { tier: 'pro' } })).status, 403);
  assert.equal((await api('POST', '/api/admin/announcements', { token: sup, body: {} })).status, 403);
  assert.equal((await api('POST', '/api/admin/accounts', { token: sup, body: {} })).status, 403);

  const t = await api('POST', '/api/support/tickets', {
    token: owner.token,
    body: { subject: 'Billing question', message: 'How do I pay by GCash?', category: 'billing' },
  });
  const r = await api('POST', `/api/admin/support/${t.data.ticket.id}/messages`, {
    token: sup,
    body: { body: 'Open Account, then Plan and Upgrade, and send the GCash reference.' },
  });
  assert.equal(r.status, 201);

  // The audit log has who did what, refused attempts included, and no secrets.
  const log = await api('GET', `/api/admin/audit?tenantId=${owner.tenantId}`, { token: admin });
  const actions = log.data.entries.map((e) => e.action);
  assert.ok(actions.includes('subscriber.suspended.refused'), actions.join(','));
  assert.ok(actions.includes('support.message_added'));
  const created = await sql(`SELECT details::text AS d FROM admin_audit_log WHERE action = 'admin_account.created' ORDER BY id DESC LIMIT 1`);
  assert.ok(!created[0].d.includes('Support2026pass'), 'passwords are never logged');

  // Can't remove the last super admin or yourself.
  const me = (await api('GET', '/api/admin/me', { token: admin })).data.admin;
  assert.equal((await api('PATCH', `/api/admin/accounts/${me.id}`, { token: admin, body: { isActive: false } })).status, 409);
  const off = await api('PATCH', `/api/admin/accounts/${added.data.account.id}`, { token: admin, body: { isActive: false } });
  assert.equal(off.data.account.is_active, false);
  assert.equal((await api('GET', '/api/admin/subscribers', { token: sup })).status, 401);
});

// ── System health ────────────────────────────────────────────────────────

test('system health reports measured components and tells store problems from platform problems', async () => {
  const run = await api('POST', '/api/admin/enforcement/run', { token: admin });
  assert.equal(run.status, 200);
  const health = await api('GET', '/api/admin/system/health', { token: admin });
  assert.equal(health.status, 200);
  const keys = health.data.components.map((c) => c.key);
  for (const k of ['api', 'database', 'sync', 'enforcement', 'notifications', 'backup']) assert.ok(keys.includes(k), k);
  assert.equal(health.data.components.find((c) => c.key === 'database').status, 'ok');
  assert.equal(health.data.components.find((c) => c.key === 'enforcement').status, 'ok');
  // Without Railway settings the backup status is unknown, not made up.
  assert.equal(health.data.components.find((c) => c.key === 'backup').status, 'unknown');

  const jobs = await api('GET', '/api/admin/system/jobs', { token: admin });
  assert.ok(jobs.data.runs.some((j) => j.job === 'subscription_enforcement' && j.trigger === 'manual' && j.ok));

  // One store syncs, one is suspended and its sync is refused.
  const { owner } = await proStoreWithManager('Syncing');
  const push = await api('POST', '/api/live/push', {
    token: owner.token,
    body: { items: [{ kind: 'product', id: crypto.randomUUID(), name: `Soap ${unique()}`, category: 'Home', costPrice: 10, sellingPrice: 12, initialStock: 5 }] },
  });
  assert.equal(push.status, 200);
  const blocked = await registerStore(api, 'Blocked');
  await api('POST', `/api/admin/subscribers/${blocked.tenantId}/suspend`, { token: admin, body: { reason: 'Health test' } });
  assert.equal((await api('POST', '/api/live/push', { token: blocked.token, body: { items: [] } })).status, 403);
  await new Promise((r) => setTimeout(r, 200));

  const sync = await api('GET', '/api/admin/system/sync', { token: admin });
  const syncing = sync.data.stores.find((s) => s.tenant_id === owner.tenantId);
  const restricted = sync.data.stores.find((s) => s.tenant_id === blocked.tenantId);
  assert.equal(syncing.state, 'ok');
  assert.equal(restricted.state, 'restricted');
  assert.equal(sync.data.platformOutage.outage, false);
  const refused = await sql(`SELECT error FROM sync_events WHERE tenant_id = $1`, [blocked.tenantId]);
  assert.equal(refused[0].error, 'STORE_SUSPENDED');

  for (const path of ['errors', 'interruptions', 'samples']) {
    assert.equal((await api('GET', `/api/admin/system/${path}`, { token: admin })).status, 200, path);
  }
  const events = await api('GET', '/api/admin/system/interruptions', { token: admin });
  assert.ok(events.data.events.some((e) => e.kind === 'server_start'));
});
