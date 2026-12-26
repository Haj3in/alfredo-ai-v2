# راه‌اندازی Alfredo AI V2 روی VPS

این نسخه برای VPS و Docker Compose طراحی شده است. نسخه Stage 35 بی‌معرفتی و Worker قبلی تغییر نمی‌کنند.

## ۱. چیزهایی که لازم داری

- VPS لینوکسی با Ubuntu 22.04 یا 24.04، حداقل پیشنهادی ۲ هسته CPU و ۲ تا ۴ گیگابایت RAM
- یک دامنه که رکورد DNS آن به IP سرور اشاره کند
- توکن ربات تلگرام از BotFather
- شناسه عددی تلگرام مالک اصلی پلتفرم
- حداقل یک کلید Gemini در یک Google AI Studio Project مستقل؛ OpenRouter اختیاری است

این اعداد منابع پیشنهادی شروع‌اند، نه تضمین ظرفیت برای تعداد مشخصی کاربر.

## ۲. کپی پروژه روی سرور

پوشه `alfredo-ai-v2` را از آرشیو دریافت و روی VPS قرار بده. سپس در همان پوشه:

```bash
cp .env.example .env
nano .env
```

## ۳. تنظیم متغیرهای محرمانه

این موارد را در `.env` تغییر بده:

```dotenv
PUBLIC_DOMAIN=bot.example.com
PUBLIC_BASE_URL=https://bot.example.com
POSTGRES_PASSWORD=خروجی-openssl-rand-hex-24
DATABASE_URL=postgres://alfredo:رمز-درصدگذاری-شده@postgres:5432/alfredo
BOT_TOKEN=توکن-واقعی-ربات
BOT_OWNER_ID=شناسه-عددی-تلگرام-مالک
TELEGRAM_WEBHOOK_SECRET=خروجی-یک-رشته-تصادفی-حداقل-۳۲-کاراکتری
CREDENTIALS_ENCRYPTION_KEY=خروجی-openssl-rand-base64-32
```

برای ساخت رمز دیتابیس و دو مقدار امنیتی روی VPS:

```bash
openssl rand -hex 24
openssl rand -hex 32
openssl rand -base64 32
```

خروجی دستور اول را برای `POSTGRES_PASSWORD` استفاده کن. چون رمز به شکل hex است، می‌توانی همان را در `DATABASE_URL` هم بدون مشکل کاراکترهای URL قرار بدهی. خروجی دستور دوم را برای `TELEGRAM_WEBHOOK_SECRET` و خروجی دستور سوم را برای `CREDENTIALS_ENCRYPTION_KEY` بگذار.

**مهم:** رمز `POSTGRES_PASSWORD` باید دقیقاً با رمز داخل `DATABASE_URL` یکسان باشد. مقدار `BOT_OWNER_ID` باید شناسه عددی حساب خودت باشد؛ مقدار نمونه در `.env.example` را حتماً عوض کن. شناسه مالک در کد یا GitHub قرار نگرفته و فقط از محیط سرور خوانده می‌شود.

برای شروع، قفل کانال را می‌توانی خاموش بگذاری:

```dotenv
REQUIRED_CHANNEL_ID=
REQUIRED_CHANNEL_URL=
```

برای فعال‌کردن OpenRouter به‌عنوان مسیر جایگزین، `OPENROUTER_API_KEY` را نیز تنظیم کن. کلیدهای Gemini را ترجیحاً بعد از بالا آمدن بات از پنل مالک اضافه کن تا هر کلید با شناسه پروژه مستقل خودش ثبت شود.

## ۴. DNS و اجرای سرویس

در پنل دامنه یک رکورد `A` برای `bot.example.com` به IP سرور اضافه کن. سپس:

```bash
docker compose up -d --build
docker compose ps
docker compose logs -f bot
```

Caddy گواهی HTTPS را به‌صورت خودکار دریافت می‌کند. پس از بالا آمدن سرویس:

```bash
curl https://bot.example.com/health
```

پاسخ سالم باید `status: ok` و `database: connected` داشته باشد.

## ۵. تنظیم تلگرام

1. در BotFather یک ربات مستقل برای Alfredo V2 بساز و توکنش را در `.env` قرار بده.
2. اگر می‌خواهی مشارکت خودجوش گروه کار کند، در BotFather دستور `/setprivacy` را اجرا کن و Privacy Mode را برای این بات روی Disable بگذار. بدون این تنظیم، تلگرام ممکن است پیام‌های عادی گروه را به بات تحویل ندهد.
3. ربات را به گروه اضافه کن و برای خواندن پیام‌ها و پاسخ‌دادن، دسترسی‌های لازم را بده.
4. در گفت‌وگوی خصوصی با بات `/start` را اجرا کن.
5. در گروه دستور `/bind` را یک ادمین تلگرام اجرا کند. همان شخص به‌عنوان Group Owner ثبت می‌شود.

