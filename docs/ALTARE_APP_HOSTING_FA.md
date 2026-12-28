# راه‌اندازی Alfredo AI V2 روی Altare App Hosting (بدون VPS لینوکسی جدا)

این روش با پلن Always Free سازگارتر از ساخت یک Linux Instance موقت است. Altare خود برنامه Node.js را از GitHub اجرا می‌کند و PostgreSQL مدیریت‌شده را جداگانه به آن متصل می‌کنیم. برای این مسیر از Apps استفاده کن، نه Instances و نه Altare Go.

## قبل از شروع

- سورس Alfredo AI V2 باید در یک مخزن GitHub باشد.
- مخزن می‌تواند Private باشد؛ برای اتصال، Altare باید اجازه دسترسی به همان مخزن را در GitHub App بگیرد.
- توکن Telegram، شناسه عددی مالک، رمزنگاری کلیدها و حداقل یک API Key باید آماده باشند.
- از انتشار `.env` یا هر Secret در GitHub خودداری کن. `.gitignore` پروژه باید `.env` را نادیده بگیرد.
- برای نصب و تنظیم Cloudflare Relay (اختیاری)، به یک حساب Cloudflare و Node.js 22 یا بالاتر روی کامپیوتر خودت نیاز داری.

## ۱. ساخت App

1. در کنسول Altare از منوی **Apps** وارد شو.
2. **New app** را انتخاب کن.
3. نوع **GitHub repository** را انتخاب کن.
4. **Connect GitHub** را بزن و فقط به مخزن Alfredo اجازه دسترسی بده.
5. مخزن و شاخه موردنظر را انتخاب کن.
6. در **Root directory** مسیر پوشه برنامه را وارد کن؛ اگر پروژه در ریشه مخزن است این قسمت را خالی بگذار. اگر پروژه در پوشه `alfredo-ai-v2` قرار دارد همان را وارد کن.
7. Runtime را **Node.js 24** انتخاب کن.
8. Install command: `npm install`
9. Build command: `npm run check`
10. Start command: `npm start`
11. Region: Europe را انتخاب کن و کوچک‌ترین اندازه‌ای را انتخاب کن که کنسول برای Always Free مجاز می‌داند. از یک App slot بیشتر استفاده نکن.
12. App را بساز و منتظر نتیجه Deploy بمان.

این پروژه برای App Hosting اجرا می‌شود؛ `docker-compose.yml` و سرویس Caddy مخصوص روش VPS با Docker هستند و در این روش استفاده نمی‌شوند. Altare برای App آدرس HTTPS خودش را فراهم می‌کند.

## ۲. ساخت PostgreSQL

1. از منوی **Storage → Postgres** وارد شو.
2. **Create database** را بزن.
3. نام پیشنهادی: `alfredo-v2`.
4. Region را **Europe** انتخاب کن.
5. کوچک‌ترین اندازه رایگان را انتخاب کن: 256 MB RAM و 1 GB disk.
6. دیتابیس را بساز.
7. پس از آماده‌شدن، در Overview بخش **Connect to an app** را پیدا کن.
8. App مربوط به Alfredo را انتخاب کن و **Connect** را بزن.

Altare متغیرهای `DATABASE_URL` و `PGSSLMODE=require` را به App متصل می‌کند. کد Alfredo برای تشخیص SSL روی `PGSSLMODE=require` به‌روزرسانی شده و Pool پیش‌فرض را روی ۸ اتصال محدود می‌کند تا سقف ۲۵ اتصال پلن رایگان بی‌جهت مصرف نشود.

## ۳. تنظیم متغیرهای محرمانه App

در App وارد **Deployments → Settings → Variables** شو و این مقادیر را برای Production اضافه کن:

| Variable | مقدار |
|---|---|
| `NODE_ENV` | `production` |
| `BOT_MODE` | `webhook` |
| `BOT_TOKEN` | توکن بات جدید Alfredo از BotFather |
| `BOT_OWNER_ID` | شناسه عددی تلگرام مالک اصلی |
| `TELEGRAM_WEBHOOK_SECRET` | رشته تصادفی حداقل ۳۲ کاراکتری، فقط حروف انگلیسی/عدد/`_`/`-` |
| `CREDENTIALS_ENCRYPTION_KEY` | کلید تصادفی ۳۲ بایتی، Base64 یا ۶۴ کاراکتر Hex |
| `DATABASE_SSL` | `true` |
| `DB_POOL_MAX` | `8` |
| `DEFAULT_GEMINI_MODEL` | مدل معتبر و در دسترس پروژه Gemini |
| `OPENROUTER_API_KEY` | Secret اختیاری؛ برای اجرای مدل‌های OpenRouter |
| `MANAGEIT_API_KEY` | Secret اختیاری؛ برای اجرای مدل‌های ManageIt |

