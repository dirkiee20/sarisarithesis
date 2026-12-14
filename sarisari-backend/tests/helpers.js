// Shared setup for the API tests.
//
// Each test file starts the real server (src/server.js) as a child process
// against a separate test database, then talks to it over HTTP like the
// apps do. The database is created if it is missing; the server builds the
// tables on start. Data from earlier runs is left in place: every test makes
// its own stores with unique names, so runs never collide.
//
// Settings (all optional):
//   TEST_DB_NAME   database to use, default sarisari_test (must contain "test")
//   DB_HOST, DB_PORT, DB_USER, DB_PASSWORD   Postgres connection,
//                  default localhost:5432 as postgres/postgres
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');

const DB = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  database: process.env.TEST_DB_NAME || 'sarisari_test',
};
if (!/test/i.test(DB.database)) {
  throw new Error(`Refusing to run tests against "${DB.database}": the name must contain "test".`);
}

const ADMIN = { email: 'admin@test.local', password: 'TestAdmin#2026' };

async function ensureDatabase() {
  const client = new Client({ ...DB, database: 'postgres' });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB.database]);
    if (found.rowCount === 0) {
      await client.query(`CREATE DATABASE "${DB.database.replace(/"/g, '')}"`);
    }
  } catch (err) {
    // Another test file created it at the same moment.
    if (err.code !== '42P04' && err.code !== '23505') throw err;
  } finally {
    await client.end();
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Starts the API. Returns { base, stop }. */
async function startServer(extraEnv = {}) {
  await ensureDatabase();
  const port = await freePort();
  const env = { ...process.env };
  for (const name of ['DATABASE_URL', 'DATABASE_PRIVATE_URL', 'DATABASE_PUBLIC_URL', 'POSTGRES_URL',
    'POSTGRES_PRIVATE_URL', 'POSTGRES_PUBLIC_URL', 'PGHOST', 'PGDATABASE']) delete env[name];
  Object.assign(env, {
    PORT: String(port),
    NODE_ENV: 'test',
    DISABLE_RATE_LIMIT: 'true',
    DB_HOST: DB.host,
    DB_PORT: String(DB.port),
    DB_USER: DB.user,
    DB_PASSWORD: DB.password,
    DB_NAME: DB.database,
    DB_SSL: 'false',
    JWT_SECRET: 'test-jwt-secret-not-for-production',
    JWT_REFRESH_SECRET: 'test-refresh-secret-not-for-production',
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    WEBSITE_URL: 'https://website.test',
    PHOTO_RESTOCK_ENABLED: 'false',
    ...extraEnv,
  });

  const logFile = path.join(os.tmpdir(), `sarisari-test-server-${port}.log`);
  const log = fs.openSync(logFile, 'w');
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env,
    stdio: ['ignore', log, log],
  });

  const base = `http://127.0.0.1:${port}`;
  const started = Date.now();
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early (code ${child.exitCode}). Log:\n${fs.readFileSync(logFile, 'utf8').slice(-3000)}`);
    }
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() - started > 30000) {
      child.kill();
      throw new Error(`Server did not start in 30s. Log:\n${fs.readFileSync(logFile, 'utf8').slice(-3000)}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  return {
    base,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
      }),
  };
}

/** HTTP helper bound to a server: api('POST', '/api/auth/login', { body, token }). */
function client(base) {
  return async function api(method, url, { body, token } = {}) {
    const res = await fetch(base + url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
}

/** Runs SQL against the test database. */
async function sql(text, params = []) {
  const c = new Client(DB);
  await c.connect();
  try {
    return (await c.query(text, params)).rows;
  } finally {
    await c.end();
  }
}

const unique = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

/** Registers a Free store. Returns { token, tenantId, userId, email, password }. */
async function registerStore(api, label = 'Store') {
  const id = unique();
  const email = `owner-${id}@test.local`;
  const password = 'secret123';
  const res = await api('POST', '/api/auth/register', {
    body: {
      businessName: `${label} ${id}`,
      ownerName: 'Test Owner',
      email,
      password,
      subscriptionTier: 'free',
    },
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.data)}`);
  return {
    token: res.data.accessToken,
    tenantId: res.data.tenant.id,
    userId: res.data.user.id,
    email,
    password,
  };
}

async function adminToken(api) {
  const res = await api('POST', '/api/admin/auth/login', { body: ADMIN });
  if (res.status !== 200) throw new Error(`admin login failed: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data.token;
}

async function setPlan(api, adminTok, tenantId, tier, status = 'active') {
  const res = await api('PATCH', `/api/admin/tenants/${tenantId}/subscription`, {
    token: adminTok,
    // Setup changes don't leave a plan notice for the owner.
    body: { tier, status, reason: 'test setup', notifyOwner: false },
  });
  if (res.status !== 200) throw new Error(`set plan failed: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data;
}

async function login(api, email, password) {
  return api('POST', '/api/auth/login', { body: { email, password } });
}

module.exports = { startServer, client, sql, unique, registerStore, adminToken, setPlan, login, ADMIN };

// Use the same shift and device binding as a phone taking checkout.
module.exports.startSelling = async (api, token, branchId) => {
  const deviceId = crypto.randomUUID();
  const opened = await api('POST', '/api/live/shifts/start', { token, body: { branchId, deviceId, openingCash: 0 } });
  const shiftId = opened.data.shift.id;
  const claim = await api('POST', '/api/live/shifts/' + shiftId + '/selling', { token, body: { branchId, deviceId } });
  if (claim.status !== 200) throw Error(JSON.stringify(claim.data));
  return { shiftId, deviceId };
};