## ۶. راه‌اندازی APIها

### کلیدهای مشترک پلتفرم

فقط مالک اصلی در گفت‌وگوی خصوصی:

```text
/geminikey add GOOGLE_PROJECT_ID GEMINI_API_KEY gemini-3.5-flash-lite
/geminikey list
/geminikey remove KEY_ID
```

هر Project ID باید متعلق به یک پروژه مستقل باشد. چند API Key از یک پروژه ظرفیت سهمیه مستقل ایجاد نمی‌کند؛ همه آن‌ها سهمیه پروژه مشترک دارند.

### کلید شخصی کاربر

کاربر در پی‌وی Alfredo:

```text
/setapikey GEMINI_API_KEY GOOGLE_PROJECT_ID
/setopenrouter OPENROUTER_API_KEY
/mykeys
/delapikey KEY_ID
```

کلید شخصی در درخواست خصوصی همان کاربر استفاده می‌شود و در گروه خرج دیگر اعضا نمی‌شود.

### کلید اختصاصی گروه

ادمین گروه در پی‌وی Alfredo:

```text
/setgroupapikey CHAT_ID GEMINI_API_KEY GOOGLE_PROJECT_ID
/groupkeys CHAT_ID
/delgroupkey CHAT_ID KEY_ID
```

کلید اختصاصی گروه فقط برای درخواست‌های همان گروه استفاده می‌شود. کلید را داخل گروه نفرست.

## ۷. قفل کانال اجباری

ابتدا Alfredo را در کانال موردنظر ادمین کن. سپس مالک اصلی در پی‌وی:

```text
/setchannel @channel https://t.me/channel on
```

برای خاموش‌کردن:

```text
/setchannel @channel https://t.me/channel off
```

این قفل برای استفاده شخصی در پی‌وی اعمال می‌شود؛ دسترسی گروهی از طریق اتصال گروه و تنظیمات همان گروه مدیریت می‌شود. هنگام روشن‌کردن، بات ادمین‌بودن خودش را بررسی می‌کند.

## ۸. سهمیه‌ها و پنل مالک

مالک اصلی:

```text
/owner
```

نمونه تنظیم سهمیه کامل شامل تعداد درخواست روزانه، توکن روزانه و درخواست در دقیقه:

```text
/quota global platform 10000 2000000 120
/quota user 123456789 50 50000 8
/quota group -1001234567890 500 250000 24
/quota member_group -1001234567890:123456789 40 40000 5
```

عدد صفر برای همان بُعد به معنی نامحدود است؛ محدودیت سایر Scopeها همچنان برقرار می‌ماند. `member_group` سقف یک عضو را در یک گروه مشخص می‌کند.

## ۹. پیام همگانی و تبلیغات

فقط مالک اصلی:

```text
/broadcast متن پیام
/broadcastgroups متن پیام
/broadcastcancel BROADCAST_ID
```

تبلیغ:

```text
/ad set متن تبلیغ | https://example.com | 10
/ad stats
/ad off
/ad on
```

تبلیغات با برچسب مشخص `📢 تبلیغ` فرستاده می‌شوند. کاربران می‌توانند با `/ads off` تبلیغات خصوصی را غیرفعال کنند و مدیران گروه نیز از تنظیمات گروه آن را خاموش می‌کنند. شمارنده نمایش پس از ارسال موفق و شمارنده کلیک هنگام عبور از لینک رهگیری ثبت می‌شود.

## ۱۰. دستورهای روزمره کاربر

```text
/start
/settings
/usage
/memory
/remember متن
/forget
/clearhistory
/privacy
/deleteaccount
```

برای اتصال به گروه، دکمه «افزودن Alfredo به گروه» در منوی `/start` قرار دارد.

## ۱۱. بکاپ و نگهداری

- از PostgreSQL به‌صورت منظم بکاپ بگیر.
- `CREDENTIALS_ENCRYPTION_KEY` را جدا از VPS و دیتابیس در جای امن نگه دار؛ بدون آن API Keyهای رمزنگاری‌شده قابل بازیابی نیستند.
- فایل `.env` را در GitHub یا گروه تلگرام قرار نده.
- برای مشاهده خطاها: `docker compose logs -f bot`.
- برای بروزرسانی کد: نسخه جدید را در پوشه پروژه قرار بده و `docker compose up -d --build` اجرا کن.

## وضعیت این نسخه

این بسته یک Alpha قابل اجرا از نظر ساختار برنامه و تست‌های واحد است. پیش از استفاده عمومی باید روی VPS واقعی با PostgreSQL واقعی، بات آزمایشی تلگرام، API Keyهای مجاز و بار هم‌زمان آزمایش شود. تست واحد موفق، جایگزین تست یکپارچه و تست فشار نیست.
