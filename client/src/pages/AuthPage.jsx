import { useEffect, useState } from 'react';
import { api, setToken } from '../api.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AuthPage({ onAuthed, initialError }) {
  const [mode, setMode] = useState('login');
  const [loginMethod, setLoginMethod] = useState('password');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError || '');
  const [notice, setNotice] = useState('');
  const [emailStatus, setEmailStatus] = useState({ enabled: false, checked: false, provider: null, missing: [] });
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

    api('/auth/email/status')
      .then((data) =>
        setEmailStatus({
          enabled: Boolean(data.enabled),
          checked: true,
          provider: data.provider || null,
          missing: Array.isArray(data.missing) ? data.missing : [],
        })
      )
      .catch(() => setEmailStatus({ enabled: false, checked: true, provider: null, missing: [] }));
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const emailValid = EMAIL_RE.test(email.trim());
  const needCode = (mode === 'register' && emailStatus.enabled) || (mode === 'login' && loginMethod === 'code');

  const switchMode = (next) => {
    setMode(next);
    setError('');
    setNotice('');
    setCode('');
    setCodeSent(false);
    setCooldown(0);
  };

  const switchLoginMethod = (next) => {
    setLoginMethod(next);
    setError('');
    setNotice('');
    setCode('');
    setCodeSent(false);
    setCooldown(0);
  };

  const sendCode = async () => {
    setError('');
    setNotice('');
    if (!emailValid) {
      setError('اول یک ایمیل معتبر وارد کنید');
      return;
    }
    setSendingCode(true);
    try {
      const data = await api('/auth/code/request', {
        method: 'POST',
        body: { email: email.trim().toLowerCase(), purpose: mode === 'register' ? 'register' : 'login' },
      });
      setCodeSent(true);
      setCooldown(45);
      const minutes = data.expiresIn ? Math.round(data.expiresIn / 60) : 10;
      setNotice(`کد ۶ رقمی به ${data.email || email.trim()} ارسال شد؛ تا ${minutes} دقیقه معتبر است.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSendingCode(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedCode = code.trim();

    if (needCode && !/^\d{6}$/.test(trimmedCode)) {
      setError('کد ۶ رقمی ارسال‌شده به ایمیل را کامل وارد کنید');
      return;
    }

    setBusy(true);
    try {
      let data;
      if (mode === 'login' && loginMethod === 'code') {
        data = await api('/auth/login-code', { method: 'POST', body: { email: trimmedEmail, code: trimmedCode } });
      } else if (mode === 'register') {
        const payload = { name, email: trimmedEmail, password };
        if (emailStatus.enabled) payload.code = trimmedCode;
        data = await api('/auth/register', { method: 'POST', body: payload });
      } else {
        data = await api('/auth/login', { method: 'POST', body: { email: trimmedEmail, password } });
      }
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

  const submitLabel = () => {
    if (busy) return 'لطفاً صبر کنید...';
    if (mode === 'register') return 'ساخت حساب کاربری';
    if (loginMethod === 'code') return 'ورود با کد ایمیل';
    return 'ورود به Telegram';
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
          <button className={mode === 'login' ? 'active' : ''} onClick={() => switchMode('login')} type="button">
            ورود
          </button>
          <button className={mode === 'register' ? 'active' : ''} onClick={() => switchMode('register')} type="button">
            ثبت‌نام
          </button>
        </div>

        {mode === 'login' && (
          <div className="auth-method-tabs">
            <button
              type="button"
              className={loginMethod === 'password' ? 'active' : ''}
              onClick={() => switchLoginMethod('password')}
            >
              با رمز عبور
            </button>
            <button type="button" className={loginMethod === 'code' ? 'active' : ''} onClick={() => switchLoginMethod('code')}>
              با کد ایمیل
            </button>
          </div>
        )}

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

          {needCode && (
            <label className="auth-code-field">
              <span>کد ارسال‌شده به ایمیل</span>
              <div className="auth-code-row">
                <input
                  className="auth-code-input"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                  placeholder="123456"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  dir="ltr"
                />
                <button
                  type="button"
                  className="auth-code-send"
                  onClick={sendCode}
                  disabled={sendingCode || cooldown > 0 || !emailValid}
                >
                  {sendingCode ? 'در حال ارسال...' : cooldown > 0 ? `${cooldown} ثانیه` : codeSent ? 'ارسال دوباره' : 'ارسال کد'}
                </button>
              </div>
            </label>
          )}

          {(mode === 'register' || loginMethod === 'password') && (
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
          )}

          {notice && <div className="auth-notice">{notice}</div>}
          {error && <div className="auth-error">{error}</div>}

          <button className="btn-primary" type="submit" disabled={busy}>
            {submitLabel()}
          </button>
        </form>

        {mode === 'register' && emailStatus.checked && !emailStatus.enabled && (
          <div className="auth-hint">
            <strong>ارسال کد به ایمیل هنوز فعال نشده است</strong>
            <p>
              برای اینکه هنگام ثبت‌نام یک کد ۶ رقمی به ایمیل کاربر ارسال شود، سرویس ایمیل را در Settings → Environment
              variables تنظیم کنید:
            </p>
            <code className="auth-hint-code">SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / MAIL_FROM</code>
            <p>
              یا با سرویس Resend: کلید <code className="auth-hint-code">RESEND_API_KEY</code> و آدرس فرستنده{' '}
              <code className="auth-hint-code">MAIL_FROM</code>.
            </p>
            <p className="auth-hint-missing">تا آن زمان ثبت‌نام با ایمیل و رمز عبور، بدون کد تأیید انجام می‌شود.</p>
          </div>
        )}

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
