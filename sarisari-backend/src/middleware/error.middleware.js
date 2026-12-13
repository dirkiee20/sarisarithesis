/**
 * Standard error response helper
 */
const errorHandler = (err, req, res, next) => {
  console.error(`[${new Date().toISOString()}] ERROR:`, err.stack || err.message);

  // Postgres duplicate key
  if (err.code === '23505') {
    const detail = err.detail || '';
    return res.status(409).json({
      error: 'Duplicate entry',
      detail,
    });
  }

  // Postgres foreign key violation
  if (err.code === '23503') {
    return res.status(400).json({
      error: 'Referenced record does not exist',
    });
  }

  // Postgres check violation
  if (err.code === '23514') {
    return res.status(400).json({ error: 'Invalid value for field' });
  }

  // Validation errors (express-validator)
  if (err.type === 'validation') {
    return res.status(422).json({ errors: err.errors });
  }

  const status = err.status || err.statusCode || 500;
  if (status >= 500) {
    // Kept for the admin System health page.
    require('../services/system-monitor.service').recordAppError(req, status, err);
  }
  res.status(status).json({
    error: err.message || 'Internal server error',
    // e.g. a refused downgrade lists what to reduce.
    ...(Array.isArray(err.problems) ? { code: err.code, problems: err.problems } : {}),
    // A short code the apps can act on, e.g. TICKET_CLOSED.
    ...(status < 500 && typeof err.code === 'string' && /^[A-Z_]+$/.test(err.code) ? { code: err.code } : {}),
  });
};

/**
 * Wrap async route handlers to catch errors
 */
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = { errorHandler, asyncHandler };
