# Alfredo Gemini Relay روی Cloudflare Workers

این پوشه یک واسط محدود و اختیاری بین Alfredo AI V2 و Google Gemini API دارد. فقط زمانی از آن استفاده کن که درخواست مستقیم Gemini از محیط میزبانی Alfredo با مشکل مسیر شبکه/دسترسی IP روبه‌رو می‌شود و استفاده از این واسط با شرایط سرویس Google و قوانین محل استفاده سازگار است.

## این Worker چه می‌کند؟

- فقط به میزبان ثابت `generativelanguage.googleapis.com` درخواست می‌فرستد.
- فقط دو مسیر را قبول می‌کند:
  - `GET /v1beta/models`
  - `POST /v1beta/models/{model}:generateContent`
- هر درخواست باید هدر `x-relay-token` معتبر داشته باشد.
- کلید Gemini را در هدر `x-goog-api-key` دریافت و به Google منتقل می‌کند.
- اندازه بدنه درخواست Generate را به ۱ MiB محدود می‌کند.
- فقط پارامترهای صفحه‌بندی فهرست مدل را عبور می‌دهد.
- مسیر `GET /health` فقط برای بررسی زنده‌بودن Worker است و نیاز به توکن ندارد.
- در کد Worker، درخواست‌ها و محتوای آن‌ها ذخیره یا log نمی‌شوند.

این Worker پروکسی عمومی، VPN، پراکسی مرورگر، پراکسی Telegram یا واسط OpenRouter/ManageIt نیست. مقصد upstream ثابت است و هیچ URL دلخواهی از کاربر قبول نمی‌کند.

## پیش‌نیازها

- حساب Cloudflare با دسترسی ساخت و Deploy Worker.
- Node.js نسخه 22 یا بالاتر روی کامپیوتر.
- دسترسی به سورس مخزن Alfredo AI V2.
- دسترسی به Altare App Hosting برای ثبت دو متغیر App.

## Deploy خودکار

از ریشه مخزن:

```powershell
cd relay
node --version
node setup.mjs
```

اسکریپت این مراحل را انجام می‌دهد:

1. ورود به حساب Cloudflare از طریق Wrangler.
2. Deploy کردن Worker بر اساس `wrangler.jsonc`.
3. تولید یک Token تصادفی ۳۲ بایتی در اولین اجرا.
4. ذخیره Token در فایل محلی `relay-token.txt`.
5. ثبت همان مقدار در Cloudflare Worker به‌عنوان Secret با نام `RELAY_TOKEN`.

اسکریپت توکن را در ترمینال چاپ نمی‌کند. پس از اتمام، URL واقعی `workers.dev` را از خروجی Deploy بردار و Token را از فایل محلی بخوان.

**امنیت فایل:** `relay-token.txt` در `.gitignore` قرار دارد. آن را Commit نکن، در پیام عمومی نفرست و در Password Manager ذخیره کن. اگر این فایل گم شود، برای استفاده از Token فعلی باید آن را از محل امن بازیابی کنی؛ در غیر این صورت یک Token تازه تولید و روی Worker ثبت کن و مقدار جدید را در Altare جایگزین کن.

## اتصال به Alfredo روی Altare

در همان App مربوط به Alfredo، از مسیر **Deployments → Settings → Variables** دو متغیر Production را به شکل Secret ثبت کن:

| نام | مقدار |
|---|---|
| `GEMINI_RELAY_URL` | ریشه URL واقعی Worker؛ مثل `https://YOUR-WORKER.workers.dev` |
| `GEMINI_RELAY_TOKEN` | مقدار کامل فایل `relay-token.txt` |

هر دو باید با هم تنظیم شوند. پس از ذخیره، App را Redeploy کن. اگر هر دو متغیر خالی باشند، Alfredo به‌صورت مستقیم به Google متصل می‌شود.

`RELAY_TOKEN` فقط در Cloudflare Worker است و با `GEMINI_RELAY_TOKEN` در Altare متفاوت از نظر نام و محل تنظیم است؛ مقدارشان باید یکسان باشد.

## تست

1. در مرورگر `https://YOUR-WORKER.workers.dev/health` را باز کن؛ پاسخ `ok` باید برگردد.
2. در پی‌وی Alfredo دستور `/owner` را اجرا کن.
3. فهرست مدل‌های Gemini را تازه‌سازی و یک مدل را تست کن.
4. در صورت خطا، Runtime Logs در Altare را بررسی کن.

Worker عمداً log درخواست‌ها را فعال نمی‌کند؛ API Key و متن گفتگو از این واسط عبور می‌کنند و نباید در لاگ ذخیره شوند.

## عیب‌یابی

- `RELAY_AUTH_FAILED`: Token بین Cloudflare Secret و Altare App یکی نیست.
- `RELAY_NOT_FOUND`: URL یا مسیر اشتباه است؛ فقط ریشه workers.dev را در Altare ثبت کن.
- `RELAY_UPSTREAM_ERROR`: Worker به upstream گوگل دسترسی نداشته است.
- پاسخ 400/403/429 از Google: مشکل از اعتبار/دسترسی کلید، مدل، سهمیه یا درخواست است؛ Relay آن را حل نمی‌کند.

## برگشت به حالت مستقیم

در Altare هر دو متغیر `GEMINI_RELAY_URL` و `GEMINI_RELAY_TOKEN` را حذف و App را Redeploy کن. کد Alfredo در این حالت مستقیماً از Google Gemini API استفاده می‌کند. نیازی به حذف Worker نیست.

## حریم خصوصی و محدودیت‌ها

- API Key و محتوای درخواست از Cloudflare Worker عبور می‌کنند.
- کد Worker در این مخزن logging و storage برنامه‌ای ندارد؛ این موضوع به معنی تضمین نبود هرگونه پردازش زیرساختی توسط Cloudflare نیست.
- این واسط محدودیت‌های منطقه‌ای Google یا شرایط استفاده آن را دور نمی‌زند. اگر دسترسی به Gemini در منطقه یا برای حساب/کلید موردنظر مجاز نیست، Relay راه‌حل مجاز آن نیست.
- Worker در تنظیم فعلی با placement منطقه `aws:us-east-1` پیکربندی شده است؛ جریان داده و محل پردازش را پیش از استفاده از اطلاعات حساس بررسی کن.
