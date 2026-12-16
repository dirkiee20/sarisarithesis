require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth.routes');
const productsRoutes = require('./routes/products.routes');
const transactionsRoutes = require('./routes/transactions.routes');
const expensesRoutes = require('./routes/expenses.routes');
const stockAdjustmentsRoutes = require('./routes/stock-adjustments.routes');
const analyticsRoutes = require('./routes/analytics.routes');
const usersRoutes = require('./routes/users.routes');
const adminRoutes = require('./routes/admin.routes');
const adminProductsRoutes = require('./routes/admin-products.routes');
const adminStaffRoutes = require('./routes/admin-staff.routes');
const adminStoreRoutes = require('./routes/admin-store.routes');
const summariesRoutes = require('./routes/summaries.routes');
const subscriptionRoutes = require('./routes/subscription.routes');
const notificationsRoutes = require('./routes/notifications.routes');
const branchesRoutes = require('./routes/branches.routes');
const liveRoutes = require('./routes/live.routes');
const stockRecognitionRoutes = require('./routes/stock-recognition.routes');
const publicRoutes = require('./routes/public.routes');
const checkoutRoutes = require('./routes/checkout.routes');
const assistantRoutes = require('./routes/assistant.routes');
const adminPlatformRoutes = require('./routes/admin-platform.routes');
const { supportRouter, announcementsRouter, transfersRouter } = require('./routes/owner-platform.routes');
const ensureAdminSchema = require('./database/ensure-admin-schema');
const monitor = require('./services/system-monitor.service');
const crashReports = require('./services/crash-reports.service');
const { auditAdminChanges } = require('./services/audit.service');
const ensureBaseSchema = require('./database/ensure-base-schema');
const ensureSummarySchema = require('./database/ensure-summary-schema');
const ensurePlatformSchema = require('./database/ensure-platform-schema');
const ensureBranchSchema = require('./database/ensure-branch-schema');
const ensureLiveSchema = require('./database/ensure-live-schema');
const { startEnforcementSchedule } = require('./services/enforcement.service');
const { loadEditableSettings, startSettingsRefresh } = require('./services/plan-settings.service');
const { PHOTO_RESTOCK_ENABLED } = require('./config/plans');

const { errorHandler, asyncHandler } = require('./middleware/error.middleware');
const { createOriginChecker } = require('./config/cors');

const app = express();
// Behind Railway's (or any) reverse proxy, use the client's real IP so the
// rate limits apply per client instead of to all users at once.
app.set('trust proxy', parseInt(process.env.TRUST_PROXY_HOPS || '1', 10));
const PORT = process.env.PORT || 3000;
const SUMMARY_ONLY_MODE = process.env.SUMMARY_ONLY_MODE !== 'false';

const isAllowedOrigin = createOriginChecker();

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || isAllowedOrigin(origin)) {
        return callback(null, true);
      }

      return callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
    credentials: true,
  })
);
app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));
// Response times and server errors for the admin System health page, and
// each sync call from the apps.
app.use(monitor.requestTimer);
app.use(monitor.syncTracker);

// The automated tests sign in many times a minute; they set
// DISABLE_RATE_LIMIT=true together with NODE_ENV=test. Never in production.
const skipRateLimit = () =>
  process.env.NODE_ENV === 'test' && process.env.DISABLE_RATE_LIMIT === 'true';

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  skip: skipRateLimit,
  message: { error: 'Too many requests, please try again later.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skip: skipRateLimit,
  message: { error: 'Too many auth attempts, please try again later.' },
});

app.use('/api/', generalLimiter);
app.use('/api/auth/', authLimiter);
app.use('/api/admin/auth/', authLimiter);
app.post('/api/admin/subscribers/:tenantId/owner-password', authLimiter);

app.get('/health', async (_req, res) => {
  const db = await monitor.checkDatabase();
  res.status(db.ok ? 200 : 503).json({
    status: db.ok ? 'ok' : 'degraded',
    app: 'RetailPro API',
    version: '1.0.0',
    database: db.ok ? 'ok' : 'unreachable',
    timestamp: new Date().toISOString(),
  });
});

