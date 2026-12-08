import crypto from 'node:crypto';
import { db, save, uid, now } from './db.js';
import { hashPassword, verifyPassword } from './auth.js';

const TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const KEEP_MS = 24 * 60 * 60 * 1000;

/** کدهای قدیمی‌تر از ۲۴ ساعت را پاک می‌کند. */
export function pruneCodes() {
  const cutoff = Date.now() - KEEP_MS;
  const list = Array.isArray(db().codes) ? db().codes : [];
  db().codes = list.filter((entry) => new Date(entry.createdAt).getTime() > cutoff);
}

/**
 * ساخت کد ۶ رقمی و ذخیره هش آن. کدهای قبلیِ استفاده‌نشده همان ایمیل باطل می‌شوند.
 * @returns {{code: string, expiresAt: string, ttlSeconds: number}}
 */
export function issueCode(email, purpose) {
  pruneCodes();
  const normalized = String(email).trim().toLowerCase();
  const stamp = now();
  for (const entry of db().codes) {
    if (entry.email === normalized && entry.purpose === purpose && !entry.usedAt) entry.usedAt = stamp;
  }
  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  db().codes.push({
    id: uid(),
    email: normalized,
    purpose,
    codeHash: hashPassword(code),
    expiresAt,
    attempts: 0,
    createdAt: stamp,
    usedAt: null,
  });
  save();
  return { code, expiresAt, ttlSeconds: Math.round(TTL_MS / 1000) };
}

/**
 * بررسی و مصرف کد. هر کد فقط یک‌بار معتبر است.
 * @returns {{ok: boolean, error?: string}}
 */
export function consumeCode(email, purpose, code) {
  const normalized = String(email).trim().toLowerCase();
  const candidate = String(code || '').trim();
  const list = db().codes.filter((entry) => entry.email === normalized && entry.purpose === purpose && !entry.usedAt);
  const entry = list[list.length - 1];
  if (!entry) return { ok: false, error: 'کدی برای این ایمیل ثبت نشده است؛ دوباره درخواست کد بدهید' };
  if (new Date(entry.expiresAt).getTime() < Date.now()) {
    return { ok: false, error: 'کد منقضی شده است؛ کد جدید درخواست کنید' };
  }
  if (entry.attempts >= MAX_ATTEMPTS) {
    return { ok: false, error: 'تعداد تلاش‌های ناموفق زیاد بود؛ کد جدید درخواست کنید' };
  }
  if (!candidate || !verifyPassword(candidate, entry.codeHash)) {
    entry.attempts += 1;
    save();
    return { ok: false, error: 'کد وارد‌شده نادرست است' };
  }
  entry.usedAt = now();
  save();
  return { ok: true };
}

/** قالب ایمیل کد تأیید. */
export function codeEmail(code, purpose, ttlSeconds) {
  const title = purpose === 'login' ? 'ورود با کد ایمیل' : 'تأیید ایمیل ثبت‌نام';
  const minutes = Math.round(ttlSeconds / 60);
  const text = `${title} — Telegram\n\nکد شما: ${code}\n\nاین کد تا ${minutes} دقیقه معتبر است. اگر شما این درخواست را نداده‌اید، این ایمیل را نادیده بگیرید.`;
  const html = `<!doctype html>
<html lang="fa" dir="rtl"><body style="margin:0;background:#0e1621;font-family:Tahoma,Arial,sans-serif;padding:24px">
  <table role="presentation" width="100%" style="max-width:480px;margin:0 auto;background:#17212b;border-radius:16px;padding:28px">
    <tr><td style="text-align:center">
      <div style="font-size:22px;font-weight:bold;color:#4ea4f6">Telegram</div>
      <div style="color:#a8b8c7;font-size:14px;margin-top:6px">${title}</div>
      <div style="margin:22px 0;font-size:34px;letter-spacing:10px;font-weight:bold;color:#ffffff">${code}</div>
      <div style="color:#7f91a4;font-size:13px;line-height:1.9">این کد تا ${minutes} دقیقه معتبر است.<br/>اگر شما این درخواست را نداده‌اید، این ایمیل را نادیده بگیرید.</div>
    </td></tr>
  </table>
</body></html>`;
  return { subject: `کد ${purpose === 'login' ? 'ورود' : 'تأیید'} Telegram: ${code}`, text, html };
}
