import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function emptyState() {
  return { users: [], chats: [], messages: [], files: [] };
}

let state = emptyState();

try {
  if (fs.existsSync(DB_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    state = {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      chats: Array.isArray(parsed.chats) ? parsed.chats : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      files: Array.isArray(parsed.files) ? parsed.files : [],
    };
  }
} catch (err) {
  console.error('[db] بارگذاری پایگاه‌داده ناموفق بود:', err.message);
}

let timer = null;

function writeNow() {
  const tmp = `${DB_FILE}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    console.error('[db] ذخیره‌سازی ناموفق بود:', err.message);
  }
}

/** حالت جاری پایگاه‌داده (قابل تغییر مستقیم؛ بعد از تغییر save() صدا بزنید). */
export function db() {
  return state;
}

/** ذخیره‌سازی با تاخیر کوتاه برای جلوگیری از نوشتن‌های پشت‌سرهم. */
export function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    writeNow();
  }, 120);
}

export function flush() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  writeNow();
}

process.on('exit', flush);
process.on('SIGTERM', () => {
  flush();
  process.exit(0);
});
process.on('SIGINT', () => {
  flush();
  process.exit(0);
});

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
