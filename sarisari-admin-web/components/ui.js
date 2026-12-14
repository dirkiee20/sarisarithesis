'use client';

export function Kpis({ items }) {
  return (
    <div className="kpi-grid">
      {items.map((kpi) => (
        <div key={kpi.label} className={`kpi-card ${kpi.alert ? 'alert' : ''}`}>
          <div className="kpi-value">{kpi.value}</div>
          <div className="kpi-label">{kpi.label}</div>
        </div>
      ))}
    </div>
  );
}

export function Loading() {
  return (
    <div className="card">
      <div className="spinner" style={{ margin: '24px auto' }} />
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          className={`tab ${value === t.key ? 'active' : ''}`}
          onClick={() => onChange(t.key)}
        >
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export const HEALTH_BADGES = {
  ok: { label: 'Working', badge: 'badge-green' },
  warning: { label: 'Needs a look', badge: 'badge-amber' },
  down: { label: 'Down', badge: 'badge-red' },
  unknown: { label: 'Not measured', badge: 'badge-gray' },
};

