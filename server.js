require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const store = require('./store');
const { telegramAuthMiddleware } = require('./auth');
const { createBot } = require('./bot');
const {
  uploadToTelegram,
  streamFromTelegram,
  deleteFromTelegram,
  loadIndexFromTelegram,
  scheduleIndexSync,
  notifyStorageChat,
} = require('./telegramStorage');
const r2 = require('./r2Storage');

const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN?.trim() || '';
const STORAGE_CHAT_ID = process.env.STORAGE_CHAT_ID?.trim() || '';
const WEBAPP_URL = process.env.WEBAPP_URL?.trim() || `http://localhost:${PORT}`;

const useR2Storage = r2.isR2Configured();
const useTelegramStorage = !useR2Storage && Boolean(BOT_TOKEN && STORAGE_CHAT_ID);

const MAX_FILE_SIZE_MB = useR2Storage
  ? Number(process.env.MAX_FILE_SIZE_MB) || 500
  : useTelegramStorage
    ? Math.min(Number(process.env.MAX_FILE_SIZE_MB) || 20, 20)
    : Number(process.env.MAX_FILE_SIZE_MB) || 100;

const storageMode = useR2Storage
  ? 'cloudflare-r2'
  : useTelegramStorage
    ? 'telegram-group'
    : 'local-disk';

const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Xavfsizlik sarlavhalari (Telegram WebApp iframe ga ruxsat berilgan holda)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org"
  );
  next();
});

// Faqat o'z domenimizdan CORS so'rovlarga ruxsat
let allowedOrigin = false;
if (WEBAPP_URL) {
  try {
    allowedOrigin = new URL(WEBAPP_URL).origin;
  } catch {
    allowedOrigin = false;
  }
}
app.use(
  cors({
    origin: allowedOrigin || false,
    methods: ['GET', 'POST', 'DELETE'],
  })
);

app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Oddiy Rate Limiter (har IP uchun daqiqasiga 120 ta API so'rov)
const rateBuckets = new Map();
app.use('/api/', (req, res, next) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > 60_000) {
    bucket = { start: now, count: 0 };
  }
  bucket.count += 1;
  rateBuckets.set(ip, bucket);
  if (bucket.count > 120) {
    return res.status(429).json({ error: 'Juda ko‘p so‘rov yuborildi. Biroz kuting.' });
  }
  next();
});

// Vaqtinchalik yuklash chiptalari (R2 key injection ni oldini olish uchun)
const pendingUploads = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of pendingUploads.entries()) {
    if (now - entry.createdAt > 20 * 60 * 1000) {
      pendingUploads.delete(token);
    }
  }
}, 5 * 60 * 1000);

const storage = useTelegramStorage
  ? multer.memoryStorage()
  : multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
      filename: (_req, file, cb) => {
        const id = crypto.randomBytes(16).toString('hex');
        const ext = path.extname(path.basename(file.originalname)) || '';
        cb(null, `${id}${ext}`);
      },
    });

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
  },
});

let bot = null;

// Minimal sog'liq tekshiruvi (ichki konfiguratsiyani oshkor qilmaydi)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, status: 'online' });
});

// Server statistikasi (faqat autentifikatsiyadan o'tgan foydalanuvchiga)
app.get('/api/stats', telegramAuthMiddleware, (_req, res) => {
  const stats = store.getStats();
  res.json({
    ...stats,
    maxFileSizeMb: MAX_FILE_SIZE_MB,
    uptimeSeconds: Math.floor(process.uptime()),
    botConnected: Boolean(BOT_TOKEN),
    storageMode,
  });
});

// Fayllar ro'yxati
app.get('/api/files', telegramAuthMiddleware, (req, res) => {
  const { q = '', category = 'all' } = req.query;
  const files = store.listFiles({ q, category });
  res.json({ files });
});

// Cloudflare R2 uchun to'g'ridan-to'g'ri yuklash (Presigned URL + xavfsiz uploadToken)
app.post('/api/files/presign-upload', telegramAuthMiddleware, async (req, res) => {
  if (!useR2Storage) {
    return res.status(400).json({ error: 'R2 saqlash rejimi faol emas' });
  }

  const { filename, mimeType, size } = req.body || {};
  if (!filename || typeof filename !== 'string') {
    return res.status(400).json({ error: 'Fayl nomi ko‘rsatilmagan' });
  }
  const safeName = path.basename(filename).slice(0, 255);
  const numericSize = Number(size) || 0;
  if (numericSize > MAX_FILE_SIZE_MB * 1024 * 1024) {
    return res.status(413).json({ error: `Fayl hajmi ${MAX_FILE_SIZE_MB} MB limitdan oshib ketdi` });
  }

  try {
    const id = crypto.randomBytes(16).toString('hex');
    const ext = path.extname(safeName).slice(0, 16) || '';
    const key = `files/${id}${ext}`;
    const uploadToken = crypto.randomBytes(24).toString('hex');
    const safeMime =
      typeof mimeType === 'string' && mimeType.length < 128
        ? mimeType
        : 'application/octet-stream';

    const uploadUrl = await r2.getPresignedUploadUrl({
      key,
      mimeType: safeMime,
    });

    pendingUploads.set(uploadToken, {
      id,
      key,
      originalName: safeName,
      mimeType: safeMime,
      size: numericSize,
      userId: String(req.tgUser?.id || ''),
      createdAt: Date.now(),
    });

    res.json({ uploadToken, uploadUrl });
  } catch (err) {
    console.error('[R2] Presign xatolik:', err);
    res.status(500).json({ error: 'Yuklash havolasini yaratishda xatolik' });
  }
});

