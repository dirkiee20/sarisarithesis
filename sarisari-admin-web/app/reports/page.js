'use client';

import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import api from '@/lib/api';
import Icon from '@/components/Icon';
import { buildReportPdf } from '@/lib/report-pdf';
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  monthStartKey,
  todayKey,
} from '@/lib/format';

function presetRange(key) {
  const today = todayKey();
  const [year, month] = today.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  switch (key) {
    case 'today':
      return { startDate: today, endDate: today };
    case 'last_month': {
      const lastMonth = month === 1 ? 12 : month - 1;
      const lastMonthYear = month === 1 ? year - 1 : year;
      const days = new Date(lastMonthYear, lastMonth, 0).getDate();
      return { startDate: `${lastMonthYear}-${pad(lastMonth)}-01`, endDate: `${lastMonthYear}-${pad(lastMonth)}-${pad(days)}` };
    }
    case 'quarter': {
      const q = Math.floor((month - 1) / 3) * 3 + 1;
      return { startDate: `${year}-${pad(q)}-01`, endDate: today };
    }
    case 'year':
      return { startDate: `${year}-01-01`, endDate: today };
    case 'month':
    default:
      return { startDate: monthStartKey(), endDate: today };
  }
}

const PRESETS = [
  ['today', 'Today'],
  ['month', 'This month'],
  ['last_month', 'Last month'],
  ['quarter', 'This quarter'],
  ['year', 'This year'],
  ['custom', 'Custom'],
];

function formatCell(column, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (column.type === 'money') return formatCurrency(value);
  if (column.type === 'number') return formatNumber(value);
  if (column.type === 'date') return String(value).length > 10 ? formatDateTime(value) : formatDate(value);
  return String(value);
}

