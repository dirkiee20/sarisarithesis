const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const { logStatusEvent } = require('./enforcement.service');

/**
 * Verified ownership transfer. Three steps, three people:
 *   1. A platform admin opens the request after checking identity, and
 *      writes down how (the verification note).
 *   2. The current owner approves it in the owner app with their password.
 *   3. The new owner, an active staff member of the same store, accepts it
 *      in the cashier app with their password.
 * Only then do the roles swap: the new owner becomes owner, the old owner
 * becomes a manager. The admin never sees or sets a password. Requests last
 * 7 days.
 */

const TRANSFER_DAYS = 7;

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT = `
  SELECT o.*, f.full_name AS from_name, f.email AS from_email,
         n.full_name AS to_name, n.email AS to_email, n.role AS to_role,
         t.business_name, a.full_name AS requested_by_name
  FROM ownership_transfers o
  JOIN tenants t ON t.id = o.tenant_id
  LEFT JOIN users f ON f.id = o.from_user_id
  LEFT JOIN users n ON n.id = o.to_user_id
  LEFT JOIN platform_admins a ON a.id = o.requested_by
`;

async function expireOld(db = pool) {
  await db.query(
    `UPDATE ownership_transfers SET status = 'expired'
     WHERE status IN ('pending', 'owner_approved') AND expires_at < NOW()`
  );
}

async function notice(db, tenantId, kind, transferId, data) {
  await db.query(
    `INSERT INTO owner_notifications (tenant_id, kind, transfer_id, data) VALUES ($1, $2, $3, $4::jsonb)`,
    [tenantId, kind, transferId, JSON.stringify(data)]
  );
}

