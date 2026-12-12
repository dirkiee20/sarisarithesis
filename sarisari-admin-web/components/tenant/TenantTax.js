'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { formatCurrency, formatDate, monthStartKey, todayKey } from '@/lib/format';

function periodPresets() {
  const today = todayKey();
  const [year, month] = today.split('-').map(Number);
  const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
  return {
    month: { label: 'This month', startDate: monthStartKey(), endDate: today },
    quarter: {
      label: 'This quarter',
      startDate: `${year}-${String(quarterStartMonth).padStart(2, '0')}-01`,
      endDate: today,
    },
    year: { label: 'This year', startDate: `${year}-01-01`, endDate: today },
  };
}

export default function TenantTax({ tenant, onChanged }) {
  const [form, setForm] = useState({
    tin: tenant.tin || '',
    taxType: tenant.tax_type || 'non_vat',
    rdoCode: tenant.rdo_code || '',
    birCorNumber: tenant.bir_cor_number || '',
    businessPermitNumber: tenant.business_permit_number || '',
  });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const presets = periodPresets();
  const [preset, setPreset] = useState('month');
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState('');

  const loadSummary = () => {
    const { startDate, endDate } = presets[preset];
    api
      .getTenantTaxSummary(tenant.id, { startDate, endDate })
      .then((result) => {
        setSummary(result);
        setSummaryError('');
      })
      .catch((err) => setSummaryError(err.message));
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(loadSummary, [tenant.id, preset]);

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async () => {
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const result = await api.updateTenantTax(tenant.id, form);
      setForm((f) => ({ ...f, tin: result.tenant.tin || '' }));
      setMessage('Tax details saved.');
      loadSummary();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const taxTypes = summary?.taxTypes || {};
  // What the store still has to provide, from the details on file.
  const missing = [
    ['tin', 'TIN'],
    ['rdo_code', 'RDO code'],
    ['bir_cor_number', 'COR number'],
    ['business_permit_number', 'business permit number'],
  ]
    .filter(([column]) => !tenant[column])
    .map(([, label]) => label);

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-header">
          <div className="card-title">Tax registration</div>
        </div>
        <p className="muted" style={{ marginBottom: 12 }}>
          The owner can enter these in the owner app under Account, Tax details. Check them here and correct any mistake.
        </p>
        {missing.length > 0 && (
          <div className="warn-panel" style={{ marginBottom: 12 }}>
            Not on file yet: {missing.join(', ')}.
          </div>
        )}
        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
        {message && <div className="note-panel" style={{ marginBottom: 12 }}>{message}</div>}
        <div className="form-group">
          <label className="form-label" htmlFor="tax-tin">TIN</label>
          <input id="tax-tin" className="form-input" placeholder="123-456-789-000" value={form.tin} onChange={update('tin')} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="tax-type">Tax type</label>
          <select id="tax-type" className="form-select" value={form.taxType} onChange={update('taxType')}>
            {Object.entries(taxTypes).map(([key, type]) => (
              <option key={key} value={key}>{type.label}</option>
            ))}
            {Object.keys(taxTypes).length === 0 && <option value={form.taxType}>{form.taxType}</option>}
          </select>
          {taxTypes[form.taxType] && (
            <p className="muted" style={{ marginTop: 6 }}>{taxTypes[form.taxType].description}</p>
          )}
        </div>
        <div className="grid-2" style={{ gap: '0 12px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor="tax-rdo">RDO code</label>
            <input id="tax-rdo" className="form-input" placeholder="e.g. 081" value={form.rdoCode} onChange={update('rdoCode')} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="tax-cor">BIR COR number (Form 2303)</label>
            <input id="tax-cor" className="form-input" value={form.birCorNumber} onChange={update('birCorNumber')} />
          </div>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="tax-permit">Mayor&apos;s / business permit number</label>
          <input id="tax-permit" className="form-input" value={form.businessPermitNumber} onChange={update('businessPermitNumber')} />
        </div>
        <button className="btn btn-primary" disabled={saving} onClick={save}>
          {saving ? 'Saving' : 'Save'}
        </button>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">Estimated tax</div>
          <select className="form-select" style={{ width: 'auto' }} value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Period">
            {Object.entries(presets).map(([key, p]) => <option key={key} value={key}>{p.label}</option>)}
          </select>
        </div>
        {summaryError && <div className="error-banner">{summaryError}</div>}
        {summary && (
          <>
            <div className="mini-stats">
              <div className="mini-stat"><strong>{formatCurrency(summary.grossSales)}</strong><span>Gross sales</span></div>
              <div className="mini-stat"><strong>{formatCurrency(summary.taxableBase)}</strong><span>Taxable base</span></div>
              <div className="mini-stat"><strong style={{ color: 'var(--warning)' }}>{formatCurrency(summary.estimatedTax)}</strong><span>Estimated tax</span></div>
            </div>
            {[
              ['Period', `${formatDate(summary.period.startDate)} – ${formatDate(summary.period.endDate)}`],
              ['Tax type', summary.taxTypeLabel],
              ['BIR form', summary.form],
              ['Computation', summary.basis],
              ['Year-to-date sales', formatCurrency(summary.yearToDateSales)],
            ].map(([label, value]) => (
              <div key={label} className="info-row">
                <span className="info-row-label">{label}</span>
                <span className="info-row-value" style={{ textAlign: 'right', maxWidth: '60%' }}>{value}</span>
              </div>
            ))}
            {summary.warnings.map((w) => (
              <div key={w} className="warn-panel" style={{ marginTop: 12 }}>{w}</div>
            ))}
            <div className="muted" style={{ marginTop: 12 }}>
              Estimate only. Excludes input VAT and deductions.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
