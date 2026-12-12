const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { PATHS } = require('./env');

// The Android version on offer. Keep it in step with the version in both
// apps' pubspec.yaml and the GitHub release tag (v + version).
const ANDROID_RELEASE = {
  version: '1.0.1',
  releaseDate: '2026-12-12',
};

const APPS = {
  cashier: {
    id: 'cashier',
    name: 'SariSari Pro — Cashier',
    shortName: 'Cashier App',
    audience: 'Store Counter & Staff',
    version: process.env.CASHIER_VERSION || ANDROID_RELEASE.version,
    releaseDate: ANDROID_RELEASE.releaseDate,
    platform: 'Android',
    architecture: 'Universal APK (arm64-v8a / armeabi-v7a)',
    minOs: 'Android 7.0+ (API 24+)',
    packageId: 'com.sarisari_pro.app',
    downloadFilename: `SariSari-Pro-Cashier-v${ANDROID_RELEASE.version}.apk`,
    routePath: '/downloads/sarisari-cashier.apk',
    bundledPath: path.join(PATHS.downloadsDir, 'sarisari-cashier.apk'),
    workspaceApkPath: path.resolve(
      PATHS.root,
      '../sarisaristore/build/app/outputs/flutter-apk/app-release.apk'
    ),
    externalUrlEnv: 'CASHIER_APK_URL',
  },
  owner: {
    id: 'owner',
    name: 'SariSari Pro — Owner',
    shortName: 'Owner App',
    audience: 'Business Owners & Branch Managers',
    version: process.env.OWNER_VERSION || ANDROID_RELEASE.version,
    releaseDate: ANDROID_RELEASE.releaseDate,
    platform: 'Android',
    architecture: 'Universal APK (arm64-v8a / armeabi-v7a)',
    minOs: 'Android 7.0+ (API 24+)',
    packageId: 'com.sarisaripro.sarisari_owner',
    downloadFilename: `SariSari-Pro-Owner-v${ANDROID_RELEASE.version}.apk`,
    routePath: '/downloads/sarisari-owner.apk',
    bundledPath: path.join(PATHS.downloadsDir, 'sarisari-owner.apk'),
    workspaceApkPath: path.resolve(
      PATHS.root,
      '../sarisari-owner-app/build/app/outputs/flutter-apk/app-release.apk'
    ),
    externalUrlEnv: 'OWNER_APK_URL',
  },
};

const hashCache = new Map();

function resolveApkSource(appConfig) {
  const externalUrl = (process.env[appConfig.externalUrlEnv] || '').trim();
  if (externalUrl) {
    return { type: 'redirect', url: externalUrl };
  }

  for (const candidate of [appConfig.bundledPath, appConfig.workspaceApkPath]) {
    if (fs.existsSync(candidate)) {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        return {
          type: 'file',
          filePath: candidate,
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
          updatedAt: stat.mtime.toISOString(),
        };
      }
    }
  }

  return { type: 'missing' };
}

function computeFileSha256(filePath, sizeBytes, mtimeMs) {
  const cached = hashCache.get(filePath);
  if (cached && cached.sizeBytes === sizeBytes && cached.mtimeMs === mtimeMs) {
    return Promise.resolve(cached.sha256);
  }

  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => {
      const sha256 = hash.digest('hex');
      hashCache.set(filePath, { sizeBytes, mtimeMs, sha256 });
      resolve(sha256);
    });
    stream.on('error', reject);
  });
}

async function getReleaseMetadata(appConfig) {
  const source = resolveApkSource(appConfig);
  const base = {
    id: appConfig.id,
    name: appConfig.name,
    shortName: appConfig.shortName,
    audience: appConfig.audience,
    version: appConfig.version,
    releaseDate: appConfig.releaseDate,
    platform: appConfig.platform,
    architecture: appConfig.architecture,
    minOs: appConfig.minOs,
    packageId: appConfig.packageId,
    downloadPath: appConfig.routePath,
    downloadFilename: appConfig.downloadFilename,
  };

  if (source.type === 'redirect') {
    return {
      ...base,
      available: true,
      mode: 'external',
      sizeBytes: null,
      updatedAt: appConfig.releaseDate,
      sha256: null,
    };
  }

  if (source.type === 'file') {
    const sha256 = await computeFileSha256(
      source.filePath,
      source.sizeBytes,
      source.mtimeMs
    );
    return {
      ...base,
      available: true,
      mode: 'local',
      sizeBytes: source.sizeBytes,
      updatedAt: source.updatedAt,
      sha256,
    };
  }

  return {
    ...base,
    available: false,
    mode: 'unavailable',
    sizeBytes: null,
    updatedAt: null,
    sha256: null,
  };
}

module.exports = {
  ANDROID_RELEASE,
  APPS,
  resolveApkSource,
  getReleaseMetadata,
};