/** Step 1, by an admin. */
async function requestTransfer(tenantId, admin, body = {}) {
  const note = String(body.verificationNote || '').trim().slice(0, 1000);
  if (note.length < 15) {
    throw httpError(422, 'Write how you verified the request (who asked, which documents or calls), at least 15 characters.');
  }
  if (!UUID.test(String(body.toUserId || ''))) throw httpError(400, 'Choose the staff member who will become the owner.');
  await expireOld();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owner = await client.query(
      `SELECT u.id, u.full_name FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE u.tenant_id = $1 AND u.role = 'owner' AND t.archived_at IS NULL
       FOR UPDATE OF t`,
      [tenantId]
    );
    if (owner.rows.length === 0) throw httpError(404, 'Store not found, archived, or without an owner.');
    const target = await client.query(
      `SELECT id, full_name, role, is_active FROM users WHERE id = $1 AND tenant_id = $2`,
      [body.toUserId, tenantId]
    );
    const to = target.rows[0];
    if (!to || to.role === 'owner') throw httpError(400, 'The new owner must be a manager or cashier of this store.');
    if (!to.is_active) throw httpError(400, 'That staff account is turned off. The owner must turn it on first.');
    const open = await client.query(
      `SELECT 1 FROM ownership_transfers WHERE tenant_id = $1 AND status IN ('pending', 'owner_approved')`,
      [tenantId]
    );
    if (open.rows.length) throw httpError(409, 'This store already has an open transfer request. Cancel it first.');
    const created = await client.query(
      `INSERT INTO ownership_transfers
         (tenant_id, from_user_id, to_user_id, verification_note, reason, requested_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW() + INTERVAL '${TRANSFER_DAYS} days')
       RETURNING id`,
      [tenantId, owner.rows[0].id, to.id, note, String(body.reason || '').trim().slice(0, 500) || null, admin.id]
    );
    await notice(client, tenantId, 'transfer_requested', created.rows[0].id, { toName: to.full_name });
    await logStatusEvent(client, {
      tenantId,
      eventType: 'ownership_transfer_requested',
      reason: `Transfer to ${to.full_name} requested. Waiting for the owner's approval and ${to.full_name}'s acceptance.`,
      actor: admin.email,
    });
    await client.query('COMMIT');
    return getTransfer(created.rows[0].id);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function getTransfer(id) {
  const result = await pool.query(`${SELECT} WHERE o.id = $1`, [id]);
  return result.rows[0] ? describe(result.rows[0]) : null;
}

function describe(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    businessName: row.business_name,
    status: row.status,
    from: { id: row.from_user_id, name: row.from_name, email: row.from_email },
    to: { id: row.to_user_id, name: row.to_name, email: row.to_email, role: row.to_role },
    verificationNote: row.verification_note,
    reason: row.reason,
    requestedBy: row.requested_by_name,
    ownerApprovedAt: row.owner_approved_at,
    newOwnerAcceptedAt: row.new_owner_accepted_at,
    declinedBy: row.declined_by,
    declineReason: row.decline_reason,
    completedAt: row.completed_at,
    cancelledAt: row.cancelled_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

/** For owners and staff: no admin note. */
function publicView(t) {
  if (!t) return null;
  const { verificationNote: _n, requestedBy: _r, ...rest } = t;
  return rest;
}

async function listForTenant(tenantId) {
  await expireOld();
  const result = await pool.query(`${SELECT} WHERE o.tenant_id = $1 ORDER BY o.created_at DESC LIMIT 20`, [tenantId]);
  return result.rows.map(describe);
}

async function openForTenant(tenantId) {
  await expireOld();
  const result = await pool.query(
    `${SELECT} WHERE o.tenant_id = $1 AND o.status IN ('pending', 'owner_approved') LIMIT 1`,
    [tenantId]
  );
  return result.rows[0] ? describe(result.rows[0]) : null;
}

async function openForUser(userId) {
  await expireOld();
  const result = await pool.query(
    `${SELECT} WHERE o.to_user_id = $1 AND o.status IN ('pending', 'owner_approved') LIMIT 1`,
    [userId]
  );
  return result.rows[0] ? describe(result.rows[0]) : null;
}

async function checkPassword(userId, password) {
  const row = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!row.rows[0] || !password || !(await bcrypt.compare(String(password), row.rows[0].password_hash))) {
    throw httpError(403, 'That password is not right.', 'WRONG_PASSWORD');
  }
}

/** Swaps the roles once both sides said yes. Runs inside a transaction. */
async function complete(client, transfer) {
  const target = await client.query(
    `SELECT id, full_name, email, is_active, role FROM users WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [transfer.to_user_id, transfer.tenant_id]
  );
  const to = target.rows[0];
  if (!to || !to.is_active || to.role === 'owner') {
    throw httpError(409, 'The new owner account is no longer an active staff account of this store.');
  }
  const main = await client.query(
    `SELECT id FROM branches WHERE tenant_id = $1 AND is_main ORDER BY created_at LIMIT 1`,
    [transfer.tenant_id]
  );
  // The old owner keeps working at the main branch as a manager.
  await client.query(
    `UPDATE users SET role = 'manager', branch_id = COALESCE(branch_id, $2), updated_at = NOW()
     WHERE id = $1 AND role = 'owner'`,
    [transfer.from_user_id, main.rows[0]?.id || null]
  );
  await client.query(`UPDATE users SET role = 'owner', updated_at = NOW() WHERE id = $1`, [to.id]);
  await client.query(`UPDATE tenants SET owner_email = $2, updated_at = NOW() WHERE id = $1`, [transfer.tenant_id, to.email]);
  // Both sign in again so their apps pick up the new roles.
  await client.query('DELETE FROM refresh_tokens WHERE user_id = ANY($1::uuid[])', [[transfer.from_user_id, to.id]]);
  await client.query(
    `UPDATE ownership_transfers SET status = 'completed', completed_at = NOW() WHERE id = $1`,
    [transfer.id]
  );
  await notice(client, transfer.tenant_id, 'transfer_completed', transfer.id, { toName: to.full_name });
  await logStatusEvent(client, {
    tenantId: transfer.tenant_id,
    eventType: 'ownership_transferred',
    reason: `Ownership transferred to ${to.full_name}. The previous owner is now a manager.`,
    actor: 'owner and new owner',
  });
}

async function lockOpen(client, id) {
  const result = await client.query(
    `SELECT * FROM ownership_transfers WHERE id = $1 FOR UPDATE`,
    [id]
  );
  const t = result.rows[0];
  if (!t) throw httpError(404, 'Transfer request not found');
  if (!['pending', 'owner_approved'].includes(t.status) || new Date(t.expires_at) < new Date()) {
    throw httpError(409, 'This transfer request is no longer open.');
  }
  return t;
}

/** Step 2: the current owner, with their own password. */
async function ownerApprove(user, id, password) {
  if (!UUID.test(String(id))) throw httpError(404, 'Transfer request not found');
  await checkPassword(user.id, password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const t = await lockOpen(client, id);
    if (t.tenant_id !== user.tenant_id || t.from_user_id !== user.id) throw httpError(404, 'Transfer request not found');
    if (t.owner_approved_at) throw httpError(409, 'You already approved this request.');
    await client.query(
      `UPDATE ownership_transfers SET owner_approved_at = NOW(),
         status = CASE WHEN new_owner_accepted_at IS NULL THEN 'owner_approved' ELSE status END
       WHERE id = $1`,
      [id]
    );
    if (t.new_owner_accepted_at) await complete(client, t);
    await client.query('COMMIT');
    return publicView(await getTransfer(id));
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Step 3: the new owner, with their own password. */
async function newOwnerAccept(user, id, password) {
  if (!UUID.test(String(id))) throw httpError(404, 'Transfer request not found');
  await checkPassword(user.id, password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const t = await lockOpen(client, id);
    if (t.to_user_id !== user.id) throw httpError(404, 'Transfer request not found');
    if (t.new_owner_accepted_at) throw httpError(409, 'You already accepted this request.');
    await client.query('UPDATE ownership_transfers SET new_owner_accepted_at = NOW() WHERE id = $1', [id]);
    if (t.owner_approved_at) await complete(client, t);
    await client.query('COMMIT');
    return publicView(await getTransfer(id));
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function decline(user, id, side, reason) {
  if (!UUID.test(String(id))) throw httpError(404, 'Transfer request not found');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const t = await lockOpen(client, id);
    const allowed = side === 'owner' ? t.from_user_id === user.id : t.to_user_id === user.id;
    if (!allowed) throw httpError(404, 'Transfer request not found');
    await client.query(
      `UPDATE ownership_transfers SET status = 'declined', declined_by = $2, decline_reason = $3 WHERE id = $1`,
      [id, side === 'owner' ? 'current owner' : 'new owner', String(reason || '').trim().slice(0, 500) || null]
    );
    await notice(client, t.tenant_id, 'transfer_closed', id, { status: `declined by the ${side === 'owner' ? 'owner' : 'new owner'}` });
    await logStatusEvent(client, {
      tenantId: t.tenant_id,
      eventType: 'ownership_transfer_declined',
      reason: `Ownership transfer declined by the ${side === 'owner' ? 'current owner' : 'new owner'}.`,
      actor: user.email,
    });
    await client.query('COMMIT');
    return publicView(await getTransfer(id));
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function cancelByAdmin(admin, id) {
  if (!UUID.test(String(id))) throw httpError(404, 'Transfer request not found');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const t = await lockOpen(client, id);
    await client.query(`UPDATE ownership_transfers SET status = 'cancelled', cancelled_at = NOW() WHERE id = $1`, [id]);
    await notice(client, t.tenant_id, 'transfer_closed', id, { status: 'cancelled by the SariSari Pro team' });
    await logStatusEvent(client, {
      tenantId: t.tenant_id,
      eventType: 'ownership_transfer_cancelled',
      reason: 'Ownership transfer request cancelled by the platform admin.',
      actor: admin.email,
    });
    await client.query('COMMIT');
    return getTransfer(id);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  TRANSFER_DAYS,
  expireOld,
  requestTransfer,
  listForTenant,
  openForTenant,
  openForUser,
  ownerApprove,
  newOwnerAccept,
  decline,
  cancelByAdmin,
  getTransfer,
  publicView,
};