app.post('/api/files/complete-upload', telegramAuthMiddleware, (req, res) => {
  if (!useR2Storage) {
    return res.status(400).json({ error: 'R2 saqlash rejimi faol emas' });
  }

  const { uploadToken } = req.body || {};
  if (!uploadToken || typeof uploadToken !== 'string') {
    return res.status(400).json({ error: 'Yuklash chiptasi topilmadi' });
  }

  const pending = pendingUploads.get(uploadToken);
  if (!pending) {
    return res.status(400).json({ error: 'Yuklash chiptasi yaroqsiz yoki muddati tugagan' });
  }
  if (pending.userId !== String(req.tgUser?.id || '')) {
    return res.status(403).json({ error: 'Ruxsat rad etildi' });
  }

  pendingUploads.delete(uploadToken);

  const uploader = req.tgUser?.username
    ? `@${req.tgUser.username}`
    : req.tgUser?.first_name || 'Foydalanuvchi';

  const record = store.addFile({
    id: pending.id,
    originalName: pending.originalName,
    storedName: pending.key,
    r2Key: pending.key,
    mimeType: pending.mimeType,
    size: pending.size,
    uploadedBy: uploader,
  });

  r2.scheduleR2IndexSync(store.getAllFiles);

  if (bot && STORAGE_CHAT_ID) {
    (async () => {
      let presignedUrl = null;
      if (record.size > 0 && record.size <= 20 * 1024 * 1024) {
        try {
          presignedUrl = await r2.getPresignedDownloadUrl({
            key: record.r2Key,
            filename: record.originalName,
            mimeType: record.mimeType,
            inline: false,
          });
        } catch {
          presignedUrl = null;
        }
      }
      await notifyStorageChat({
        bot,
        storageChatId: STORAGE_CHAT_ID,
        webAppUrl: WEBAPP_URL,
        record,
        presignedUrl,
      });
    })();
  }

  res.status(201).json({ file: record });
});

// Oddiy fayl yuklash (Telegram guruhi yoki lokal disk uchun)
app.post('/api/files/upload', telegramAuthMiddleware, upload.array('files', 20), async (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'Yuklash uchun fayl tanlanmadi' });
  }

  const uploader = req.tgUser?.username
    ? `@${req.tgUser.username}`
    : req.tgUser?.first_name || 'Foydalanuvchi';

  try {
    const saved = [];

    for (const file of req.files) {
      const decodedName = path
        .basename(Buffer.from(file.originalname, 'latin1').toString('utf8'))
        .slice(0, 255);

      if (useTelegramStorage && bot) {
        const id = crypto.randomBytes(16).toString('hex');
        const tgMeta = await uploadToTelegram(bot, STORAGE_CHAT_ID, file.buffer, decodedName, uploader);
        const record = store.addFile({
          id,
          originalName: decodedName,
          storedName: id,
          mimeType: file.mimetype,
          size: file.size,
          uploadedBy: uploader,
          ...tgMeta,
        });
        saved.push(record);
      } else {
        const id = path.parse(file.filename).name;
        const record = store.addFile({
          id,
          originalName: decodedName,
          storedName: file.filename,
          mimeType: file.mimetype,
          size: file.size,
          uploadedBy: uploader,
        });
        saved.push(record);
      }
    }

    if (useTelegramStorage && bot) {
      scheduleIndexSync(bot, STORAGE_CHAT_ID, store.getAllFiles);
    }

    res.status(201).json({ files: saved });
  } catch (err) {
    console.error('[Upload] Xatolik:', err);
    res.status(500).json({ error: 'Faylni yuklashda xatolik yuz berdi' });
  }
});

