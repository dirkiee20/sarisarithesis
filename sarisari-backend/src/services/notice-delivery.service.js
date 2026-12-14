const pool = require('../config/database');
const email = require('./email.service');
const push = require('./push.service');
const { noticesByIds } = require('./owner-notifications.service');

/**
 * Sends new owner notices by push and email, and new announcements by push.
 * Runs in the background every DELIVERY_EVERY_MS. A notice is claimed before
 * it is sent, so two servers never send it twice; a notice older than a day
 * is never sent late.
 */
const DELIVERY_EVERY_MS = parseInt(process.env.DELIVERY_EVERY_MS || '30000', 10);

// Notices worth an email, not only a push.
const EMAIL_KINDS = new Set([
  'ticket_reply',
  'ticket_resolved',
  'transfer_requested',
  'transfer_completed',
  'transfer_closed',
  'violation_recorded',
  'violation_resolved',
]);

const APP_LINE = {
  ticket_reply: 'Open Help & support in the SariSari Pro Owner app to read the reply and answer.',
  ticket_resolved: 'If it is not fixed, reply on the ticket in the Owner app and it opens again.',
  transfer_requested: 'Open the SariSari Pro Owner app to approve or decline. Nothing changes unless you do.',
};

async function storeOwners(tenantId) {
  const r = await pool.query(
    `SELECT email, full_name FROM users WHERE tenant_id = $1 AND role = 'owner' AND is_active = TRUE`,
    [tenantId]
  );
  return r.rows;
}

async function emailRecipients(notice) {
  if (notice.kind.startsWith('ticket_') && notice.ticket?.id) {
    const t = await pool.query('SELECT email, name FROM support_requests WHERE id = $1', [notice.ticket.id]);
    return t.rows[0]?.email ? [{ email: t.rows[0].email, full_name: t.rows[0].name }] : [];
  }
  const owners = await storeOwners(notice.tenantId);
  if (notice.kind === 'transfer_requested' && notice.transfer?.id) {
    // The person asked to become the owner hears about it too.
    const to = await pool.query(
      `SELECT u.email, u.full_name FROM ownership_transfers o JOIN users u ON u.id = o.to_user_id WHERE o.id = $1`,
      [notice.transfer.id]
    );
    return [...owners, ...to.rows];
  }
  return owners;
}

function emailText(name, notice) {
  const lines = [`Hi ${name || 'there'},`, '', notice.message];
  if (APP_LINE[notice.kind]) lines.push('', APP_LINE[notice.kind]);
  lines.push('', 'The SariSari Pro team never asks for your password by email, message or call.');
  return lines.join('\n');
}

async function deliverNotices() {
  const claimed = await pool.query(
    `UPDATE owner_notifications SET delivered_at = NOW()
     WHERE id IN (
       SELECT id FROM owner_notifications
       WHERE delivered_at IS NULL AND created_at > NOW() - INTERVAL '1 day'
       ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED)
     RETURNING id`
  );
  const notices = await noticesByIds(claimed.rows.map((r) => r.id));
  let pushes = 0;
  let emails = 0;
  for (const notice of notices) {
    const result = await push.sendToStoreOwners(notice.tenantId, {
      title: notice.title,
      body: notice.message.split('\n')[0],
      data: { kind: notice.kind, noticeId: notice.id, ticketId: notice.ticket?.id, transferId: notice.transfer?.id },
    });
    pushes += result.sent || 0;
    if (EMAIL_KINDS.has(notice.kind) && email.configured()) {
      const seen = new Set();
      for (const person of await emailRecipients(notice)) {
        const to = String(person.email || '').toLowerCase();
        if (!to || seen.has(to)) continue;
        seen.add(to);
        const sent = await email.send({ kind: notice.kind, to, subject: notice.title, text: emailText(person.full_name, notice) });
        if (sent.sent) emails += 1;
      }
    }
  }
  return { notices: notices.length, pushes, emails };
}

async function deliverAnnouncements() {
  if (!push.configured()) return { announcements: 0 };
  const claimed = await pool.query(
    `UPDATE announcements SET pushed_at = NOW()
     WHERE id IN (
       SELECT id FROM announcements
       WHERE pushed_at IS NULL AND cancelled_at IS NULL AND display IN ('notification', 'both')
         AND publish_at <= NOW() AND publish_at > NOW() - INTERVAL '1 day'
         AND (expires_at IS NULL OR expires_at > NOW())
       LIMIT 10 FOR UPDATE SKIP LOCKED)
     RETURNING id, title, message, audience, tenant_ids`
  );
  for (const a of claimed.rows) {
    const stores = await pool.query(
      `SELECT DISTINCT d.tenant_id FROM push_devices d JOIN tenants t ON t.id = d.tenant_id
       WHERE d.disabled_at IS NULL AND t.archived_at IS NULL AND (
         $1 = 'all' OR ($1 IN ('free', 'pro', 'enterprise') AND t.subscription_tier = $1)
         OR ($1 = 'selected' AND t.id = ANY($2::uuid[])))`,
      [a.audience, a.tenant_ids]
    );
    for (const { tenant_id: tenantId } of stores.rows) {
      await push.sendToStoreOwners(tenantId, {
        title: a.title,
        body: a.message.split('\n')[0],
        data: { kind: 'announcement', noticeId: a.id },
      });
    }
  }
  return { announcements: claimed.rows.length };
}

/**
 * Emails active super admins about backup problems, at most once a day per
 * problem: no schedule, no backup, an overdue backup or a failed restore test.
 */
async function alertAdmins() {
  if (!email.configured()) return { alerts: 0 };
  const backups = require('./backups.service');
  const overview = await backups.overview();
  if (!overview.railway.connected) return { alerts: 0 };
  const critical = overview.alerts.filter((a) => a.severity === 'critical');
  if (critical.length === 0) return { alerts: 0 };
  const admins = await pool.query(
    `SELECT email, full_name FROM platform_admins WHERE is_active AND role = 'super_admin'`
  );
  let sent = 0;
  for (const alert of critical) {
    const key = `backup:${alert.message.replace(/\d+/g, '#').slice(0, 120)}`;
    const fresh = await pool.query(
      `INSERT INTO admin_alerts_sent (alert_key) VALUES ($1)
       ON CONFLICT (alert_key) DO UPDATE SET sent_at = NOW()
         WHERE admin_alerts_sent.sent_at < NOW() - INTERVAL '23 hours'
       RETURNING alert_key`,
      [key]
    );
    if (fresh.rows.length === 0) continue;
    for (const admin of admins.rows) {
      const result = await email.send({
        kind: 'admin_alert',
        to: admin.email,
        subject: 'SariSari Pro: database backup needs attention',
        text: `Hi ${admin.full_name || 'there'},\n\n${alert.message}\n\nOpen Backup & Recovery in the admin web for details.`,
      });
      if (result.sent) sent += 1;
    }
  }
  return { alerts: sent };
}

async function deliverAll() {
  const notices = await deliverNotices();
  const posts = await deliverAnnouncements();
  return { ...notices, ...posts };
}

module.exports = { DELIVERY_EVERY_MS, deliverNotices, deliverAnnouncements, deliverAll, alertAdmins, emailText };