// Crash reports from the phone apps. Works signed out too, so a crash on the
// sign-in screen still reaches System Health; its own limit keeps one phone
// in a crash loop from flooding it.
const crashLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  skip: skipRateLimit,
  message: { error: 'Too many crash reports from this device.' },
});
app.post(
  '/api/crash-reports',
  crashLimiter,
  asyncHandler(async (req, res) => {
    const result = await crashReports.record(req);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(201).json({ ok: true });
  })
);
// Owner app phones sign up for push notifications after sign-in.
const push = require('./services/push.service');
const { authenticateForBilling: authForPush } = require('./middleware/auth.middleware');
app.post(
  '/api/push/devices',
  authForPush,
  asyncHandler(async (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Push notifications are for store owners.' });
    const result = await push.registerDevice(req.user, req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(201).json(result);
  })
);
app.delete(
  '/api/push/devices',
  authForPush,
  asyncHandler(async (req, res) => res.json(await push.unregisterDevice(req.user, req.body)))
);
app.use('/api/public', publicRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/checkout', checkoutRoutes);
app.use('/api/summaries', summariesRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/branches', branchesRoutes);
app.use('/api/live', liveRoutes);
if (PHOTO_RESTOCK_ENABLED) {
  app.use('/api/stock-recognition', stockRecognitionRoutes);
} else {
  // Switched off with PHOTO_RESTOCK_ENABLED=false (see config/plans.js).
  app.use('/api/stock-recognition', (_req, res) => {
    res.status(404).json({
      error: 'Restock by photo is not available.',
      code: 'FEATURE_DISABLED',
    });
  });
}

function summaryOnlyBlocker(resourceName) {
  return (_req, res) => {
    res.status(410).json({
      error: `${resourceName} detail sync is disabled. Send aggregate summaries to /api/summaries/cashier instead.`,
      mode: 'summary_only',
    });
  };
}

if (SUMMARY_ONLY_MODE) {
  app.use('/api/products', summaryOnlyBlocker('Product'));
  app.use('/api/transactions', summaryOnlyBlocker('Transaction'));
  // Owner-entered operating expenses are not cashier detail sync, so keep them enabled.
  app.use('/api/expenses', expensesRoutes);
  app.use('/api/stock-adjustments', summaryOnlyBlocker('Stock adjustment'));
} else {
  app.use('/api/products', productsRoutes);
  app.use('/api/transactions', transactionsRoutes);
  app.use('/api/expenses', expensesRoutes);
  app.use('/api/stock-adjustments', stockAdjustmentsRoutes);
}

app.use('/api/analytics', analyticsRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/support', supportRouter);
app.use('/api/announcements', announcementsRouter);
app.use('/api/ownership-transfers', transfersRouter);
// Every change an admin makes is written to the audit log.
app.use('/api/admin', auditAdminChanges, adminProductsRoutes, adminStaffRoutes, adminStoreRoutes, adminRoutes, adminPlatformRoutes);

app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found` });
});

app.use(errorHandler);

/**
 * Background checks for System health: a sample every 5 minutes, closing
 * resolved support tickets nobody answered, expiring old transfer
 * requests, and removing monitoring rows older than 30 days. Each run is
 * recorded in job_runs.
 */
function startMonitoring() {
  const support = require('./services/support.service');
  const transfers = require('./services/ownership-transfer.service');
  monitor.logEvent('server_start', 'info', 'The API server started.', {
    commit: process.env.RAILWAY_GIT_COMMIT_SHA || null,
  });
  const every = (ms, fn) => {
    const timer = setInterval(fn, ms);
    timer.unref();
  };
  monitor.takeSample().catch(() => {});
  every(monitor.SAMPLE_EVERY_MS, () => monitor.takeSample().catch(() => {}));
  every(60 * 60 * 1000, () => {
    monitor.runJob('support_auto_close', () => support.autoCloseResolved()).catch(() => {});
    monitor.runJob('transfer_expiry', () => transfers.expireOld()).catch(() => {});
  });
  every(24 * 60 * 60 * 1000, () => monitor.runJob('monitoring_cleanup', () => monitor.pruneOld()).catch(() => {}));

  // Push and email for new notices. Runs often, so only runs that sent
  // something are kept in the job history.
  const delivery = require('./services/notice-delivery.service');
  let delivering = false;
  every(delivery.DELIVERY_EVERY_MS, async () => {
    if (delivering) return;
    delivering = true;
    try {
      const result = await delivery.deliverAll();
      if (result.notices || result.announcements) {
        await monitor.runJob('notice_delivery', async () => result).catch(() => {});
      }
    } catch (err) {
      await monitor.runJob('notice_delivery', async () => { throw err; }).catch(() => {});
    } finally {
      delivering = false;
    }
  });
  every(60 * 60 * 1000, () => monitor.runJob('backup_alerts', () => delivery.alertAdmins()).catch(() => {}));
}

async function startServer() {
  await ensureBaseSchema();
  await ensureSummarySchema();
  await ensurePlatformSchema();
  await ensureBranchSchema();
  await ensureLiveSchema();
  await ensureAdminSchema();
  // Plans and rules as edited in the admin web, before anything uses them.
  await loadEditableSettings();
  startSettingsRefresh();
  startEnforcementSchedule();
  startMonitoring();

  app.listen(PORT, () => {
  console.log('');
  console.log('==========================================');
  console.log('      RETAILPRO API SERVER');
  console.log('==========================================');
  console.log(`Running at: http://localhost:${PORT}`);
  console.log(`Health:     http://localhost:${PORT}/health`);
  console.log(`Data mode:  ${SUMMARY_ONLY_MODE ? 'summary-only' : 'legacy detail routes enabled'}`);
  const recognition = require('./services/stock-recognition.service');
  console.log(
    `Photo restock: ${
      PHOTO_RESTOCK_ENABLED
        ? `on, using ${recognition.providerLabel()}${recognition.isConfigured() ? '' : ' (API key missing)'}`
        : 'off'
    }`
  );
  const storeAssistant = require('./services/assistant.service');
  console.log(
    `Store assistant: ${
      storeAssistant.isConfigured()
        ? `${{ openai: 'OpenAI', claude: 'Claude' }[storeAssistant.provider()] || storeAssistant.provider()} (${storeAssistant.modelName()})`
        : 'rule-based only (no AI key set)'
    }`
  );
  console.log('Available endpoints:');
  console.log('  POST /api/auth/register');
  console.log('  POST /api/auth/login');
  console.log('  POST /api/summaries/cashier');
  console.log('  GET  /api/summaries/store');
  console.log('  GET  /api/analytics/overview');
  console.log('  POST /api/admin/auth/login');
  console.log('');
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start API server:', err);
    process.exit(1);
  });
}

module.exports = app;
