'use client';

import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { COLORS, baseOptions } from '@/lib/chart-theme';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler);

function formatCurrency(value, options = {}) {
  const { compact = false, decimals = 0 } = options;

  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    notation: compact ? 'compact' : 'standard',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number(value || 0));
}

function formatPercent(value) {
  const prefix = Number(value || 0) > 0 ? '+' : '';
  return `${prefix}${Number(value || 0).toFixed(1)}%`;
}

function formatShortDate(value) {
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
}

function getSignalBadge(signal) {
  if (signal === 'growth') return 'badge badge-green';
  if (signal === 'softening') return 'badge badge-amber';
  return 'badge badge-blue';
}

function getSignalLabel(signal) {
  if (signal === 'growth') return 'Growth';
  if (signal === 'softening') return 'Slowing';
  return 'Stable';
}

export default function AiForecastPanel({ forecast, title = 'Revenue forecast' }) {
  const historicalSeries = forecast?.historicalSeries || [];
  const forecastSeries = forecast?.forecastSeries || [];

  if (
    !forecast ||
    forecast?.summary?.populatedDays === 0 ||
    (historicalSeries.length === 0 && forecastSeries.length === 0)
  ) {
    return (
      <div className="card">
        <div className="card-header">
          <div className="card-title">{title}</div>
        </div>
        <div className="empty-state">
          <h3>Not enough sales yet</h3>
          <p>A forecast appears once there is transaction history.</p>
        </div>
      </div>
    );
  }

  const labels = [...historicalSeries.map((entry) => entry.label), ...forecastSeries.map((entry) => entry.label)];
  const lastActual = historicalSeries[historicalSeries.length - 1]?.revenue ?? null;

  const chartData = {
    labels,
    datasets: [
      {
        label: 'Actual',
        data: [...historicalSeries.map((entry) => entry.revenue), ...Array(forecastSeries.length).fill(null)],
        borderColor: COLORS.accent,
        backgroundColor: COLORS.accentSoft,
        pointRadius: 0,
        pointHoverRadius: 4,
        borderWidth: 2,
        tension: 0.3,
        fill: true,
      },
      {
        label: 'Forecast',
        data: [
          ...Array(Math.max(historicalSeries.length - 1, 0)).fill(null),
          lastActual,
          ...forecastSeries.map((entry) => entry.predictedRevenue),
        ],
        borderColor: COLORS.gray,
        pointRadius: 0,
        pointHoverRadius: 4,
        borderDash: [5, 4],
        borderWidth: 2,
        tension: 0.3,
        fill: false,
      },
    ],
  };

  const options = baseOptions({ yFormat: (value) => formatCurrency(value, { compact: true }), legend: true });
  options.plugins.tooltip = {
    ...options.plugins.tooltip,
    displayColors: true,
    callbacks: {
      label(context) {
        return ` ${context.dataset.label}: ${formatCurrency(context.parsed.y || 0)}`;
      },
    },
  };

  const summary = forecast.summary || {};

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">{title}</div>
        <div className="analytics-chip-row">
          <span className={getSignalBadge(forecast.signal)}>{getSignalLabel(forecast.signal)}</span>
          <span className="badge badge-gray plain">{Math.round((forecast.confidence || 0) * 100)}% confidence</span>
        </div>
      </div>

      <div className="chart-container-lg">
        <Line data={chartData} options={options} />
      </div>

      <div className="ai-stat-grid">
        <div className="analytics-inline-stat">
          <span className="analytics-inline-label">Next 7 days</span>
          <strong>{formatCurrency(summary.predictedRevenue7d)}</strong>
        </div>
        <div className="analytics-inline-stat">
          <span className="analytics-inline-label">Next 30 days</span>
          <strong>{formatCurrency(summary.predictedRevenue30d)}</strong>
        </div>
        <div className="analytics-inline-stat">
          <span className="analytics-inline-label">vs. last 30 days</span>
          <strong>{formatPercent(summary.deltaPercent30d)}</strong>
        </div>
        <div className="analytics-inline-stat">
          <span className="analytics-inline-label">Peak day</span>
          <strong>{summary.peakForecastDate ? formatShortDate(summary.peakForecastDate) : '—'}</strong>
        </div>
      </div>
    </div>
  );
}
