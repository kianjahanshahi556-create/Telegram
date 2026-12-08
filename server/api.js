import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, save, uid, now, UPLOAD_DIR } from './db.js';
import {
  authRequired,
  hashPassword,
  verifyPassword,
  signToken,
  publicUser,
  googleEnabled,
  googleConfig,
  googleAuthUrl,
  googleRedirectUri,
  googleExchangeCode,
  verifyGoogleState,
} from './auth.js';
import { mailConfig, sendMail } from './mailer.js';
import { issueCode, consumeCode, codeEmail } from './verifyCodes.js';

const MAX_UPLOAD = 50 * 1024 * 1024;
const MESSAGE_TYPES = new Set(['text', 'voice', 'image', 'video', 'file', 'system']);

function safeExt(name) {
  const ext = path.extname(name || '').toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : '';
}

function messageView(m) {
  if (!m) return null;
  const sender = db().users.find((u) => u.id === m.senderId);
  return {
    id: m.id,
    chatId: m.chatId,
    senderId: m.senderId,
    type: m.type,
    text: m.text || '',
    fileId: m.fileId || null,
    fileName: m.fileName || null,
    fileSize: m.fileSize || null,
    mime: m.mime || null,
    duration: m.duration || null,
    createdAt: m.createdAt,
    sender: sender
      ? { id: sender.id, name: sender.name, avatarFileId: sender.avatarFileId || null }
      : { id: m.senderId, name: 'کاربر', avatarFileId: null },
  };
}

function chatView(chat, meId, msgs) {
  const users = db().users;
  const last = msgs.length ? msgs[msgs.length - 1] : null;
  const readAt = chat.reads?.[meId] || null;
  const unread = msgs.filter((m) => m.senderId !== meId && (!readAt || m.createdAt > readAt)).length;
  let peer = null;
  if (chat.type === 'direct') {
    const peerId = chat.memberIds.find((id) => id !== meId);
    const p = users.find((u) => u.id === peerId);
    peer = p
      ? { id: p.id, name: p.name, username: p.username || null, avatarFileId: p.avatarFileId || null }
      : null;
  }
  return {
    id: chat.id,
    type: chat.type,
    title: chat.type === 'direct' ? peer?.name || 'کاربر' : chat.title,
    about: chat.about || '',
    avatarFileId: chat.type === 'direct' ? peer?.avatarFileId || null : chat.avatarFileId || null,
    ownerId: chat.ownerId || null,
    isOwner: chat.ownerId === meId,
    peer,
    memberIds: chat.memberIds,
    memberCount: chat.memberIds.length,
    unread,
    lastMessage: last ? messageView(last) : null,
    createdAt: chat.createdAt,
  };
}

function messagesByChat() {
  const map = new Map();
  for (const m of db().messages) {
    const arr = map.get(m.chatId);
    if (arr) arr.push(m);
    else map.set(m.chatId, [m]);
  }
  return map;
}

