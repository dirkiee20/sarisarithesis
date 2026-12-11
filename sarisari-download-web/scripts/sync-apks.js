const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const rootDir = path.resolve(__dirname, '..');
const downloadsDir = path.join(rootDir, 'public', 'downloads');

const targets = [
  {
    name: 'Cashier APK',
    source: path.resolve(
      rootDir,
      '../sarisaristore/build/app/outputs/flutter-apk/app-release.apk'
    ),
    dest: path.join(downloadsDir, 'sarisari-cashier.apk'),
  },
  {
    name: 'Owner APK',
    source: path.resolve(
      rootDir,
      '../sarisari-owner-app/build/app/outputs/flutter-apk/app-release.apk'
    ),
    dest: path.join(downloadsDir, 'sarisari-owner.apk'),
  },
];

function sha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

fs.mkdirSync(downloadsDir, { recursive: true });

let missingCount = 0;
for (const item of targets) {
  if (!fs.existsSync(item.source)) {
    console.warn(`[SKIP] ${item.name} not found at ${item.source}`);
    missingCount += 1;
    continue;
  }

  fs.copyFileSync(item.source, item.dest);
  const stat = fs.statSync(item.dest);
  const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`[OK]   ${item.name} -> ${path.relative(rootDir, item.dest)} (${sizeMb} MB)`);
  console.log(`       SHA-256: ${sha256(item.dest)}`);
}

if (missingCount > 0) {
  console.log('\nBuild missing Flutter APKs first with: flutter build apk --release');
  process.exitCode = 1;
}
