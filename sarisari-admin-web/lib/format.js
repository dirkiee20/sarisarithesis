export function formatCurrency(value, { decimals = 2 } = {}) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number(value || 0));
}

export function formatNumber(value) {
  return Number(value || 0).toLocaleString('en-PH');
}

/** Accepts ISO timestamps or YYYY-MM-DD dates (shown without a timezone shift). */
export function formatDate(value) {
  if (!value) return '—';
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00`) : new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function monthStartKey() {
  return `${todayKey().slice(0, 8)}01`;
}

export const BILLING_BADGES = {
  free: 'badge-gray',
  current: 'badge-green',
  due_soon: 'badge-blue',
  due_today: 'badge-amber',
  grace: 'badge-amber',
  overdue: 'badge-red',
  suspended: 'badge-red',
  free_ended: 'badge-red',
};

export const SEVERITY_BADGES = {
  minor: 'badge-blue',
  major: 'badge-amber',
  critical: 'badge-red',
};