مقادیر زیر را **دستی تعریف نکن** مگر اینکه دلیل مشخصی داشته باشی:

- `DATABASE_URL` و متغیرهای `PG*`: از طریق Connect to an app توسط Altare تزریق می‌شوند.
- `ALTARE_URL`: Altare به‌صورت خودکار تنظیم می‌کند و کد Alfredo از آن به‌عنوان `PUBLIC_BASE_URL` استفاده می‌کند.
- `PORT`: Altare به‌صورت خودکار تنظیم می‌کند.

برای ساخت رمزهای تصادفی در Windows PowerShell 5.1:

```powershell
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
[Convert]::ToBase64String($bytes)
```

برای `TELEGRAM_WEBHOOK_SECRET` از خروجی Hex امن استفاده کن:

```powershell
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
-join ($bytes | ForEach-Object { $_.ToString('x2') })
```

برای دو مقدار، دو بار دستور را جداگانه اجرا کن. مقدار دوم را برای `TELEGRAM_WEBHOOK_SECRET` و اولی را برای `CREDENTIALS_ENCRYPTION_KEY` استفاده کن. هر دو را در Password Manager ذخیره کن؛ کلید رمزنگاری را جدا از دیتابیس و خارج از سرور Backup کن. گم‌شدن آن باعث می‌شود API Keyهای رمزنگاری‌شده کاربران قابل بازیابی نباشند.

`DATABASE_URL` را در GitHub، تلگرام یا پیام عمومی قرار نده. اگر Altare آن را به عنوان variable خودکار اضافه کرده، دوباره یک مقدار دستی با همان نام نساز.

در پنل مالک، انتخاب مدل به شکل «انتخاب سرویس → فهرست مدل‌ها» است. OpenRouter فهرست مدل‌های رایگان متنی را از API عمومی می‌خواند و برای نمایش فهرست به کلید نیاز ندارد؛ اما برای تست و اجرای مدل باید `OPENROUTER_API_KEY` را در Altare به‌عنوان Secret ثبت کنی. ManageIt فهرست مدل‌های شناخته‌شده خود را نشان می‌دهد و برای اجرا به `MANAGEIT_API_KEY` نیاز دارد. Gemini همچنان از کلیدهای سیستمی ثبت‌شده در `/owner` استفاده می‌کند. مدل فقط پس از موفقیت تست کوتاه ذخیره می‌شود.

## ۴. Deploy و تست

1. بعد از افزودن متغیرها، Altare یک Deploy جدید اجرا می‌کند.
2. در **Deployments → Settings → Health and caching** مسیر Health check را `/health` بگذار.
3. در تب Deployments، Build log و Runtime log را بررسی کن.
4. آدرس HTTPS برنامه را از Overview کپی کن و در مرورگر باز کن؛ مسیر `/health` باید JSON با `status: ok` و `database: connected` نشان دهد.
5. چون `ALTARE_URL` خودکار به عنوان Public Base URL خوانده می‌شود، پس از شروع برنامه Telegram webhook روی `/telegram` ثبت خواهد شد.

اگر Health check خطای دیتابیس داد، قبل از تغییرات دیگر بررسی کن که Postgres ساخته شده و از Overview به App متصل شده باشد. اگر خطای webhook یا URL دیدی، وجود HTTPS در `ALTARE_URL` را در runtime logs بررسی کن.

## ۵. اتصال تلگرام

1. با BotFather یک بات جدید برای Alfredo V2 بساز. از Token بی‌معرفتی یا بات قبلی استفاده نکن.
2. `BOT_TOKEN` را در Altare App Variables بگذار.
3. `BOT_OWNER_ID` را با شناسه عددی مالک تنظیم کن.
4. برنامه را Redeploy کن.
5. در تلگرام با بات جدید `/start` را اجرا کن.
6. برای گروه، بات را اضافه کن و یک ادمین گروه `/bind` را اجرا کند.
7. تا پیش از تست کامل، بات را در گروه آزمایشی نگه دار و قابلیت مشارکت خودجوش را برای گروه عمومی روشن نکن.

## ۶. اضافه‌کردن APIها

پس از بالا آمدن بات، در پی‌وی خودت `/owner` را اجرا کن و کلیدهای پلتفرم را از طریق فرمان `/geminikey` اضافه کن. برای هر کلید Gemini، Project ID مستقل لازم است. کلیدهای یک Project سهمیه مشترک دارند. کلیدها را در GitHub یا متغیرهای عمومی قرار نده.

