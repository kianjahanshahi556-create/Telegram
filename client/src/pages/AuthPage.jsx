import { useEffect, useState } from 'react';
import { api, setToken } from '../api.js';

export default function AuthPage({ onAuthed, initialError }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError || '');
  const [google, setGoogle] = useState({ enabled: false, checked: false, redirectUri: '', missing: [] });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api('/auth/google/status')
      .then((data) =>
        setGoogle({
          enabled: Boolean(data.enabled),
          checked: true,
          redirectUri: data.redirectUri || '',
          missing: Array.isArray(data.missing) ? data.missing : [],
        })
      )
      .catch(() => setGoogle({ enabled: false, checked: true, redirectUri: '', missing: [] }));
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const payload = mode === 'register' ? { name, email, password } : { email, password };
      const data = await api(`/auth/${mode}`, { method: 'POST', body: payload });
      setToken(data.token);
      onAuthed(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const startGoogle = () => {
    window.location.href = '/api/auth/google';
  };

  const redirectUri = google.redirectUri || `${window.location.origin}/api/auth/google/callback`;

  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <img src="/logo.svg" alt="Telegram" className="auth-logo" />
          <h1>Telegram</h1>
          <p>پیام‌رسان سریع، امن و رایگان</p>
        </div>

        <div className="auth-tabs">
          <button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')} type="button">
            ورود
          </button>
          <button className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')} type="button">
            ثبت‌نام
          </button>
        </div>

        <form onSubmit={submit} className="auth-form">
          {mode === 'register' && (
            <label>
              <span>نام و نام خانوادگی</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثلاً علی رضایی"
                autoComplete="name"
                required
                minLength={2}
              />
            </label>
          )}
          <label>
            <span>ایمیل</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
              dir="ltr"
            />
          </label>
          <label>
            <span>رمز عبور</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="حداقل ۶ کاراکتر"
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              required
              minLength={6}
            />
          </label>

          {error && <div className="auth-error">{error}</div>}

          <button className="btn-primary" type="submit" disabled={busy}>
            {busy ? 'لطفاً صبر کنید...' : mode === 'register' ? 'ساخت حساب کاربری' : 'ورود به Telegram'}
          </button>
        </form>

        <div className="auth-divider">
          <span>یا</span>
        </div>

        <button
          type="button"
          className="btn-google"
          onClick={startGoogle}
          disabled={google.checked && !google.enabled}
          title={google.checked && !google.enabled ? 'ورود با گوگل نیازمند ثبت GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET است' : ''}
        >
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.4 5.4 2.5 13.2l7.8 6.1C12.2 13.2 17.6 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.1 24.5c0-1.6-.1-2.8-.4-4.1H24v8.4h12.5c-.3 2.1-1.6 5.1-4.7 7.2l7.6 5.9c4.5-4.2 6.7-10.3 6.7-17.4z"
            />
            <path
              fill="#FBBC05"
              d="M10.3 28.7A14.6 14.6 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.5 10.8l7.8-6.1z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.5 0 11.9-2.1 15.8-5.9l-7.6-5.9c-2 1.4-4.7 2.4-8.2 2.4-6.4 0-11.8-3.7-13.7-9.8l-7.8 6.1C6.4 42.6 14.6 48 24 48z"
            />
          </svg>
          ورود با حساب گوگل
        </button>

        {google.checked && !google.enabled && (
          <div className="auth-hint">
            <strong>ورود با گوگل هنوز فعال نشده است</strong>
            <ol>
              <li>در Google Cloud Console → Credentials یک OAuth client از نوع «Web application» بسازید.</li>
              <li>این آدرس را در «Authorized redirect URIs» ثبت کنید:</li>
            </ol>
            <div className="auth-hint-row">
              <code className="auth-hint-code">{redirectUri}</code>
              <button type="button" className="auth-hint-copy" onClick={copyRedirect}>
                {copied ? 'کپی شد' : 'کپی'}
              </button>
            </div>
            <ol start={3}>
              <li>
                Client ID و Client secret را در Settings → Environment variables با نام‌های GOOGLE_CLIENT_ID و
                GOOGLE_CLIENT_SECRET ثبت کنید.
              </li>
            </ol>
            {google.missing.length > 0 && (
              <p className="auth-hint-missing">متغیرهای ثبت‌نشده: {google.missing.join('، ')}</p>
            )}
          </div>
        )}

        <p className="auth-foot">با ورود، قوانین استفاده از سرویس را می‌پذیرید.</p>
      </div>
    </div>
  );
}
