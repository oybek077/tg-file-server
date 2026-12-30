const { InputFile } = require('grammy');
const { Readable } = require('stream');

const INDEX_FILENAME = 'tg-file-server-index.json';
let indexMessageId = null;

async function uploadToTelegram(bot, chatId, buffer, originalName, uploadedBy) {
  const caption = `📁 ${originalName}\n👤 ${uploadedBy}`;
  const msg = await bot.api.sendDocument(chatId, new InputFile(buffer, originalName), {
    caption,
  });

  const doc = msg.document;
  if (!doc) {
    throw new Error('Telegram hujjat qaytarib bermadi');
  }

  return {
    tgFileId: doc.file_id,
    tgMessageId: msg.message_id,
    tgChatId: String(chatId),
  };
}

async function streamFromTelegram(bot, botToken, fileId, res, { inline = false, filename, mimeType }) {
  const tgFile = await bot.api.getFile(fileId);
  const fileUrl = `https://api.telegram.org/file/bot${botToken}/${tgFile.file_path}`;
  const response = await fetch(fileUrl);

  if (!response.ok || !response.body) {
    throw new Error(`Telegramdan yuklab bo'lmadi (${response.status})`);
  }

  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  const encodedName = encodeURIComponent(filename || 'file');
  const dispositionType = inline ? 'inline' : 'attachment';
  res.setHeader('Content-Disposition', `${dispositionType}; filename*=UTF-8''${encodedName}`);

  const contentLength = response.headers.get('content-length');
  if (contentLength) {
    res.setHeader('Content-Length', contentLength);
  }

  Readable.fromWeb(response.body).pipe(res);
}

async function deleteFromTelegram(bot, chatId, messageId) {
  if (!bot || !chatId || !messageId) return;
  try {
    await bot.api.deleteMessage(chatId, messageId);
  } catch (err) {
    console.warn('[TelegramStorage] Xabarni o‘chirishda ogohlantirish:', err.message);
  }
}

async function loadIndexFromTelegram(bot, botToken, chatId) {
  if (!bot || !chatId) return null;
  try {
    const chat = await bot.api.getChat(chatId);
    const pinned = chat.pinned_message;
    if (pinned?.document?.file_name === INDEX_FILENAME) {
      indexMessageId = pinned.message_id;
      const tgFile = await bot.api.getFile(pinned.document.file_id);
      const url = `https://api.telegram.org/file/bot${botToken}/${tgFile.file_path}`;
      const res = await fetch(url);
      if (res.ok) {
        const parsed = await res.json();
        if (Array.isArray(parsed.files)) {
          console.log(`[TelegramStorage] Indeks yuklandi: ${parsed.files.length} ta fayl`);
          return parsed.files;
        }
      }
    }
  } catch (err) {
    console.warn('[TelegramStorage] Indeksni yuklashda xatolik:', err.message);
  }
  return null;
}

let syncTimer = null;
function scheduleIndexSync(bot, chatId, getFilesFn) {
  if (!bot || !chatId) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try {
      const files = getFilesFn();
      const jsonBuffer = Buffer.from(JSON.stringify({ files }, null, 2), 'utf8');
      const prevMsgId = indexMessageId;

      const msg = await bot.api.sendDocument(
        chatId,
        new InputFile(jsonBuffer, INDEX_FILENAME),
        {
          caption: `🗂 Fayl server indeksi (${files.length} ta fayl). O‘chirmang.`,
          disable_notification: true,
        }
      );

      indexMessageId = msg.message_id;
      try {
        await bot.api.pinChatMessage(chatId, msg.message_id, { disable_notification: true });
      } catch {
        // Botda pin huquqi bo'lmasa ham ishlayveradi
      }

      if (prevMsgId && prevMsgId !== msg.message_id) {
        await deleteFromTelegram(bot, chatId, prevMsgId);
      }
    } catch (err) {
      console.warn('[TelegramStorage] Indeksni sinxronlashda xatolik:', err.message);
    }
  }, 1500);
}

function formatBytes(bytes = 0) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

async function notifyStorageChat({ bot, storageChatId, webAppUrl, record, presignedUrl }) {
  if (!bot || !storageChatId || !record) return;
  const baseUrl = (webAppUrl || '').replace(/\/$/, '');
  const shareUrl = baseUrl ? `${baseUrl}/s/${record.id}` : `/s/${record.id}`;
  const text =
    `📁 *Yangi fayl yuklandi (Cloudflare R2)*\n` +
    `📄 Nomi: \`${record.originalName}\`\n` +
    `📦 Hajmi: ${formatBytes(record.size)}\n` +
    `👤 Yuklovchi: ${record.uploadedBy || 'Foydalanuvchi'}\n` +
    `🔗 Havola: ${shareUrl}`;

  try {
    // 20 MB gacha bo'lgan fayllarni R2 havolasi orqali guruh/kanalga ham nusxalab qo'yamiz
    if (presignedUrl && record.size > 0 && record.size <= 20 * 1024 * 1024) {
      await bot.api.sendDocument(
        storageChatId,
        new InputFile(new URL(presignedUrl), record.originalName),
        { caption: text, parse_mode: 'Markdown' }
      );
      return;
    }
  } catch (err) {
    console.warn('[TelegramNotify] Faylni ilova qilishda ogohlantirish:', err.message);
  }

  try {
    await bot.api.sendMessage(storageChatId, text, { parse_mode: 'Markdown' });
  } catch (err) {
    console.warn('[TelegramNotify] Xabar yuborishda ogohlantirish:', err.message);
  }
}

module.exports = {
  uploadToTelegram,
  streamFromTelegram,
  deleteFromTelegram,
  loadIndexFromTelegram,
  scheduleIndexSync,
  notifyStorageChat,
};