## ۷. Backup

- Altare Free از دیتابیس هر شب Backup می‌گیرد و در پلن رایگان سه روز آن را نگه می‌دارد.
- از تب **Backups** حداقل یک بار **Back up now** را اجرا کن.
- برای سرویس عمومی، یک Backup رمزنگاری‌شده جداگانه در U3 یا فضای مستقل نگهداری کن.
- کلید `CREDENTIALS_ENCRYPTION_KEY` باید خارج از دیتابیس و جدا از Backupها نگهداری شود.

## ۸. راه‌اندازی Cloudflare Gemini Relay (اختیاری)

این مرحله فقط وقتی لازم است که درخواست مستقیم Gemini از هاست Altare با خطای شبکه/دسترسی IP مواجه می‌شود و می‌خواهی مسیر ارتباطی را از یک Cloudflare Worker عبور بدهی. اگر Gemini مستقیم کار می‌کند، این مرحله را رد کن.

**این Relay VPN یا Proxy عمومی نیست.** فقط دو مسیر مشخص Gemini را به مقصد ثابت Google می‌فرستد؛ برای Telegram، OpenRouter، ManageIt، دیتابیس یا مرورگر کاربردی ندارد. Relay محدودیت منطقه‌ای یا شرایط استفاده Google را دور نمی‌زند. در صورت منع دسترسی از منطقه یا حساب، استفاده از آن راه‌حل نیست.

### ۸.۱. ساخت Worker از سورس پروژه

روی کامپیوتر خودت (نه داخل Altare):

1. Node.js نسخه 22 یا بالاتر را نصب کن.
2. مطمئن شو حساب Cloudflare داری و می‌توانی وارد داشبورد آن شوی.
3. مخزن پروژه را دریافت کن یا آخرین نسخه آن را Pull کن.
4. در PowerShell یا Terminal وارد پوشه `relay` شو:

```powershell
cd alfredo-ai-v2
cd relay
node --version
node setup.mjs
```

اسکریپت، Wrangler را با npx اجرا می‌کند، صفحه ورود Cloudflare را باز می‌کند، Worker با نام `alfredo-gemini-relay` را Deploy می‌کند، یک توکن تصادفی ۳۲ بایتی می‌سازد و آن را به‌عنوان Secret با نام `RELAY_TOKEN` روی Worker ثبت می‌کند. توکن را در خروجی ترمینال چاپ نمی‌کند.

اگر مرورگر باز نشد، لینک/کد ورود Wrangler را در همان ترمینال دنبال کن. بعد از احراز هویت، اجازه Deploy به حساب Cloudflare را تأیید کن. اگر اسکریپت به‌خاطر خطای Wrangler متوقف شد، از همان مرحله‌ای که پیام خطا نشان می‌دهد مشکل را رفع کن و دوباره اجرا کن.

پس از پایان:
- URL Worker را از خروجی Deploy کپی کن؛ شبیه `https://alfredo-gemini-relay.<your-subdomain>.workers.dev` است. این فقط نمونه قالب است؛ آدرس واقعی را از خروجی خودت بردار.
- فایل `relay-token.txt` داخل پوشه `relay` را با Notepad باز کن و مقدار آن را کپی کن.
- فایل `relay-token.txt` در Git نادیده گرفته می‌شود؛ آن را Commit یا برای کسی ارسال نکن. در Password Manager ذخیره‌اش کن.

### ۸.۲. بررسی Worker

آدرس Worker را با مسیر `/health` در مرورگر باز کن:

```text
https://YOUR-WORKER.workers.dev/health
```

پاسخ باید `ok` باشد. این endpoint فقط سلامت Worker را نشان می‌دهد و نیاز به توکن ندارد. مسیرهای Gemini بدون توکن معتبر قابل استفاده نیستند.

در Cloudflare Dashboard → **Workers & Pages** → `alfredo-gemini-relay` بررسی کن Worker فعال باشد. در این Worker، observability خاموش است؛ لاگ درخواست‌ها را فعال نکن، چون درخواست‌ها حاوی متن گفتگو و API Key Gemini هستند.

### ۸.۳. اتصال Relay به App در Altare

به Altare برگرد و در همان Alfredo App وارد **Deployments → Settings → Variables** شو. دو متغیر زیر را به‌صورت Production Secret اضافه کن:

| Variable | مقدار |
|---|---|
| `GEMINI_RELAY_URL` | URL واقعی Worker که در مرحله Deploy گرفتی؛ بدون مسیر اضافی |
| `GEMINI_RELAY_TOKEN` | محتوای کامل فایل محلی `relay-token.txt` |

