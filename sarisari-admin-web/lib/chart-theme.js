// Shared Chart.js styling for the light dashboard theme.
export const COLORS = {
  accent: '#4f46e5',
  accentSoft: 'rgba(79, 70, 229, 0.08)',
  teal: '#0d9488',
  gray: '#9ca3af',
  green: '#16a34a',
  amber: '#d97706',
  red: '#dc2626',
  grid: '#f0f1f3',
  tick: '#6b7280',
};

export const TIER_COLORS = { free: COLORS.gray, pro: COLORS.accent, enterprise: COLORS.teal };
export const STATUS_COLORS = { active: COLORS.green, inactive: COLORS.gray, suspended: COLORS.red, cancelled: COLORS.amber };

export const TOOLTIP = {
  backgroundColor: '#111827',
  titleColor: '#f9fafb',
  bodyColor: '#e5e7eb',
  padding: 10,
  cornerRadius: 6,
  displayColors: false,
  titleFont: { size: 12, weight: '600' },
  bodyFont: { size: 12 },
};

const axis = {
  grid: { color: COLORS.grid, drawTicks: false },
  border: { display: false },
  ticks: { color: COLORS.tick, font: { size: 11 }, padding: 8 },
};

export function baseOptions({ yFormat, legend = false } = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: legend
        ? { display: true, position: 'bottom', align: 'start', labels: { color: COLORS.tick, boxWidth: 8, boxHeight: 8, font: { size: 12 }, padding: 16 } }
        : { display: false },
      tooltip: TOOLTIP,
    },
    scales: {
      x: { ...axis, grid: { display: false }, ticks: { ...axis.ticks, maxRotation: 0, autoSkipPadding: 16 } },
      y: {
        ...axis,
        beginAtZero: true,
        ticks: { ...axis.ticks, precision: 0, ...(yFormat ? { callback: yFormat } : {}) },
      },
    },
  };
}
