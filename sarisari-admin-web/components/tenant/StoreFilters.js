'use client';

/** Today in Manila, YYYY-MM-DD: stores' dates are Philippine dates. */
export function manilaTodayKey() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

/** The Manila date `days` days before today. */
export function daysAgoKey(days) {
  return new Date(Date.parse(`${manilaTodayKey()}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
}

export function BranchSelect({ id, branches = [], value, onChange, allLabel = 'All branches', extra }) {
  if (branches.length < 2 && !extra) return null;
  return (
    <div className="form-group">
      <label className="form-label" htmlFor={id}>Branch</label>
      <select id={id} className="form-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {extra}
        {branches.map((b) => (
          <option key={b.id} value={b.id}>{b.name}{b.is_active ? '' : ' (closed)'}</option>
        ))}
      </select>
    </div>
  );
}

export function DateRange({ filters, setFilters }) {
  return (
    <>
      <div className="form-group">
        <label className="form-label" htmlFor="range-from">From</label>
        <input
          id="range-from"
          type="date"
          className="form-input"
          value={filters.startDate}
          max={filters.endDate}
          onChange={(e) => e.target.value && setFilters((f) => ({ ...f, startDate: e.target.value }))}
        />
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="range-to">To</label>
        <input
          id="range-to"
          type="date"
          className="form-input"
          value={filters.endDate}
          min={filters.startDate}
          onChange={(e) => e.target.value && setFilters((f) => ({ ...f, endDate: e.target.value }))}
        />
      </div>
    </>
  );
}
