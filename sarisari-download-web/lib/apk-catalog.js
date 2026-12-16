const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { PATHS } = require('./env');

// The Android version on offer. Keep it in step with the version in both
// apps' pubspec.yaml and the GitHub release tag (v + version).
const ANDROID_RELEASE = {
  version: '1.0.7',
  releaseDate: '2026-12-17',
};

// Android releases can ship independently of the Windows installers.
const WINDOWS_RELEASE = {
  version: '1.0.4',
  releaseDate: '2026-12-16',
};
const RELEASE_DOWNLOAD_BASE = `https://github.com/dirkiee20/sarisarithesis/releases/download/v${WINDOWS_RELEASE.version}`;

const APPS = {
  cashier: {
    id: 'cashier',
    name: 'RetailPro — Cashier',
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
    name: 'RetailPro — Owner',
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
  // Windows installers, built by the "Windows Apps" GitHub workflow and
  // attached to the GitHub release. CASHIER_WINDOWS_URL / OWNER_WINDOWS_URL
  // or a file in public/downloads take priority over the release link.
  cashierWindows: {
    id: 'cashierWindows',
    name: 'RetailPro — Cashier for Windows',
    shortName: 'Cashier App',
    audience: 'Store Counter PC',
    version: process.env.CASHIER_WINDOWS_VERSION || WINDOWS_RELEASE.version,
    releaseDate: WINDOWS_RELEASE.releaseDate,
    platform: 'Windows',
    architecture: '64-bit installer',
    minOs: 'Windows 10 or 11 (64-bit)',
    packageId: 'RetailPro Cashier',
    downloadFilename: 'SariSari-Pro-Cashier-Windows-Setup.exe',
    routePath: '/downloads/sarisari-cashier-windows.exe',
    bundledPath: path.join(PATHS.downloadsDir, 'sarisari-cashier-windows.exe'),
    workspaceApkPath: path.resolve(PATHS.root, '../dist/SariSari-Pro-Cashier-Windows-Setup.exe'),
    externalUrlEnv: 'CASHIER_WINDOWS_URL',
    defaultUrl: `${RELEASE_DOWNLOAD_BASE}/SariSari-Pro-Cashier-Windows-Setup.exe`,
    contentType: 'application/vnd.microsoft.portable-executable',
    fileKind: 'Windows installer',
  },
  ownerWindows: {
    id: 'ownerWindows',
    name: 'RetailPro — Owner for Windows',
    shortName: 'Owner App',
    audience: 'Owner PC or Laptop',
    version: process.env.OWNER_WINDOWS_VERSION || WINDOWS_RELEASE.version,
    releaseDate: WINDOWS_RELEASE.releaseDate,
    platform: 'Windows',
    architecture: '64-bit installer',
    minOs: 'Windows 10 or 11 (64-bit)',
    packageId: 'RetailPro Owner',
    downloadFilename: 'SariSari-Pro-Owner-Windows-Setup.exe',
    routePath: '/downloads/sarisari-owner-windows.exe',
    bundledPath: path.join(PATHS.downloadsDir, 'sarisari-owner-windows.exe'),
    workspaceApkPath: path.resolve(PATHS.root, '../dist/SariSari-Pro-Owner-Windows-Setup.exe'),
    externalUrlEnv: 'OWNER_WINDOWS_URL',
    defaultUrl: `${RELEASE_DOWNLOAD_BASE}/SariSari-Pro-Owner-Windows-Setup.exe`,
    contentType: 'application/vnd.microsoft.portable-executable',
    fileKind: 'Windows installer',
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

  if (appConfig.defaultUrl) {
    return { type: 'redirect', url: appConfig.defaultUrl };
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
  WINDOWS_RELEASE,
  APPS,
  resolveApkSource,
  getReleaseMetadata,
};
