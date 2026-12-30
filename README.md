# Telegram Mini App Fayl Serveri

Node.js (Express) va Telegram Bot (`grammy`) asosida qurilgan shaxsiy fayl serveri va Telegram Mini App.

## Imkoniyatlar
- **Fayl yuklash:** Drag & Drop yoki fayl tanlash orqali bir nechta faylni bir vaqtda yuklash (progress-bar bilan).
- **Saqlash va boshqarish:** Fayllar `uploads/` papkasida, ma'lumotlari esa `data/files.json` da saqlanadi.
- **Qidirish va filtrlash:** Fayl nomi bo'yicha qidirish va kategoriyalar (`Rasmlar`, `Hujjatlar`, `Media`, `Arxiv`) bo'yicha saralash.
- **Ulashish havolasi:** Har bir fayl uchun qisqa `/s/<id>` yuklab olish havolasi.
- **Telegram Bot integratsiyasi:** Botga to'g'ridan-to'g'ri fayl, rasm, video yoki audio yuborsangiz, u avtomatik ravishda serverga saqlanadi va havola qaytariladi.
- **Telegram WebApp moslashuvi:** Telegram mavzusi (yorug'/qorong'i) va `initData` HMAC-SHA256 tekshiruvi qo'llab-quvvatlanadi.

## Ishga tushirish

1. Kutubxonalarni o'rnating:
   ```bash
   npm install
   ```

2. `.env` faylini yarating:
   ```bash
   cp .env.example .env
   ```
   `.env` ichiga `@BotFather` dan olingan `BOT_TOKEN` va HTTPS `WEBAPP_URL` manzilingizni kiriting.

3. Serverni ishga tushiring:
   ```bash
   npm start
   ```

## Telegram Mini App sifatida ulash
1. Telegramda `@BotFather` ga kiring va `/newbot` orqali bot yarating.
2. Olingan tokenni `.env` faylidagi `BOT_TOKEN` ga yozing.
3. Serveringizni HTTPS manzilga chiqaring (masalan, domen + Nginx/Caddy yoki test uchun `ngrok http 3000`) va o'sha manzilni `WEBAPP_URL` ga yozing.
4. Botga `/start` yuboring — **"Fayl Serverni Ochish"** tugmasi chiqadi.
