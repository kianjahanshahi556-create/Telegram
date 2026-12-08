// بررسی سرتاسری کد تأیید ایمیل با یک سرور SMTP آزمایشی واقعی (بدون سرویس بیرونی)
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];

function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : ` — ${detail}`}`);
}

/* ---------------- سرور SMTP آزمایشی ---------------- */

function startSmtp() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let current = '';
    socket.setEncoding('utf8');
    socket.write('220 test.local ESMTP ready\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let idx = buffer.indexOf('\r\n');
      while (idx !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        idx = buffer.indexOf('\r\n');
        if (inData) {
          if (line === '.') {
            inData = false;
            messages.push(current);
            current = '';
            socket.write('250 2.0.0 Ok: queued\r\n');
          } else {
            current += `${line}\n`;
          }
          continue;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO')) socket.write('250-test.local\r\n250-8BITMIME\r\n250 SIZE 10485760\r\n');
        else if (upper.startsWith('HELO')) socket.write('250 test.local\r\n');
        else if (upper.startsWith('MAIL FROM')) socket.write('250 2.1.0 Ok\r\n');
        else if (upper.startsWith('RCPT TO')) socket.write('250 2.1.5 Ok\r\n');
        else if (upper.startsWith('DATA')) {
          inData = true;
          current = '';
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper.startsWith('QUIT')) {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else socket.write('250 2.0.0 Ok\r\n');
      }
    });
    socket.on('error', () => {});
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, messages }));
  });
}

function decodeMime(raw) {
  let text = raw;
  const qp = raw
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  try {
    text += `\n${Buffer.from(qp, 'latin1').toString('utf8')}`;
  } catch {
    /* ignore */
  }
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const compact = block.replace(/\s+/g, '');
    if (compact.length > 24 && /^[A-Za-z0-9+/]+=*$/.test(compact)) {
      try {
        text += `\n${Buffer.from(compact, 'base64').toString('utf8')}`;
      } catch {
        /* ignore */
      }
    }
  }
  return text;
}

function extractCode(message) {
  const decoded = decodeMime(message);
  const labeled = decoded.match(/کد شما:\s*(\d{6})/);
  if (labeled) return labeled[1];
  const subject = decoded.match(/Subject:[^\r\n]*?(\d{6})(?!\d)/);
  if (subject) return subject[1];
  const loose = decoded.match(/(?:^|\D)(\d{6})(?!\d)/);
  return loose ? loose[1] : null;
}

/* ---------------- ابزارهای اجرا ---------------- */

async function waitFor(fn, timeoutMs = 10000, interval = 120) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  return null;
}

async function freePort() {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

function startApp(port, dataDir, extraEnv = {}) {
  const env = {
    ...process.env,
    PORT: String(port),
    DATA_DIR: dataDir,
    JWT_SECRET: 'email-code-check-secret',
    ...extraEnv,
  };
  if (!('SMTP_HOST' in extraEnv)) delete env.SMTP_HOST;
  if (!('SMTP_PORT' in extraEnv)) delete env.SMTP_PORT;
  if (!('MAIL_FROM' in extraEnv)) delete env.MAIL_FROM;
  delete env.RESEND_API_KEY;
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  return child;
}

async function waitHealth(base) {
  const ready = await waitFor(async () => {
    try {
      const res = await fetch(`${base}/health`);
      return res.ok ? true : null;
    } catch {
      return null;
    }
  }, 20000);
  if (!ready) throw new Error('سرور برنامه بالا نیامد');
}

async function call(base, route, body, method = 'POST') {
  const res = await fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data: data || {} };
}

const stopChild = (child) =>
  new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 4000);
  });

/* ---------------- اجرای بررسی‌ها ---------------- */

const smtp = await startSmtp();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-mail-'));
const dataDirNoMail = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-nomail-'));
let app = null;
let appNoMail = null;

try {
  const port = await freePort();
  app = startApp(port, dataDir, {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
    MAIL_FROM: 'Telegram <no-reply@test.local>',
  });
  const base = `http://127.0.0.1:${port}/api`;
  await waitHealth(base);

  console.log('\nحالت اول: سرویس ایمیل تنظیم شده است');

  const status = await call(base, '/auth/email/status', undefined, 'GET');
  check(
    'وضعیت ایمیل: فعال و از نوع SMTP',
    status.status === 200 && status.data.enabled === true && status.data.provider === 'smtp',
    JSON.stringify(status.data)
  );

  const email = `ali${Date.now()}@example.com`;
  const requested = await call(base, '/auth/code/request', { email, purpose: 'register' });
  check(
    'درخواست کد ثبت‌نام پاسخ موفق می‌دهد',
    requested.status === 200 && requested.data.sent === true && requested.data.expiresIn === 600,
    JSON.stringify(requested.data)
  );

  const firstMessage = await waitFor(() => (smtp.messages.length >= 1 ? smtp.messages[0] : null));
  check('ایمیل واقعاً به سرور SMTP تحویل داده شد', Boolean(firstMessage));

  const registerCode = firstMessage ? extractCode(firstMessage) : null;
  check('کد ۶ رقمی داخل ایمیل است', Boolean(registerCode) && /^\d{6}$/.test(registerCode || ''), String(registerCode));
  check('ایمیل به آدرس درخواست‌شده ارسال شد', Boolean(firstMessage && firstMessage.includes(email)));

  const withoutCode = await call(base, '/auth/register', { name: 'علی رضایی', email, password: 'secret123' });
  check(
    'ثبت‌نام بدون کد رد می‌شود',
    withoutCode.status === 400 && withoutCode.data.needCode === true,
    JSON.stringify(withoutCode.data)
  );

  const wrongCode = registerCode === '000000' ? '111111' : '000000';
  const withWrong = await call(base, '/auth/register', { name: 'علی رضایی', email, password: 'secret123', code: wrongCode });
  check('ثبت‌نام با کد نادرست رد می‌شود', withWrong.status === 400, JSON.stringify(withWrong.data));

  const withRight = await call(base, '/auth/register', {
    name: 'علی رضایی',
    email,
    password: 'secret123',
    code: registerCode,
  });
  check(
    'ثبت‌نام با کد درست انجام و ایمیل تأییدشده ثبت می‌شود',
    withRight.status === 201 && Boolean(withRight.data.token) && withRight.data.user?.emailVerified === true,
    JSON.stringify(withRight.data).slice(0, 200)
  );

  const duplicate = await call(base, '/auth/code/request', { email, purpose: 'register' });
  check('برای ایمیل تکراری کد ثبت‌نام ارسال نمی‌شود', duplicate.status === 409, JSON.stringify(duplicate.data));

  const loginRequest = await call(base, '/auth/code/request', { email, purpose: 'login' });
  check('درخواست کد ورود برای کاربر موجود موفق است', loginRequest.status === 200 && loginRequest.data.sent === true);

  const secondMessage = await waitFor(() => (smtp.messages.length >= 2 ? smtp.messages[1] : null));
  const loginCode = secondMessage ? extractCode(secondMessage) : null;
  check('ایمیل کد ورود ارسال شد', Boolean(loginCode) && /^\d{6}$/.test(loginCode || ''), String(loginCode));

  const loginWithCode = await call(base, '/auth/login-code', { email, code: loginCode });
  check(
    'ورود با کد ایمیل موفق است',
    loginWithCode.status === 200 && Boolean(loginWithCode.data.token) && loginWithCode.data.user?.email === email,
    JSON.stringify(loginWithCode.data).slice(0, 200)
  );

  const reuse = await call(base, '/auth/login-code', { email, code: loginCode });
  check('کد استفاده‌شده دوباره پذیرفته نمی‌شود', reuse.status === 401, JSON.stringify(reuse.data));

  const throttled = await call(base, '/auth/code/request', { email, purpose: 'login' });
  check(
    'ارسال دوباره کد در فاصله کوتاه محدود می‌شود',
    throttled.status === 429 && Number(throttled.data.waitSeconds) > 0,
    JSON.stringify(throttled.data)
  );

  await stopChild(app);
  app = null;

  console.log('\nحالت دوم: سرویس ایمیل تنظیم نشده است');
  const port2 = await freePort();
  appNoMail = startApp(port2, dataDirNoMail, {});
  const base2 = `http://127.0.0.1:${port2}/api`;
  await waitHealth(base2);

  const status2 = await call(base2, '/auth/email/status', undefined, 'GET');
  check(
    'وضعیت ایمیل: غیرفعال با فهرست متغیرهای لازم',
    status2.status === 200 && status2.data.enabled === false && (status2.data.missing || []).includes('SMTP_HOST'),
    JSON.stringify(status2.data)
  );

  const request2 = await call(base2, '/auth/code/request', { email: 'x@example.com', purpose: 'register' });
  check(
    'درخواست کد بدون تنظیمات ایمیل پیام روشن می‌دهد',
    request2.status === 503 && request2.data.emailEnabled === false && Array.isArray(request2.data.missing),
    JSON.stringify(request2.data)
  );

  const register2 = await call(base2, '/auth/register', {
    name: 'کاربر آزمایشی',
    email: 'plain@example.com',
    password: 'secret123',
  });
  check(
    'بدون تنظیمات ایمیل، ثبت‌نام قبلی همچنان کار می‌کند',
    register2.status === 201 && Boolean(register2.data.token) && register2.data.user?.emailVerified === false,
    JSON.stringify(register2.data).slice(0, 200)
  );
} catch (err) {
  check('اجرای بدون خطای غیرمنتظره', false, err.message);
} finally {
  await stopChild(app);
  await stopChild(appNoMail);
  smtp.server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(dataDirNoMail, { recursive: true, force: true });
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length} بررسی موفق، ${failed.length} ناموفق`);
if (failed.length) {
  console.log(`موارد ناموفق: ${failed.map((entry) => entry.name).join(' | ')}`);
  process.exitCode = 1;
}
