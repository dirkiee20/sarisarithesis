'use client';
import Icon from './Icon';

/** Footer for paged tables: "1–15 of 103" with prev/next and nearby page numbers. */
export default function Pagination({ page, pageSize, total, totalPages, onPage }) {
  if (!totalPages || totalPages <= 1) return null;

  const start = Math.max(1, Math.min(page - 2, totalPages - 4));
  const pages = Array.from({ length: Math.min(5, totalPages) }, (_, i) => start + i);

  return (
    <div className="pagination">
      <span className="pagination-info">
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="pagination-controls">
        <button className="page-btn" onClick={() => onPage(page - 1)} disabled={page === 1} aria-label="Previous page">
          <Icon name="chevronLeft" size={14} />
        </button>
        {pages.map((p) => (
          <button
            key={p}
            className="page-btn"
            style={p === page ? { background: 'var(--accent-dim)', color: 'var(--accent-hover)', borderColor: 'var(--accent)' } : undefined}
            onClick={() => onPage(p)}
          >
            {p}
          </button>
        ))}
        <button className="page-btn" onClick={() => onPage(page + 1)} disabled={page === totalPages} aria-label="Next page">
          <Icon name="chevronRight" size={14} />
        </button>
      </div>
    </div>
  );
}