نکته‌ها:
- هر دو متغیر باید با هم تنظیم شوند؛ یکی به‌تنهایی کافی نیست.
- `RELAY_TOKEN` فقط Secret داخل Cloudflare Worker است؛ آن را در Altare با همین نام نساز.
- در Altare نام‌ها دقیقاً `GEMINI_RELAY_URL` و `GEMINI_RELAY_TOKEN` هستند.
- این متغیرها متعلق به همین App و محیط Deploy آن هستند؛ در تنظیمات Worker یا پروژه GitHub قرار نمی‌گیرند.
- مقدار Token را در GitHub، Issue، چت گروهی یا اسکرین‌شات عمومی قرار نده.

پس از ذخیره متغیرها، Redeploy انجام بده تا نسخه جدید برنامه با Relay بالا بیاید. در کد، وجود هر دو مقدار باعث استفاده از Relay می‌شود؛ وقتی هر دو خالی باشند، درخواست‌ها مستقیم به Google می‌روند.

### ۸.۴. تست از داخل Alfredo

1. در پی‌وی Alfredo دستور `/owner` را اجرا کن.
2. بخش کلیدهای Gemini را باز کن و یک کلید معتبر را انتخاب/بررسی کن.
3. فهرست مدل‌ها را Refresh کن و یک مدل متنی مجاز را تست کن.
4. یک پیام کوتاه معمولی برای بات بفرست و پاسخ را بررسی کن.
5. اگر همچنان خطا وجود دارد، Altare Runtime Logs را بررسی کن؛ خود Worker عمداً لاگ محتوای درخواست ندارد.

خطاهای رایج:
- `RELAY_AUTH_FAILED`: مقدار `GEMINI_RELAY_TOKEN` با Secret به نام `RELAY_TOKEN` در Cloudflare یکی نیست. Token را از فایل محلی دوباره کپی و App را Redeploy کن.
- `RELAY_NOT_FOUND`: URL اشتباه است یا مسیر اضافه‌ای بعد از دامنه گذاشته‌ای. فقط ریشه URL Worker را ثبت کن.
- `RELAY_UPSTREAM_ERROR`: Worker نتوانسته به Google وصل شود؛ بعداً دوباره تست کن و وضعیت Cloudflare/Google را بررسی کن.
- خطای Google مثل 400، 403 یا 429: درخواست به Google رسیده اما خود Google آن را رد کرده؛ کلید، دسترسی API، مدل، سهمیه و پیام خطا را بررسی کن. Relay این خطاها را برطرف نمی‌کند.
- خطای timeout یا network در Altare: URL، Deploy و دسترسی خروجی App را بررسی کن.

### ۸.۵. بازگشت به اتصال مستقیم

برای خاموش‌کردن Relay:
1. در Altare، هر دو متغیر `GEMINI_RELAY_URL` و `GEMINI_RELAY_TOKEN` را حذف کن.
2. App را Redeploy کن.
3. دوباره یک تست Gemini انجام بده.

با حذف این دو متغیر، کد به‌طور خودکار به آدرس مستقیم Google برمی‌گردد. Worker را می‌توانی بعداً از Cloudflare حذف کنی؛ حذف Worker برای برگشت به حالت مستقیم لازم نیست.

### ۸.۶. نکته حریم خصوصی و امنیت

در حالت Relay، API Key Gemini و متن/تصویر درخواست ارسالی از Cloudflare Worker عبور می‌کند و سپس به Google فرستاده می‌شود. Worker در کد فعلی چیزی را در دیتابیس یا KV ذخیره نمی‌کند و logging برنامه‌ای ندارد؛ با این حال Cloudflare زیرساخت واسط است و باید سیاست‌ها و شرایط پردازش داده آن را بررسی کنی. این مسیر را فقط در صورتی فعال کن که با این جریان داده موافقی. اگر Private Mode یا داده حساس استفاده می‌کنی، قبل از فعال‌سازی مسیر عبور داده را در نظر بگیر.

## ۹. تفاوت این مسیر با VPS معمولی

در App Hosting لازم نیست Ubuntu، SSH، Docker Compose یا Caddy را مدیریت کنی. Altare برنامه Node.js را دائماً اجرا می‌کند، HTTPS و آدرس عمومی می‌دهد و PostgreSQL مدیریت‌شده را متصل می‌کند. در عوض دسترسی root به یک ماشین لینوکس کامل نداری. اگر بعداً به کنترل کامل OS یا چند سرویس Docker Compose نیاز پیدا کردیم، می‌توانیم مسیر Docker App یا VPS مستقل را بررسی کنیم.
