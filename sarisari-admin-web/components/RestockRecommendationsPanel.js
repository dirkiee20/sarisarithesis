'use client';

import Link from 'next/link';

function formatNumber(value, digits = 0) {
  return Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function getPriorityBadge(priority) {
  if (priority === 'critical') return 'badge badge-red';
  if (priority === 'high') return 'badge badge-amber';
  if (priority === 'medium') return 'badge badge-blue';
  return 'badge badge-gray';
}

function getActionLabel(actionType) {
  if (actionType === 'restock_now') return 'Restock now';
  if (actionType === 'restock_soon') return 'Restock soon';
  if (actionType === 'overstock_risk') return 'Overstock risk';
  if (actionType === 'slow_moving') return 'Slow moving';
  return 'Healthy';
}

export default function RestockRecommendationsPanel({
  restock,
  title = 'Restock watchlist',
  showTenant = false,
  limit,
}) {
  const summary = restock?.summary || {};
  const all = restock?.recommendations || [];
  const recommendations = limit ? all.slice(0, limit) : all;

  return (
    <div className="card flush">
      <div className="card-header" style={{ paddingBottom: 14 }}>
        <div>
          <div className="card-title">{title}</div>
          <div className="card-subtitle">
            {formatNumber(summary.totalProducts || 0)} products checked · {formatNumber(summary.actionable || 0)} need action
          </div>
        </div>
        <div className="analytics-chip-row">
          <span className="badge badge-red plain">{summary.critical || 0} critical</span>
          <span className="badge badge-amber plain">{summary.high || 0} high</span>
          <span className="badge badge-gray plain">{summary.overstockRisk || 0} overstock</span>
        </div>
      </div>

      {recommendations.length === 0 ? (
        <div className="empty-state" style={{ borderTop: '1px solid var(--border)' }}>
          {Number(summary.actionable || 0) > 0 ? (
            <>
              <h3>{formatNumber(summary.actionable)} products are low or out of stock</h3>
              <p>{showTenant ? 'See each store’s Products tab for the list.' : 'See the Products tab for the list.'}</p>
            </>
          ) : (
            <h3>Nothing to restock right now</h3>
          )}
        </div>
      ) : (
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                {showTenant && <th>Store</th>}
                <th>Priority</th>
                <th className="num">Stock</th>
                <th className="num">Sold / day</th>
                <th className="num">Lasts</th>
                <th className="num">Order qty</th>
                <th>Restock by</th>
              </tr>
            </thead>
            <tbody>
              {recommendations.map((item) => (
                <tr key={`${item.tenantId}-${item.productId}`}>
                  <td>
                    <div className="cell-title">{item.productName}</div>
                    <div className="cell-sub">{item.category} · {getActionLabel(item.actionType)}</div>
                  </td>
                  {showTenant && (
                    <td>
                      <Link href={`/tenants/${item.tenantId}`} className="cell-title">{item.businessName}</Link>
                    </td>
                  )}
                  <td><span className={getPriorityBadge(item.priority)}>{item.priority}</span></td>
                  <td className="num">{formatNumber(item.currentStock)}</td>
                  <td className="num">{formatNumber(item.dailyDemand, 1)}</td>
                  <td className="num">{item.stockCoverageDays === null ? '—' : `${formatNumber(item.stockCoverageDays, 1)} d`}</td>
                  <td className="num">{formatNumber(item.suggestedOrderQuantity || 0)}</td>
                  <td className="muted">{item.optimalRestockDate || 'Monitor'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {limit && all.length > limit && (
        <div className="pagination"><span className="pagination-info">Showing {limit} of {all.length}</span></div>
      )}
    </div>
  );
}
