const crypto = require('crypto');

const MAX_AUTH_AGE_SECONDS = 86400; // 24 soat

function getAllowedUserIds() {
  const raw = process.env.ALLOWED_TG_IDS?.trim();
  if (!raw) return null;
  const ids = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.length > 0 ? new Set(ids) : null;
}

function isUserAllowed(userId) {
  const allowed = getAllowedUserIds();
  if (!allowed) return true;
  if (!userId) return false;
  return allowed.has(String(userId));
}

/**
 * Telegram WebApp initData HMAC-SHA256 tekshiruvi (timing-safe va muddat tekshiruvi bilan).
 */
function verifyTelegramInitData(initData, botToken) {
  if (!botToken) {
    return { valid: true, mode: 'dev', user: { id: 'local', first_name: 'Lokal Foydalanuvchi' } };
  }

  if (!initData || typeof initData !== 'string') {
    return { valid: false, reason: 'Telegram initData topilmadi' };
  }

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
      return { valid: false, reason: 'Hash noto‘g‘ri yoki topilmadi' };
    }

    const authDate = Number(params.get('auth_date'));
    if (!authDate || Number.isNaN(authDate)) {
      return { valid: false, reason: 'auth_date topilmadi' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec - authDate > MAX_AUTH_AGE_SECONDS) {
      return { valid: false, reason: 'Telegram sessiya muddati tugagan' };
    }

    params.delete('hash');
    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, val]) => `${key}=${val}`)
      .join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const calculatedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');

    const a = Buffer.from(calculatedHash, 'hex');
    const b = Buffer.from(hash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: 'Imzo mos kelmadi' };
    }

    const userRaw = params.get('user');
    const user = userRaw ? JSON.parse(userRaw) : null;
    if (!user || !user.id) {
      return { valid: false, reason: 'Foydalanuvchi ma’lumoti topilmadi' };
    }

    return { valid: true, mode: 'telegram', user };
  } catch (err) {
    return { valid: false, reason: err.message };
  }
}

function telegramAuthMiddleware(req, res, next) {
  const botToken = process.env.BOT_TOKEN?.trim();
  const initData = req.headers['x-telegram-init-data'];

  if (!botToken) {
    req.tgUser = { id: 'local', first_name: 'Lokal Foydalanuvchi' };
    return next();
  }

  if (!initData) {
    return res.status(401).json({
      error: 'Ruxsat rad etildi. Dasturni faqat Telegram Mini App ichidan oching.',
    });
  }

  const result = verifyTelegramInitData(initData, botToken);
  if (!result.valid) {
    return res.status(401).json({
      error: 'Telegram autentifikatsiya xatosi',
      details: result.reason,
    });
  }

  if (!isUserAllowed(result.user?.id)) {
    return res.status(403).json({
      error: 'Sizda ushbu fayl serveridan foydalanish huquqi yo‘q.',
    });
  }

  req.tgUser = result.user;
  next();
}

module.exports = {
  verifyTelegramInitData,
  telegramAuthMiddleware,
  isUserAllowed,
};