function normalizeUsername(value) {
  return String(value || '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
}

export function createApi(io) {
  const router = express.Router();

  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => cb(null, `${crypto.randomUUID()}${safeExt(file.originalname)}`),
  });
  const upload = multer({ storage, limits: { fileSize: MAX_UPLOAD, files: 1 } });

  const emitChatUpdate = (chatId) => {
    const chat = db().chats.find((c) => c.id === chatId);
    if (!chat) return;
    for (const memberId of chat.memberIds) {
      io.to(`user:${memberId}`).emit('chat:updated', { chatId });
    }
  };

  const subscribeMembers = (chat) => {
    for (const memberId of chat.memberIds) {
      io.in(`user:${memberId}`).socketsJoin(`chat:${chat.id}`);
    }
  };

  router.get('/health', (req, res) => {
    res.json({ ok: true, service: 'telegram', users: db().users.length, uptime: process.uptime() });
  });

  /* ---------------- Authentication ---------------- */

  router.get('/auth/google/status', (req, res) => {
    const config = googleConfig(req);
    res.json({ enabled: config.enabled, redirectUri: config.redirectUri, missing: config.missing });
  });

  /* ---------------- کد تأیید ایمیل ---------------- */

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const CODE_RESEND_MS = 45 * 1000;
  const THROTTLE_WINDOW_MS = 60 * 60 * 1000;
  const codeThrottle = new Map();

  // محدودیت ارسال کد: فاصله حداقل بین درخواست‌های یک ایمیل و سقف ساعتی
  function takeCodeSlot(key, maxPerHour, minGapMs) {
    const stamp = Date.now();
    const record = codeThrottle.get(key) || { last: 0, count: 0, windowStart: stamp };
    if (stamp - record.windowStart > THROTTLE_WINDOW_MS) {
      record.count = 0;
      record.windowStart = stamp;
    }
    if (minGapMs > 0 && stamp - record.last < minGapMs) {
      return { ok: false, waitSeconds: Math.ceil((minGapMs - (stamp - record.last)) / 1000) };
    }
    if (record.count >= maxPerHour) {
      return { ok: false, error: 'تعداد درخواست کد زیاد بود؛ کمی بعد دوباره تلاش کنید' };
    }
    record.last = stamp;
    record.count += 1;
    codeThrottle.set(key, record);
    return { ok: true };
  }

  router.get('/auth/email/status', (req, res) => {
    const config = mailConfig();
    res.json({
      enabled: config.enabled,
      provider: config.provider,
      from: config.from || null,
      missing: config.missing,
    });
  });

  router.post('/auth/code/request', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const purpose = req.body?.purpose === 'login' ? 'login' : 'register';
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'ایمیل معتبر نیست' });

    const config = mailConfig();
    if (!config.enabled) {
      return res.status(503).json({
        error: 'ارسال ایمیل هنوز پیکربندی نشده است',
        emailEnabled: false,
        missing: config.missing,
      });
    }

    const exists = db().users.some((u) => u.email === email);
    if (purpose === 'register' && exists) {
      return res.status(409).json({ error: 'این ایمیل قبلاً ثبت شده است' });
    }
    if (purpose === 'login' && !exists) {
      return res.status(404).json({ error: 'کاربری با این ایمیل ثبت نشده است' });
    }

    const perEmail = takeCodeSlot(`email:${email}:${purpose}`, 6, CODE_RESEND_MS);
    if (!perEmail.ok) {
      return res.status(429).json({
        error: perEmail.error || `لطفاً ${perEmail.waitSeconds} ثانیه دیگر دوباره تلاش کنید`,
        waitSeconds: perEmail.waitSeconds || 0,
      });
    }
    const perIp = takeCodeSlot(`ip:${req.ip}`, 40, 0);
    if (!perIp.ok) {
      return res.status(429).json({ error: perIp.error || 'درخواست زیاد از این دستگاه؛ کمی بعد تلاش کنید' });
    }

    const { code, ttlSeconds } = issueCode(email, purpose);
    const message = codeEmail(code, purpose, ttlSeconds);
    try {
      await sendMail({ to: email, subject: message.subject, text: message.text, html: message.html });
    } catch (err) {
      const notConfigured = err.code === 'MAIL_NOT_CONFIGURED';
      return res.status(notConfigured ? 503 : 502).json({
        error: notConfigured ? 'ارسال ایمیل هنوز پیکربندی نشده است' : `ارسال ایمیل ناموفق بود: ${err.message}`,
        emailEnabled: !notConfigured,
        missing: err.missing || [],
      });
    }

    res.json({ sent: true, emailEnabled: true, provider: config.provider, expiresIn: ttlSeconds, email });
  });

  router.post('/auth/login-code', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'ایمیل معتبر نیست' });
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'کد ۶ رقمی را کامل وارد کنید' });

    const user = db().users.find((u) => u.email === email);
    if (!user) return res.status(404).json({ error: 'کاربری با این ایمیل ثبت نشده است' });

    const verified = consumeCode(email, 'login', code);
    if (!verified.ok) return res.status(401).json({ error: verified.error });

    res.json({ token: signToken(user.id), user: publicUser(user) });
  });

  router.post('/auth/register', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();
    const username = normalizeUsername(req.body?.username) || null;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'ایمیل معتبر نیست' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'رمز عبور باید حداقل ۶ کاراکتر باشد' });
    }
    if (name.length < 2) {
      return res.status(400).json({ error: 'نام باید حداقل ۲ کاراکتر باشد' });
    }
    if (username && !/^[a-z0-9_]{3,32}$/.test(username)) {
      return res.status(400).json({ error: 'نام کاربری باید ۳ تا ۳۲ کاراکتر انگلیسی/عدد/آندرلاین باشد' });
    }
    if (db().users.some((u) => u.email === email)) {
      return res.status(409).json({ error: 'این ایمیل قبلاً ثبت شده است' });
    }
    if (username && db().users.some((u) => u.username === username)) {
      return res.status(409).json({ error: 'این نام کاربری قبلاً گرفته شده است' });
    }

    // اگر ارسال ایمیل پیکربندی شده باشد، ثبت‌نام نیازمند کد تأیید ایمیل است
    let emailVerified = false;
    if (mailConfig().enabled) {
      const code = String(req.body?.code || '').trim();
      if (!code) {
        return res.status(400).json({ error: 'کد تأیید ایمیل را وارد کنید', needCode: true });
      }
      const verified = consumeCode(email, 'register', code);
      if (!verified.ok) {
        return res.status(400).json({ error: verified.error, needCode: true });
      }
      emailVerified = true;
    }

    const user = {
      id: uid(),
      email,
      passwordHash: hashPassword(password),
      name,
      username: username || `user${Date.now().toString(36)}`,
      bio: '',
      avatarFileId: null,
      googleId: null,
      emailVerified,
      createdAt: now(),
    };
    db().users.push(user);
    save();

    res.status(201).json({ token: signToken(user.id), user: publicUser(user) });
  });

  router.post('/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const user = db().users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'ایمیل یا رمز عبور نادرست است' });
    }
    res.json({ token: signToken(user.id), user: publicUser(user) });
  });

  router.get('/auth/me', authRequired, (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  router.get('/auth/google', (req, res) => {
    const config = googleConfig(req);
    if (!config.enabled) {
      const message = `ورود با گوگل پیکربندی نشده است (${config.missing.join(' و ')} لازم است)`;
      if (req.accepts(['html', 'json']) === 'html') {
        return res.redirect(`/?oauth_error=${encodeURIComponent(message)}`);
      }
      return res.status(503).json({ error: message, missing: config.missing });
    }
    res.redirect(googleAuthUrl(req));
  });

  router.get('/auth/google/callback', async (req, res) => {
    const fail = (message) => res.redirect(`/?oauth_error=${encodeURIComponent(message)}`);
    try {
      const config = googleConfig(req);
      if (!config.enabled) return fail('ورود با گوگل پیکربندی نشده است');
      const { code, state, error } = req.query;
      if (error) return fail('ورود با گوگل لغو شد');
      if (!code) return fail('کد ورود گوگل دریافت نشد');
      if (!verifyGoogleState(String(state || ''))) return fail('درخواست ورود نامعتبر است');

      const profile = await googleExchangeCode(String(code), googleRedirectUri(req));
      if (!profile.email) return fail('ایمیل حساب گوگل در دسترس نیست');

      let user = db().users.find((u) => u.googleId === profile.googleId);
      if (!user) user = db().users.find((u) => u.email === profile.email);
      if (user) {
        user.googleId = profile.googleId;
        if (!user.name && profile.name) user.name = profile.name;
      } else {
        const base = normalizeUsername(profile.email.split('@')[0]).replace(/[^a-z0-9_]/g, '') || 'user';
        let username = base;
        let i = 1;
        while (db().users.some((u) => u.username === username)) {
          username = `${base}${i++}`;
        }
        user = {
          id: uid(),
          email: profile.email,
          passwordHash: null,
          name: profile.name || base,
          username,
          bio: '',
          avatarFileId: null,
          googleId: profile.googleId,
          createdAt: now(),
        };
        db().users.push(user);
      }
      save();
      res.redirect(`/?oauth_token=${encodeURIComponent(signToken(user.id))}`);
    } catch (err) {
      console.error('[auth/google]', err);
      fail('ورود با گوگل ناموفق بود');
    }
  });

  /* ---------------- Profile ---------------- */

  router.patch('/users/me', authRequired, (req, res) => {
    const { name, username, bio } = req.body || {};
    if (typeof name === 'string') {
      const clean = name.trim();
      if (clean.length < 2) return res.status(400).json({ error: 'نام باید حداقل ۲ کاراکتر باشد' });
      if (clean.length > 64) return res.status(400).json({ error: 'نام طولانی است' });
      req.user.name = clean;
    }
    if (typeof username === 'string' && username.trim()) {
      const clean = normalizeUsername(username);
      if (!/^[a-z0-9_]{3,32}$/.test(clean)) {
        return res.status(400).json({ error: 'نام کاربری باید ۳ تا ۳۲ کاراکتر انگلیسی/عدد/آندرلاین باشد' });
      }
      if (db().users.some((u) => u.username === clean && u.id !== req.user.id)) {
        return res.status(409).json({ error: 'این نام کاربری قبلاً گرفته شده است' });
      }
      req.user.username = clean;
    }
    if (typeof bio === 'string') req.user.bio = bio.slice(0, 200);
    save();
    res.json({ user: publicUser(req.user) });
  });

  router.post('/users/me/avatar', authRequired, upload.single('avatar'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'فایلی انتخاب نشد' });
    if (!String(req.file.mimetype).startsWith('image/')) {
      fs.rm(req.file.path, { force: true }, () => {});
      return res.status(400).json({ error: 'آواتار باید تصویر باشد' });
    }
    const file = {
      id: uid(),
      name: req.file.originalname || 'avatar',
      mime: req.file.mimetype,
      size: req.file.size,
      stored: req.file.filename,
      ownerId: req.user.id,
      createdAt: now(),
    };
    db().files.push(file);
    req.user.avatarFileId = file.id;
    save();
    res.json({ user: publicUser(req.user) });
  });

  router.get('/users/search', authRequired, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const users = db()
      .users.filter((u) => u.id !== req.user.id)
      .filter((u) => {
        if (!q) return true;
        return (
          u.name.toLowerCase().includes(q) ||
          (u.username || '').toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q)
        );
      })
      .slice(0, 30)
      .map(publicUser);
    res.json(users);
  });

  router.get('/users/:id', authRequired, (req, res) => {
    const user = db().users.find((u) => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'کاربر یافت نشد' });
    res.json(publicUser(user));
  });

  /* ---------------- Files ---------------- */

  router.post('/upload', authRequired, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'فایلی انتخاب نشد' });
    const file = {
      id: uid(),
      name: req.file.originalname || 'file',
      mime: req.file.mimetype || 'application/octet-stream',
      size: req.file.size,
      stored: req.file.filename,
      ownerId: req.user.id,
      createdAt: now(),
    };
    db().files.push(file);
    save();
    res.status(201).json({ id: file.id, name: file.name, mime: file.mime, size: file.size });
  });

  router.get('/files/:id', authRequired, (req, res) => {
    const file = db().files.find((f) => f.id === req.params.id);
    if (!file) return res.status(404).json({ error: 'فایل یافت نشد' });
    const full = path.join(UPLOAD_DIR, path.basename(file.stored));
    if (!fs.existsSync(full)) return res.status(404).json({ error: 'فایل روی سرور موجود نیست' });
    const inline = /^(image|video|audio)\//.test(file.mime);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`
    );
    fs.createReadStream(full).pipe(res);
  });

  /* ---------------- Chats ---------------- */

  router.get('/chats', authRequired, (req, res) => {
    const byChat = messagesByChat();
    const list = db()
      .chats.filter((c) => c.memberIds.includes(req.user.id))
      .map((c) => chatView(c, req.user.id, byChat.get(c.id) || []));
    list.sort((a, b) =>
      (b.lastMessage?.createdAt || b.createdAt).localeCompare(a.lastMessage?.createdAt || a.createdAt)
    );
    res.json(list);
  });

  router.get('/channels', authRequired, (req, res) => {
    const byChat = messagesByChat();
    const list = db()
      .chats.filter((c) => c.type === 'channel')
      .map((c) => ({
        ...chatView(c, req.user.id, byChat.get(c.id) || []),
        joined: c.memberIds.includes(req.user.id),
      }))
      .sort((a, b) => b.memberCount - a.memberCount);
    res.json(list);
  });

  router.post('/chats/direct', authRequired, (req, res) => {
    const targetId = String(req.body?.userId || '');
    if (!targetId) return res.status(400).json({ error: 'کاربر مقصد مشخص نیست' });
    if (targetId === req.user.id) return res.status(400).json({ error: 'نمی‌توانید با خودتان چت کنید' });
    const target = db().users.find((u) => u.id === targetId);
    if (!target) return res.status(404).json({ error: 'کاربر یافت نشد' });

    let chat = db().chats.find(
      (c) =>
        c.type === 'direct' &&
        c.memberIds.length === 2 &&
        c.memberIds.includes(req.user.id) &&
        c.memberIds.includes(targetId)
    );
    if (!chat) {
      chat = {
        id: uid(),
        type: 'direct',
        title: null,
        about: '',
        ownerId: null,
        memberIds: [req.user.id, targetId],
        reads: {},
        createdAt: now(),
      };
      db().chats.push(chat);
      save();
      subscribeMembers(chat);
      emitChatUpdate(chat.id);
    }
    const msgs = db().messages.filter((m) => m.chatId === chat.id);
    res.json(chatView(chat, req.user.id, msgs));
  });

  router.post('/chats/channel', authRequired, (req, res) => {
    const title = String(req.body?.title || '').trim();
    const about = String(req.body?.about || '').trim().slice(0, 300);
    if (title.length < 2) return res.status(400).json({ error: 'نام کانال باید حداقل ۲ کاراکتر باشد' });
    if (title.length > 64) return res.status(400).json({ error: 'نام کانال طولانی است' });
    const chat = {
      id: uid(),
      type: 'channel',
      title,
      about,
      ownerId: req.user.id,
      memberIds: [req.user.id],
      reads: { [req.user.id]: now() },
      createdAt: now(),
    };
    db().chats.push(chat);
    save();
    subscribeMembers(chat);
    res.status(201).json(chatView(chat, req.user.id, []));
  });

  router.get('/chats/:id', authRequired, (req, res) => {
    const chat = db().chats.find((c) => c.id === req.params.id);
    if (!chat) return res.status(404).json({ error: 'گفتگو یافت نشد' });
    const msgs = db().messages.filter((m) => m.chatId === chat.id);
    const view = chatView(chat, req.user.id, msgs);
    res.json({ ...view, joined: chat.memberIds.includes(req.user.id) });
  });

  router.post('/chats/:id/join', authRequired, (req, res) => {
    const chat = db().chats.find((c) => c.id === req.params.id);
    if (!chat) return res.status(404).json({ error: 'کانال یافت نشد' });
    if (!chat.memberIds.includes(req.user.id)) {
      chat.memberIds.push(req.user.id);
      chat.reads = { ...(chat.reads || {}), [req.user.id]: now() };
      db().messages.push({
        id: uid(),
        chatId: chat.id,
        senderId: req.user.id,
        type: 'system',
        text: `${req.user.name} به کانال پیوست`,
        createdAt: now(),
      });
      save();
      subscribeMembers(chat);
      io.to(`chat:${chat.id}`).emit('message:new', messageView(db().messages[db().messages.length - 1]));
      emitChatUpdate(chat.id);
    }
    const msgs = db().messages.filter((m) => m.chatId === chat.id);
    res.json({ ...chatView(chat, req.user.id, msgs), joined: true });
  });

  router.post('/chats/:id/leave', authRequired, (req, res) => {
    const chat = db().chats.find((c) => c.id === req.params.id);
    if (!chat) return res.status(404).json({ error: 'گفتگو یافت نشد' });
    if (chat.type === 'channel' && chat.ownerId === req.user.id) {
      return res.status(400).json({ error: 'مدیر کانال نمی‌تواند کانال را ترک کند' });
    }
    chat.memberIds = chat.memberIds.filter((id) => id !== req.user.id);
    save();
    io.in(`user:${req.user.id}`).socketsLeave(`chat:${chat.id}`);
    emitChatUpdate(chat.id);
    res.json({ ok: true });
  });

  router.post('/chats/:id/read', authRequired, (req, res) => {
    const chat = db().chats.find((c) => c.id === req.params.id);
    if (!chat || !chat.memberIds.includes(req.user.id)) {
      return res.status(404).json({ error: 'گفتگو یافت نشد' });
    }
    chat.reads = { ...(chat.reads || {}), [req.user.id]: now() };
    save();
    res.json({ ok: true });
  });

  router.get('/chats/:id/messages', authRequired, (req, res) => {
    const chat = db().chats.find((c) => c.id === req.params.id);
    if (!chat) return res.status(404).json({ error: 'گفتگو یافت نشد' });
    if (!chat.memberIds.includes(req.user.id)) {
      return res.status(403).json({ error: 'ابتدا باید عضو کانال شوید' });
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
    const msgs = db()
      .messages.filter((m) => m.chatId === chat.id)
      .slice(-limit)
      .map(messageView);
    res.json(msgs);
  });

  router.post('/chats/:id/messages', authRequired, (req, res) => {
    const chat = db().chats.find((c) => c.id === req.params.id);
    if (!chat) return res.status(404).json({ error: 'گفتگو یافت نشد' });
    if (!chat.memberIds.includes(req.user.id)) {
      return res.status(403).json({ error: 'شما عضو این گفتگو نیستید' });
    }
    if (chat.type === 'channel' && chat.ownerId !== req.user.id) {
      return res.status(403).json({ error: 'فقط مدیر کانال می‌تواند پیام بفرستد' });
    }

    const type = String(req.body?.type || 'text');
    if (!MESSAGE_TYPES.has(type) || type === 'system') {
      return res.status(400).json({ error: 'نوع پیام نامعتبر است' });
    }
    const text = String(req.body?.text || '').slice(0, 4000);
    const fileId = req.body?.fileId ? String(req.body.fileId) : null;

    if (type === 'text' && !text.trim()) {
      return res.status(400).json({ error: 'متن پیام خالی است' });
    }
    if (type !== 'text') {
      if (!fileId) return res.status(400).json({ error: 'فایل پیام ارسال نشده است' });
      if (!db().files.some((f) => f.id === fileId)) {
        return res.status(400).json({ error: 'فایل یافت نشد' });
      }
    }

    const message = {
      id: uid(),
      chatId: chat.id,
      senderId: req.user.id,
      type,
      text,
      fileId,
      fileName: req.body?.fileName ? String(req.body.fileName).slice(0, 200) : null,
      fileSize: Number(req.body?.fileSize) || null,
      mime: req.body?.mime ? String(req.body.mime).slice(0, 120) : null,
      duration: Number(req.body?.duration) || null,
      createdAt: now(),
    };
    db().messages.push(message);
    chat.reads = { ...(chat.reads || {}), [req.user.id]: message.createdAt };
    save();

    const view = messageView(message);
    io.to(`chat:${chat.id}`).emit('message:new', view);
    emitChatUpdate(chat.id);
    res.status(201).json(view);
  });

  return router;
}
