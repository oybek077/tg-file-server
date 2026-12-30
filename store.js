const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'files.json');

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ files: [] }, null, 2), 'utf8');
  }
}

function readDb() {
  ensureDb();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.files) ? parsed : { files: [] };
  } catch {
    return { files: [] };
  }
}

function writeDb(data) {
  ensureDb();
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function replaceAllFiles(files) {
  writeDb({ files: Array.isArray(files) ? files : [] });
}

function getAllFiles() {
  return readDb().files;
}

function getCategory(mimeType = '', fileName = '') {
  const mime = mimeType.toLowerCase();
  const ext = path.extname(fileName).toLowerCase();

  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) {
    return 'images';
  }
  if (
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    ['.mp4', '.mov', '.avi', '.mkv', '.mp3', '.wav', '.ogg', '.m4a'].includes(ext)
  ) {
    return 'media';
  }
  if (
    mime.includes('zip') ||
    mime.includes('rar') ||
    mime.includes('7z') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    ['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)
  ) {
    return 'archives';
  }
  return 'documents';
}

function listFiles({ q = '', category = 'all' } = {}) {
  const db = readDb();
  let items = db.files;

  if (category && category !== 'all') {
    items = items.filter((f) => f.category === category);
  }

  if (q && q.trim()) {
    const needle = q.trim().toLowerCase();
    items = items.filter(
      (f) =>
        f.originalName.toLowerCase().includes(needle) ||
        (f.uploadedBy && f.uploadedBy.toLowerCase().includes(needle))
    );
  }

  return items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getFileById(id) {
  const db = readDb();
  return db.files.find((f) => f.id === id) || null;
}

function addFile(fileRecord) {
  const db = readDb();
  const record = {
    ...fileRecord,
    category: getCategory(fileRecord.mimeType, fileRecord.originalName),
    downloads: 0,
    createdAt: new Date().toISOString(),
  };
  db.files.unshift(record);
  writeDb(db);
  return record;
}

function incrementDownloads(id) {
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === id);
  if (idx === -1) return null;
  db.files[idx].downloads = (db.files[idx].downloads || 0) + 1;
  writeDb(db);
  return db.files[idx];
}

function deleteFileRecord(id) {
  const db = readDb();
  const idx = db.files.findIndex((f) => f.id === id);
  if (idx === -1) return null;
  const [removed] = db.files.splice(idx, 1);
  writeDb(db);
  return removed;
}

function getStats() {
  const db = readDb();
  const totalFiles = db.files.length;
  const totalSize = db.files.reduce((sum, f) => sum + (f.size || 0), 0);
  const totalDownloads = db.files.reduce((sum, f) => sum + (f.downloads || 0), 0);
  return {
    totalFiles,
    totalSize,
    totalDownloads,
  };
}

module.exports = {
  listFiles,
  getFileById,
  addFile,
  incrementDownloads,
  deleteFileRecord,
  getStats,
  getCategory,
  replaceAllFiles,
  getAllFiles,
};
