import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { DATA_DIR, db } from './db.js';

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, '.jwt-secret');
  try {
    if (fs.existsSync(file)) {
      const value = fs.readFileSync(file, 'utf8').trim();
      if (value) return value;
    }
  } catch {
    /* ignore */
  }
  const secret = crypto.randomBytes(48).toString('hex');
  try {
    fs.writeFileSync(file, secret, { mode: 0o600 });
  } catch {
    /* ignore */
  }
  return secret;
}

const SECRET = loadSecret();
const TOKEN_TTL = '30d';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function signToken(userId) {
  return jwt.sign({ sub: userId }, SECRET, { expiresIn: TOKEN_TTL });
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const payload = jwt.verify(token, SECRET);
    return payload?.sub || null;
  } catch {
    return null;
  }
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    username: user.username || null,
    bio: user.bio || '',
    avatarFileId: user.avatarFileId || null,
    hasPassword: Boolean(user.passwordHash),
    hasGoogle: Boolean(user.googleId),
    emailVerified: Boolean(user.emailVerified),
    createdAt: user.createdAt,
  };
}

export function authRequired(req, res, next) {
  const header = req.get('authorization') || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : null;
  const token = bearer || req.query.token || null;
  const userId = verifyToken(token);
  if (!userId) return res.status(401).json({ error: 'برای ادامه باید وارد شوید' });
  const user = db().users.find((u) => u.id === userId);
  if (!user) return res.status(401).json({ error: 'حساب کاربری یافت نشد' });
  req.user = user;
  next();
}

export function googleEnabled() {
  return Boolean((process.env.GOOGLE_CLIENT_ID || '').trim() && (process.env.GOOGLE_CLIENT_SECRET || '').trim());
}

export function googleRedirectUri(req) {
  const configured = (process.env.GOOGLE_REDIRECT_URI || process.env.PUBLIC_BASE_URL || '').trim();
  if (configured) {
    if (configured.includes('/api/auth/google/callback')) return configured.replace(/\/+$/, '');
    return `${configured.replace(/\/+$/, '')}/api/auth/google/callback`;
  }
  const host = req.get('host');
  return `${req.protocol}://${host}/api/auth/google/callback`;
}

export function googleConfig(req) {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const missing = [];
  if (!clientId) missing.push('GOOGLE_CLIENT_ID');
  if (!clientSecret) missing.push('GOOGLE_CLIENT_SECRET');
  return {
    enabled: missing.length === 0,
    clientId,
    clientSecret,
    redirectUri: googleRedirectUri(req),
    missing,
  };
}

// state با امضای JWT تا بازگشت از گوگل قابل جعل نباشد (محافظت CSRF)
export function googleState() {
  const nonce = crypto.randomBytes(12).toString('hex');
  return jwt.sign({ sub: 'oauth-state', nonce }, SECRET, { expiresIn: '10m' });
}

export function verifyGoogleState(state) {
  if (!state || typeof state !== 'string') return false;
  try {
    const payload = jwt.verify(state, SECRET);
    return payload?.sub === 'oauth-state';
  } catch {
    return false;
  }
}

export function googleAuthUrl(req) {
  const { clientId, redirectUri } = googleConfig(req);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account',
    state: googleState(),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function googleExchangeCode(code, redirectUri) {
  const body = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!tokenRes.ok) {
    const detail = await tokenRes.text().catch(() => '');
    throw new Error(`تبادل کد گوگل ناموفق بود (${tokenRes.status}) ${detail.slice(0, 200)}`);
  }
  const tokens = await tokenRes.json();
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoRes.ok) throw new Error(`دریافت اطلاعات کاربر گوگل ناموفق بود (${infoRes.status})`);
  const profile = await infoRes.json();
  return {
    googleId: profile.sub,
    email: (profile.email || '').toLowerCase(),
    name: profile.name || (profile.email || '').split('@')[0],
    avatarUrl: profile.picture || null,
    emailVerified: Boolean(profile.email_verified),
  };
}
