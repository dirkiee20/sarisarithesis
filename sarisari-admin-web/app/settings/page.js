'use client';
import { useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import { useAuth } from '@/lib/auth-context';
import api from '@/lib/api';
import { usePlanTerms } from '@/lib/plans';

export default function SettingsPage() {
  const { admin } = useAuth();
  const initials = admin?.fullName
    ?.split(' ')
    .map(n => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'SA';

  return (
    <AppShell title="Settings">
      <div className="settings-grid">
        <div className="settings-column">
          <div className="card">
            <div className="card-header">
              <div className="card-title">Account</div>
            </div>
            <div className="settings-profile-panel" style={{ marginBottom: 8 }}>
              <div className="avatar" style={{ width: 44, height: 44, fontSize: 16, borderRadius: '50%' }}>
                {initials}
              </div>
              <div className="settings-profile-meta">
                <div className="cell-title">{admin?.fullName || 'Platform Admin'}</div>
                <div className="cell-sub">{admin?.email}</div>
              </div>
            </div>
            {[
              { label: 'Role', value: 'Platform administrator' },
              {
                label: 'API',
                value: process.env.NEXT_PUBLIC_API_URL || 'https://sarisari-backend-production.up.railway.app',
                code: true,
              },
              { label: 'Environment', value: process.env.NODE_ENV || 'development', code: true },
            ].map((item) => (
              <div key={item.label} className="info-row settings-info-row">
                <span className="info-row-label">{item.label}</span>
                {item.code
                  ? <code className="settings-code">{item.value}</code>
                  : <span className="info-row-value">{item.value}</span>}
              </div>
            ))}
          </div>
        </div>

        <div className="settings-column">
          <BillingSettingsCard />
          <TaxSettingsCard />
        </div>
      </div>
    </AppShell>
  );
}

/** One line showing what a store pays for Pro under these settings. */
function vatExample(settings, proPrice) {
  const rate = Number(settings.vatRate) || 0;
  const peso = (n) => `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const price = Number(proPrice) || 0;
  if (!price) return '';
  if (settings.platformTaxType === 'non_vat' || rate <= 0) {
    return `Stores pay the plan price with no VAT: Pro is ${peso(price)} a month. Invoices say the platform is Non-VAT.`;
  }
  if (settings.subscriptionVatMode === 'included') {
    const vat = Math.round((price * rate * 100) / (100 + rate)) / 100;
    return `Stores pay the plan price, with VAT inside it: Pro is ${peso(price)}, of which ${peso(vat)} is VAT.`;
  }
  const vat = Math.round(price * rate) / 100;
  return `Stores pay the plan price plus ${rate}% VAT: Pro is ${peso(price)} + ${peso(vat)} VAT = ${peso(price + vat)} a month.`;
}

function TaxSettingsCard() {
  const terms = usePlanTerms();
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.getTaxSettings().then((r) => setSettings(r.settings)).catch((err) => setError(err.message));
  }, []);

  if (!settings) {
    return (
      <div className="card">
        <div className="card-header"><div className="card-title">Tax</div></div>
        {error ? <div className="error-banner">{error}</div> : <div className="spinner" />}
      </div>
    );
  }

  const field = (key, label, props = {}) => (
    <div className="form-group">
      <label className="form-label" htmlFor={`tax-${key}`}>{label}</label>
      <input
        id={`tax-${key}`}
        className="form-input"
        value={settings[key] ?? ''}
        onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.value }))}
        {...props}
      />
    </div>
  );

  const save = async () => {
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const result = await api.saveTaxSettings(settings);
      setSettings(result.settings);
      setMessage('Saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Tax</div>
        </div>
      </div>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      {message && <div className="note-panel" style={{ marginBottom: 12 }}>{message}</div>}
      {field('platformBusinessName', 'Registered business name')}
      <div className="grid-2" style={{ gap: '0 12px' }}>
        {field('platformTin', 'Platform TIN', { placeholder: '123-456-789-000' })}
        {field('platformAddress', 'Registered address')}
        {field('vatRate', 'VAT rate (%)', { type: 'number', step: '0.01' })}
        {field('percentageTaxRate', 'Percentage tax rate (%)', { type: 'number', step: '0.01' })}
        {field('eightPercentRate', '8% option rate (%)', { type: 'number', step: '0.01' })}
        {field('eightPercentExemption', '8% option yearly exemption (₱)', { type: 'number' })}
        {field('vatThreshold', 'VAT registration threshold (₱)', { type: 'number' })}
      </div>
      <div className="grid-2" style={{ gap: '0 12px' }}>
        <div className="form-group">
          <label className="form-label" htmlFor="tax-platformTaxType">Platform registration</label>
          <select
            id="tax-platformTaxType"
            className="form-select"
            value={settings.platformTaxType || 'vat'}
            onChange={(e) => setSettings((s) => ({ ...s, platformTaxType: e.target.value }))}
          >
            <option value="vat">VAT-registered</option>
            <option value="non_vat">Non-VAT</option>
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="tax-subscriptionVatMode">VAT on plan prices</label>
          <select
            id="tax-subscriptionVatMode"
            className="form-select"
            disabled={settings.platformTaxType === 'non_vat'}
            value={settings.platformTaxType === 'non_vat' ? 'none' : settings.subscriptionVatMode || 'added'}
            onChange={(e) => setSettings((s) => ({ ...s, subscriptionVatMode: e.target.value }))}
          >
            {settings.platformTaxType === 'non_vat' && <option value="none">No VAT charged</option>}
            <option value="added">Added on top of the price</option>
            <option value="included">Included in the price</option>
          </select>
        </div>
      </div>
      <div className="note-panel" style={{ marginBottom: 12 }}>
        {vatExample(settings, terms?.plans?.pro?.monthlyPrice)}
      </div>
      <button className="btn btn-primary" disabled={saving} onClick={save}>
        {saving ? 'Saving' : 'Save'}
      </button>
    </div>
  );
}

function BillingSettingsCard() {
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.getBillingSettings().then((r) => setSettings(r.settings)).catch((err) => setError(err.message));
  }, []);

  if (!settings) {
    return (
      <div className="card">
        <div className="card-header"><div className="card-title">Payment details</div></div>
        {error ? <div className="error-banner">{error}</div> : <div className="spinner" />}
      </div>
    );
  }

  const field = (key, label, props = {}) => (
    <div className="form-group">
      <label className="form-label" htmlFor={`bill-${key}`}>{label}</label>
      <input
        id={`bill-${key}`}
        className="form-input"
        value={settings[key] ?? ''}
        onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.value }))}
        {...props}
      />
    </div>
  );

  const save = async () => {
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const result = await api.saveBillingSettings(settings);
      setSettings(result.settings);
      setMessage('Saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Payment details</div>
          <div className="card-subtitle">Shown to owners on the Pay screen</div>
        </div>
      </div>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      {message && <div className="note-panel" style={{ marginBottom: 12 }}>{message}</div>}
      <div className="grid-2" style={{ gap: '0 12px' }}>
        {field('gcashName', 'GCash account name')}
        {field('gcashNumber', 'GCash number', { placeholder: '09XX XXX XXXX' })}
        {field('bankName', 'Bank')}
        {field('bankAccountName', 'Bank account name')}
        {field('bankAccountNumber', 'Bank account number')}
      </div>
      <div className="form-group">
        <label className="form-label" htmlFor="bill-instructions">Instructions for owners</label>
        <textarea
          id="bill-instructions"
          className="form-input"
          rows={3}
          value={settings.instructions ?? ''}
          onChange={(e) => setSettings((s) => ({ ...s, instructions: e.target.value }))}
        />
      </div>
      <button className="btn btn-primary" disabled={saving} onClick={save}>
        {saving ? 'Saving' : 'Save'}
      </button>
    </div>
  );
}
