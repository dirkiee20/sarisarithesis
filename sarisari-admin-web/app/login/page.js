'use client';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import Icon from '@/components/Icon';
import styles from './login.module.css';

const emailKey = 'retailpro_remembered_admin_email';

function Glyph({ children }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export default function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [visible, setVisible] = useState(false);
  const [remember, setRemember] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(emailKey);
    if (saved) {
      setEmail(saved);
      setRemember(true);
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      if (remember) localStorage.setItem(emailKey, email);
    } catch (err) {
      setError(err.message || 'Invalid credentials');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className={styles.page}>
      <div className={styles.panel}>
        <div className={styles.brand}>
          <img src="/apple-icon.png" width="42" height="42" alt="" />
          RetailPro
        </div>
        <div className={styles.scene}>
          <img src="/storefront.svg" width="600" height="460" alt="" />
          <p>One console for every store.</p>
          <span>Manage stores, subscriptions, and platform activity.</span>
        </div>
      </div>

      <div className={styles.content}>
        <form onSubmit={handleSubmit} className={styles.form} aria-labelledby="login-heading">
          <div className={styles.eyebrow}><Icon name="shield" size={18} /> Admin console</div>
          <h1 id="login-heading">Welcome back</h1>
          <p>Sign in with your administrator account.</p>
          {error && <div className="error-banner" role="alert"><Icon name="alert" />{error}</div>}

          <label htmlFor="email">Email address</label>
          <div className={styles.field}>
            <Glyph><rect x="2.5" y="4.5" width="19" height="15" rx="3" /><path d="m3 6 9 7 9-7" /></Glyph>
            <input id="email" name="email" type="email" value={email} required
              onChange={(e) => setEmail(e.target.value)} autoComplete="username"
              placeholder="name@company.com" autoCapitalize="none" spellCheck={false} />
          </div>

          <label htmlFor="password">Password</label>
          <div className={styles.field}>
            <Glyph><rect x="4" y="10" width="16" height="12" rx="3" /><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2" /></Glyph>
            <input id="password" name="password" type={visible ? 'text' : 'password'}
              value={password} onChange={(e) => setPassword(e.target.value)} required
              autoComplete="current-password" placeholder="Enter your password" />
            <button className={styles.reveal} type="button" aria-controls="password"
              aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
              <Glyph>
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
                {visible && <path d="M3 3l18 18" />}
              </Glyph>
            </button>
          </div>

          <label className={styles.remember}>
            <input type="checkbox" checked={remember} onChange={(e) => {
              setRemember(e.target.checked);
              if (!e.target.checked) localStorage.removeItem(emailKey);
            }} />
            Remember email
          </label>

          <button id="login-btn" type="submit" className={styles.submit} disabled={loading}>
            {loading ? <><span className="spinner" /> Signing in…</> : <>
              Sign in <Glyph><path d="M4 12h16m-7-7 7 7-7 7" /></Glyph>
            </>}
          </button>
        </form>
      </div>
    </main>
  );
}
