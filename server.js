require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const store = require('./store');
const { telegramAuthMiddleware } = require('./auth');
const { startBot } = require('./bot');

const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN?.trim() || '';
const WEBAPP_URL = process.env.WEBAPP_URL?.trim() || `http://localhost:${PORT}`;
const MAX_FILE_SIZE_MB = Number(process.env.MAX_FILE_SIZE_MB) || 100;

const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Multer disk storage
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const id = crypto.randomBytes(6).toString('hex');
    const ext = path.extname(file.originalname) || '';
    cb(null, `${id}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
  },
});

// Sog'liq tekshiruvi
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'online',
    uptimeSeconds: Math.floor(process.uptime()),
    botConnected: Boolean(BOT_TOKEN),
    maxFileSizeMb: MAX_FILE_SIZE_MB,
  });
});

// Server statistikasi
app.get('/api/stats', telegramAuthMiddleware, (_req, res) => {
  const stats = store.getStats();
  res.json({
    ...stats,
    maxFileSizeMb: MAX_FILE_SIZE_MB,
    uptimeSeconds: Math.floor(process.uptime()),
    botConnected: Boolean(BOT_TOKEN),
  });
});

// Fayllar ro'yxati
app.get('/api/files', telegramAuthMiddleware, (req, res) => {
  const { q = '', category = 'all' } = req.query;
  const files = store.listFiles({ q, category });
  res.json({ files });
});

// Fayl yuklash (bir nechta fayl qo'llab-quvvatlanadi)
app.post('/api/files/upload', telegramAuthMiddleware, upload.array('files', 20), (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'Yuklash uchun fayl tanlanmadi' });
  }

  const uploader = req.tgUser?.username
    ? `@${req.tgUser.username}`
    : req.tgUser?.first_name || 'Foydalanuvchi';

  const saved = req.files.map((file) => {
    const id = path.parse(file.filename).name;
    // Multer latin1 kodlashda kelgan UTF-8 nomlarni to'g'rilash
    const decodedName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    return store.addFile({
      id,
      originalName: decodedName,
      storedName: file.filename,
      mimeType: file.mimetype,
      size: file.size,
      uploadedBy: uploader,
    });
  });

  res.status(201).json({ files: saved });
});

// Faylni ko'rish (inline preview: rasm, pdf, video, audio)
app.get('/api/files/:id/preview', (req, res) => {
  const record = store.getFileById(req.params.id);
  if (!record) return res.status(404).send('Fayl topilmadi');

  const filePath = path.join(UPLOADS_DIR, record.storedName);
  if (!fs.existsSync(filePath)) return res.status(404).send('Fayl diskda topilmadi');

  res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
  res.sendFile(filePath);
});

// Faylni yuklab olish (hamda /s/:id qisqa ulashish havolasi)
function handleDownload(req, res) {
  const record = store.getFileById(req.params.id);
  if (!record) return res.status(404).json({ error: 'Fayl topilmadi' });

  const filePath = path.join(UPLOADS_DIR, record.storedName);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Fayl diskda topilmadi' });

  store.incrementDownloads(record.id);
  res.download(filePath, record.originalName);
}

app.get('/api/files/:id/download', handleDownload);
app.get('/s/:id', handleDownload);

// Faylni o'chirish
app.delete('/api/files/:id', telegramAuthMiddleware, (req, res) => {
  const removed = store.deleteFileRecord(req.params.id);
  if (!removed) return res.status(404).json({ error: 'Fayl topilmadi' });

  const filePath = path.join(UPLOADS_DIR, removed.storedName);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  res.json({ deleted: true, id: removed.id });
});

// Xatoliklarni ushlash (masalan, fayl hajmi limitdan oshganda)
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      error: `Fayl hajmi ${MAX_FILE_SIZE_MB} MB limitdan oshib ketdi`,
    });
  }
  console.error('[Server] Xatolik:', err);
  res.status(500).json({ error: 'Ichki server xatoligi' });
});

app.listen(PORT, () => {
  console.log(`[Server] Telegram Fayl Serveri http://localhost:${PORT} da ishlamoqda`);
  startBot({
    botToken: BOT_TOKEN,
    webAppUrl: WEBAPP_URL,
    uploadsDir: UPLOADS_DIR,
  });
});