function csvValue(column, value) {
  if (value === null || value === undefined) return '';
  let out = value;
  if (column.type === 'money') out = Number(value).toFixed(2);
  else if (column.type === 'date') out = String(value).length > 10 ? new Date(value).toISOString() : String(value);
  out = String(out);
  return /[",\n]/.test(out) ? `"${out.replace(/"/g, '""')}"` : out;
}

function downloadCsv(report) {
  const header = report.columns.map((c) => csvValue({ type: 'text' }, c.label)).join(',');
  const rows = report.rows.map((row) => report.columns.map((c) => csvValue(c, row[c.key])).join(','));
  const totals = Object.keys(report.totals || {}).length
    ? [report.columns.map((c, i) => (i === 0 ? 'Total' : c.key in report.totals ? csvValue(c, report.totals[c.key]) : '')).join(',')]
    : [];
  const blob = new Blob([`﻿${[header, ...rows, ...totals].join('\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const period = report.period ? `_${report.period.startDate}_to_${report.period.endDate}` : `_${todayKey()}`;
  link.href = url;
  link.download = `${report.type}${period}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function reportPeriodText(report) {
  return report.period
    ? `${formatDate(report.period.startDate)} – ${formatDate(report.period.endDate)}`
    : `As of ${formatDate(todayKey())}`;
}

function downloadPdf(report) {
  const bytes = buildReportPdf(report, {
    brand: 'RetailPro · Platform report',
    subtitle: `${reportPeriodText(report)} · Generated ${formatDateTime(report.generatedAt)}`,
    formatCell,
  });
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  const period = report.period ? `_${report.period.startDate}_to_${report.period.endDate}` : `_${todayKey()}`;
  link.href = url;
  link.download = `${report.type}${period}.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const [types, setTypes] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [type, setType] = useState('sales');
  const [preset, setPreset] = useState('month');
  const [range, setRange] = useState(presetRange('month'));
  const [tenantId, setTenantId] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('type');
    api.getReportTypes().then((r) => {
      if (r.reports.some((report) => report.type === requested)) setType(requested);
      setTypes(r.reports);
    }).catch((err) => setError(err.message));
    api.getTenants({ limit: 500 }).then((r) => setTenants(r.tenants || [])).catch(console.error);
  }, []);

  const selected = types.find((t) => t.type === type);

  const generate = async (overrides = {}) => {
    const params = {
      startDate: range.startDate,
      endDate: range.endDate,
      tenantId,
      ...overrides,
    };
    setLoading(true);
    setError('');
    try {
      setReport(await api.getReport(overrides.type || type, params));
    } catch (err) {
      setError(err.message);
      setReport(null);
    } finally {
      setLoading(false);
    }
  };

  // Generate the default report on first load.
  useEffect(() => {
    if (types.length) generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [types.length]);

  const choosePreset = (key) => {
    setPreset(key);
    if (key !== 'custom') setRange(presetRange(key));
  };

  return (
    <AppShell title="Reports">
      <div className="no-print">
        <div className="report-picker" role="radiogroup" aria-label="Report type">
          {types.map((t) => (
            <button
              key={t.type}
              role="radio"
              aria-checked={type === t.type}
              title={t.description}
              className={`report-option ${type === t.type ? 'active' : ''}`}
              onClick={() => {
                setType(t.type);
                generate({ type: t.type });
              }}
            >
              {t.title}
            </button>
          ))}
        </div>

        <div className="card" style={{ marginBottom: 20 }}>
          <div className="toolbar" style={{ marginBottom: 0 }}>
            {selected?.usesPeriod !== false && (
              <>
                <div className="form-group">
                  <label className="form-label" htmlFor="report-period">Period</label>
                  <select id="report-period" className="form-select" value={preset} onChange={(e) => choosePreset(e.target.value)}>
                    {PRESETS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="report-start">From</label>
                  <input
                    id="report-start"
                    type="date"
                    className="form-input"
                    value={range.startDate}
                    onChange={(e) => { setPreset('custom'); setRange((r) => ({ ...r, startDate: e.target.value })); }}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="report-end">To</label>
                  <input
                    id="report-end"
                    type="date"
                    className="form-input"
                    value={range.endDate}
                    onChange={(e) => { setPreset('custom'); setRange((r) => ({ ...r, endDate: e.target.value })); }}
                  />
                </div>
              </>
            )}
            <div className="form-group">
              <label className="form-label" htmlFor="report-store">Store</label>
              <select id="report-store" className="form-select" value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
                <option value="">All stores</option>
                {tenants.map((t) => <option key={t.id} value={t.id}>{t.business_name}</option>)}
              </select>
            </div>
            <button className="btn btn-primary" onClick={() => generate()} disabled={loading}>
              {loading ? 'Generating' : 'Generate'}
            </button>
            <div className="toolbar-spacer" />
            <button className="btn btn-ghost" disabled={!report || !report.rows.length} onClick={() => downloadCsv(report)}>
              <Icon name="download" size={15} /> CSV
            </button>
            <button className="btn btn-ghost" disabled={!report} onClick={() => downloadPdf(report)}>
              <Icon name="download" size={15} /> PDF
            </button>
            <button className="btn btn-ghost" disabled={!report} onClick={() => window.print()}>
              <Icon name="printer" size={15} /> Print
            </button>
          </div>
        </div>
      </div>

      {error && <div className="error-banner" style={{ marginBottom: 16 }}>{error}</div>}

      {report && (
        <div className="card">
          <div className="report-sheet-header">
            <div className="print-only muted">RetailPro · Platform report</div>
            <h2>{report.title}</h2>
            <div className="muted">
              {reportPeriodText(report)}
              {' · '}Generated {formatDateTime(report.generatedAt)}
              {' · '}{report.rows.length} row{report.rows.length === 1 ? '' : 's'}
            </div>
          </div>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  {report.columns.map((c) => (
                    <th key={c.key} className={['money', 'number'].includes(c.type) ? 'num' : ''}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={report.columns.length} className="muted" style={{ textAlign: 'center', padding: 36 }}>
                      No data for this period
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row, i) => (
                    <tr key={i}>
                      {report.columns.map((c) => (
                        <td key={c.key} className={['money', 'number'].includes(c.type) ? 'num' : ''}>
                          {formatCell(c, row[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
                {report.rows.length > 0 && Object.keys(report.totals || {}).length > 0 && (
                  <tr className="report-totals">
                    {report.columns.map((c, i) => (
                      <td key={c.key} className={['money', 'number'].includes(c.type) ? 'num' : ''}>
                        {i === 0 ? 'Total' : c.key in report.totals ? formatCell(c, report.totals[c.key]) : ''}
                      </td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {report.notes?.length > 0 && (
            <div style={{ display: 'grid', gap: 4, marginTop: 14 }}>
              {report.notes.map((n) => <div key={n} className="muted">{n}</div>)}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
