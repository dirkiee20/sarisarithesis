const express = require('express');
const { authenticate, authenticateForBilling, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const support = require('../services/support.service');
const announcements = require('../services/announcements.service');
const transfers = require('../services/ownership-transfer.service');

/**
 * What store owners and staff see of the platform modules:
 *   /api/support                 – the owner's support tickets
 *   /api/announcements           – announcements for the store
 *   /api/ownership-transfers     – approve or accept an ownership transfer
 *
 * Owners use authenticateForBilling so a suspended store can still reach
 * support and read notices.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (req, res, next) => (UUID.test(req.params.id) ? next() : res.status(404).json({ error: 'Not found' }));

// ── Support tickets (owner) ───────────────────────────────────────────────
const supportRouter = express.Router();
supportRouter.use(authenticateForBilling, requireRole('owner'));

supportRouter.get(
  '/tickets',
  asyncHandler(async (req, res) => {
    res.json({
      tickets: await support.listTicketsForOwner(req.user.tenant_id),
      categories: support.CATEGORIES,
      priorities: support.PRIORITIES,
    });
  })
);

supportRouter.post(
  '/tickets',
  asyncHandler(async (req, res) => {
    const t = await support.createOwnerTicket(req.user, req.body || {}, 'owner_app');
    res.status(201).json(await support.getTicketForOwner(req.user.tenant_id, t.id));
  })
);

supportRouter.get(
  '/tickets/:id',
  validId,
  asyncHandler(async (req, res) => {
    const t = await support.getTicketForOwner(req.user.tenant_id, req.params.id);
    if (!t) return res.status(404).json({ error: 'Ticket not found' });
    res.json(t);
  })
);

supportRouter.post(
  '/tickets/:id/messages',
  validId,
  asyncHandler(async (req, res) => {
    res.status(201).json(await support.addOwnerMessage(req.user.tenant_id, req.user, req.params.id, req.body || {}));
  })
);

supportRouter.post(
  '/tickets/:id/close',
  validId,
  asyncHandler(async (req, res) => {
    res.json(await support.closeAsOwner(req.user.tenant_id, req.params.id));
  })
);

supportRouter.get(
  '/attachments/:id',
  validId,
  asyncHandler(async (req, res) => {
    const file = await support.getAttachment(req.params.id, { tenantId: req.user.tenant_id });
    if (!file) return res.status(404).json({ error: 'Attachment not found' });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `inline; filename="${file.filename.replace(/[^\w.-]/g, '_')}"`);
    res.send(file.data);
  })
);

// ── Announcements ─────────────────────────────────────────────────────────
const announcementsRouter = express.Router();

// Owner app: everything showing now (the app shows banners on top).
announcementsRouter.get(
  '/',
  authenticateForBilling,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    res.json({ announcements: await announcements.activeForTenant(req.user.tenant_id) });
  })
);

// Cashier app: only the operational notices meant for the counter.
announcementsRouter.get(
  '/cashier',
  authenticate,
  asyncHandler(async (req, res) => {
    const list = await announcements.activeForTenant(req.user.tenant_id, { cashierOnly: true });
    res.json({ announcements: list.map(({ read: _r, readAt: _a, ...a }) => a) });
  })
);

announcementsRouter.post(
  '/:id/read',
  validId,
  authenticateForBilling,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    const ok = await announcements.markRead(req.user.tenant_id, req.params.id, req.user.id);
    if (!ok) return res.status(404).json({ error: 'Announcement not found' });
    res.json({ ok: true });
  })
);

// ── Ownership transfers ───────────────────────────────────────────────────
const transfersRouter = express.Router();

// The open request this person is part of: as the owner or as the new owner.
transfersRouter.get(
  '/open',
  authenticateForBilling,
  asyncHandler(async (req, res) => {
    const t =
      req.user.role === 'owner'
        ? await transfers.openForTenant(req.user.tenant_id)
        : await transfers.openForUser(req.user.id);
    const mine = t && (t.from.id === req.user.id || t.to.id === req.user.id) ? t : null;
    res.json({
      transfer: transfers.publicView(mine),
      side: mine ? (mine.from.id === req.user.id ? 'owner' : 'new_owner') : null,
    });
  })
);

transfersRouter.post(
  '/:id/approve',
  validId,
  authenticateForBilling,
  requireRole('owner'),
  asyncHandler(async (req, res) => {
    res.json({ transfer: await transfers.ownerApprove(req.user, req.params.id, req.body?.password) });
  })
);

transfersRouter.post(
  '/:id/accept',
  validId,
  authenticate,
  asyncHandler(async (req, res) => {
    if (req.user.role === 'owner') return res.status(403).json({ error: 'The current owner approves; the new owner accepts.' });
    res.json({ transfer: await transfers.newOwnerAccept(req.user, req.params.id, req.body?.password) });
  })
);

transfersRouter.post(
  '/:id/decline',
  validId,
  authenticate,
  asyncHandler(async (req, res) => {
    const side = req.user.role === 'owner' ? 'owner' : 'new_owner';
    res.json({ transfer: await transfers.decline(req.user, req.params.id, side, req.body?.reason) });
  })
);

module.exports = { supportRouter, announcementsRouter, transfersRouter };
