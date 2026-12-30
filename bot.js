const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Bot, InlineKeyboard, webhookCallback } = require('grammy');
const store = require('./store');
const { isUserAllowed } = require('./auth');
const { scheduleIndexSync } = require('./telegramStorage');
const r2 = require('./r2Storage');

function createBot({ botToken, webAppUrl, uploadsDir, storageChatId, useR2Storage, app }) {
  if (!botToken) {
    console.log('[Bot] BOT_TOKEN kiritilmagan — faqat veb-server rejimida ishlamoqda.');
    return null;
  }

  const bot = new Bot(botToken);

  // Shaxsiy Telegram ID ni bilish uchun
  bot.command('myid', async (ctx) => {
    await ctx.reply(
      `👤 Sizning Telegram ID ingiz:\n\`${ctx.from?.id}\`\n\nFaqat o‘zingizga ruxsat berish uchun Railway Variables ichidagi \`ALLOWED_TG_IDS\` ga shu raqamni kiriting.`,
      { parse_mode: 'Markdown' }
    );
  });

  // Guruh yoki chat ID sini aniqlash uchun
  bot.command('chatid', async (ctx) => {
    if (!isUserAllowed(ctx.from?.id)) {
      return ctx.reply('⛔ Sizda bu botdan foydalanish huquqi yo‘q.');
    }
    await ctx.reply(
      `🆔 Ushbu chat ID si:\n\`${ctx.chat.id}\`\n\nBuni Railway Variables ichidagi \`STORAGE_CHAT_ID\` ga kiriting.`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.command('start', async (ctx) => {
    if (storageChatId && String(ctx.chat.id) === String(storageChatId)) return;
    if (!isUserAllowed(ctx.from?.id)) {
      return ctx.reply('⛔ Sizda ushbu shaxsiy fayl serveridan foydalanish huquqi yo‘q.');
    }

    const isHttps = webAppUrl && webAppUrl.startsWith('https://');
    const storageNote = useR2Storage
      ? '☁️ Saqlash joyi: *Cloudflare R2 (10 GB bepul)*'
      : storageChatId
        ? '☁️ Saqlash joyi: *Shaxsiy Telegram guruhi/kanali*'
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
    if (!isUserAllowed(ctx.from?.id)) {
      return ctx.reply('⛔ Sizda ushbu buyruqdan foydalanish huquqi yo‘q.');
    }

    const stats = store.getStats();
    const mb = (stats.totalSize / (1024 * 1024)).toFixed(2);
    const modeLabel = useR2Storage
      ? 'Cloudflare R2'
      : storageChatId
        ? 'Telegram Guruhi/Kanali'
        : 'Lokal Disk';

    await ctx.reply(
      `📊 *Server Statistikasi*\n` +
        `• Saqlash rejimi: *${modeLabel}*\n` +
        `• Jami fayllar: *${stats.totalFiles} ta*\n` +
        `• Band qilingan joy: *${mb} MB*\n` +
        `• Jami yuklab olishlar: *${stats.totalDownloads} marta*`,
      { parse_mode: 'Markdown' }
    );
  });

  async function saveTelegramFile(ctx, fileId, originalName, mimeType, fileSize) {
    if (storageChatId && String(ctx.chat.id) === String(storageChatId)) return;
    if (!isUserAllowed(ctx.from?.id)) {
      return ctx.reply('⛔ Sizda fayl yuklash huquqi yo‘q.');
    }

    try {
      const id = crypto.randomBytes(16).toString('hex');
      const safeOriginalName = path.basename(originalName || `telegram_${id}`).slice(0, 255);
      const uploadedBy = ctx.from?.username
        ? `@${ctx.from.username}`
        : ctx.from?.first_name || 'Telegram';

      let recordData;

      if (useR2Storage) {
        const file = await ctx.api.getFile(fileId);
        const fileUrl = `https://api.telegram.org/file/bot${botToken}/${file.file_path}`;
        const response = await fetch(fileUrl);
        if (!response.ok) throw new Error('Telegramdan faylni yuklab bo‘lmadi');

        const buffer = Buffer.from(await response.arrayBuffer());
        const ext = path.extname(safeOriginalName) || path.extname(file.file_path) || '';
        const key = `files/${id}${ext}`;
        await r2.uploadBufferToR2({
          key,
          buffer,
          mimeType: mimeType || 'application/octet-stream',
        });

        recordData = {
          id,
          originalName: safeOriginalName,
          storedName: key,
          r2Key: key,
          mimeType: mimeType || 'application/octet-stream',
          size: fileSize || buffer.length,
          uploadedBy,
        };
      } else if (storageChatId) {
        const copied = await bot.api.copyMessage(storageChatId, ctx.chat.id, ctx.message.message_id);
        recordData = {
          id,
          originalName: safeOriginalName,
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
        const ext = path.extname(safeOriginalName) || path.extname(file.file_path) || '';
        const storedName = `${id}${ext}`;
        fs.writeFileSync(path.join(uploadsDir, storedName), buffer);

        recordData = {
          id,
          originalName: safeOriginalName,
          storedName,
          mimeType: mimeType || 'application/octet-stream',
          size: fileSize || buffer.length,
          uploadedBy,
        };
      }

      const record = store.addFile(recordData);
      if (useR2Storage) {
        r2.scheduleR2IndexSync(store.getAllFiles);
        if (storageChatId) {
          try {
            await bot.api.copyMessage(storageChatId, ctx.chat.id, ctx.message.message_id);
          } catch (copyErr) {
            console.warn('[Bot] Guruhga nusxalashda ogohlantirish:', copyErr.message);
          }
        }
      } else if (storageChatId) {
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
      await ctx.reply('❌ Faylni saqlashda xatolik yuz berdi.');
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

    if (useR2Storage || !storageChatId || String(ctx.chat.id) !== String(storageChatId)) return;

    const media =
      post.document ||
      post.video ||
      post.audio ||
      (post.photo ? post.photo[post.photo.length - 1] : null);

    if (!media) return;
    if (post.document?.file_name === 'tg-file-server-index.json') return;
    const existing = store.getAllFiles().some((f) => f.tgMessageId === post.message_id);
    if (existing) return;

    const id = crypto.randomBytes(16).toString('hex');
    const originalName =
      media.file_name ||
      media.title ||
      (post.photo ? `channel_photo_${Date.now()}.jpg` : `channel_file_${id}`);
    const mimeType =
      media.mime_type || (post.photo ? 'image/jpeg' : 'application/octet-stream');

    store.addFile({
      id,
      originalName: path.basename(originalName).slice(0, 255),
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

  const isPublicHttps =
    webAppUrl &&
    webAppUrl.startsWith('https://') &&
    !webAppUrl.includes('localhost') &&
    !webAppUrl.includes('127.0.0.1');

  if (app && isPublicHttps) {
    const baseUrl = webAppUrl.replace(/\/$/, '');
    const webhookPath = '/api/telegram-webhook';
    const secretToken = crypto
      .createHmac('sha256', botToken)
      .update('tg-webhook-secret')
      .digest('hex')
      .slice(0, 32);

    app.post(webhookPath, webhookCallback(bot, 'express', { secretToken }));

    bot.api
      .setWebhook(`${baseUrl}${webhookPath}`, { secret_token: secretToken })
      .then(() => {
        console.log(`[Bot] Telegram webhook ulandi: ${baseUrl}${webhookPath}`);
      })
      .catch((err) => {
        console.error('[Bot] Webhook ulashda xatolik:', err.message);
      });
  } else {
    bot.start().catch((err) => {
      console.error('[Bot] Polling xatoligi:', err.message);
    });
    console.log('[Bot] Telegram bot ishga tushdi (polling).');
  }

  return bot;
}

module.exports = { createBot };
