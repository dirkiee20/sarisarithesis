function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Turns sparse [{ date, count }] rows into one point per day for the last `days` days. */
export function dailySeries(rows, days = 30) {
  const counts = new Map(rows.map((r) => [dayKey(new Date(r.date)), Number(r.count || 0)]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const labels = [];
  const data = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - offset);
    labels.push(d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }));
    data.push(counts.get(dayKey(d)) || 0);
  }
  return { labels, data };
}

/** Counts items per calendar month (by `created_at`) for the last `months` months. */
export function monthlySeries(items, months = 6) {
  const counts = new Map();
  items.forEach((item) => {
    const d = new Date(item.created_at);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const now = new Date();
  const labels = [];
  const data = [];
  for (let offset = months - 1; offset >= 0; offset -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    labels.push(d.toLocaleDateString('en-PH', { month: 'short' }));
    data.push(counts.get(`${d.getFullYear()}-${d.getMonth()}`) || 0);
  }
  return { labels, data };
}

export function percent(part, whole) {
  return whole ? (part / whole) * 100 : 0;
}
