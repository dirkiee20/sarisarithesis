const express = require('express');
const { authenticateAdmin } = require('../middleware/auth.middleware');
const { asyncHandler } = require('../middleware/error.middleware');
const health = require('../services/system-health.service');

// ── Admin System health (system monitoring) ────────────────────────────────
// What the server measures about itself: API and database status, uptime,
// cloud sync per store, server errors, background jobs and interruptions.
const router = express.Router();
router.use(authenticateAdmin);

router.get('/system/health', asyncHandler(async (_req, res) => res.json(await health.health())));
router.get('/system/sync', asyncHandler(async (req, res) => res.json(await health.syncStatus(req.query))));
router.get('/system/errors', asyncHandler(async (_req, res) => res.json(await health.recentErrors())));
router.get('/system/jobs', asyncHandler(async (_req, res) => res.json(await health.jobHistory())));
router.get('/system/interruptions', asyncHandler(async (_req, res) => res.json(await health.interruptions())));
router.get('/system/samples', asyncHandler(async (req, res) => res.json(await health.samples(req.query.hours))));

module.exports = router;
