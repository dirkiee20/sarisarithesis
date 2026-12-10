'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import AppShell from '@/components/AppShell';
import { useAuth } from '@/lib/auth-context';
import api from '@/lib/api';

export default function SettingsPage() {
  const { admin } = useAuth();
  const initials = admin?.fullName
    ?.split(' ')
    .map(n => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'SA';

  return (
    <AppShell title="Settings" subtitle="Platform configuration">
      <div className="settings-grid">
        <div className="settings-column">
          {/* Admin Profile */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Platform Admin Profile</div>
            </div>
            <div className="settings-profile-panel">
              <div className="avatar" style={{ width: 52, height: 52, fontSize: 20 }}>
                {initials}
              </div>
              <div className="settings-profile-meta">
                <div style={{ fontWeight: 700, fontSize: 16 }}>
                  {admin?.fullName || 'Platform Admin'}
                </div>
                <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                  {admin?.email || 'admin@sarisari.pro'}
                </div>
                <div style={{ marginTop: 6 }}>
                  <span className="badge badge-purple">Platform Administrator</span>
                </div>
              </div>
            </div>
          </div>

          {/* API Configuration */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">API Configuration</div>
            </div>
            {[
              {
                label: 'API Endpoint',
                value:
                  process.env.NEXT_PUBLIC_API_URL ||
                  'https://sarisari-backend-production.up.railway.app',
              },
              { label: 'Environment', value: process.env.NODE_ENV || 'development' },
            ].map(item => (
              <div key={item.label} className="info-row settings-info-row">
                <span className="info-row-label">{item.label}</span>
                <code className="settings-code">{item.value}</code>
              </div>
            ))}
          </div>
        </div>

        <div className="settings-column">
          <BillingSettingsCard />
          <TaxSettingsCard />

          {/* Subscription Tier Pricing */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">Subscription Tier Pricing</div>
              <Link href="/policies" className="btn btn-ghost btn-xs">Full plan rules</Link>
            </div>
            <div className="settings-tier-list">
              {[
                { tier: 'Free', price: '\u20B10/month', features: '50 products, 1 user, 30-day history' },
                { tier: 'Pro', price: '\u20B1299/month', features: 'Unlimited products, 5 users, AI features' },
                { tier: 'Enterprise', price: '\u20B1999/month', features: 'Unlimited everything, priority support' },
              ].map(t => (
                <div key={t.tier} className="settings-tier-card">
                  <div className="settings-tier-top">
                    <span className="settings-tier-name">{t.tier}</span>
                    <span className="settings-tier-price">{t.price}</span>
                  </div>
                  <span className="settings-tier-features">{t.features}</span>
                </div>
              ))}
            </div>
          </div>

          {/* About */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">About Sarisari Pro</div>
            </div>
            {[
              { label: 'Platform Version', value: 'v1.0.0' },
              { label: 'Dashboard Version', value: 'v1.0.0' },
              { label: 'Database', value: 'PostgreSQL (Hosted)' },
            ].map(item => (
              <div key={item.label} className="info-row">
                <span className="info-row-label">{item.label}</span>
                <span className="info-row-value">{item.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function TaxSettingsCard() {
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
        <div className="card-header"><div className="card-title">Tax settings</div></div>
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
      setMessage('Tax settings saved.');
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
          <div className="card-title">Tax settings</div>
          <div className="card-subtitle">Used for subscription receipts and store tax estimates</div>
        </div>
      </div>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      {message && <div className="note-panel" style={{ marginBottom: 12 }}>{message}</div>}
      {field('platformBusinessName', 'Registered business name')}
      <div className="grid-2" style={{ gap: 12 }}>
        {field('platformTin', 'Platform TIN', { placeholder: '123-456-789-000' })}
        {field('platformAddress', 'Registered address')}
        {field('vatRate', 'VAT rate (%)', { type: 'number', step: '0.01' })}
        {field('percentageTaxRate', 'Percentage tax rate (%)', { type: 'number', step: '0.01' })}
        {field('eightPercentRate', '8% option rate (%)', { type: 'number', step: '0.01' })}
        {field('eightPercentExemption', '8% option yearly exemption (₱)', { type: 'number' })}
        {field('vatThreshold', 'VAT registration threshold (₱)', { type: 'number' })}
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 14 }}>
        <input
          type="checkbox"
          checked={Boolean(settings.subscriptionPricesIncludeVat)}
          onChange={(e) => setSettings((s) => ({ ...s, subscriptionPricesIncludeVat: e.target.checked }))}
        />
        Subscription prices include VAT
      </label>
      <button className="btn btn-primary" disabled={saving} onClick={save}>
        {saving ? 'Saving...' : 'Save tax settings'}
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
      setMessage('Payment details saved. Owners see them on the Pay screen.');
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
          <div className="card-subtitle">Where store owners send subscription payments, shown in the owner app</div>
        </div>
      </div>
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      {message && <div className="note-panel" style={{ marginBottom: 12 }}>{message}</div>}
      <div className="grid-2" style={{ gap: 12 }}>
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
        {saving ? 'Saving...' : 'Save payment details'}
      </button>
    </div>
  );
}
