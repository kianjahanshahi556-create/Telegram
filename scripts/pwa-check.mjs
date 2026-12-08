/* بررسی نصب‌پذیری (PWA) روی نسخه زنده یا محلی.
   اجرا: node scripts/pwa-check.mjs   (PWA_BASE برای تغییر آدرس) */
import pw from '/opt/appjet/browser/node_modules/playwright/index.js';

const BASE = process.env.PWA_BASE || 'https://yo41q5zjkx.dev.ap-jt.com';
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

console.log(`بررسی نصب‌پذیری روی ${BASE}`);

const manifestRes = await fetch(`${BASE}/manifest.webmanifest`);
ok('manifest.webmanifest پاسخ ۲۰۰', manifestRes.status === 200, String(manifestRes.status));
const manifest = await manifestRes.json();
ok('نام برنامه Telegram', manifest.name === 'Telegram', JSON.stringify(manifest.name));
ok('حالت standalone', manifest.display === 'standalone', String(manifest.display));
ok('start_url ریشه است', manifest.start_url === '/', String(manifest.start_url));

const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
ok(
  'آیکون ۱۹۲ و ۵۱۲ و maskable تعریف شده',
  icons.some((i) => i.sizes === '192x192') &&
    icons.some((i) => i.sizes === '512x512') &&
    icons.some((i) => i.purpose === 'maskable'),
  JSON.stringify(icons.map((i) => `${i.sizes}/${i.purpose}`))
);

for (const icon of icons) {
  const res = await fetch(BASE + icon.src);
  const buf = await res.arrayBuffer();
  const type = res.headers.get('content-type') || '';
  ok(
    `آیکون ${icon.src} (${buf.byteLength} بایت)`,
    res.status === 200 && buf.byteLength > 1000 && type.includes('png'),
    `${res.status} ${type}`
  );
}

const swRes = await fetch(`${BASE}/sw.js`);
const swText = await swRes.text();
ok('sw.js پاسخ ۲۰۰', swRes.status === 200, String(swRes.status));
ok('service worker رویداد fetch دارد', swText.includes("addEventListener('fetch'"));

const logoSvg = await fetch(`${BASE}/logo.svg`);
ok('logo.svg پاسخ ۲۰۰', logoSvg.status === 200, String(logoSvg.status));

const browser = await pw.chromium.launch();
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(String(error)));

await page.goto(BASE, { waitUntil: 'load' });
await page.waitForSelector('.auth-logo', { timeout: 20000 });

const logo = await page.evaluate(() => {
  const img = document.querySelector('.auth-logo');
  return { w: img.naturalWidth, h: img.naturalHeight, src: img.getAttribute('src') };
});
ok('لوگوی صفحه ورود واقعاً رمزگشایی شد', logo.w > 0, JSON.stringify(logo));
ok('لوگو از فایل برداری سالم می‌آید', String(logo.src).includes('logo.svg'), String(logo.src));

const manifestHref = await page.evaluate(
  () => document.querySelector('link[rel="manifest"]')?.getAttribute('href')
);
ok('صفحه به manifest لینک دارد', manifestHref === '/manifest.webmanifest', String(manifestHref));

const themeColor = await page.evaluate(
  () => document.querySelector('meta[name="theme-color"]')?.content
);
ok('رنگ تم موبایل تنظیم شده', themeColor === '#3390ec', String(themeColor));

let swState = 'none';
for (let i = 0; i < 10; i += 1) {
  swState = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? (reg.active ? 'active' : 'registered') : 'none';
  });
  if (swState === 'active' || swState === 'registered') break;
  await page.waitForTimeout(500);
}
ok('service worker ثبت شد', swState === 'active' || swState === 'registered', swState);

ok('خطای صفحه وجود ندارد', pageErrors.length === 0, pageErrors.join('; '));

await browser.close();

console.log(`\n${pass} بررسی موفق، ${fail} ناموفق`);
if (fail) {
  console.log('موارد ناموفق:', failures.join(' | '));
  process.exit(1);
}