// Faylni ko'rish (inline preview)
app.get('/api/files/:id/preview', async (req, res) => {
  const record = store.getFileById(req.params.id);
  if (!record) return res.status(404).send('Fayl topilmadi');

  if (record.r2Key && useR2Storage) {
    try {
      const url = await r2.getPresignedDownloadUrl({
        key: record.r2Key,
        filename: record.originalName,
        mimeType: record.mimeType,
        inline: true,
      });
      return res.redirect(302, url);
    } catch (err) {
      console.error('[Preview] R2 xatolik:', err.message);
      return res.status(502).send('Faylni R2 dan olishda xatolik');
    }
  }

  if (record.tgFileId && bot && BOT_TOKEN) {
    try {
      return await streamFromTelegram(bot, BOT_TOKEN, record.tgFileId, res, {
        inline: true,
        filename: record.originalName,
        mimeType: record.mimeType,
      });
    } catch (err) {
      console.error('[Preview] Telegramdan o‘qishda xatolik:', err.message);
      return res.status(502).send('Faylni Telegramdan olishda xatolik');
    }
  }

  const filePath = path.join(UPLOADS_DIR, path.basename(record.storedName));
  if (!fs.existsSync(filePath)) return res.status(404).send('Fayl diskda topilmadi');

  res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
  res.sendFile(filePath);
});

// Faylni yuklab olish (/s/:id va /api/files/:id/download)
async function handleDownload(req, res) {
  const record = store.getFileById(req.params.id);
  if (!record) return res.status(404).json({ error: 'Fayl topilmadi' });

  store.incrementDownloads(record.id);
  if (useR2Storage) {
    r2.scheduleR2IndexSync(store.getAllFiles);
  }

  if (record.r2Key && useR2Storage) {
    try {
      const url = await r2.getPresignedDownloadUrl({
        key: record.r2Key,
        filename: record.originalName,
        mimeType: record.mimeType,
        inline: false,
      });
      return res.redirect(302, url);
    } catch (err) {
      console.error('[Download] R2 xatolik:', err.message);
      return res.status(502).json({ error: 'Faylni R2 dan yuklab olishda xatolik' });
    }
  }

  if (record.tgFileId && bot && BOT_TOKEN) {
    try {
      return await streamFromTelegram(bot, BOT_TOKEN, record.tgFileId, res, {
        inline: false,
        filename: record.originalName,
        mimeType: record.mimeType,
      });
    } catch (err) {
      console.error('[Download] Telegramdan yuklashda xatolik:', err.message);
      return res.status(502).json({ error: 'Faylni Telegramdan yuklab olishda xatolik' });
    }
  }

  const filePath = path.join(UPLOADS_DIR, path.basename(record.storedName));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Fayl diskda topilmadi' });

  res.download(filePath, record.originalName);
}

app.get('/api/files/:id/download', handleDownload);
app.get('/s/:id', handleDownload);

// Faylni o'chirish
app.delete('/api/files/:id', telegramAuthMiddleware, async (req, res) => {
  const removed = store.deleteFileRecord(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Fayl topilmadi' });

  if (removed.r2Key && useR2Storage) {
    await r2.deleteFromR2(removed.r2Key);
    r2.scheduleR2IndexSync(store.getAllFiles);
  } else if (removed.tgMessageId && useTelegramStorage && bot) {
    await deleteFromTelegram(bot, removed.tgChatId || STORAGE_CHAT_ID, removed.tgMessageId);
    scheduleIndexSync(bot, STORAGE_CHAT_ID, store.getAllFiles);
  } else {
    const filePath = path.join(UPLOADS_DIR, path.basename(removed.storedName));
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  res.json({ deleted: true, id: removed.id });
});

// Xatoliklarni ushlash
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      error: `Fayl hajmi ${MAX_FILE_SIZE_MB} MB limitdan oshib ketdi`,
    });
  }
  console.error('[Server] Xatolik:', err);
  res.status(500).json({ error: 'Ichki server xatoligi' });
});

app.listen(PORT, async () => {
  console.log(`[Server] Telegram Fayl Serveri http://localhost:${PORT} da ishlamoqda (${storageMode})`);
  bot = createBot({
    botToken: BOT_TOKEN,
    webAppUrl: WEBAPP_URL,
    uploadsDir: UPLOADS_DIR,
    storageChatId: STORAGE_CHAT_ID,
    useR2Storage,
    app,
  });

  if (useR2Storage) {
    await r2.ensureR2Cors(WEBAPP_URL);
    const existingFiles = await r2.loadIndexFromR2();
    if (existingFiles) {
      store.replaceAllFiles(existingFiles);
    }
  } else if (useTelegramStorage && bot) {
    const existingFiles = await loadIndexFromTelegram(bot, BOT_TOKEN, STORAGE_CHAT_ID);
    if (existingFiles) {
      store.replaceAllFiles(existingFiles);
    }
  }
});
