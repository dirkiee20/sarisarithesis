'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import AppShell from '@/components/AppShell';
import { Kpis, Tabs, Loading, HEALTH_BADGES, useCanManage } from '@/components/ui';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const SYNC_STATES = {
  ok: { label: 'Synced today', badge: 'badge-green', help: 'Synced in the last 24 hours.' },
  offline: { label: 'Offline', badge: 'badge-gray', help: 'Nothing heard for a day. The store keeps selling offline; this is not a system failure.' },
  sync_errors: { label: 'Sync errors', badge: 'badge-amber', help: 'The store reaches the server but its sync fails or items are rejected.' },
  restricted: { label: 'Restricted', badge: 'badge-red', help: 'Sync is refused because the store is suspended or closed.' },
  never: { label: 'Never synced', badge: 'badge-gray', help: 'New store, or not using the cashier app yet.' },
};
const JOB_NAMES = {
  subscription_enforcement: 'Subscription enforcement',
  support_auto_close: 'Close resolved tickets',
  transfer_expiry: 'Expire ownership transfers',
  monitoring_cleanup: 'Clean up old monitoring data',
  notice_delivery: 'Send push notifications and emails',
  backup_alerts: 'Email admins about backup problems',
};
const APP_NAMES = { owner: 'Owner app', cashier: 'Cashier app' };

const pct = (u) => (u?.percent === null || u?.percent === undefined ? '—' : `${u.percent}%`);

