# راه‌اندازی Alfredo AI V2 روی Altare App Hosting (بدون VPS لینوکسی جدا)

این روش با پلن Always Free سازگارتر از ساخت یک Linux Instance موقت است. Altare خود برنامه Node.js را از GitHub اجرا می‌کند و PostgreSQL مدیریت‌شده را جداگانه به آن متصل می‌کنیم. برای این مسیر از Apps استفاده کن، نه Instances و نه Altare Go.

## قبل از شروع

- سورس Alfredo AI V2 باید در یک مخزن GitHub باشد.
- مخزن می‌تواند Private باشد؛ برای اتصال، Altare باید اجازه دسترسی به همان مخزن را در GitHub App بگیرد.
- توکن Telegram، شناسه عددی مالک، رمزنگاری کلیدها و حداقل یک API Key باید آماده باشند.
- از انتشار `.env` یا هر Secret در GitHub خودداری کن. `.gitignore` پروژه باید `.env` را نادیده بگیرد.

## ۱. ساخت App

1. در کنسول Altare از منوی **Apps** وارد شو.
2. **New app** را انتخاب کن.
3. نوع **GitHub repository** را انتخاب کن.
4. **Connect GitHub** را بزن و فقط به مخزن Alfredo اجازه دسترسی بده.
5. مخزن و شاخه موردنظر را انتخاب کن.
6. در **Root directory** مسیر پوشه برنامه را وارد کن؛ اگر پروژه در ریشه مخزن است این قسمت را خالی بگذار. اگر در پوشه `alfredo-ai-v2` قرار دارد همان را وارد کن.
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
| `DEFAULT_AI_PROVIDER` | `gemini` |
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

## ۸. تفاوت این مسیر با VPS معمولی

در App Hosting لازم نیست Ubuntu، SSH، Docker Compose یا Caddy را مدیریت کنی. Altare برنامه Node.js را دائماً اجرا می‌کند، HTTPS و آدرس عمومی می‌دهد و PostgreSQL مدیریت‌شده را متصل می‌کند. در عوض دسترسی root به یک ماشین لینوکس کامل نداری. اگر بعداً به کنترل کامل OS یا چند سرویس Docker Compose نیاز پیدا کردیم، می‌توانیم مسیر Docker App یا VPS مستقل را بررسی کنیم.
