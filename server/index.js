import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { createApi } from './api.js';
import { attachSocket } from './socket.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

const server = http.createServer(app);
const io = attachSocket(server);

app.use('/api', createApi(io));

const dist = path.join(process.cwd(), 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(
    express.static(dist, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    res.sendFile(path.join(dist, 'index.html'));
  });
} else {
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res
      .status(503)
      .type('html')
      .send('<html dir="rtl"><body style="font-family:sans-serif"><h2>فرانت‌اند ساخته نشده است</h2><p>ابتدا <code>npm run build</code> را اجرا کنید.</p></body></html>');
  });
}

app.use((req, res) => {
  res.status(404).json({ error: 'مسیر یافت نشد' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE' ? 'حجم فایل بیش از حد مجاز (۵۰ مگابایت) است' : 'آپلود فایل ناموفق بود';
    return res.status(400).json({ error: message });
  }
  console.error('[server]', err);
  res.status(500).json({ error: 'خطای داخلی سرور' });
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, '0.0.0.0', () => {
  console.log(`Telegram server listening on http://0.0.0.0:${port}`);
});

export { app, server, io };
