/* بررسی جریان ورود با گوگل بدون نیاز به اطلاعات واقعی گوگل.
   اجرا: node scripts/google-oauth-check.mjs
   صحت ساخت آدرس authorize، آدرس بازگشت، امضای state و پیام‌های خطا را می‌سنجد. */
import { spawn } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const PORT = 3123;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, extra = '') {
  if (cond) {
    pass += 1;
    console.log('  ✓', name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  ✗', name, extra);
  }
}

function startServer(env) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-oauth-'));
  const child = spawn('node', ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));
  return child;
}

async function waitForHealth() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function stopServer(child) {
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 400));
}

// fetch هدر Host را اجازه نمی‌دهد، پس برای تست پروکسی از درخواست خام HTTP استفاده می‌کنیم
function rawGet(pathname, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: PORT, path: pathname, method: 'GET', headers },
      (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

const FAKE_ENV = {
  GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  PUBLIC_BASE_URL: '',
  GOOGLE_REDIRECT_URI: '',
};

console.log('۱) سرور با اطلاعات آزمایشی گوگل');
let server = startServer(FAKE_ENV);
ok('سرور بالا آمد', await waitForHealth());

const status = await (await fetch(`${BASE}/api/auth/google/status`)).json();
ok('وضعیت: ورود گوگل فعال است', status.enabled === true, JSON.stringify(status));
ok(
  'وضعیت: آدرس بازگشت درست ساخته شد',
  status.redirectUri === `${BASE}/api/auth/google/callback`,
  String(status.redirectUri)
);
ok('وضعیت: متغیر گم‌شده‌ای نیست', Array.isArray(status.missing) && status.missing.length === 0);

const authRes = await fetch(`${BASE}/api/auth/google`, { redirect: 'manual' });
const location = authRes.headers.get('location') || '';
const authUrl = new URL(location);
ok('درخواست ورود با ۳۰۲ به گوگل هدایت می‌شود', authRes.status === 302, String(authRes.status));
ok('مقصد، صفحه احراز هویت گوگل است', authUrl.origin === 'https://accounts.google.com', authUrl.origin);
ok('client_id ارسال می‌شود', authUrl.searchParams.get('client_id') === FAKE_ENV.GOOGLE_CLIENT_ID);
ok(
  'redirect_uri با آدرس برنامه یکی است',
  authUrl.searchParams.get('redirect_uri') === status.redirectUri,
  String(authUrl.searchParams.get('redirect_uri'))
);
ok('response_type=code', authUrl.searchParams.get('response_type') === 'code');
ok('دسترسی ایمیل و پروفایل درخواست شده', authUrl.searchParams.get('scope') === 'openid email profile');
ok(
  'state امضاشده ارسال می‌شود',
  (authUrl.searchParams.get('state') || '').split('.').length === 3,
  String(authUrl.searchParams.get('state'))
);

const proxied = await rawGet('/api/auth/google', {
  host: 'example.test',
  'x-forwarded-proto': 'https',
});
const proxiedUrl = new URL(proxied.location || '');
ok(
  'پشت پروکسی، آدرس بازگشت https می‌ماند',
  proxiedUrl.searchParams.get('redirect_uri') === 'https://example.test/api/auth/google/callback',
  String(proxiedUrl.searchParams.get('redirect_uri'))
);

const denied = await fetch(`${BASE}/api/auth/google/callback?error=access_denied`, { redirect: 'manual' });
ok(
  'لغو ورود توسط کاربر پیام فارسی می‌دهد',
  denied.status === 302 && String(denied.headers.get('location')).startsWith('/?oauth_error='),
  String(denied.headers.get('location'))
);

const forged = await fetch(`${BASE}/api/auth/google/callback?code=abc&state=forged-state`, {
  redirect: 'manual',
});
const forgedLocation = decodeURIComponent(forged.headers.get('location') || '');
ok(
  'state جعلی رد می‌شود (محافظت CSRF)',
  forged.status === 302 && forgedLocation.includes('درخواست ورود نامعتبر'),
  forgedLocation
);

await stopServer(server);

console.log('۲) سرور بدون اطلاعات گوگل');
server = startServer({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', PUBLIC_BASE_URL: '', GOOGLE_REDIRECT_URI: '' });
ok('سرور بالا آمد', await waitForHealth());

const offStatus = await (await fetch(`${BASE}/api/auth/google/status`)).json();
ok('وضعیت: ورود گوگل غیرفعال است', offStatus.enabled === false, JSON.stringify(offStatus));
ok(
  'وضعیت: متغیرهای لازم گزارش می‌شوند',
  Array.isArray(offStatus.missing) &&
    offStatus.missing.includes('GOOGLE_CLIENT_ID') &&
    offStatus.missing.includes('GOOGLE_CLIENT_SECRET'),
  JSON.stringify(offStatus.missing)
);

const browserNav = await fetch(`${BASE}/api/auth/google`, {
  redirect: 'manual',
  headers: { accept: 'text/html' },
});
ok(
  'کلیک کاربر روی دکمه، پیام قابل‌فهم نشان می‌دهد',
  browserNav.status === 302 && String(browserNav.headers.get('location')).startsWith('/?oauth_error='),
  `${browserNav.status} ${browserNav.headers.get('location')}`
);

const apiCall = await fetch(`${BASE}/api/auth/google`, {
  redirect: 'manual',
  headers: { accept: 'application/json' },
});
const apiBody = await apiCall.json();
ok(
  'فراخوانی API پاسخ ۵۰۳ با فهرست متغیرها می‌دهد',
  apiCall.status === 503 && Array.isArray(apiBody.missing) && apiBody.missing.length === 2,
  `${apiCall.status} ${JSON.stringify(apiBody)}`
);

await stopServer(server);

console.log(`\n${pass} بررسی موفق، ${fail} ناموفق`);
if (fail) {
  console.log('موارد ناموفق:', failures.join(' | '));
  process.exit(1);
}
