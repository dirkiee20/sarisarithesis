const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('../config/database');

/**
 * Creates the core tables on an empty database (for example a new Railway
 * Postgres), so a fresh deploy works without running `npm run setup-db`.
 * Does nothing on a database that already has them.
 *
 * If ADMIN_PASSWORD is set, the platform admin (ADMIN_EMAIL, default
 * admin@sarisaripro.com) gets that password on every start, so a public
 * server never keeps the default one.
 */
async function ensureBaseSchema() {
  const existing = await pool.query("SELECT to_regclass('public.tenants') AS t");
  if (!existing.rows[0].t) {
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await pool.query(schema);
    console.log('Empty database: core tables created.');
  }

  const password = process.env.ADMIN_PASSWORD;
  if (password) {
    if (password.length < 10) {
      console.warn('ADMIN_PASSWORD is shorter than 10 characters; it was not applied.');
      return;
    }
    const email = (process.env.ADMIN_EMAIL || 'admin@sarisaripro.com').trim().toLowerCase();
    const hash = await bcrypt.hash(password, 12);
    await pool.query(
      `INSERT INTO platform_admins (email, password_hash, full_name)
       VALUES ($1, $2, 'Platform Admin')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [email, hash]
    );
  }
}

module.exports = ensureBaseSchema;