function Sparkline({ samples }) {
  const points = samples.filter((s) => s.avg_response_ms !== null);
  if (points.length < 2) return <p className="muted">Not enough samples yet. One is taken every 5 minutes.</p>;
  const w = 600;
  const h = 80;
  const max = Math.max(...points.map((p) => p.avg_response_ms), 1);
  const path = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${((i / (points.length - 1)) * w).toFixed(1)},${(h - (p.avg_response_ms / max) * (h - 6) - 3).toFixed(1)}`)
    .join(' ');
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 80 }} role="img" aria-label="Average API response time, last 24 hours">
        <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" />
      </svg>
      <div className="muted" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>
        <span>{formatDateTime(points[0].created_at)}</span>
        <span>Highest {Math.round(max)} ms</span>
        <span>{formatDateTime(points[points.length - 1].created_at)}</span>
      </div>
    </div>
  );
}

function Overview({ health, samples, onRun, canManage, running, runResult }) {
  return (
    <>
      {health.alerts.length > 0 && (
        <div className="card">
          <div className="card-title" style={{ marginBottom: 8 }}>Alerts</div>
          {health.alerts.map((a, i) => (
            <div key={i} className={a.severity === 'critical' ? 'error-banner' : 'warn-panel'} style={{ marginBottom: 6 }}>
              {a.message}
            </div>
          ))}
        </div>
      )}
      <div className="card flush">
        <div className="card-toolbar">
          <div className="card-title">Services</div>
          <span className="muted" style={{ fontSize: 12 }}>Checked {formatDateTime(health.checkedAt)}</span>
        </div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Service</th><th>State</th><th>What was measured</th></tr></thead>
            <tbody>
              {health.components.map((c) => (
                <tr key={c.key}>
                  <td className="cell-title">{c.name}</td>
                  <td><span className={`badge ${HEALTH_BADGES[c.status]?.badge}`}>{HEALTH_BADGES[c.status]?.label}</span></td>
                  <td>
                    {c.detail}
                    {c.key === 'enforcement' && canManage && (
                      <div style={{ marginTop: 6 }}>
                        <button className="btn btn-ghost btn-xs" disabled={running} onClick={onRun}>
                          {running ? 'Running…' : 'Run enforcement now'}
                        </button>
                        {runResult && <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>{runResult}</span>}
                      </div>
                    )}
                    {c.key === 'backup' && (
                      <div style={{ marginTop: 4 }}><Link href="/backups">Open Backup &amp; Recovery</Link></div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card">
        <div className="card-title" style={{ marginBottom: 8 }}>Average API response time, last 24 hours</div>
        <Sparkline samples={samples} />
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        Uptime counts the 5-minute checks this server recorded against the checks expected since monitoring started
        {health.uptime?.month?.measuredSince ? ` (${formatDateTime(health.uptime.month.measuredSince)})` : ''}. Push
        notifications are not measured because the apps use in-app notices only.
      </p>
    </>
  );
}

function SyncTab() {
  const [state, setState] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.getSyncStatus(state ? { state } : {}).then(setData).catch((err) => setError(err.message));
  }, [state]);
  if (error) return <div className="error-banner">{error}</div>;
  if (!data) return <Loading />;
  return (
    <>
      {data.platformOutage?.outage ? (
        <div className="error-banner" style={{ marginBottom: 12 }}>
          Platform-wide sync problem: {data.platformOutage.failingStores} stores are failing and none has synced in the last 15 minutes.
        </div>
      ) : (
        <div className="note-panel" style={{ marginBottom: 12 }}>
          No platform-wide sync problem. A store that is offline or has sync errors is a problem for that store only.
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button className={`btn btn-sm ${state === '' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setState('')}>All</button>
        {Object.entries(SYNC_STATES).map(([k, v]) => (
          <button key={k} className={`btn btn-sm ${state === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setState(k)} title={v.help}>
            {v.label} ({data.counts[k] ?? 0})
          </button>
        ))}
      </div>
      {state && <p className="muted" style={{ marginBottom: 8 }}>{SYNC_STATES[state].help}</p>}
      <div className="card flush">
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Store</th><th>State</th><th>Last successful sync</th><th>Last attempt</th><th className="num">Failed (24 h)</th><th className="num">Rejected items (24 h)</th></tr></thead>
            <tbody>
              {data.stores.length === 0 ? (
                <tr><td colSpan={6}><div className="empty-state"><p className="muted">No stores here.</p></div></td></tr>
              ) : (
                data.stores.map((s) => (
                  <tr key={s.tenant_id}>
                    <td><Link href={`/subscribers/${s.tenant_id}`}>{s.business_name}</Link></td>
                    <td><span className={`badge ${SYNC_STATES[s.state].badge}`}>{SYNC_STATES[s.state].label}</span></td>
                    <td>{s.last_success_at ? formatDateTime(s.last_success_at) : <span className="muted">Never</span>}</td>
                    <td>
                      {s.last_attempt_at ? formatDateTime(s.last_attempt_at) : <span className="muted">—</span>}
                      {s.last_ok === false && s.last_error && <div className="cell-sub">{s.last_error}</div>}
                    </td>
                    <td className="num">{s.failed_24h}</td>
                    <td className="num">{s.rejected_24h}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function ErrorsTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.getSystemErrors().then(setData).catch((err) => setError(err.message));
  }, []);
  if (error) return <div className="error-banner">{error}</div>;
  if (!data) return <Loading />;
  return (
    <>
      <div className="card flush">
        <div className="card-toolbar"><div className="card-title">Most frequent, last 7 days</div></div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Request</th><th className="num">Count</th><th>Last seen</th><th>Latest message</th></tr></thead>
            <tbody>
              {data.byRoute.length === 0 ? (
                <tr><td colSpan={4}><div className="empty-state"><p className="muted">No server errors in the last 7 days.</p></div></td></tr>
              ) : (
                data.byRoute.map((r, i) => (
                  <tr key={i}>
                    <td><code>{r.method} {r.path}</code></td>
                    <td className="num">{r.count}</td>
                    <td>{formatDateTime(r.last_at)}</td>
                    <td className="muted">{r.message}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card flush">
        <div className="card-toolbar"><div className="card-title">Latest server errors</div></div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>When</th><th>Request</th><th>Status</th><th>Store</th><th>Message</th></tr></thead>
            <tbody>
              {data.errors.length === 0 ? (
                <tr><td colSpan={5}><div className="empty-state"><p className="muted">No server errors recorded.</p></div></td></tr>
              ) : (
                data.errors.map((e) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.created_at)}</td>
                    <td><code>{e.method} {e.path}</code></td>
                    <td>{e.status_code}</td>
                    <td>{e.business_name || <span className="muted">—</span>}</td>
                    <td className="muted">{e.message}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        These are errors on the server (status 500 and above). Crashes inside the phone apps are under Phone crashes.
      </p>
    </>
  );
}

function CrashesTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  useEffect(() => {
    api.getSystemCrashes().then(setData).catch((err) => setError(err.message));
  }, []);
  if (error) return <div className="error-banner">{error}</div>;
  if (!data) return <Loading />;
  return (
    <>
      <Kpis
        items={[
          { label: 'Crashes, last 24 hours', value: data.totals.last_24h, alert: data.totals.last_hour >= 5 },
          { label: 'Last hour', value: data.totals.last_hour },
          { label: 'Owner app, 24 hours', value: data.totals.owner_24h },
          { label: 'Cashier app, 24 hours', value: data.totals.cashier_24h },
        ]}
      />
      <div className="card flush">
        <div className="card-toolbar"><div className="card-title">Grouped crashes, last {data.days} days</div></div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>App</th><th>Crash</th><th className="num">Times</th><th className="num">Stores</th><th>Versions</th><th>Last seen</th></tr>
            </thead>
            <tbody>
              {data.groups.length === 0 ? (
                <tr><td colSpan={6}><div className="empty-state"><p className="muted">No phone app crashes in the last {data.days} days.</p></div></td></tr>
              ) : (
                data.groups.map((g) => (
                  <tr key={`${g.app}-${g.fingerprint}`}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {APP_NAMES[g.app] || g.app}
                      {g.fatal && <span className="badge badge-red" style={{ marginLeft: 6 }} title="Nothing in the app caught this error">Not handled</span>}
                    </td>
                    <td className="muted">{g.message}</td>
                    <td className="num">{g.count}</td>
                    <td className="num">{g.stores}</td>
                    <td>{(g.versions || []).join(', ') || <span className="muted">—</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(g.last_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card flush">
        <div className="card-toolbar"><div className="card-title">Latest reports</div></div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>When</th><th>App</th><th>Phone</th><th>Store</th><th>Message</th></tr></thead>
            <tbody>
              {data.latest.length === 0 ? (
                <tr><td colSpan={5}><div className="empty-state"><p className="muted">No crash reports yet.</p></div></td></tr>
              ) : (
                data.latest.map((c) => (
                  <tr key={c.id} onClick={() => setOpen(open === c.id ? null : c.id)} style={{ cursor: 'pointer' }}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(c.created_at)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{APP_NAMES[c.app] || c.app} {c.app_version && <span className="muted">{c.app_version}</span>}</td>
                    <td>{c.platform}</td>
                    <td>{c.business_name || <span className="muted">Signed out</span>}</td>
                    <td className="muted">
                      {c.message}
                      {open === c.id && c.stack && (
                        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, marginTop: 8, maxHeight: 240, overflow: 'auto' }}>{c.stack}</pre>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        The phone apps send these on their own when something goes wrong. Sign-in details, emails and long numbers are removed
        before they are saved. Click a report to see where in the app it happened.
      </p>
    </>
  );
}

function JobsTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.getJobRuns().then(setData).catch((err) => setError(err.message));
  }, []);
  if (error) return <div className="error-banner">{error}</div>;
  if (!data) return <Loading />;
  return (
    <div className="card flush">
      <div className="table-wrapper">
        <table>
          <thead><tr><th>Job</th><th>Started</th><th>How</th><th className="num">Took</th><th>Result</th></tr></thead>
          <tbody>
            {data.runs.length === 0 ? (
              <tr><td colSpan={5}><div className="empty-state"><p className="muted">No job has run yet.</p></div></td></tr>
            ) : (
              data.runs.map((r) => (
                <tr key={r.id}>
                  <td className="cell-title">{JOB_NAMES[r.job] || r.job}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(r.started_at)}</td>
                  <td>{r.trigger === 'manual' ? 'Run by an admin' : 'On schedule'}</td>
                  <td className="num">{r.duration_ms !== null ? `${r.duration_ms} ms` : '—'}</td>
                  <td>
                    {r.ok === null ? (
                      <span className="badge badge-blue">Running</span>
                    ) : r.ok ? (
                      <>
                        <span className="badge badge-green">Done</span>
                        {r.summary && Object.keys(r.summary).length > 0 && (
                          <span className="muted" style={{ marginLeft: 6, fontSize: 12 }}>
                            {Object.entries(r.summary).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}: ${v}`).join(', ')}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="badge badge-red">Failed</span>
                        <span className="muted" style={{ marginLeft: 6, fontSize: 12 }}>{r.error}</span>
                      </>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InterruptionsTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.getInterruptions().then(setData).catch((err) => setError(err.message));
  }, []);
  if (error) return <div className="error-banner">{error}</div>;
  if (!data) return <Loading />;
  return (
    <>
      <div className="card flush">
        <div className="card-toolbar"><div className="card-title">Times the server was not running (last 30 days)</div></div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>From</th><th>To</th><th className="num">Minutes</th></tr></thead>
            <tbody>
              {data.gaps.length === 0 ? (
                <tr><td colSpan={3}><div className="empty-state"><p className="muted">No gaps longer than 15 minutes.</p></div></td></tr>
              ) : (
                data.gaps.map((g, i) => (
                  <tr key={i}>
                    <td>{formatDateTime(g.from_at)}</td>
                    <td>{formatDateTime(g.to_at)}</td>
                    <td className="num">{g.minutes}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card flush">
        <div className="card-toolbar"><div className="card-title">Events</div></div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>When</th><th>Event</th><th>Severity</th></tr></thead>
            <tbody>
              {data.events.length === 0 ? (
                <tr><td colSpan={3}><div className="empty-state"><p className="muted">No events recorded.</p></div></td></tr>
              ) : (
                data.events.map((e) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(e.created_at)}</td>
                    <td>{e.message}</td>
                    <td>
                      <span className={`badge ${e.severity === 'critical' ? 'badge-red' : e.severity === 'warning' ? 'badge-amber' : 'badge-gray'}`}>
                        {e.severity}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export default function SystemHealthPage() {
  const canManage = useCanManage();
  const [tab, setTab] = useState('overview');
  const [health, setHealth] = useState(null);
  const [samples, setSamples] = useState([]);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState('');

  const load = async () => {
    try {
      const [h, s] = await Promise.all([api.getSystemHealth(), api.getHealthSamples(24)]);
      setHealth(h);
      setSamples(s.samples);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, []);

  const runEnforcement = async () => {
    setRunning(true);
    setRunResult('');
    try {
      await api.runEnforcement();
      setRunResult('Finished. See Scheduled jobs for the result.');
      load();
    } catch (err) {
      setRunResult(err.message);
    } finally {
      setRunning(false);
    }
  };

  const api15 = health?.components.find((c) => c.key === 'api')?.metrics;

  return (
    <AppShell
      title="System Health"
      actions={<button className="btn btn-ghost btn-sm" onClick={load}>Refresh</button>}
    >
      {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
      {!health ? (
        !error && <Loading />
      ) : (
        <>
          <Kpis
            items={[
              { label: 'Overall', value: HEALTH_BADGES[health.overall]?.label || health.overall, alert: health.overall !== 'ok' },
              { label: 'Uptime, last 24 hours', value: pct(health.uptime?.day) },
              { label: 'Uptime, last 30 days', value: pct(health.uptime?.month) },
              { label: 'API response, 95% under', value: api15?.p95ResponseMs ? `${api15.p95ResponseMs} ms` : '—' },
              { label: 'Server errors, last 24 hours', value: health.errors?.last_24h ?? 0, alert: (health.errors?.last_hour ?? 0) >= 10 },
              { label: 'Phone crashes, last 24 hours', value: health.crashes?.last_24h ?? 0, alert: (health.crashes?.last_hour ?? 0) >= 5 },
            ]}
          />
          <Tabs
            tabs={[
              { key: 'overview', label: 'Overview', count: health.alerts.length || undefined },
              { key: 'sync', label: 'Store sync' },
              { key: 'errors', label: 'Errors' },
              { key: 'crashes', label: 'Phone crashes', count: health.crashes?.last_24h || undefined },
              { key: 'jobs', label: 'Scheduled jobs' },
              { key: 'interruptions', label: 'Interruptions' },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'overview' && (
            <Overview health={health} samples={samples} onRun={runEnforcement} canManage={canManage} running={running} runResult={runResult} />
          )}
          {tab === 'sync' && <SyncTab />}
          {tab === 'errors' && <ErrorsTab />}
          {tab === 'crashes' && <CrashesTab />}
          {tab === 'jobs' && <JobsTab />}
          {tab === 'interruptions' && <InterruptionsTab />}
        </>
      )}
    </AppShell>
  );
}
