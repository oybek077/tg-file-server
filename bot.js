const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Bot, InlineKeyboard } = require('grammy');
const store = require('./store');

function startBot({ botToken, webAppUrl, uploadsDir }) {
  if (!botToken) {
    console.log('[Bot] BOT_TOKEN kiritilmagan — faqat veb-server rejimida ishlamoqda.');
    return null;
  }

  const bot = new Bot(botToken);

  bot.command('start', async (ctx) => {
    const isHttps = webAppUrl && webAppUrl.startsWith('https://');
    const text =
      `Assalomu alaykum, ${ctx.from?.first_name || 'do‘st'}!\n\n` +
      `Bu **Fayl Server** mini dasturi.\n` +
      `• Fayllarni yuklang, saqlang va ulashing\n` +
      `• Yoki menga istalgan fayl/rasm yuboring — men uni darhol serverga saqlab, yuklab olish havolasini beraman.`;

    if (isHttps) {
      const keyboard = new InlineKeyboard().webApp('📁 Fayl Serverni Ochish', webAppUrl);
      await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: keyboard });
    } else {
      await ctx.reply(
        `${text}\n\n⚠️ Eslatma: Telegram Mini App tugmasi ishlashi uchun \`.env\` faylida \`WEBAPP_URL\` HTTPS manzil bo‘lishi kerak (hozir: ${webAppUrl}).`,
        { parse_mode: 'Markdown' }
      );
    }
  });

  bot.command('stats', async (ctx) => {
    const stats = store.getStats();
    const mb = (stats.totalSize / (1024 * 1024)).toFixed(2);
    await ctx.reply(
      `📊 *Server Statistikasi*\n` +
        `• Jami fayllar: *${stats.totalFiles} ta*\n` +
        `• Band qilingan joy: *${mb} MB*\n` +
        `• Jami yuklab olishlar: *${stats.totalDownloads} marta*`,
      { parse_mode: 'Markdown' }
    );
  });

  // Botga to'g'ridan-to'g'ri fayl yuborilganda serverga saqlash
  async function saveTelegramFile(ctx, fileId, originalName, mimeType, fileSize) {
    try {
      const file = await ctx.api.getFile(fileId);
      const fileUrl = `https://api.telegram.org/file/bot${botToken}/${file.file_path}`;
      const response = await fetch(fileUrl);
      if (!response.ok) throw new Error('Telegramdan faylni yuklab bo‘lmadi');

      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const id = crypto.randomBytes(6).toString('hex');
      const ext = path.extname(originalName) || path.extname(file.file_path) || '';
      const storedName = `${id}${ext}`;
      const destPath = path.join(uploadsDir, storedName);

      fs.writeFileSync(destPath, buffer);

      const record = store.addFile({
        id,
        originalName: originalName || `telegram_${id}${ext}`,
        storedName,
        mimeType: mimeType || 'application/octet-stream',
        size: fileSize || buffer.length,
        uploadedBy: ctx.from?.username ? `@${ctx.from.username}` : ctx.from?.first_name || 'Telegram',
      });

      const baseUrl = (webAppUrl || '').replace(/\/$/, '');
      const shareUrl = baseUrl ? `${baseUrl}/s/${record.id}` : `/s/${record.id}`;

      await ctx.reply(
        `✅ *Fayl serverga saqlandi!*\n` +
          `📄 Nomi: \`${record.originalName}\`\n` +
          `🔗 Havola: ${shareUrl}`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('[Bot] Fayl saqlashda xatolik:', err);
      await ctx.reply('❌ Faylni serverga saqlashda xatolik yuz berdi.');
    }
  }

  bot.on('message:document', async (ctx) => {
    const doc = ctx.message.document;
    await saveTelegramFile(ctx, doc.file_id, doc.file_name, doc.mime_type, doc.file_size);
  });

  bot.on('message:photo', async (ctx) => {
    const photos = ctx.message.photo;
    const largest = photos[photos.length - 1];
    await saveTelegramFile(ctx, largest.file_id, `photo_${Date.now()}.jpg`, 'image/jpeg', largest.file_size);
  });

  bot.on('message:video', async (ctx) => {
    const video = ctx.message.video;
    await saveTelegramFile(
      ctx,
      video.file_id,
      video.file_name || `video_${Date.now()}.mp4`,
      video.mime_type || 'video/mp4',
      video.file_size
    );
  });

  bot.on('message:audio', async (ctx) => {
    const audio = ctx.message.audio;
    await saveTelegramFile(
      ctx,
      audio.file_id,
      audio.file_name || audio.title || `audio_${Date.now()}.mp3`,
      audio.mime_type || 'audio/mpeg',
      audio.file_size
    );
  });

  bot.catch((err) => {
    console.error('[Bot] Xatolik:', err.message);
  });

  bot.start();
  console.log('[Bot] Telegram bot ishga tushdi (polling).');
  return bot;
}

module.exports = { startBot };
