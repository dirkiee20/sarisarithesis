import Link from 'next/link';

/** A number tile. With `href` the whole card opens the page behind the number. */
export default function KpiCard({ label, value, note, alert, href }) {
  const body = (
    <>
      <div className="kpi-value">{value}</div>
      <div className="kpi-label">{label}</div>
      {note && <div className="kpi-change">{note}</div>}
      {href && <span className="kpi-more" aria-hidden="true">View →</span>}
    </>
  );
  const className = `kpi-card ${alert ? 'alert' : ''} ${href ? 'kpi-link' : ''}`;
  return href ? (
    <Link href={href} className={className} title={`See ${label.toLowerCase()}`}>{body}</Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
