const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  PutBucketCorsCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID?.trim() || '';
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID?.trim() || '';
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME?.trim() || '';

const INDEX_KEY = '_system/tg-file-server-index.json';

function isR2Configured() {
  return Boolean(R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME);
}

let s3Client = null;
function getClient() {
  if (!isR2Configured()) return null;
  if (!s3Client) {
    s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

async function ensureR2Cors(webAppUrl) {
  const client = getClient();
  if (!client) return;

  let allowedOrigins = ['*'];
  if (webAppUrl && webAppUrl.startsWith('https://')) {
    try {
      allowedOrigins = [new URL(webAppUrl).origin];
    } catch {
      allowedOrigins = ['*'];
    }
  }

  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: R2_BUCKET_NAME,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedHeaders: ['Content-Type'],
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedOrigins: allowedOrigins,
              ExposeHeaders: ['ETag'],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      })
    );
    console.log(`[R2] Bucket CORS sozlandi (${allowedOrigins.join(', ')}).`);
  } catch (err) {
    console.warn('[R2] CORS sozlashda ogohlantirish:', err.message);
  }
}

async function getPresignedUploadUrl({ key, mimeType }) {
  const client = getClient();
  if (!client) throw new Error('R2 sozlanmagan');
  if (!key.startsWith('files/')) throw new Error('Noto‘g‘ri R2 kaliti');

  const command = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
    ContentType: mimeType || 'application/octet-stream',
  });
  return getSignedUrl(client, command, { expiresIn: 900 });
}

async function getPresignedDownloadUrl({ key, filename, mimeType, inline = false }) {
  const client = getClient();
  if (!client) throw new Error('R2 sozlanmagan');
  if (!key.startsWith('files/')) throw new Error('Noto‘g‘ri R2 kaliti');

  const encodedName = encodeURIComponent(filename || 'file');
  const disposition = inline
    ? `inline; filename*=UTF-8''${encodedName}`
    : `attachment; filename*=UTF-8''${encodedName}`;

  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
    ResponseContentDisposition: disposition,
    ResponseContentType: mimeType || 'application/octet-stream',
  });
  return getSignedUrl(client, command, { expiresIn: 900 });
}

async function uploadBufferToR2({ key, buffer, mimeType }) {
  const client = getClient();
  if (!client) throw new Error('R2 sozlanmagan');
  if (!key.startsWith('files/')) throw new Error('Noto‘g‘ri R2 kaliti');

  await client.send(
    new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
      Body: buffer,
      ContentType: mimeType || 'application/octet-stream',
    })
  );
}

async function deleteFromR2(key) {
  const client = getClient();
  if (!client || !key || !key.startsWith('files/')) return;
  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: key,
      })
    );
  } catch (err) {
    console.warn('[R2] Faylni o‘chirishda ogohlantirish:', err.message);
  }
}

async function loadIndexFromR2() {
  const client = getClient();
  if (!client) return null;
  try {
    const res = await client.send(
      new GetObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: INDEX_KEY,
      })
    );
    const text = await res.Body.transformToString('utf-8');
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed.files)) {
      console.log(`[R2] Indeks yuklandi: ${parsed.files.length} ta fayl`);
      return parsed.files;
    }
  } catch (err) {
    if (err.name !== 'NoSuchKey' && err.$metadata?.httpStatusCode !== 404) {
      console.warn('[R2] Indeksni yuklashda xatolik:', err.message);
    }
  }
  return null;
}

let r2SyncTimer = null;
function scheduleR2IndexSync(getFilesFn) {
  const client = getClient();
  if (!client) return;
  clearTimeout(r2SyncTimer);
  r2SyncTimer = setTimeout(async () => {
    try {
      const files = getFilesFn();
      await client.send(
        new PutObjectCommand({
          Bucket: R2_BUCKET_NAME,
          Key: INDEX_KEY,
          Body: JSON.stringify({ files }, null, 2),
          ContentType: 'application/json',
        })
      );
    } catch (err) {
      console.warn('[R2] Indeksni sinxronlashda xatolik:', err.message);
    }
  }, 1000);
}

module.exports = {
  isR2Configured,
  ensureR2Cors,
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  uploadBufferToR2,
  deleteFromR2,
  loadIndexFromR2,
  scheduleR2IndexSync,
};
