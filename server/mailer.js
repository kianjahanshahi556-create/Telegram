import nodemailer from 'nodemailer';

/** تنظیمات ارسال ایمیل: اول Resend API، بعد SMTP. */
export function mailConfig() {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 587) || 587;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const from = (process.env.MAIL_FROM || '').trim() || (user ? `Telegram <${user}>` : '');

  let provider = null;
  if (resendKey) provider = 'resend';
  else if (host && from) provider = 'smtp';

  const missing = [];
  if (!provider) {
    missing.push('SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM');
  }

  return { enabled: Boolean(provider), provider, host, port, user, pass, from, resendKey, missing };
}

/** ارسال ایمیل؛ در صورت نبود تنظیمات، خطای MAIL_NOT_CONFIGURED با فهرست متغیرها. */
export async function sendMail({ to, subject, text, html }) {
  const config = mailConfig();
  if (!config.enabled) {
    const error = new Error(`ارسال ایمیل پیکربندی نشده است (${config.missing.join('، ')} لازم است)`);
    error.code = 'MAIL_NOT_CONFIGURED';
    error.missing = config.missing;
    throw error;
  }

  if (config.provider === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: config.from, to: [to], subject, text, html }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`ارسال ایمیل ناموفق بود (${res.status}) ${detail.slice(0, 200)}`);
    }
    return { provider: 'resend' };
  }

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    requireTLS: process.env.SMTP_REQUIRE_TLS === '1',
    tls: process.env.SMTP_ALLOW_INSECURE === '1' ? { rejectUnauthorized: false } : undefined,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });

  await transporter.sendMail({ from: config.from, to, subject, text, html });
  transporter.close();
  return { provider: 'smtp' };
}
