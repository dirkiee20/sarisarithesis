const path = require('node:path');

const PORT = Number(process.env.PORT || 3002);
const HOST = process.env.HOST || '0.0.0.0';
const BACKEND_API_URL = (
  process.env.BACKEND_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://127.0.0.1:3000'
).replace(/\/+$/, '');
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

function getDownloadSigningSecret() {
  const secret = process.env.DOWNLOAD_SIGNING_SECRET || process.env.JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('DOWNLOAD_SIGNING_SECRET must be configured in production');
  }
  return 'sarisari-dev-download-secret';
}

const PATHS = {
  root: path.resolve(__dirname, '..'),
  publicDir: path.resolve(__dirname, '../public'),
  downloadsDir: path.resolve(__dirname, '../public/downloads'),
  backendPlansFile: path.resolve(__dirname, '../../sarisari-backend/src/config/plans.js'),
  backendPoliciesFile: path.resolve(__dirname, '../../sarisari-backend/src/config/policies.js'),
};

module.exports = {
  PORT,
  HOST,
  BACKEND_API_URL,
  SITE_URL,
  PATHS,
  getDownloadSigningSecret,
};
