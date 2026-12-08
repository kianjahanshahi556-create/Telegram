/**
 * تست دود سرتاسری API تلگرام.
 * اجرا: node scripts/smoke.mjs
 * سرور را روی یک پورت موقت با DATA_DIR جداگانه بالا می‌آورد.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';

const PORT = 4319;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telegram-smoke-'));

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function req(pathname, { method = 'GET', token, body, form, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${pathname}`, { method, headers, body: payload });
  if (raw) return res;
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function waitForServer(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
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

const child = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
child.stdout.on('data', (d) => {
  serverLog += d.toString();
});
child.stderr.on('data', (d) => {
  serverLog += d.toString();
});

const cleanup = () => {
  try {
    child.kill('SIGKILL');
  } catch {
    /* ignore */
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
};

try {
  const up = await waitForServer();
  check('سرور بالا آمد و /api/health پاسخ داد', up, up ? '' : serverLog.slice(-400));
  if (!up) throw new Error('server did not start');

  console.log('\n[احراز هویت]');
  const reg1 = await req('/api/auth/register', {
    method: 'POST',
    body: { name: 'علی رضایی', email: 'ali@example.com', password: 'secret123', username: 'ali' },
  });
  check('ثبت‌نام کاربر اول با ایمیل/رمز', reg1.status === 201 && Boolean(reg1.body.token), JSON.stringify(reg1.body));
  const token1 = reg1.body.token;

  const reg2 = await req('/api/auth/register', {
    method: 'POST',
    body: { name: 'سارا محمدی', email: 'sara@example.com', password: 'secret123', username: 'sara' },
  });
  check('ثبت‌نام کاربر دوم', reg2.status === 201 && Boolean(reg2.body.token));
  const token2 = reg2.body.token;
  const user2 = reg2.body.user;

  const dup = await req('/api/auth/register', {
    method: 'POST',
    body: { name: 'تکراری', email: 'ali@example.com', password: 'secret123' },
  });
  check('ایمیل تکراری رد می‌شود (409)', dup.status === 409);

  const weak = await req('/api/auth/register', {
    method: 'POST',
    body: { name: 'ضعیف', email: 'weak@example.com', password: '123' },
  });
  check('رمز کوتاه رد می‌شود (400)', weak.status === 400);

  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'ali@example.com', password: 'secret123' },
  });
  check('ورود با ایمیل و رمز', login.status === 200 && Boolean(login.body.token));

  const badLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { email: 'ali@example.com', password: 'wrong-pass' },
  });
  check('رمز اشتباه رد می‌شود (401)', badLogin.status === 401);

  const me = await req('/api/auth/me', { token: token1 });
  check('دریافت پروفایل با توکن', me.status === 200 && me.body.user.email === 'ali@example.com');

  const noAuth = await req('/api/auth/me');
  check('دسترسی بدون توکن رد می‌شود (401)', noAuth.status === 401);

  const googleStatus = await req('/api/auth/google/status');
  check('وضعیت ورود گوگل قابل خواندن است', googleStatus.status === 200 && typeof googleStatus.body.enabled === 'boolean');

  console.log('\n[پروفایل]');
  const patch = await req('/api/users/me', {
    method: 'PATCH',
    token: token1,
    body: { name: 'علی رضایی', username: 'ali_reza', bio: 'سلام، من علی هستم' },
  });
  check('ویرایش نام/نام کاربری/بیو', patch.status === 200 && patch.body.user.username === 'ali_reza');
  check('بیو ذخیره شد', patch.body.user?.bio === 'سلام، من علی هستم');

  const takenUsername = await req('/api/users/me', {
    method: 'PATCH',
    token: token2,
    body: { username: 'ali_reza' },
  });
  check('نام کاربری تکراری رد می‌شود (409)', takenUsername.status === 409);

  const avatarForm = new FormData();
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  avatarForm.append('avatar', new Blob([pngBytes], { type: 'image/png' }), 'avatar.png');
  const avatar = await req('/api/users/me/avatar', { method: 'POST', token: token1, form: avatarForm });
  check('آپلود آواتار تصویری', avatar.status === 200 && Boolean(avatar.body.user.avatarFileId));
  const avatarFileId = avatar.body.user.avatarFileId;

  const avatarGet = await req(`/api/files/${avatarFileId}?token=${encodeURIComponent(token1)}`, { raw: true });
  check('دریافت آواتار با توکن در کوئری', avatarGet.status === 200);

  console.log('\n[چت خصوصی]');
  const search = await req('/api/users/search?q=sara', { token: token1 });
  check('جستجوی کاربر', search.status === 200 && search.body.some((u) => u.id === user2.id));

  const direct = await req('/api/chats/direct', { method: 'POST', token: token1, body: { userId: user2.id } });
  check('ساخت چت خصوصی', direct.status === 200 && direct.body.type === 'direct');
  const chatId = direct.body.id;

  const directAgain = await req('/api/chats/direct', { method: 'POST', token: token1, body: { userId: user2.id } });
  check('چت تکراری ساخته نمی‌شود', directAgain.body.id === chatId);

  const selfChat = await req('/api/chats/direct', { method: 'POST', token: token1, body: { userId: reg1.body.user.id } });
  check('چت با خود رد می‌شود (400)', selfChat.status === 400);

  const msg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'text', text: 'سلام سارا! چطوری؟' },
  });
  check('ارسال پیام متنی', msg.status === 201 && msg.body.text === 'سلام سارا! چطوری؟');

  const emptyMsg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'text', text: '   ' },
  });
  check('پیام خالی رد می‌شود (400)', emptyMsg.status === 400);

  const badType = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'sticker', text: 'x' },
  });
  check('نوع پیام نامعتبر رد می‌شود (400)', badType.status === 400);

  const history = await req(`/api/chats/${chatId}/messages`, { token: token2 });
  check('کاربر دوم تاریخچه را می‌بیند', history.status === 200 && history.body.length === 1);
  check('نام فرستنده در پیام هست', history.body[0]?.sender?.name === 'علی رضایی');

  const list2 = await req('/api/chats', { token: token2 });
  check('چت در لیست کاربر دوم با پیام آخر', list2.status === 200 && list2.body[0]?.lastMessage?.text?.includes('سلام'));
  check('شمارنده پیام خوانده‌نشده', list2.body[0]?.unread === 1);

  await req(`/api/chats/${chatId}/read`, { method: 'POST', token: token2 });
  const list2b = await req('/api/chats', { token: token2 });
  check('خواندن پیام شمارنده را صفر می‌کند', list2b.body[0]?.unread === 0);

  const outsiderToken = (
    await req('/api/auth/register', {
      method: 'POST',
      body: { name: 'مهمان', email: 'guest@example.com', password: 'secret123' },
    })
  ).body.token;
  const forbidden = await req(`/api/chats/${chatId}/messages`, { token: outsiderToken });
  check('کاربر غیرعضو به چت دسترسی ندارد (403)', forbidden.status === 403);

  console.log('\n[رسانه و فایل]');
  const imgForm = new FormData();
  imgForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'photo.png');
  const imgUpload = await req('/api/upload', { method: 'POST', token: token1, form: imgForm });
  check('آپلود تصویر', imgUpload.status === 201 && Boolean(imgUpload.body.id));
  const imgMsg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'image', fileId: imgUpload.body.id, fileName: 'photo.png', fileSize: imgUpload.body.size, mime: 'image/png' },
  });
  check('ارسال پیام تصویر', imgMsg.status === 201 && imgMsg.body.type === 'image');

  const videoForm = new FormData();
  videoForm.append('file', new Blob([Buffer.alloc(2048, 7)], { type: 'video/mp4' }), 'clip.mp4');
  const videoUpload = await req('/api/upload', { method: 'POST', token: token1, form: videoForm });
  const videoMsg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'video', fileId: videoUpload.body.id, fileName: 'clip.mp4', mime: 'video/mp4' },
  });
  check('ارسال پیام ویدیو', videoMsg.status === 201 && videoMsg.body.type === 'video');

  const voiceForm = new FormData();
  voiceForm.append('file', new Blob([Buffer.alloc(4096, 3)], { type: 'audio/webm' }), 'voice.webm');
  const voiceUpload = await req('/api/upload', { method: 'POST', token: token1, form: voiceForm });
  const voiceMsg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'voice', fileId: voiceUpload.body.id, fileName: 'voice.webm', mime: 'audio/webm', duration: 4 },
  });
  check('ارسال پیام صوتی', voiceMsg.status === 201 && voiceMsg.body.type === 'voice' && voiceMsg.body.duration === 4);

  const fileForm = new FormData();
  fileForm.append('file', new Blob([Buffer.from('گزارش تست')], { type: 'text/plain' }), 'report.txt');
  const fileUpload = await req('/api/upload', { method: 'POST', token: token1, form: fileForm });
  const fileMsg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'file', fileId: fileUpload.body.id, fileName: 'report.txt', mime: 'text/plain' },
  });
  check('ارسال پیام فایل', fileMsg.status === 201 && fileMsg.body.type === 'file');

  const download = await fetch(`${BASE}/api/files/${fileUpload.body.id}`, {
    headers: { Authorization: `Bearer ${token2}` },
  });
  const downloaded = await download.text();
  check('دانلود فایل توسط عضو چت', download.status === 200 && downloaded === 'گزارش تست');

  const noFileMsg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'image', fileName: 'x.png' },
  });
  check('پیام رسانه بدون فایل رد می‌شود (400)', noFileMsg.status === 400);

  const fakeFileMsg = await req(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'file', fileId: 'not-exists' },
  });
  check('فایل ناموجود رد می‌شود (400)', fakeFileMsg.status === 400);

  console.log('\n[کانال]');
  const channel = await req('/api/chats/channel', {
    method: 'POST',
    token: token1,
    body: { title: 'اخبار فناوری', about: 'تازه‌ترین اخبار دنیای فناوری' },
  });
  check('ساخت کانال', channel.status === 201 && channel.body.type === 'channel');
  check('سازنده مدیر کانال است', channel.body.isOwner === true);
  const channelId = channel.body.id;

  const channelPost = await req(`/api/chats/${channelId}/messages`, {
    method: 'POST',
    token: token1,
    body: { type: 'text', text: 'اولین پست کانال 🎉' },
  });
  check('مدیر می‌تواند در کانال پست بگذارد', channelPost.status === 201);

  const discover = await req('/api/channels', { token: token2 });
  check('کانال در فهرست کشف دیده می‌شود', discover.status === 200 && discover.body.some((c) => c.id === channelId && c.joined === false));

  const join = await req(`/api/chats/${channelId}/join`, { method: 'POST', token: token2 });
  check('عضویت در کانال', join.status === 200 && join.body.joined === true);

  const memberPost = await req(`/api/chats/${channelId}/messages`, {
    method: 'POST',
    token: token2,
    body: { type: 'text', text: 'سلام از طرف عضو' },
  });
  check('عضو عادی نمی‌تواند پست بگذارد (403)', memberPost.status === 403);

  const channelHistory = await req(`/api/chats/${channelId}/messages`, { token: token2 });
  check('عضو پیام‌های کانال را می‌خواند', channelHistory.status === 200 && channelHistory.body.some((m) => m.text?.includes('اولین پست')));

  const ownerLeave = await req(`/api/chats/${channelId}/leave`, { method: 'POST', token: token1 });
  check('مدیر نمی‌تواند کانال را ترک کند (400)', ownerLeave.status === 400);

  const leave = await req(`/api/chats/${channelId}/leave`, { method: 'POST', token: token2 });
  check('عضو می‌تواند کانال را ترک کند', leave.status === 200);

  const afterLeave = await req(`/api/chats/${channelId}/messages`, { token: token2 });
  check('پس از ترک، دسترسی به پیام‌ها بسته است (403)', afterLeave.status === 403);

  console.log('\n[بلادرنگ و تماس]');
  const waitEvent = (socket, event, timeout = 6000) =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeout);
      socket.once(event, (payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });

  const connectSocket = async (token) => {
    const socket = io(BASE, { auth: { token }, reconnection: false });
    const ok = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 8000);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve(true);
      });
      socket.once('connect_error', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    return { socket, ok };
  };

  const c1 = await connectSocket(token1);
  check('اتصال سوکت کاربر اول', c1.ok);
  const c2 = await connectSocket(token2);
  check('اتصال سوکت کاربر دوم', c2.ok);

  const bad = await connectSocket('token-jali');
  check('سوکت با توکن نامعتبر رد می‌شود', bad.ok === false);
  bad.socket.close();

  if (c1.ok && c2.ok) {
    c2.socket.emit('chat:subscribe', { chatId });
    await new Promise((r) => setTimeout(r, 250));
    const live = waitEvent(c2.socket, 'message:new');
    await req(`/api/chats/${chatId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', text: 'پیام بلادرنگ' },
    });
    const liveMsg = await live;
    check('پیام جدید بلادرنگ به کاربر دوم رسید', liveMsg?.text === 'پیام بلادرنگ');

    const typingEvent = waitEvent(c2.socket, 'typing');
    c1.socket.emit('typing', { chatId });
    const typingPayload = await typingEvent;
    check('نشانگر «در حال نوشتن» منتقل می‌شود', typingPayload?.user?.name === 'علی رضایی');

    const incoming = waitEvent(c2.socket, 'call:incoming');
    c1.socket.emit('call:invite', { toUserId: user2.id, video: true });
    const invite = await incoming;
    check('سیگنالینگ تماس تصویری به کاربر دوم می‌رسد', invite?.video === true && invite?.fromUser?.name === 'علی رضایی');

    const accepted = waitEvent(c1.socket, 'call:accepted');
    c2.socket.emit('call:accept', { toUserId: reg1.body.user.id });
    check('پذیرش تماس به تماس‌گیرنده می‌رسد', Boolean(await accepted));

    const offerEvent = waitEvent(c2.socket, 'call:offer');
    c1.socket.emit('call:offer', { toUserId: user2.id, sdp: { type: 'offer', sdp: 'v=0-test' } });
    const offer = await offerEvent;
    check('انتقال SDP پیشنهاد تماس', offer?.sdp?.sdp === 'v=0-test');

    const endedEvent = waitEvent(c2.socket, 'call:ended');
    c1.socket.emit('call:end', { toUserId: user2.id, reason: 'hangup' });
    check('پایان تماس اعلام می‌شود', Boolean(await endedEvent));

    const outsider = await connectSocket(outsiderToken);
    const leak = waitEvent(outsider.socket, 'message:new', 1500);
    await req(`/api/chats/${chatId}/messages`, {
      method: 'POST',
      token: token1,
      body: { type: 'text', text: 'پیام خصوصی' },
    });
    check('کاربر غیرعضو پیام بلادرنگ دریافت نمی‌کند', (await leak) === null);
    outsider.socket.close();
  }

  c1.socket.close();
  c2.socket.close();

  console.log('\n[امنیت پایه]');
  const traversal = await fetch(`${BASE}/api/files/..%2F..%2Fdb.json`, { headers: { Authorization: `Bearer ${token1}` } });
  check('مسیر فایل با کاراکترهای ناامن افشا نمی‌شود', traversal.status === 404 || traversal.status === 400);

  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8'));
  check('پایگاه‌داده روی دیسک ذخیره شد', saved.users.length === 3 && saved.messages.length >= 6);
  check('رمزها هش شده‌اند', saved.users.every((u) => !u.passwordHash || u.passwordHash.startsWith('scrypt$')));
  check('آواتار در پروفایل کاربر ذخیره شد', saved.users[0].avatarFileId === avatarFileId);
} catch (err) {
  failures.push(`خطای اجرای تست: ${err.message}`);
  console.error(err);
} finally {
  cleanup();
}

console.log(`\n${passed} بررسی موفق، ${failures.length} ناموفق`);
if (failures.length) {
  console.log('موارد ناموفق:');
  failures.forEach((f) => console.log(` - ${f}`));
  process.exit(1);
}
process.exit(0);
