const crypto = require('crypto');

/**
 * Telegram WebApp initData HMAC-SHA256 tekshiruvi.
 * BOT_TOKEN kiritilmagan bo'lsa, lokal/brauzer sinov rejimida ruxsat beradi.
 */
function verifyTelegramInitData(initData, botToken) {
  if (!botToken) {
    return { valid: true, mode: 'dev', user: { id: 'local', first_name: 'Lokal Foydalanuvchi' } };
  }

  if (!initData) {
    return { valid: false, reason: 'Telegram initData topilmadi' };
  }

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) {
      return { valid: false, reason: 'Hash topilmadi' };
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

    if (calculatedHash !== hash) {
      return { valid: false, reason: 'Imzo mos kelmadi' };
    }

    const userRaw = params.get('user');
    const user = userRaw ? JSON.parse(userRaw) : null;
    return { valid: true, mode: 'telegram', user };
  } catch (err) {
    return { valid: false, reason: err.message };
  }
}

function telegramAuthMiddleware(req, res, next) {
  const botToken = process.env.BOT_TOKEN?.trim();
  const initData = req.headers['x-telegram-init-data'];

  // Agar BOT_TOKEN o'rnatilgan bo'lsa va so'rov brauzerdan emas, Mini App dan kelsa tekshiriladi.
  // Brauzer orqali ulashilgan /s/:id va yuklab olish havolalari ochiq qoladi.
  if (!botToken) {
    req.tgUser = { id: 'local', first_name: 'Foydalanuvchi' };
    return next();
  }

  if (!initData) {
    // Agar foydalanuvchi to'g'ridan-to'g'ri brauzerdan kirsa ham ishlashi uchun
    // xohlovchilar uchun ruxsat yoki cheklov qo'yish mumkin. Hozircha ogohlantirib o'tkazamiz:
    req.tgUser = { id: 'web', first_name: 'Web Mehmon' };
    return next();
  }

  const result = verifyTelegramInitData(initData, botToken);
  if (!result.valid) {
    return res.status(401).json({ error: 'Telegram autentifikatsiya xatosi', details: result.reason });
  }

  req.tgUser = result.user || { id: 'tg', first_name: 'Telegram User' };
  next();
}

module.exports = {
  verifyTelegramInitData,
  telegramAuthMiddleware,
};
