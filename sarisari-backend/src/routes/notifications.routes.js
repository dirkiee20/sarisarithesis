const express = require('express');
const { authenticateForBilling, requireRole } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const {
  listNotifications,
  unreadCount,
  markRead,
  markAllRead,
} = require('../services/owner-notifications.service');

const router = express.Router();

// The owner of a suspended store can still read these: a suspension for a
// violation is exactly what they need to read about.
router.use(authenticateForBilling, requireRole('owner'));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── GET /api/notifications ─────────────────────────────────────────────────
// The store's notices, newest first, and how many are unread.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listNotifications(req.tenantId, { limit: req.query.limit }));
  })
);

// ── GET /api/notifications/unread-count ────────────────────────────────────
// Light check for the bell badge.
router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    res.json({ unreadCount: await unreadCount(req.tenantId) });
  })
);

// ── POST /api/notifications/read-all ───────────────────────────────────────
router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    const marked = await markAllRead(req.tenantId, req.user.id);
    res.json({ marked, unreadCount: 0 });
  })
);

// ── POST /api/notifications/:id/read ───────────────────────────────────────
router.post(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const notice = UUID.test(req.params.id)
      ? await markRead(req.tenantId, req.params.id, req.user.id)
      : null;
    if (!notice) return res.status(404).json({ error: 'Notification not found' });
    res.json({ notification: notice, unreadCount: await unreadCount(req.tenantId) });
  })
);

module.exports = router;
