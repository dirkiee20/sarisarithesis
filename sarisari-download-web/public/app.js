const releaseShaMap = new Map();

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'External';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function formatDate(isoString) {
  if (!isoString) return 'Latest';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Latest';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}

async function copyText(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    showToast(`${label} copied to clipboard`);
  } catch {
    showToast('Copy failed — please copy manually');
  }
}

function applyReleaseCard(key, release) {
  const statusEl = document.querySelector(`[data-status="${key}"]`);
  const versionEl = document.querySelector(`[data-version="${key}"]`);
  const sizeEl = document.querySelector(`[data-size="${key}"]`);
  const updatedEl = document.querySelector(`[data-updated="${key}"]`);
  const btnEl = document.querySelector(`[data-download-btn="${key}"]`);
  const checksumBox = document.querySelector(`[data-checksum-box="${key}"]`);
  const shaEl = document.querySelector(`[data-sha256="${key}"]`);

  if (versionEl && release.version) {
    versionEl.textContent = `v${release.version}`;
  }
  if (sizeEl) {
    sizeEl.textContent = release.available ? formatBytes(release.sizeBytes) : 'Unavailable';
  }
  if (updatedEl) {
    updatedEl.textContent = release.available ? formatDate(release.updatedAt) : '--';
  }

  if (statusEl) {
    statusEl.classList.remove('is-ready', 'is-missing');
    if (release.available) {
      statusEl.textContent = 'Ready to Download';
      statusEl.classList.add('is-ready');
    } else {
      statusEl.textContent = 'Build Pending';
      statusEl.classList.add('is-missing');
    }
  }

  if (btnEl) {
    btnEl.href = release.downloadPath;
    btnEl.setAttribute('download', release.downloadFilename);
    if (!release.available) {
      btnEl.classList.add('btn-disabled');
      btnEl.setAttribute('aria-disabled', 'true');
    } else {
      btnEl.classList.remove('btn-disabled');
      btnEl.removeAttribute('aria-disabled');
    }
  }

  if (checksumBox && shaEl && release.sha256) {
    releaseShaMap.set(key, release.sha256);
    shaEl.textContent = release.sha256;
    checksumBox.hidden = false;
  }
}

async function loadReleases() {
  try {
    const res = await fetch('/api/releases', { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to load release metadata');
    const data = await res.json();
    if (data?.apps?.cashier) applyReleaseCard('cashier', data.apps.cashier);
    if (data?.apps?.owner) applyReleaseCard('owner', data.apps.owner);
  } catch (err) {
    console.error('Could not fetch release metadata:', err);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const yearEl = document.getElementById('year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  document.querySelectorAll('[data-download-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const appKey = btn.getAttribute('data-download-btn');
      const label = appKey === 'owner' ? 'Owner APK' : 'Cashier APK';
      showToast(`Starting ${label} download...`);
    });
  });

  document.querySelectorAll('[data-copy-link]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const relativePath = btn.getAttribute('data-copy-link');
      const label = btn.getAttribute('data-label') || 'Download link';
      const absoluteUrl = new URL(relativePath, window.location.origin).href;
      copyText(absoluteUrl, label);
    });
  });

  document.querySelectorAll('[data-copy-sha]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-copy-sha');
      const sha = releaseShaMap.get(key);
      if (sha) copyText(sha, 'SHA-256 checksum');
    });
  });

  loadReleases();
});
