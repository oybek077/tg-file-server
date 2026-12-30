const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Bot, InlineKeyboard } = require('grammy');
const store = require('./store');
const { scheduleIndexSync } = require('./telegramStorage');

function createBot({ botToken, webAppUrl, uploadsDir, storageChatId }) {
  if (!botToken) {
    console.log('[Bot] BOT_TOKEN kiritilmagan — faqat veb-server rejimida ishlamoqda.');
    return null;
  }

  const bot = new Bot(botToken);

  // Guruh yoki chat ID sini aniqlash uchun
  bot.command('chatid', async (ctx) => {
    await ctx.reply(
      `🆔 Ushbu chat ID si:\n\`${ctx.chat.id}\`\n\nBuni Railway Variables ichidagi \`STORAGE_CHAT_ID\` ga kiriting.`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.command('start', async (ctx) => {
    if (storageChatId && String(ctx.chat.id) === String(storageChatId)) return;

    const isHttps = webAppUrl && webAppUrl.startsWith('https://');
    const storageNote = storageChatId
      ? '☁️ Saqlash joyi: *Shaxsiy Telegram guruhi*'
      : '💾 Saqlash joyi: *Server diski*';

    const text =
      `Assalomu alaykum, ${ctx.from?.first_name || 'do‘st'}!\n\n` +
      `Bu **Fayl Server** mini dasturi.\n` +
      `${storageNote}\n\n` +
      `• Fayllarni Mini App orqali yuklang va ulashing\n` +
      `• Yoki menga istalgan fayl/rasm yuboring — men uni darhol saqlab, yuklab olish havolasini beraman.`;

    if (isHttps) {
      const keyboard = new InlineKeyboard().webApp('📁 Fayl Serverni Ochish', webAppUrl);
      await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: keyboard });
    } else {
      await ctx.reply(
        `${text}\n\n⚠️ Mini App tugmasi uchun \`WEBAPP_URL\` HTTPS manzil bo‘lishi kerak.`,
        { parse_mode: 'Markdown' }
      );
    }
  });

  bot.command('stats', async (ctx) => {
    if (storageChatId && String(ctx.chat.id) === String(storageChatId)) return;

    const stats = store.getStats();
    const mb = (stats.totalSize / (1024 * 1024)).toFixed(2);
    await ctx.reply(
      `📊 *Server Statistikasi*\n` +
        `• Saqlash rejimi: *${storageChatId ? 'Telegram Guruhi' : 'Lokal Disk'}*\n` +
        `• Jami fayllar: *${stats.totalFiles} ta*\n` +
        `• Band qilingan joy: *${mb} MB*\n` +
        `• Jami yuklab olishlar: *${stats.totalDownloads} marta*`,
      { parse_mode: 'Markdown' }
    );
  });

  async function saveTelegramFile(ctx, fileId, originalName, mimeType, fileSize) {
    // Saqlash guruhining o'zidagi xabarlarga javob qaytarmaymiz
    if (storageChatId && String(ctx.chat.id) === String(storageChatId)) return;

    try {
      const id = crypto.randomBytes(6).toString('hex');
      const uploadedBy = ctx.from?.username
        ? `@${ctx.from.username}`
        : ctx.from?.first_name || 'Telegram';

      let recordData;

      if (storageChatId) {
        // Faylni shaxsiy guruhga nusxalab saqlaymiz (qayta yuklamasdan)
        const copied = await bot.api.copyMessage(storageChatId, ctx.chat.id, ctx.message.message_id);
        recordData = {
          id,
          originalName: originalName || `telegram_${id}`,
          storedName: `${id}`,
          mimeType: mimeType || 'application/octet-stream',
          size: fileSize || 0,
          uploadedBy,
          tgFileId: fileId,
          tgMessageId: copied.message_id,
          tgChatId: String(storageChatId),
        };
      } else {
        const file = await ctx.api.getFile(fileId);
        const fileUrl = `https://api.telegram.org/file/bot${botToken}/${file.file_path}`;
        const response = await fetch(fileUrl);
        if (!response.ok) throw new Error('Telegramdan faylni yuklab bo‘lmadi');

        const buffer = Buffer.from(await response.arrayBuffer());
        const ext = path.extname(originalName || '') || path.extname(file.file_path) || '';
        const storedName = `${id}${ext}`;
        fs.writeFileSync(path.join(uploadsDir, storedName), buffer);

        recordData = {
          id,
          originalName: originalName || `telegram_${id}${ext}`,
          storedName,
          mimeType: mimeType || 'application/octet-stream',
          size: fileSize || buffer.length,
          uploadedBy,
        };
      }

      const record = store.addFile(recordData);
      if (storageChatId) {
        scheduleIndexSync(bot, storageChatId, store.getAllFiles);
      }

      const baseUrl = (webAppUrl || '').replace(/\/$/, '');
      const shareUrl = baseUrl ? `${baseUrl}/s/${record.id}` : `/s/${record.id}`;

      await ctx.reply(
        `✅ *Fayl saqlandi!*\n` +
          `📄 Nomi: \`${record.originalName}\`\n` +
          `🔗 Havola: ${shareUrl}`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('[Bot] Fayl saqlashda xatolik:', err);
      await ctx.reply('❌ Faylni saqlashda xatolik yuz berdi. Bot guruhda admin ekanligini tekshiring.');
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

  // Kanal postlari uchun (/chatid va kanalga bevosita tashlangan fayllarni indeksga qo'shish)
  bot.on('channel_post', async (ctx) => {
    const post = ctx.channelPost;
    if (!post) return;

    if (post.text && post.text.trim().startsWith('/chatid')) {
      await ctx.reply(
        `🆔 Ushbu kanal ID si:\n\`${ctx.chat.id}\`\n\nBuni Railway Variables ichidagi \`STORAGE_CHAT_ID\` ga kiriting.`,
        { parse_mode: 'Markdown' }
      );
      return;
    }

    if (!storageChatId || String(ctx.chat.id) !== String(storageChatId)) return;

    const media =
      post.document ||
      post.video ||
      post.audio ||
      (post.photo ? post.photo[post.photo.length - 1] : null);

    if (!media) return;

    // Botning o'zi yuklagan fayl yoki indeks faylini qayta qo'shmaslik
    if (post.document?.file_name === 'tg-file-server-index.json') return;
    const existing = store.getAllFiles().some((f) => f.tgMessageId === post.message_id);
    if (existing) return;

    const id = crypto.randomBytes(6).toString('hex');
    const originalName =
      media.file_name ||
      media.title ||
      (post.photo ? `channel_photo_${Date.now()}.jpg` : `channel_file_${id}`);
    const mimeType =
      media.mime_type || (post.photo ? 'image/jpeg' : 'application/octet-stream');

    store.addFile({
      id,
      originalName,
      storedName: id,
      mimeType,
      size: media.file_size || 0,
      uploadedBy: 'Kanal',
      tgFileId: media.file_id,
      tgMessageId: post.message_id,
      tgChatId: String(storageChatId),
    });
    scheduleIndexSync(bot, storageChatId, store.getAllFiles);
  });

  bot.catch((err) => {
    console.error('[Bot] Xatolik:', err.message);
  });

  bot.start();
  console.log('[Bot] Telegram bot ishga tushdi (polling).');
  return bot;
}

module.exports = { createBot };
