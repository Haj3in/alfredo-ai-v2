# Alfredo AI V2 — سند مرجع پروژه و هماهنگی توسعه

> **این فایل مرجع مشترک و زنده پروژه است.** هر توسعه‌دهنده یا دستیار هوش مصنوعی (از جمله ChatGPT و Claude) باید قبل از تغییر کد این سند را بخواند و پس از هر تغییر واقعاً اعمال‌شده، یک گزارش زمان‌دار به انتهای همین فایل اضافه کند. این سند جایگزین README، راهنمای نصب یا تست‌ها نیست؛ مرجع تصمیم‌ها، وضعیت واقعی، تحویل کار و هماهنگی بین عامل‌هاست.

- **محصول:** Alfredo AI V2
- **وضعیت:** Alpha 1 — در حال راه‌اندازی؛ برای انتشار عمومی آماده اعلام نشده است.
- **مخزن:** [Haj3in/alfredo-ai-v2](https://github.com/Haj3in/alfredo-ai-v2)
- **شاخه فعال:** main
- **Visibility مخزن:** Private
- **Runtime هدف:** Node.js 24 روی Altare App Hosting
- **دیتابیس اصلی:** PostgreSQL مدیریت‌شده
- **منطقه زمانی مرجع عملیات و گزارش‌ها:** Europe/Helsinki؛ تاریخ‌ها با ISO-8601 و offset ثبت شوند.
- **منبع حقیقت کد:** آخرین commit شاخه main در GitHub؛ نه ZIP قدیمی، اسکرین‌شات یا حافظه مکالمه.

---

## 1. هدف و هویت محصول

Alfredo AI V2 یک دستیار هوشمند تلگرام برای استفاده عمومی و چندکاربره است. همه کاربران از یک بات استفاده می‌کنند، اما حساب، تنظیمات، حافظه، تاریخچه، سهمیه و اعتبارنامه‌های API آن‌ها باید مستقل بماند. گروه‌ها نیز به‌عنوان فضای مستقل (tenant scope) مدیریت می‌شوند.

Alfredo باید دو ویژگی را هم‌زمان حفظ کند:

1. **شخصیت بی‌معرفتی:** فارسی محاوره‌ای، خودمانی، شوخ، پررو و در پروفایل پیش‌فرض بی‌ادب/افسارگسیخته؛ استفاده از فحش و کل‌کل متناسب با موقعیت، نه مکانیکی و در هر پیام.
2. **دستیار مفید و دقیق:** توانایی پاسخ‌گویی عمومی، فنی، درسی، تحلیلی، برنامه‌نویسی و سایر کارهای متنی. در سؤال جدی یا حساس، دقت و فایده بر شوخی مقدم است.

شخصیت‌های نمایشی نازگل (مانند مود انیمه‌ای یا دلبر) منتقل نمی‌شوند. از نازگل، معماری ماژولار حافظه، جداسازی Scope، تاریخچه، کنترل داده و الگوهای مصرف بهینه الهام گرفته شده است. از بی‌معرفتی، شخصیت، ادبیات، تشخیص حضور در مکالمه و قابلیت‌های گروهی منتقل می‌شوند.

### اصول غیرقابل مذاکره

- هیچ اطلاعات خصوصی کاربر A نباید در پاسخ به کاربر B یا در prompt گروه دیده شود.
- کلید شخصی یک کاربر فقط با رضایت صریح خود او (`/shareapi on`) و روشن‌بودن مخزن اشتراکی ممکن است برای دیگران مصرف شود.
- کلید اختصاصی گروه فقط برای درخواست‌های همان گروه است.
- مالک اصلی پلتفرم فقط شناسه عددی BOT_OWNER_ID در محیط امن سرور است؛ هیچ دستور تلگرامی نباید بتواند مالک پلتفرم را عوض کند.
- سهمیه قبل از تماس AI، اتمیک و در دیتابیس رزرو می‌شود.
- چند API Key از یک پروژه Gemini ظرفیت مستقل ایجاد نمی‌کنند؛ cooldown باید در سطح پروژه باشد.
- Secret، Token، رمز دیتابیس، کلید رمزنگاری و محتوای محرمانه هرگز وارد GitHub، این سند، لاگ یا پیام گروه نمی‌شوند.
- قابلیت‌های تبلیغاتی باید با برچسب روشن «تبلیغ» نمایش داده شوند و امکان opt-out طبق تنظیم کاربر رعایت شود.
- موفقیت تست واحد، معادل تست Integration یا تأیید آمادگی Production نیست.

---

## 2. نقشه معماری فعلی

### فناوری‌ها

| لایه | انتخاب فعلی |
|---|---|
| Runtime | Node.js (هدف استقرار: 24؛ حداقل درج‌شده در package: 22) |
| Telegram | grammY |
| HTTP/Webhook | Fastify 5 |
| Database driver | node-postgres / pg |
| Database | PostgreSQL |
| Package type | ES Modules |
| Tests | Node.js built-in test runner |
| Deployment هدف | Altare App Hosting |
| روش جایگزین استقرار | Docker Compose روی VPS لینوکسی مستقل |
| Queue | جدول Job در PostgreSQL و Worker داخل برنامه |
| Reverse proxy برای VPS مستقل | Caddy |
| Encryption | AES-256-GCM برای اعتبارنامه‌های ذخیره‌شده |

### جریان اصلی پیام

1. تلگرام Update را به مسیر POST /telegram می‌فرستد.
2. هدر X-Telegram-Bot-Api-Secret-Token با TELEGRAM_WEBHOOK_SECRET بررسی می‌شود.
3. update_id در جدول processed_updates ثبت و از پردازش تکراری جلوگیری می‌شود.
4. کاربر، وضعیت مسدودی، نوع گفتگو و مجوزها بررسی می‌شوند.
5. در پی‌وی قفل عضویت کانال اعمال می‌شود (مالک پلتفرم مستثنا است).
6. در گروه، گروه باید با /bind متصل و AI گروه فعال باشد.
7. Reply به پیام خود Alfredo، Mention یا خطاب طبیعی به نام/نام مستعار Alfredo تشخیص داده می‌شود.
8. مشارکت خودجوش، در صورت فعال بودن، با احتمال پایه، سقف روزانه، cooldown و امکان سکوت مدل کنترل می‌شود.
9. Context از تاریخچه و حافظه همان Scope بارگذاری می‌شود.
10. سهمیه روزانه و RPM در Scopeهای مرتبط رزرو می‌شود.
11. Orchestrator فقط Gemini را امتحان می‌کند: کلید شخصی/گروهی، کلید سیستمی، سپس مخزن اشتراکی (اگر روشن باشد).
12. توکن مصرف‌شده یا برآورد محافظه‌کارانه ثبت و رزرو سهمیه نهایی/آزاد می‌شود.
13. پاسخ ارسال و تاریخچه ذخیره می‌شود؛ تبلیغ فقط مطابق سیاست فعال و فرکانس کمپین بررسی می‌شود.

**نکته عملیاتی برای بازبینی:** در src/index.js، اگر bot.handleUpdate پس از ثبت dedup marker خطا بدهد، برنامه خطا را log کرده و به تلگرام HTTP 200 برمی‌گرداند تا side effect تکراری رخ ندهد. پیش از Production باید روشن شود کدام خطاها باید به Queue قابل بازیابی منتقل شوند و کدام‌ها با همین رفتار acknowledge شوند؛ از دست‌رفتن بی‌صدای Update قابل قبول نیست.

### ساختار فایل‌ها

| مسیر | مسئولیت |
|---|---|
| src/index.js | Bootstrap، migration، ثبت فرمان‌ها، health، webhook، شروع Queue Worker و shutdown |
| src/config/env.js | خواندن و اعتبارسنجی Environment Variables |
| src/bot/handlers.js | فرمان‌ها، onboarding، تنظیمات، پاسخ AI و کنترل گروه |
| src/bot/keyboards.js | منوها و Inline Keyboardهای تلگرام |
| src/bot/channel-gate.js | بررسی عضویت اجباری کانال |
| src/auth/roles.js | تشخیص Platform Owner و نقش‌ها |
| src/database/pool.js | PostgreSQL Pool و تراکنش‌ها |
| src/database/migrate.js | اجرای Migrationهای شماره‌دار |
| src/database/repository.js | عملیات داده پایه |
| migrations/001_initial_schema.sql | Schema اولیه کاربران، گروه‌ها، حافظه، سهمیه، کلیدها، صف و تبلیغات |
| src/memory/scopes.js | تعیین Scope خصوصی/گروهی |
| src/memory/repository.js | ذخیره/بازیابی تاریخچه و حافظه |
| src/memory/context.js | ساخت Context برای مدل |
| src/memory/extractor.js | استخراج اطلاعات قابل ثبت در حافظه |
| src/personality/profiles.js | پروفایل‌های لحن Alfredo |
| src/personality/invocation.js | تشخیص خطاب طبیعی، نام، Mention و Reply |
| src/ai/orchestrator.js | انتخاب Provider و مدیریت زنجیره درخواست |
| src/ai/key-pool.js | انتخاب، چرخش و cooldown اعتبارنامه‌ها |
| src/ai/crypto.js | رمزنگاری و رمزگشایی API Keyها |
| src/ai/providers/gemini.js | Adapter مربوط به Gemini |
| src/ai/providers/openrouter.js | Adapter مربوط به OpenRouter |
| src/ai/providers/chat-completions.js | منطق مشترک Chat Completions |
| src/quotas/manager.js | رزرو، نهایی‌سازی، آزادسازی و مشاهده سهمیه |
| src/queue/repository.js | درج و claim کردن Jobها |
| src/queue/worker.js | اجرای AI Job و Broadcast Job |
| src/admin/owner-service.js | عملیات مدیریتی مالک |
| src/ads/service.js | انتخاب تبلیغ و ثبت impression |
| tests/core.test.js | تست‌های واحد پایه |
| docs/INSTALL_FA.md | نصب روی VPS مستقل با Docker |
| docs/ALTARE_APP_HOSTING_FA.md | نصب روی Altare App Hosting |
| docs/ARCHITECTURE_FA.md | توضیح معماری |
| docs/STATUS_FA.md | وضعیت Alpha و محدودیت‌ها |
| docs/PROJECT_COORDINATION.md | همین مرجع هماهنگی عامل‌ها و Change Log زمان‌دار |

---

## 3. نقش‌ها و مدل چندکاربره

- **Platform Owner:** شخصی که شناسه عددی او فقط از BOT_OWNER_ID خوانده می‌شود. مدیریت کل پلتفرم، کاربران، گروه‌ها، API Pool، سهمیه سراسری، قفل کانال، Broadcast و تبلیغات در اختیار اوست.
- **User:** هر کسی که در پی‌وی /start می‌زند؛ تنظیمات، حافظه، تاریخچه، سهمیه و API شخصی مستقل دارد.
- **Group Owner:** ادمین تلگرام که /bind را اجرا کرده و مالک تنظیمات فضای گروه می‌شود.
- **Group Admin / Bot Manager:** نقش‌های مدیریتی محدود در همان گروه؛ نباید به اختیار Platform Owner دسترسی پیدا کنند.

هیچ کاربری صرفاً با اجرای /start، مالک بات یا مدیر پلتفرم نمی‌شود.

---

## 4. حافظه و حریم خصوصی

### Scopeها

- پی‌وی: scope_type=private و scope_id=telegram_user_id.
- گروه: scope_type=group و scope_id=telegram_chat_id.

حافظه خصوصی هیچ عضوی نباید وارد prompt گروه شود. حافظه گروه فقط شامل اطلاعات مجاز و مختص همان گروه است؛ اطلاعات خصوصی یک عضو نباید به حافظه مشترک منتقل شود.

### سیاست فعلی حافظه

- تا ۱۲ ردیف پیام اخیر (۶ رفت‌وبرگشت user/assistant) در هر درخواست خوانده می‌شود.
- پس از بیش از ۳۰ ردیف، پیام‌های قدیمی‌تر به خلاصه Extractive با سقف ۱۸۰۰ کاراکتر فشرده می‌شوند و ۱۲ ردیف اخیر باقی می‌مانند.
- حافظه پایدار هر Scope حداکثر ۲۰ مورد نگه می‌دارد؛ در Context حداکثر ۱۲ مورد خوانده می‌شود.
- اطلاعات مشکوک به رمز، Token، API Key، CVV، کد ملی، اطلاعات پزشکی یا نشانی دقیق باید رد شوند.
- گروه در حافظه مستقل می‌ماند؛ یادداشت خصوصی یک عضو به گروه نشت نمی‌کند.
- فرمان‌های فعلی مرتبط: /memory، /remember، /forget، /clearhistory، /privacy، /deleteaccount.

### KV و D1

نسخه V2 روی VPS اجرا می‌شود؛ بنابراین Cloudflare KV و D1 در Runtime این نسخه استفاده نمی‌شوند. مسئولیت داده پایدار، query، index، history، summary، quota، credential، queue و analytics به PostgreSQL منتقل شده است. این به معنی انتقال خودکار داده زنده Worker قدیمی یا حافظه نازگل نیست؛ هر مهاجرت داده باید جدا، مجاز، آزمایش‌شده و قابل بازگشت باشد.

---

## 5. شخصیت و تشخیص خطاب

پنج پروفایل فعلی:

1. polite — مؤدب
2. casual — خودمانی
3. playful — شوخ و پررو
4. rude — بی‌ادب و رک
5. unfiltered — بی‌ادب افسارگسیخته (پیش‌فرض)

هر پروفایل شدت فحاشی، عامیانه‌گویی و کل‌کل را کنترل می‌کند. در سؤال فنی، علمی، حساس یا ناراحت‌کننده، پاسخ مفید و دقیق بر فحش و شوخی اولویت دارد. توهین علیه گروه‌های هویتی و آزار هدفمند مجاز نیست.

خطاب مستقیم باید از این نشانه‌ها تشخیص داده شود:
- Reply به پیام خود Alfredo؛
- Mention تلگرام؛
- اسم Alfredo و نام‌های جایگزین با ساختار خطاب طبیعی فارسی یا انگلیسی؛
- عبارت‌های صدا زدن/درخواست نظر یا سؤال که به‌طور طبیعی خطاب به بات هستند.

ذکر اتفاقی نام Alfredo نباید به‌تنهایی پاسخ تولید کند. مشارکت خودجوش مسیر جداگانه است و نباید با پاسخ مستقیم اشتباه شود.

مقادیر پایه مشارکت خودجوش در Alpha: احتمال نمونه‌گیری ۷٪، حداکثر ۱۰ تلاش در روز برای هر گروه و cooldown حدود ۱۸۰ ثانیه؛ گروه باید opt-in کند. مدل می‌تواند با [[NO_REPLY]] سکوت را انتخاب کند. برای دریافت همه پیام‌های عادی گروه، تنظیم Privacy Mode در BotFather و دسترسی‌های لازم باید بررسی شود.

---

## 6. AI Providerها و کلیدها

### Gemini Key Pool

- کلید سیستمی توسط Platform Owner اضافه می‌شود.
- برای هر کلید Gemini باید Google Project ID / project_ref واقعی ثبت شود.
- چند کلید از یک پروژه، چند سهمیه مستقل نیستند؛ همه کلیدهای همان پروژه cooldown مشترک می‌گیرند.
- پس از HTTP 429، تمام کلیدهای ثبت‌شده همان پروژه تا پایان cooldown از انتخاب خارج می‌شوند.
- پس از پایان cooldown، کلید دوباره قابل استفاده است.
- خطاهای احراز هویت باید کلید معیوب را از انتخاب خارج کنند.
- کلیدهای پلتفرم در جدول api_credentials با owner scope سیستم ثبت می‌شوند؛ سقف فعلی درج‌شده در سرویس مالک ۱۰۰ کلید Gemini سیستمی است.

### BYOK — کلید شخصی کاربر و گروه

- کاربر می‌تواند کلید Gemini یا OpenRouter خود را اضافه و حذف کند.
- کلید خصوصی فقط برای درخواست خصوصی همان کاربر مجاز است.
- کلید گروه فقط برای درخواست همان گروه مجاز است.
- کلیدها با AES-256-GCM رمزنگاری می‌شوند.
- حداکثر ۵ کلید برای هر Provider در هر Scope کاربر/گروه تعریف شده است.
- کلید کامل نباید دوباره به کاربر نمایش داده شود و نباید در log ثبت شود.

### ترتیب انتخاب

اعتبارنامه اختصاصی مجاز همان Scope باید قبل از منابع مشترک امتحان شود. برای گروه، کلید شخصی عضو به‌هیچ‌وجه مجاز نیست. پس از شکست مسیرهای Gemini، OpenRouter طبق سیاست scope (کلید همان Scope و سپس fallback مجاز پلتفرم) می‌تواند امتحان شود.

### دستورات مرتبط

- مالک: /geminikey add PROJECT_ID API_KEY [MODEL]، /geminikey list، /geminikey remove ID.
- کاربر: /setapikey، /setopenrouter، /mykeys، /delapikey.
- گروه: /setgroupapikey، /groupkeys، /delgroupkey.

هرگز کلید واقعی را در این سند، README، GitHub Issue، لاگ یا چت عمومی کپی نکن.

---

## 7. سهمیه و هزینه

Scopeهای سهمیه:

- global/platform: کل پلتفرم.
- user/<telegram_id>: کاربر مستقل.
- group/<chat_id>: کل گروه.
- member_group/<chat_id>:<user_id>: عضو مشخص در گروه.

محدودیت‌ها شامل درخواست روزانه، Token روزانه و RPM (درخواست در دقیقه) است. رزرو باید در تراکنش PostgreSQL انجام شود تا درخواست‌های موازی سهمیه را دور نزنند؛ رزرو بعد از پاسخ موفق commit و در شکست Provider release می‌شود. درخواست واحدی که چند Provider را امتحان می‌کند یک درخواست کاربر باقی می‌ماند، هرچند تلاش‌های Provider جداگانه برای گزارش ثبت می‌شوند.

Defaults نمونه فعلی از Environment:
- user daily: ۳۰
- group daily: ۲۵۰
- global daily: ۱۰٬۰۰۰
- member-in-group daily: ۵۰
- user RPM: ۸
- group RPM: ۲۴
- member-in-group RPM: ۵
- global RPM: ۱۲۰
- AI output tokens: ۷۰۰
- queue concurrency: ۴
- pending queue cap per scope: ۵

این‌ها مقادیر اولیه هستند و Platform Owner باید بتواند برای Scopeها policy جدا تعیین کند. **محدودیت Token-per-minute و Circuit Breakerهای Provider-specific از موارد توسعه باز هستند.**

---

## 8. قابلیت‌های عمومی و ابزارهای درآمدزایی

### قفل کانال

- قفل عضویت برای استفاده خصوصی اعمال می‌شود؛ Platform Owner مستثنا است.
- برای فعال‌کردن، Alfredo باید در کانال اجباری دست‌کم ادمین باشد و بتواند عضویت کاربر را بررسی کند.
- تنظیم از طریق پنل/دستور مالک انجام می‌شود.
- قفل کانال نباید باعث قفل اشتباه دسترسی گروهی شود؛ گروه طبق bind و تنظیمات خودش کنترل می‌شود.
- اگر Telegram API هنگام بررسی عضویت خطا بدهد، رفتار امن و پیام خطا باید بررسی شود.

### پیام همگانی

- Platform Owner می‌تواند پیام همگانی را برای کاربران خصوصی یا گروه‌های متصل صف کند.
- ارسال دسته‌ای و pacing برای رعایت محدودیت Telegram انجام می‌شود.
- Broadcast قابل لغو است و sent/failed/skipped گزارش می‌شود.
- در Alpha فقط یک Replica از Bot اجرا شود؛ هماهنگی pacing هم‌زمان بین چند Replica هنوز release gate است.
- ارسال همگانی باید با قوانین Telegram و رضایت/انتظار مخاطب سازگار باشد؛ از ارسال ناخواسته یا مکرر خودداری شود.

### تبلیغات

- تبلیغ باید با برچسب واضح 📢 تبلیغ یا «محتوای حمایت‌شده» مشخص شود.
- قابلیت opt-out کاربران خصوصی و کنترل نمایش در گروه وجود دارد.
- نمایش (impression) و کلیک قابل شمارش است.
- لینک مقصد تبلیغ باید HTTPS باشد و redirect از مسیر داخلی campaign ثبت شود.
- فرکانس، زمان شروع/پایان و وضعیت کمپین باید کنترل شود.
- تبلیغ نباید محتوای پاسخ AI را جعل کند یا به‌عنوان توصیه مستقل Alfredo پنهان شود.

---

## 9. دیتابیس

Migration اولیه در migrations/001_initial_schema.sql است. جدول‌های اصلی:

- هویت: users، telegram_groups، group_members.
- تنظیمات: user_settings، group_settings، global_settings.
- اعتبارنامه: api_credentials.
- سهمیه: quota_policies، quota_buckets، quota_minute_buckets، quota_reservations.
- حافظه: conversations، conversation_summaries، memories.
- Dedup و صف: processed_updates، jobs.
- مصرف AI: ai_usage.
- پیام همگانی: broadcasts، broadcast_recipients.
- تبلیغات: ad_campaigns، ad_delivery_counters.

هر تغییر Schema باید Migration جدید شماره‌دار داشته باشد؛ Migration اعمال‌شده را در دیتابیس زنده بازنویسی نکن. تغییرات Schema باید با PostgreSQL واقعی Integration Test شوند.

---

## 10. تنظیمات محیطی و امنیت

متغیرهای اصلی:

| نام | نقش | محل |
|---|---|---|
| BOT_TOKEN | توکن بات تلگرام | Secret در Altare |
| BOT_OWNER_ID | شناسه عددی مالک اصلی | Environment خصوصی |
| TELEGRAM_WEBHOOK_SECRET | اعتبارسنجی Webhook (حداقل ۳۲ کاراکتر) | Secret |
| CREDENTIALS_ENCRYPTION_KEY | کلید ۳۲ بایتی AES | Secret؛ Backup جداگانه و امن لازم است |
| DATABASE_URL | اتصال PostgreSQL | در App Hosting از اتصال دیتابیس تزریق شود |
| PGSSLMODE / DATABASE_SSL | TLS دیتابیس | تنظیم اتصال Altare |
| ALTARE_URL / PUBLIC_BASE_URL | URL عمومی HTTPS | Altare یا Environment |
| PORT | پورت سرویس | معمولاً تزریق‌شده توسط پلتفرم |
| REQUIRED_CHANNEL_ID، REQUIRED_CHANNEL_URL | تنظیم اختیاری قفل کانال | Environment/پنل |
| OPENROUTER_API_KEY | fallback محیطی OpenRouter | Secret اختیاری |
| DEFAULT_AI_PROVIDER، DEFAULT_GEMINI_MODEL، DEFAULT_OPENROUTER_MODEL | پیش‌فرض Provider/Model | Environment |

موارد بالا نام متغیرها هستند؛ مقدار Secret واقعی را در این فایل ننویس.

قواعد:
- .env هرگز Commit نشود؛ فقط .env.example بدون اطلاعات واقعی در Git باشد.
- CREDENTIALS_ENCRYPTION_KEY را جدا از دیتابیس Backup کن؛ گم‌شدن آن یعنی کلیدهای رمزنگاری‌شده کاربران قابل بازیابی نیستند.
- در Altare، DATABASE_URL را از بخش Connect database to app دریافت کن و مقدار خودکار را با مقدار دستی متناقض جایگزین نکن.
- برای دسترسی GitHub از کمترین مجوز لازم استفاده کن؛ اتصال Altare فقط به مخزن Alfredo مجاز شود.
- مخزن فعلاً Private است؛ عمومی‌بودن خود بات به معنی عمومی‌کردن سورس یا Secretها نیست.
- برای تغییرات مخرب Schema یا داده، قبل از اجرا Backup بگیر.

---

## 11. استقرار هدف: Altare App Hosting

### وضعیت مشاهده‌شده حساب کاربر

در اسکرین‌شات صفحه Home کنسول Altare که کاربر در ۲۶ دسامبر ۲۰۲۶ ارسال کرد:
- Team: Default team
- Appها: صفر
- Memory: 0 / 4 GiB
- CPU: 0% / 125%
- Disk: 0 / 15 GiB
- App slots: 0 / 1
- وضعیت Service در همان تصویر: Partial outage (وضعیت لحظه‌ای است و پیش از Deploy باید دوباره بررسی شود).

این‌ها وضعیت مشاهده‌شده در همان لحظه‌اند؛ برای هر تغییر سهمیه یا پلن، داشبورد فعلی و صفحه رسمی قیمت‌گذاری Altare ملاک است.

### مسیر App Hosting

1. Altare Console → Apps → New app.
2. GitHub repository را انتخاب و فقط Haj3in/alfredo-ai-v2 را متصل کن.
3. Branch: main.
4. Root directory: خالی، چون package.json در ریشه مخزن است.
5. Runtime: Node.js 24.
6. Install: npm install.
7. Build/check: npm run check.
8. Start: npm start.
9. Region: Europe (در صورت موجود بودن گزینه).
10. یک App slot و اندازه منابع مجاز پلن رایگان انتخاب شود.
11. PostgreSQL از Storage → Postgres ساخته و از گزینه Connect to an app به App متصل شود.
12. متغیرهای محیطی ضروری در تنظیمات App به‌صورت Secret تنظیم شوند.
13. Deploy log، Runtime log و سپس /health بررسی شود.

پیشنهاد اولیه، نه مقدار تأییدشده: شروع با حدود ۱ GiB RAM، ۵۰٪ CPU و ۵ GiB دیسک برای App، در صورت امکان انتخاب مستقل منابع در پنل. در عمل محدودیت‌ها و واحدهای دقیق UI Altare ملاک هستند.

### PostgreSQL در پلن رایگان Altare

طبق مشخصات پلن بررسی‌شده در زمان تدوین راهنما، PostgreSQL رایگان حدود ۲۵۶ MiB RAM، یک GiB دیسک و ۲۵ اتصال دارد. برای همین Pool برنامه به‌صورت پیش‌فرض ۸ اتصال محدود شده است. قبل از ساخت دیتابیس، پلن و منابع واقعی را در کنسول بررسی کن.

### Environment در Altare

- DATABASE_URL و تنظیمات PostgreSQL باید با Connect database تزریق شوند.
- کد ALTARE_URL را به‌عنوان fallback برای Public Base URL می‌خواند.
- PORT باید از Environment پلتفرم گرفته شود.
- برای App Hosting از npm start استفاده می‌شود، نه اجرای Docker Compose/Caddy.
- مسیر Health: /health و پاسخ سالم مورد انتظار شامل status: ok و database: connected است.

### وضعیت عملیاتی پس از اولین تلاش Deploy — ۲۶ دسامبر ۲۰۲۶

- App با نام Alfredo AI در Altare ساخته شده است.
- مخزن Haj3in/alfredo-ai-v2 و شاخه main به Altare متصل شده‌اند.
- Region انتخاب‌شده: Amsterdam, Netherlands.
- Runtime انتخاب‌شده: Node.js 24.
- Start command: npm start.
- منابع App طبق صفحه Review: 4 GiB RAM، 125% CPU و 15 GiB Disk؛ این انتخاب تمام سهمیه App تیم را مصرف می‌کند.
- Altare سورس را از Commit ab79329 دریافت کرده و عبارت Deployed را گزارش کرده است.
- فرآیند Node.js بلافاصله در validateEnvironment متوقف شده؛ علت، نبود متغیرهای DATABASE_URL، PUBLIC_BASE_URL، BOT_TOKEN، BOT_OWNER_ID، TELEGRAM_WEBHOOK_SECRET و CREDENTIALS_ENCRYPTION_KEY است.
- این لاگ به معنی خرابی کد یا شکست دریافت/Build سورس نیست؛ Deploy پلتفرم انجام شده اما اپلیکیشن هنوز Runtime سالم ندارد و احتمالاً در حال Restart مجدد است.
- PostgreSQL مدیریت‌شده هنوز ساخته یا به App متصل نشده است.
- Environment Variables و Secrets هنوز تنظیم نشده‌اند.
- Telegram Webhook واقعی ثبت و آزمایش نشده است.
- تماس واقعی Gemini/OpenRouter تست نشده است.

### کارهای عملیاتی باقی‌مانده

- ساخت PostgreSQL 17 در Storage → Postgres با کوچک‌ترین اندازه مجاز پلن رایگان.
- اتصال PostgreSQL به App از گزینه Connect to an app تا Altare متغیرهای DATABASE_URL و PGSSLMODE=require را تزریق و App را redeploy کند.
- افزودن BOT_TOKEN، BOT_OWNER_ID، TELEGRAM_WEBHOOK_SECRET، CREDENTIALS_ENCRYPTION_KEY و PUBLIC_BASE_URL در App → Deployments → Settings → Variables.
- استفاده از URL واقعی HTTPS نمایش‌داده‌شده در Overview/Network به‌عنوان PUBLIC_BASE_URL؛ URL نباید حدس زده شود.
- بررسی Runtime Logs و مسیر /health پس از redeploy؛ انتظار status=ok و database=connected.
- ثبت و تست Telegram Webhook و سپس تست تماس واقعی AI.

### لینک‌های عملیاتی

- [Altare Console](https://console.altare.gg/)
- [Altare Pricing](https://altare.gg/en/pricing)
- [Altare Status](https://status.altare.gg/)
- [GitHub Repository](https://github.com/Haj3in/alfredo-ai-v2)

---

## 12. روش نصب جایگزین: VPS مستقل با Docker

اگر در آینده از Altare App Hosting مهاجرت کنیم یا به Root/Docker چندسرویسی نیاز داشته باشیم، راهنمای docs/INSTALL_FA.md را دنبال کن.

پشته Docker شامل Bot، PostgreSQL و Caddy است. این روش با App Hosting فرق دارد؛ دستورهای Docker Compose را در بخش Build & Run مربوط به App Hosting وارد نکن. برای VPS مستقل، DNS و دامنه، HTTPS، فایل .env، Firewall، Backup و به‌روزرسانی OS مسئولیت اپراتور سرور است.

---

## 13. تست‌ها و معیار پذیرش

### وضعیت فعلی ثبت‌شده

در زمان ساخت Alpha:
- بررسی Syntax تمام فایل‌های JavaScript: موفق.
- تست‌های واحد Node.js: ۹ از ۹ موفق.
- پوشش تست واحد: رمزنگاری کلید، تشخیص خطاب، Reply به خود بات، Scope حافظه و تفکیک پاسخ مستقیم/خودجوش.

### تست‌های الزامی پیش از انتشار عمومی

- Migration کامل روی PostgreSQL واقعی و بررسی تمام queryها.
- /health با اتصال واقعی PostgreSQL.
- Webhook واقعی تلگرام با Secret صحیح/غلط و Deduplication.
- /start، onboarding، اتصال گروه و مجوزهای Group Owner/Admin.
- تست اینکه Reply به پیام یک بات دیگر Alfredo را فعال نکند.
- تست فارسی و انگلیسی برای تشخیص خطاب طبیعی.
- تست جداسازی حافظه خصوصی و گروهی با دو کاربر و دو گروه.
- تست حذف کامل حساب و پاک‌شدن داده‌های وابسته.
- تست رمزنگاری/رمزگشایی و عدم نمایش Secret.
- تست Gemini 429 در سطح Project، cooldown مشترک کلیدهای همان Project و بازیابی پس از پایان cooldown.
- تست BYOK در پی‌وی و گروه بدون استفاده اشتباه از کلید عضو.
- تست رزرو هم‌زمان سهمیه و RPM در PostgreSQL واقعی.
- تست Queue، Lock renewal، Retry و بازیابی پس از Restart.
- تست عضویت اجباری کانال، از جمله کاربر عضو/غیرعضو، خطای Telegram API و استثنای مالک.
- تست Broadcast، لغو، Rate Limit تلگرام و ثبت نتیجه.
- تست تبلیغ، opt-out، impression، click و پایان کمپین.
- تست فشار و مصرف RAM/CPU/Connection pool در Altare Free.
- تست Backup و Restore واقعی.
- بازبینی Privacy Notice، مدت نگهداری و مسیر حذف داده قبل از Public launch.

**تا وقتی موارد فوق آزمایش نشده‌اند، Alpha را Public launch-ready معرفی نکن.**

---

## 14. محدودیت‌ها و کارهای باز شناخته‌شده

این فهرست باید بعد از هر رفع واقعی به‌روزرسانی شود:

1. **Altare deployment:** اتصال GitHub، ساخت App، ساخت/اتصال PostgreSQL، Environment، Deploy و /health.
2. **PostgreSQL integration:** تست Migration و queryها روی PostgreSQL واقعی؛ تست واحد Fake/بدون DB کافی نیست.
3. **Webhook reliability:** بازبینی رفتار خطا پس از ثبت processed_updates و جلوگیری از گم‌شدن Update در زمان خطای موقت.
4. **پنل مالک:** کامل‌کردن UI جست‌وجو/مدیریت کاربر، وضعیت گروه‌ها، تغییر سهمیه، API Pool، قفل کانال، Broadcast و تبلیغات.
5. **Provider health/model catalogue:** تازه‌سازی مدل و تست اتصال زنده، circuit breaker و طبقه‌بندی خطاها.
6. **Quota:** تکمیل Token-per-minute، سقف Provider-specific و کنترل هزینه‌های غیرمنتظره.
7. **Queue/Broadcast:** تضمین بازیابی و pacing؛ فعلاً فقط یک Replica از بات اجرا شود.
8. **Memory:** خلاصه فعلی Extractive است؛ خلاصه‌سازی هوشمند AI و Vector Retrieval هنوز پیاده نشده‌اند.
9. **Ads:** تکمیل کنترل ماندگار فرکانس برای هر کاربر/گروه، گزارش و ویرایش کمپین.
10. **Privacy & compliance:** متن شفافیت ذخیره‌سازی و پردازش در Provider، نگهداری/حذف اطلاعات و شرایط استفاده.
11. **Production hardening:** تست بار، Backup/Restore، log redaction، مدیریت خطا و پایش سلامت.

---

## 15. پروتکل اجباری هماهنگی ChatGPT، Claude و توسعه‌دهنده

این بخش برای جلوگیری از تداخل کار دو دستیار است و باید در تمام جلسات رعایت شود.

### A. قبل از هر کار

1. آخرین نسخه همین فایل را از شاخه main بخوان؛ به نسخه‌ای که در پیام قبلی، Cache، ZIP یا حافظه باقی مانده اعتماد نکن.
2. آخرین commit و تغییرات فایل‌های مربوط به کار را از GitHub بررسی کن.
3. اگر روی کامپیوتر کاربر کار می‌کنی، قبل از ویرایش:
   - git status --short
   - git fetch origin
   - اگر Working Tree تمیز است: git pull --rebase origin main
   - سپس آخرین git log -5 --oneline و فایل Coordination را بررسی کن.
4. اگر تغییرات محلی Commitنشده وجود دارد، قبل از Pull یا Rebase آن‌ها را با کاربر هماهنگ کن؛ آن‌ها را دور نریز یا overwrite نکن.
5. اگر از آخرین خواندن فایل تا زمان نوشتن، commit جدیدی روی main آمده، ابتدا سند و فایل‌های مرتبط را دوباره بخوان و با تغییر جدید reconcile کن.

### B. حین تغییر

- یک Writer در هر لحظه: ChatGPT، Claude یا کاربر نباید هم‌زمان همان فایل/شاخه را تغییر دهند.
- برای تغییر کوچک و کنترل‌شده می‌توان commit مستقیم روی main ساخت؛ تغییر چندفایلی بزرگ/پرریسک بهتر است روی Branch جداگانه انجام و با Pull Request بازبینی شود.
- Force Push ممنوع است، مگر کاربر صریحاً دستور دهد و علت/ریسک مستند شود.
- هیچ‌وقت Secret واقعی را در سند یا مخزن ثبت نکن.
- هر تغییر Schema باید Migration شماره‌دار جدید و تست داشته باشد.
- تست‌های مرتبط را اجرا کن؛ فقط تستی را که واقعاً اجرا شده موفق اعلام کن.
- تغییر کد را با استقرار Production اشتباه نگیر. Commit موفق به معنی Deploy موفق نیست.

### C. بعد از هر تغییر موفق

1. تغییرات را Commit و Push کن یا از ابزار GitHub ثبت کن.
2. نتیجه را با Fetch/Read از GitHub تأیید کن.
3. **در همان Change Set یا بلافاصله پس از آن** یک ورودی جدید به انتهای بخش Change Log همین سند اضافه کن.
4. ورودی باید شامل این اطلاعات باشد:
   - زمان اجرا با ISO-8601 و timezone؛ ترجیحاً Europe/Helsinki.
   - عامل اجراکننده: ChatGPT، Claude، User یا نام توسعه‌دهنده.
   - Commit/Branch یا لینک قابل پیگیری.
   - فایل‌ها/ماژول‌های تغییرکرده.
   - چه چیزی واقعاً تغییر کرد و چرا.
   - تست‌ها و نتیجه دقیق.
   - وضعیت Deploy: انجام نشده / آزمایشی / Production.
   - کار بعدی یا ریسک باقی‌مانده.
5. ورودی‌های قدیمی را حذف، بازنویسی یا مرتب‌سازی مجدد نکن؛ Log فقط append-only است.
6. اگر کاری شکست خورد یا صرفاً پیشنهاد شد، آن را با وضعیت FAILED یا PROPOSED — NOT APPLIED ثبت کن؛ به‌عنوان تغییر موفق ننویس.
7. اگر عملیات به‌علت نبود دسترسی یا اطلاعات کاربر انجام نشد، آن را «در انتظار» ثبت کن و ادعای تکمیل نکن.

### D. قبل از تحویل بین ChatGPT و Claude

در پایان هر نوبت کاری، آخرین Log باید نشان بدهد:
- آخرین commit و branch چیست؛
- چه فایل‌هایی تغییر کرده‌اند؛
- چه تست‌هایی اجرا شده‌اند؛
- چه چیزی Deploy شده یا نشده؛
- قدم بعدی دقیق چیست؛
- آیا کاربر باید git pull کند.

**قاعده Git محلی:** اگر یک دستیار از طریق GitHub مستقیماً commit کرده، Working Copy کاربر خودکار به‌روز نمی‌شود. کاربر یا دستیار محلی باید قبل از تغییر بعدی git pull --rebase origin main اجرا کند. اگر کاربر ابتدا تغییرات محلی جدیدی دارد، ابتدا آن‌ها را Commit/Push یا با هماهنگی نگهداری کند و سپس Pull انجام دهد.

### E. قالب ورودی Change Log

هر ورودی جدید را دقیقاً با این قالب در انتهای فایل اضافه کن:

~~~markdown
## YYYY-MM-DDTHH:MM:SS+02:00 — Actor — خلاصه تغییر

- **Status:** APPLIED / FAILED / PROPOSED — NOT APPLIED
- **Commit/Branch:** ...
- **Files:** ...
- **Change:** ...
- **Reason:** ...
- **Tests:** ...
- **Deploy:** NOT DEPLOYED / STAGING / PRODUCTION
- **Next:** ...
- **Local sync:** آیا کاربر باید git pull --rebase origin main اجرا کند؟
~~~

زمان را از لحظه واقعی انجام کار ثبت کن، نه از زمان شروع گفت‌وگو یا زمان تخمینی. اگر timezone دیگری استفاده شد، offset دقیق را همراه آن نگه دار.

---

## 16. تصمیم‌های معماری ثبت‌شده

| موضوع | تصمیم فعلی |
|---|---|
| نام محصول | Alfredo AI V2 |
| پایه کد | بازنویسی مستقل؛ Stage 35 فقط مرجع قابلیت‌ها |
| مدل معماری | Modular Monolith |
| Runtime | Node.js 24 روی Altare App Hosting |
| دیتابیس | PostgreSQL |
| KV/D1 | در V2 استفاده نمی‌شود |
| حافظه | Scope خصوصی و گروهی، تاریخچه محدود و خلاصه |
| شخصیت | پروفایل‌های بی‌معرفتی؛ بدون presetهای شخصیت نازگل |
| مالک اصلی | فقط BOT_OWNER_ID |
| API | فقط Gemini: BYOK + Project Pool + مخزن اشتراکی اختیاری (پیش‌فرض خاموش) |
| سهمیه | global / user / group / member-in-group |
| استقرار اولیه | یک Replica |
| مخزن | Private |
| Public launch | بعد از Integration، Security و Load Test |

تغییر هر تصمیم باید با توضیح دلیل در Change Log ثبت شود؛ تصمیم قبلی را بی‌صدا حذف نکن.

---

# Change Log — Append Only

## 2026-12-26T20:24:12+02:00 — ChatGPT — ایجاد مرجع هماهنگی پروژه

- **Status:** APPLIED
- **Commit/Branch:** ثبت مستقیم این سند در GitHub، شاخه main؛ Commit در تاریخچه مخزن قابل مشاهده است. SHA درون همین سند درج نمی‌شود تا ارجاع به Commit خودِ فایل باعث self-reference نشود.
- **Files:** docs/PROJECT_COORDINATION.md
- **Change:** ایجاد مرجع جامع هدف محصول، معماری، نقش‌ها، حافظه، Scopeها، Providerها، سهمیه، قفل کانال، Broadcast، تبلیغات، ساختار دیتابیس، Environment، Altare deployment، تست‌ها، محدودیت‌ها و قرارداد هماهنگی ChatGPT/Claude.
- **Reason:** ایجاد منبع حقیقت مشترک و جلوگیری از اختلاف بین عامل‌ها و نسخه‌های محلی/قدیمی.
- **Tests:** محتوای سند با آخرین وضعیت قابل مشاهده مخزن، README.md، package.json، Migration اولیه، کدهای اصلی و راهنمای Altare تطبیق داده شد. تست نرم‌افزاری جدید اجرا نشده؛ این تغییر مستنداتی است.
- **Deploy:** NOT DEPLOYED — هنوز App در Altare ساخته نشده است.
- **Next:** کاربر در Altare → Apps، ساخت App از GitHub را ادامه دهد؛ قبل از تغییر محلی بعدی سند را با git pull --rebase origin main دریافت کند.
- **Local sync:** بله؛ این commit از سمت GitHub ثبت شده و Working Copy محلی کاربر باید به‌روزرسانی شود.


## 2026-12-26T20:37:24+02:00 — User + ChatGPT — ثبت نتیجه اولین Deploy روی Altare

- **Status:** APPLIED (operational event documented; no application source change)
- **Commit/Branch:** main; بر اساس Altare logs ارائه‌شده توسط کاربر، سورس از commit ab79329 دریافت و Deploy پلتفرم گزارش شده است.
- **Files:** docs/PROJECT_COORDINATION.md
- **Change:** وضعیت استقرار به‌روز شد: App ساخته و به مخزن متصل است؛ Node.js 24 اجرا می‌شود اما اعتبارسنجی Environment به‌دلیل نبود DATABASE_URL، PUBLIC_BASE_URL، BOT_TOKEN، BOT_OWNER_ID، TELEGRAM_WEBHOOK_SECRET و CREDENTIALS_ENCRYPTION_KEY برنامه را متوقف کرده است. وضعیت PostgreSQL، متغیرهای محرمانه و Webhook به‌عنوان کارهای باز ثبت شدند.
- **Reason:** هماهنگ‌کردن مرجع مشترک با رخداد عملی واقعی و جلوگیری از اینکه عامل بعدی تصور کند App هنوز ساخته نشده یا Deploy سالم است.
- **Tests:** فقط لاگ واقعی Altare بررسی شد؛ تست نرم‌افزاری یا PostgreSQL Integration در این مرحله اجرا نشده است.
- **Deploy:** PLATFORM DEPLOY REPORTED SUCCESS; APPLICATION PROCESS EXITED WITH CODE 1 — NOT HEALTHY / NOT PRODUCTION.
- **Next:** ساخت PostgreSQL، اتصال آن به App، ثبت Secrets و PUBLIC_BASE_URL، سپس بررسی /health.
- **Local sync:** بله؛ این مستند از GitHub به‌روزرسانی شد. پیش از تغییر محلی بعدی، در صورت تمیزبودن Working Tree، git pull --rebase origin main اجرا شود.


## 2026-12-26T20:55:10+02:00 — ChatGPT — رفع تداخل sslmode در اتصال PostgreSQL Altare

- **Status:** APPLIED ON BRANCH; awaiting review/merge
- **Commit/Branch:** branch `fix/altare-postgres-tls`; current branch head before this log update: `88d672c415c3bdfb30afccd059eaccfb3e6c60d6`
- **Files:** `src/database/connection-config.js`, `src/database/pool.js`, `tests/database-connection-config.test.js`, `docs/PROJECT_COORDINATION.md`
- **Change:** افزودن سازنده تنظیمات اتصال PostgreSQL که پارامترهای SSL موجود در URL را پیش از تحویل به node-postgres حذف می‌کند تا `sslmode=require` نتواند SSL object صریح را بازنویسی کند. TLS همچنان فعال می‌ماند؛ در حالت Altare require از تنظیم مستندشده `rejectUnauthorized:false` استفاده می‌شود. برای اعتبارسنجی سخت‌گیرانه، متغیر اختیاری `DATABASE_CA_CERT` با گواهی PEM پشتیبانی شده و در حالت `verify-ca/verify-full` بدون CA برنامه fail-closed می‌شود.
- **Reason:** Altare در `DATABASE_URL` پارامتر `sslmode=require` و در `PGSSLMODE` مقدار `require` قرار می‌دهد. مستند node-postgres صراحتاً می‌گوید SSL پارامترهای Connection String، شیء `ssl` تنظیم‌شده در کد را جایگزین می‌کنند؛ به همین دلیل تنظیم قبلی `rejectUnauthorized:false` عملاً اعمال نمی‌شد و خطای `DEPTH_ZERO_SELF_SIGNED_CERT` رخ می‌داد. Altare برای اتصال معمول Node.js، TLS با `rejectUnauthorized:false` را مستند کرده است.
- **Tests:** شش تست مستقل برای حذف sslmode و حفظ TLS، فعال‌سازی TLS از URL، استفاده از CA و اعتبارسنجی سخت‌گیرانه، fail-closed بودن verify-full بدون CA، حالت disable و URL نامعتبر اجرا شدند؛ 6/6 PASS در Node.js. تست Integration با PostgreSQL واقعی هنوز اجرا نشده است.
- **Deploy:** NOT DEPLOYED — تغییرات روی شاخه رفع اشکال هستند؛ پس از Merge به main، Altare باید Deploy جدید را اجرا کند.
- **Next:** بازبینی و Merge درخواست Pull، سپس Deploy خودکار Altare و بررسی اجرای Migration و پاسخ `/health`.
- **Local sync:** بله؛ پس از Merge، کاربر باید `git pull --rebase origin main` اجرا کند.
- **References:** [Altare PostgreSQL TLS docs](https://docs.altare.gg/databases/postgres)؛ [node-postgres SSL docs](https://github.com/brianc/node-postgres/blob/master/docs/pages/features/ssl.mdx).


## 2026-12-26T20:56:30+02:00 — ChatGPT — ادغام اصلاح TLS به شاخه اصلی

- **Status:** APPLIED
- **Commit/Branch:** Merge commit `2e628303907aa9064b815ba48e1439fa57a522a4`؛ PR #1 با وضعیت Merged؛ شاخه مقصد `main`.
- **Files:** همان چهار فایل ثبت‌شده در ورودی قبلی: `src/database/connection-config.js`، `src/database/pool.js`، `tests/database-connection-config.test.js` و `docs/PROJECT_COORDINATION.md`.
- **Change:** اصلاح TLS از طریق PR شماره ۱ در main ادغام شد. این ورودی، وضعیت Deploy و Next قبلی را به‌روزرسانی می‌کند؛ ورودی پیشین به‌صورت تاریخی دست‌نخورده باقی مانده است.
- **Reason:** تأیید منبع حقیقت پس از Merge و جلوگیری از باقی‌ماندن وضعیت «منتظر Merge» به‌عنوان وضعیت جاری.
- **Tests:** تست‌های متمرکز تنظیم اتصال PostgreSQL: 6/6 PASS؛ اجرای کامل `npm run check` پس از Merge باید در Altare بررسی شود. تست PostgreSQL زنده هنوز انجام نشده است.
- **Deploy:** انتظار می‌رود Auto Deploy شاخه main اجرا شود؛ هنوز لاگ Deploy پس از Merge مشاهده نشده و وضعیت سلامت App تأیید نشده است.
- **Next:** کاربر در Altare → Logs، Deploy جدید با commit `2e62830` را بررسی کند. در صورت موفقیت Migration، مسیر `/health` باید `status: ok` و `database: connected` برگرداند.
- **Local sync:** بله؛ پس از اطمینان از تمیزبودن Working Tree، کاربر باید `git pull --rebase origin main` اجرا کند.


## 2026-12-26T21:04:58+02:00 — User + ChatGPT — اولین اجرای سالم Alfredo روی Altare

- **Status:** APPLIED (deployment event observed from user-provided Altare logs)
- **Commit/Branch:** فعال‌سازی commit کوتاه‌شده `1e98290` روی App؛ در main این نسخه از اصلاح TLS ادغام‌شده با commit کامل `2e628303907aa9064b815ba48e1439fa57a522a4` ساخته شده و مستند هماهنگی پس از آن با commit `1e9829066dbad83b775f77c22739f3a7e9b7fe60` به‌روز شده بود. شناسه Deploy مشاهده‌شده در Altare: `1e98290`.
- **Files:** بدون تغییر فایل برنامه؛ فقط رخداد عملیاتی در این Change Log ثبت می‌شود.
- **Change:** طبق لاگ Altare در ۲۶ دسامبر ۲۰۲۶، برنامه با Node.js 24 اجرا شد و پیام `Alfredo AI V2 listening on 0.0.0.0:28237` ثبت شد. Webhook با نشانی `https://alfredo-ai.go.altare.global/telegram` پیکربندی شد. چند درخواست POST به `/telegram` با HTTP 200 پاسخ گرفتند. درخواست GET به `/` با 404 پاسخ گرفت که با نبودن route ریشه در نسخه فعلی سازگار است و به‌تنهایی خطای سلامت محسوب نمی‌شود.
- **Reason:** ثبت نخستین اجرای Runtime و دریافت موفق درخواست Webhook پس از رفع خطای TLS دیتابیس.
- **Tests:** لاگ Altare ارسالی کاربر بررسی شد؛ Startup و Webhook registration در لاگ موفق‌اند. HTTP 200 برای POSTهای تلگرام مشاهده شد. مسیر `/health` هنوز مستقیماً از سمت کاربر آزمایش و پاسخ آن مشاهده نشده؛ ابزار مرور نیز نتوانست به endpoint دسترسی پیدا کند. تست گفت‌وگوی واقعی /start و بررسی خروجی بات هنوز باید توسط کاربر انجام شود.
- **Deploy:** LIVE در Altare طبق رویداد `Live: 1e98290`؛ هنوز Production readiness یا آمادگی انتشار عمومی تأیید نشده است.
- **Next:** کاربر `https://alfredo-ai.go.altare.global/health` را در مرورگر باز کند و سپس در تلگرام به بات `/start` بفرستد. نتیجه JSON مسیر health و رفتار بات را گزارش کند. در صورت عدم پاسخ /start، Runtime Logs همان لحظه را بررسی کنیم.
- **Local sync:** بله؛ آخرین commit مستندات روی main از طریق GitHub ثبت شده است. اگر Working Tree محلی تمیز است، `git pull --rebase origin main` اجرا شود.


## 2026-12-26T21:53:44+02:00 — Claude — Gemini-only، مخزن اشتراکی، اشتراک خاموش، Unlimited و بازطراحی پیام‌ها

- **Status:** APPLIED ON BRANCH; awaiting review/merge
- **Commit/Branch:** `feat/api-quota-subscription-ui`
- **Files:** `migrations/002_shared_pool_subscriptions_exemptions.sql`، `src/ai/*`، `src/bot/*`، `src/quotas/*`، `src/subscriptions/`، `src/features/`، `src/queue/worker.js`، `src/index.js`، `src/config/env.js`، `src/database/repository.js`، `tests/`، `.github/workflows/test.yml`، مستندات.
- **Change:** حذف OpenRouter و رابط `/privacy` و `/ads`؛ `/setapi` بدون Project ID؛ `/shareapi` و مخزن اشتراکی؛ ساختار اشتراک (فروش خاموش، بدون درگاه/پلن/قیمت)؛ `/unlimited`؛ متن‌های HTML.
- **تغییر تصمیم‌ها:** بخش‌های ۴، ۶ و ۸ این سند در موارد زیر با این ورودی جایگزین می‌شوند: کلید شخصی با رضایت صریح قابل اشتراک است؛ `/privacy`، `/ads` و OpenRouter دیگر وجود ندارند. `ads_opt_out`های قبلی همچنان رعایت می‌شوند.
- **تصمیم اجرایی:** مخزن اشتراکی پشت Flag `shared_api_pool_enabled` و پیش‌فرض خاموش است (`/sharedpool on`)، چون اشتراک کلید می‌تواند با شرایط Google APIs درباره محرمانگی کلید تعارض داشته باشد.
- **Tests:** محلی روی Node 22 و PostgreSQL 16: 36/36 PASS، اما `pg`، `grammy` و `dotenv` با جایگزین‌های موقت خارج از مخزن اجرا شدند (نصب پکیج ممکن نبود). اجرای واقعی با پکیج‌ها در CI و Altare باید تأیید شود. تماس زنده Telegram/Gemini و startup کامل `src/index.js` تست نشده‌اند.
- **Deploy:** NOT DEPLOYED
- **Next:** بررسی CI، بازبینی PR، Backup دیتابیس، Merge، بررسی لاگ Migration و `/health` و تست `/start` و `/setapi`.
- **Local sync:** پس از Merge: `git pull --rebase origin main`.


## 2026-12-26T21:55:47+02:00 — Claude — تأیید CI برای PR #2

- **Status:** APPLIED ON BRANCH; awaiting review/merge
- **Commit/Branch:** `feat/api-quota-subscription-ui`، PR #2
- **Files:** docs/PROJECT_COORDINATION.md
- **Change:** ثبت نتیجه CI؛ جایگزین محدودیت «پکیج‌های موقت» در ورودی قبلی.
- **Reason:** تست با وابستگی‌های واقعی انجام شد.
- **Tests:** GitHub Actions، Node 24 و PostgreSQL 17 با `pg` و `grammy` واقعی: 36/36 PASS، 0 skipped. تماس زنده Telegram/Gemini، startup کامل و Webhook همچنان تست نشده‌اند.
- **Deploy:** NOT DEPLOYED
- **Next:** Backup، بازبینی و Merge، سپس لاگ Migration و `/health` در Altare.
- **Local sync:** پس از Merge: `git pull --rebase origin main`.


## 2026-12-26T22:08:04+02:00 — Claude — ساده‌سازی رابط کاربر به دستور مدیر پروژه

- **Status:** APPLIED ON BRANCH; awaiting review/merge
- **Commit/Branch:** `feat/api-quota-subscription-ui`، PR #2
- **Files:** `src/bot/*`، `src/index.js`، `src/admin/owner-service.js`، `tests/`
- **Change:** منوی کوتاه؛ حذف دکمه تبلیغات گروه و دکمه‌های رضایت اشتراک؛ کلید با ارسال خود کلید یا `/geminikey KEY` ثبت می‌شود؛ کلید مالک وارد Pool سیستمی می‌شود و Project ID اختیاری است (cooldown سطح همان کلید).
- **Reason:** دستور حسین. این موارد جایگزین الزام دکمه رضایت و دکمه تبلیغات گروه در مأموریت قبلی است. اشتراک کلید همچنان فقط با `/shareapi on` خود کاربر است.
- **Tests:** در CI روی PR ثبت می‌شود.
- **Deploy:** NOT DEPLOYED
- **Next:** بازبینی و Merge.
- **Local sync:** پس از Merge: `git pull --rebase origin main`.


## 2026-12-26T22:26:08+02:00 — ChatGPT — اصلاح اعتبارسنجی Gemini و آمار چندکاناله قفل عضویت

- **Status:** APPLIED ON BRANCH; awaiting CI and review.
- **Branch:** `feat/channel-gate-analytics-gemini-fix`; based on current `main` commit `14b40890a6ef5a21987d71a17993b8404abea520`.
- **PR #2 status correction:** PR #2 was merged by the repository owner on 2026-12-26 at 20:17 UTC; merge commit `14b40890a6ef5a21987d71a17993b8404abea520`. The previous handoff file incorrectly described it as open/unmerged. The main branch now contains the Gemini-only/API pool/subscription/Unlimited/UI changes. No claim is made here that the latest code is deployed to Altare.
- **Files changed:** `src/ai/providers/gemini.js`, `tests/core.test.js`, `migrations/003_channel_gate_analytics.sql`, `src/bot/channel-gate.js`, `src/bot/handlers.js`, `src/bot/keyboards.js`, `src/bot/commands.js`, `src/index.js`.
- **Gemini fix:** `verifyGeminiKey` previously sent `Authorization: Bearer` to the native `/v1beta/models` endpoint. It now uses `x-goog-api-key`, while the existing OpenAI-compatible generation endpoint continues to use Bearer authentication. Test now asserts the correct verification header and absence of Authorization.
- **Channel gate:** Added additive Migration 003 for multiple required channels and per-user tracked join links. Owner commands: `/channels`, `/channeladd @channel https://t.me/channel`, `/channelremove ID`, `/channelstats [ID]`; legacy `/setchannel` now registers/disables a tracked channel. Owner panel's existing channel entry shows the list and summary. Each button points to Alfredo's `/join/:token` redirect; that route creates a one-member invite link and counts redirect opens. Telegram `chat_member` updates attribute actual joined member IDs/names to the channel. Webhook now requests `chat_member` updates.
- **Measurement limitation:** Telegram does not expose click totals for arbitrary direct `t.me/channel` links. Clicks here mean requests to Alfredo's tracked redirect URL, not unique humans. Attributed joins are counted only when Telegram sends a `chat_member` update containing the invite link Alfredo created; joins through unrelated/public links are not attributed.
- **Operational requirement:** Alfredo must be an administrator in every tracked channel with permission to invite users. If it is not, channel add is rejected or invite-link creation fails. Migration 003 is additive and has not been deployed to Altare.
- **Tests:** Not yet run in this branch; PR CI must run Node 24/PostgreSQL 17 and verify migration 003 plus existing tests. No live Gemini, Telegram invite, or webhook integration test has been performed.
- **Deploy:** NOT DEPLOYED.
- **Next:** Open PR, inspect CI and review the invite-link attribution flow; only after approval/merge should Altare auto-deploy be checked. Then verify `/health`, add a test channel, click its gate link, join with a second Telegram account, and check `/channelstats`.
- **Local sync:** After merge, user should run `git pull --rebase origin main` only if the local working tree is clean.


## 2026-12-26T20:27:22.620Z UTC (2026-12-26 22:27:22 EET Europe/Helsinki) — ChatGPT — تکمیل اصلاحات و تست‌های آمار کانال

- **Status:** APPLIED ON BRANCH; awaiting PR CI.
- **Branch:** `feat/channel-gate-analytics-gemini-fix`.
- **Files:** `src/bot/channel-gate.js`, `src/bot/handlers.js`, `src/ai/providers/gemini.js`, `tests/core.test.js`, `tests/integration.test.js`, `migrations/003_channel_gate_analytics.sql`.
- **Change:** لینک عضویت برای هر کاربر/کانال پایدار و یکتا شد؛ لینک دعوت یک‌بارمصرف با انقضای ۲۴ساعته ساخته و در صورت انقضا تمدید می‌شود؛ کلیک‌های تکراری ثبت می‌شوند؛ عضو واقعی از `chat_member.invite_link` نسبت داده می‌شود؛ از ثبت دوباره یک عضو برای یک کانال جلوگیری شده است. آمار کلی تعداد اعضا و فهرست حداکثر ۲۰ عضو در جزئیات کانال از هم جدا شده‌اند. حذف کانال، تنظیم قدیمی همان کانال را نیز خاموش می‌کند. مسیر ایجاد لینک در بررسی‌های مکرر عضویت از نوشتن بی‌دلیل در DB جلوگیری می‌کند.
- **Gemini verification:** HTTP 401 در بررسی غیرتولیدی به‌جای رد قطعی، `unknown` برمی‌گرداند تا کلید تازه‌ساخته‌شده یا موقتاً تأخیردار اشتباه رد نشود؛ 400 و 403 همچنان نامعتبر تلقی می‌شوند. تست واحد این رفتار را پوشش می‌دهد.
- **Tests added/updated:** تست واحد هدر `x-goog-api-key` و نبود Bearer در Models List؛ تست PostgreSQL برای Migration 003، ایجاد لینک دعوت، شمارش دو کلیک، ثبت یک عضو و تأیید عضویت. این تست‌ها هنوز در GitHub Actions اجرا نشده‌اند.
- **Deploy:** NOT DEPLOYED.
- **Next:** PR CI را بررسی کن؛ در صورت شکست، پیش از Merge اصلاح شود. پس از Merge، Migration 003 در Altare خودکار اجرا خواهد شد و باید لاگ آن و مسیرهای `/health`، `/setapi` و `/channelstats` بررسی شوند.
- **Local sync:** پس از Merge و فقط با Working Tree تمیز: `git pull --rebase origin main`.


## 2026-12-26T20:30:30.459Z UTC (2026-12-26 22:30:30 EET Europe/Helsinki) — ChatGPT — نتیجه CI برای PR #3

- **Status:** CI PASS; PR OPEN; NOT MERGED; NOT DEPLOYED.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/3
- **Head commit:** `4261647df37439bf5a9a2f3886244d22136c6011`.
- **Tests:** GitHub Actions run `52004358284`, Node.js 24، PostgreSQL 17: `npm run check` موفق؛ **38/38 PASS، 0 FAIL، 0 SKIPPED**. بررسی Syntax همه فایل‌های JS نیز در همان دستور موفق شد.
- **Fix after first CI attempt:** اجرای اول به‌علت newlineهای escape‌شده در تست `tests/core.test.js` شکست Syntax داشت؛ تست اصلاح شد و اجرای نهایی روی آخرین commit موفق است.
- **Scope:** اصلاح هدر اعتبارسنجی Gemini و رفتار HTTP 401، Migration 003، مدیریت چند کانال قفل، لینک‌های دعوت رهگیری‌شده، شمارش کلیک و ثبت عضو واقعی از Telegram `chat_member`.
- **Deploy:** عمداً انجام نشده است. Merge باعث Auto Deploy روی Altare و اجرای Migration 003 روی PostgreSQL زنده می‌شود.
- **Next:** پیش از Merge، از PostgreSQL در Altare بکاپ قابل بازیابی تهیه و تأیید شود؛ سپس PR #3 بازبینی و Merge شود. پس از Deploy، Migration log، `/health`، ثبت کلید Gemini و آمار یک کانال آزمایشی بررسی شود.
- **Local sync:** پس از Merge و تنها با Working Tree تمیز: `git pull --rebase origin main`.


## 2026-12-26T20:38:58.373Z UTC (2026-12-26 22:38:58 EET Europe/Helsinki) — ChatGPT — اصلاح تکمیلی مسیر اعتبارسنجی Gemini پس از Merge PR #3

- **Status:** APPLIED ON FOLLOW-UP BRANCH; awaiting PR #4 CI.
- **Main/PR status:** PR #3 was merged at `69ec7ea5436779fd16fe150c2b63b0899458c5d6`. The branch contained a follow-up correction not included in that merge.
- **Issue found:** The key verifier used `/v1beta/openai/models` while the code sent `x-goog-api-key`. That endpoint is not the native Models List route for which this header is documented. The previous response's path explanation was inaccurate.
- **Fix:** `MODELS_ENDPOINT` now points to `https://generativelanguage.googleapis.com/v1beta/models`; request uses `x-goog-api-key`. Chat generation remains on `/v1beta/openai/chat/completions` with Bearer authentication. Test now asserts the exact native endpoint and header.
- **Files:** `src/ai/providers/gemini.js`, `tests/core.test.js`, this log.
- **Tests:** No CI run has yet been confirmed for this follow-up two-file correction. PR #3's earlier 38/38 PASS does not cover this last endpoint-path change.
- **Deploy:** NOT DEPLOYED for this follow-up correction. PR #3 merge may already have triggered an Altare deploy; do not assume the verifier correction is live.
- **Next:** Open PR #4, wait for Node 24/PostgreSQL 17 CI to pass, then merge and confirm Altare deployment. Do not send API keys in chat.
- **Local sync:** User should sync main only after follow-up PR merge and only with a clean working tree.


## 2026-12-26T20:44:01.207Z (2026-12-26T22:44:01+02:00 Europe/Helsinki) — ChatGPT — افزودن منوی ساده مدیریت مدل‌های Gemini

- **Status:** IMPLEMENTED ON BRANCH; awaiting CI and review.
- **Branch:** `feat/gemini-model-manager`; based on merged PR #4 commit `04f7da4ceefc597cd9eae27fb58b8893226a4c49`.
- **PR #4 correction:** PR #4 has now been merged after its Node 24/PostgreSQL 17 CI run completed successfully. Its Gemini key-verification endpoint fix is included in this branch.
- **Change:** افزودن یک دکمه «مدل هوش مصنوعی» به پنل مالک و یک صفحه ساده با چهار انتخاب مجاز: Flash-Lite، Helium، Neon و Carbon. انتخاب مدل در جدول `global_settings` به‌صورت پایدار ذخیره می‌شود و در درخواست‌های بعدی به‌عنوان پیش‌فرض کل پلتفرم استفاده می‌شود. مدل سفارشی تعریف‌شده روی کلید یا درخواست همچنان اولویت خود را حفظ می‌کند.
- **Cost/access guardrails:** رابط فارسی تفاوت مدل اقتصادی، مدل عمومی و گزینه‌های پولی را روشن می‌کند. Neon و Carbon به پلن پولی Gemini API نیاز دارند. مدل‌های صوتی/تصویری و شناسه‌های منسوخ در فهرست انتخاب قرار نگرفته‌اند. دسترسی مدل همچنان به کلید و پروژه Google وابسته است.
- **Files:** `src/ai/models.js`, `src/ai/model-settings.js`, `src/ai/orchestrator.js`, `src/bot/keyboards.js`, `src/bot/handlers.js`, `tests/models.test.js`, this log.
- **Tests:** تست واحد برای فهرست allow-list و ترتیب اولویت انتخاب مدل اضافه شد. CI این شاخه هنوز اجرا نشده است؛ نتیجه‌ای اعلام نمی‌شود.
- **Database:** بدون Migration جدید؛ از جدول و کلید تنظیمات `global_settings.ai` موجود استفاده می‌شود.
- **Deploy:** NOT DEPLOYED. Merge به main باعث Auto Deploy در Altare می‌شود؛ پیش از تأیید `/health` و تست انتخاب مدل، زنده بودن قابلیت ادعا نمی‌شود.
- **Local sync:** پس از Merge و تنها با Working Tree تمیز: `git pull --rebase origin main`.


## 2026-12-26T20:46:03.414Z (2026-12-26T22:46:03+02:00 Europe/Helsinki) — ChatGPT — نتیجه CI اولیه PR #5

- **Status:** CI PASS on commit `cf31bc3c5bee6165ea28ddd49cebc25f383a0d86`; documentation-only follow-up now triggers a final branch check.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/5
- **Workflow:** GitHub Actions run `52006186836`, Node.js 24 and PostgreSQL 17 service container; `npm run check` completed successfully.
- **Tests:** **40/40 PASS, 0 FAIL, 0 SKIPPED**. This includes the new model allow-list and precedence tests plus the existing suite.
- **Warnings:** Existing deprecation warnings for the workflow actions' Node 20 metadata and Node's `punycode` dependency did not fail the run.
- **Merge/Deploy:** PR #5 remains open until the latest head check completes. NOT MERGED and NOT DEPLOYED at this log entry.
- **Next:** Confirm the final PR check, then merge and verify Altare deployment and Telegram owner-panel selection.
- **Local sync:** Only after merge and only if the local working tree is clean: `git pull --rebase origin main`.


## 2026-12-26T20:57:54.541Z (2026-12-26T22:57:54+02:00 Europe/Helsinki) — ChatGPT — کاتالوگ زنده Gemini، تست مدل، تشخیص خطای AI و خطاب طبیعی

- **Status:** IMPLEMENTED ON BRANCH; awaiting CI.
- **Branch:** `feat/live-gemini-catalog-and-diagnostics`; based on current main commit `7a4917e6c0ddd99da742c27b08b3ddfc90727d16` (which includes PR #5).
- **Dynamic model catalog:** مدل‌های ثابت قبلی جایگزین فهرست قابل بروزرسانی از مسیر رسمی OpenAI-compatible Gemini Models شدند: `GET https://generativelanguage.googleapis.com/v1beta/openai/models` با `Authorization: Bearer`. دریافت به تفکیک API Key سیستمی انجام و در `global_settings.ai.model_catalog` ذخیره می‌شود.
- **Owner UI:** صفحه مدل‌ها فهرست زنده، زمان آخرین بروزرسانی، وضعیت Keyها، مدل پیش‌فرض و تعداد کلیدهای دارای Model Override را نشان می‌دهد. فهرست صفحه‌بندی شده است و دکمه‌های «بروزرسانی فهرست» و «تست مدل فعال» دارد.
- **Selection safety:** انتخاب مدل جدید ابتدا با یک درخواست کوتاه واقعی آزمایش می‌شود؛ تنها در صورت موفقیت، مدل پیش‌فرض ذخیره می‌شود. در نتیجه انتخاب مدل غیرقابل‌استفاده مدل قبلی را خراب نمی‌کند. تست واقعی اندکی از سهمیه مدل مصرف می‌کند.
- **Model filtering:** مدل‌های غیرمتنی/غیرچتی مانند embedding، audio، speech، TTS، Live، تصویر و ویدئو از منوی چت حذف می‌شوند. شناسه‌ها محدود به طول امن برای Telegram callback هستند.
- **Per-key capability:** فهرست به تفکیک کلید نگه داشته می‌شود. کلید سیستمی‌ای که مدل انتخابی در پاسخ فهرست آن وجود ندارد، برای آن مدل امتحان نمی‌شود؛ کلیدهایی که هنگام دریافت فهرست قابل بررسی نبوده‌اند همچنان در مسیر عادی قابل امتحان هستند.
- **AI failure diagnostics:** فقط در گفت‌وگوی خصوصی مالک، پیام عمومی «هیچ مسیر AI جواب نمی‌دهد» با گزارش امن جایگزین می‌شود: مدل منتخب، تعداد کلیدهای فعال/نامعتبر/Cooldown، کدهای HTTP و اقدام پیشنهادی برای 400/401/403/404/429/5xx/Timeout. کلید API و متن کاربر نمایش داده نمی‌شود؛ سایر کاربران همان پیام عمومی را می‌بینند.
- **Natural invocation:** الگوهای خطاب فارسی/انگلیسی Alfredo گسترش یافتند (سلام/راستی/داداش/Hey/Hi، «نظرت؟»، «یه نگاه»، «کمک کن»، «can you»، پاسخ به پیام بات و mention). ذکر اتفاقی نام یا عباراتی مثل Alfredo sauce نباید trigger شود. این تشخیص قاعده‌محور است؛ تصمیم‌گیری معنایی از طریق مدل برای همه پیام‌های گروه فعال نشده تا مصرف و پاسخ‌های ناخواسته ایجاد نکند.
- **Files:** `src/ai/models.js`, `src/ai/model-settings.js`, `src/ai/model-catalog.js`, `src/ai/orchestrator.js`, `src/bot/keyboards.js`, `src/bot/handlers.js`, `src/personality/invocation.js`, `src/queue/worker.js`, `tests/models.test.js`, `tests/core.test.js`, this log.
- **Database:** بدون Migration جدید؛ فقط JSON تنظیمات موجود در `global_settings.ai` و جدول `ai_usage` استفاده می‌شوند.
- **Tests:** تست parser کاتالوگ زنده، حذف مدل‌های غیرچتی، انتخاب/اولویت مدل، تطبیق per-key و خطاب طبیعی افزوده/به‌روز شد. CI این شاخه هنوز اجرا نشده است؛ نتیجه‌ای اعلام نمی‌شود.
- **Deploy:** NOT DEPLOYED. علت واقعی اختلال فعلی در محیط زنده هنوز اثبات نشده؛ پس از Deploy، گزارش مالک باید کدهای خطای واقعی را مشخص کند. دسترسی مستقیم به دیتابیس Production یا Runtime Logs Altare در این مرحله نداریم.
- **Next:** Open PR, wait for Node.js 24/PostgreSQL 17 CI, fix any failures, then merge and verify Altare deployment and Telegram owner flow.
- **Local sync:** پس از Merge و تنها با Working Tree تمیز: `git pull --rebase origin main`.


## 2026-12-26T20:59:02.955Z (2026-12-26T22:59:02+02:00 Europe/Helsinki) — ChatGPT — نتیجه CI برای PR #6

- **Status:** CI PASS on commit `59c48fb2ed671edbe094dba023de31bfce586363`; PR #6 open pending merge.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/6
- **Workflow:** GitHub Actions run `52007683002`; Node.js 24 and PostgreSQL 17 service container; `npm run check` completed successfully.
- **Tests:** **42/42 PASS, 0 FAIL, 0 SKIPPED**. Includes live model catalog parsing/filtering, per-key catalog compatibility, model precedence and natural Alfredo invocation tests. PostgreSQL integration tests also passed.
- **Warnings:** Existing Node `punycode` deprecation, PostgreSQL local trust warning, and GitHub workflow action Node 20 metadata warning did not fail CI.
- **PR #5 correction:** PR #5 is merged on main at `7a4917e6c0ddd99da742c27b08b3ddfc90727d16`; the earlier entry saying PR #5 remained open was a point-in-time status and is now superseded.
- **Deploy:** PR #6 not merged at this log entry; no production deployment for the dynamic catalog/diagnostic change.
- **Next:** Merge PR #6 after confirming the green check, then verify Altare deploy and test owner flow with a real system key.
- **Local sync:** After merge and only with a clean working tree: `git pull --rebase origin main`.


## 2026-12-26T21:00:15.331Z (2026-12-26T23:00:15+02:00 Europe/Helsinki) — ChatGPT — ادغام PR #6

- **Status:** MERGED TO MAIN; production deployment not verified.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/6
- **Merge commit:** d27e5a77d7fafcf0e8690e80ed2876561c74d7b5.
- **CI:** Node.js 24 / PostgreSQL 17 run 52007683002 passed on source commit 59c48fb2ed671edbe094dba023de31bfce586363: **42/42 PASS, 0 FAIL, 0 SKIPPED**. The final docs-only commit 5b798d4c5224df931326beffe3cc917ab7900974 also passed workflow run 52007795870.
- **Files merged:** live Gemini model catalog, owner model settings UI, pre-save live model test, per-key catalog compatibility check, owner-only safe AI failure diagnostics, improved natural vocative detection and corresponding tests.
- **Deploy:** Merge to main may trigger Altare Auto Deploy. The health URL https://alfredo-ai.go.altare.global/health was not accessible from the available verification client; do not claim production health or Telegram live behavior yet.
- **Next:** Verify Altare deployment/runtime logs, then in Telegram /owner → «مدل هوش مصنوعی» → «بروزرسانی فهرست». Confirm the key count, select a model (it is tested before saving), and test a normal private message plus a group vocative.
- **Local sync:** User should only run git pull --rebase origin main after confirming the local working tree is clean.

## 2026-12-26T21:08:53.934Z (2026-12-26T23:08:53+02:00 Europe/Helsinki) — ChatGPT — اصلاح کامل کاتالوگ مدل‌های Gemini

- **Status:** IMPLEMENTED ON BRANCH; awaiting CI.
- **Branch:** `fix/native-gemini-full-model-catalog`; based on current main commit `aae4d1a52d3016678191188386278225ecf78d35`.
- **Correction to PR #6:** The prior implementation used `/v1beta/openai/models`, retained only a restricted set of IDs, omitted native model metadata and hid non-chat families entirely. It was not the complete catalog the user requested. This follow-up replaces that design.
- **Native model discovery:** Fetch every page from `GET /v1beta/models?pageSize=100[&pageToken=...]` using `x-goog-api-key`, following `nextPageToken` (up to 30 pages). The per-key catalog preserves Google `name`, `baseModelId`, `displayName`, `version`, `description`, input/output token limits, `supportedGenerationMethods`, thinking capability and version aliases.
- **Full visibility:** Keep all models returned by the Gemini API in the owner catalog, including embedding/audio/live/image/video model families. Deduplicate version aliases by `baseModelId`, which Google documents as the ID to pass to generation requests.
- **Selectable chat models:** Enable selection only when `supportedGenerationMethods` contains `generateContent`. Other model types remain visible with a locked/other-API label; they are not silently omitted or incorrectly selectable as text chat.
- **Native generation adapter:** Replace OpenAI-compatible Chat Completions generation with native `POST /v1beta/models/{baseModelId}:generateContent`, using `x-goog-api-key`, native `systemInstruction`, `contents` roles (`user`/`model`), `generationConfig`, candidates and `usageMetadata`. This allows the selected models to use the same API family that advertises their generateContent capability.
- **Owner UI:** Paginated full catalog (8 models per page); shows display name, model ID, version, capabilities, context/input and output token limits, and whether it is selectable for Alfredo text chat. Only selectable entries receive buttons. The selected model is tested with a short real request before saving.
- **Scope:** Catalog is the union of models exposed by the configured platform system Gemini API keys. Alfredo V2 remains Gemini-only as decided earlier; this does not add OpenRouter, Claude, OpenAI or other provider catalogs.
- **Tests:** Added native model metadata/deduplication/capability tests, pagination tests, native generation request/body/role conversion tests. CI not yet run.
- **Files:** `src/ai/models.js`, `src/ai/providers/gemini.js`, `src/ai/model-catalog.js`, `src/ai/model-settings.js`, `src/bot/keyboards.js`, `src/bot/handlers.js`, `tests/models.test.js`, `tests/core.test.js`, this log.
- **Database:** No migration. Reuses `global_settings.ai.model_catalog`, `default_gemini_model`, `api_credentials`, and `ai_usage`.
- **Deploy:** NOT DEPLOYED. Must pass Node.js 24/PostgreSQL 17 CI, merge, then verify Altare and Telegram with an active system key.
- **Local sync:** After merge only, and only if the local working tree is clean: `git pull --rebase origin main`.

## 2026-12-26T21:13:01.624Z (2026-12-26T23:13:01+02:00 Europe/Helsinki) — ChatGPT — نتیجه CI نهایی کاتالوگ بومی Gemini

- **Status:** Source implementation passed CI on current tested head `59278b5bd6ba1f06522fd4df9cbf7b1143abef2e`; docs-only follow-up will be checked separately.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/7
- **Workflow:** GitHub Actions run `52009319935`, Node.js 24 and PostgreSQL 17 service; `npm run check` completed successfully.
- **Tests:** **45/45 PASS, 0 FAIL, 0 SKIPPED**. Covers native generateContent request conversion, native Models List pagination, complete model metadata and version deduplication, and per-key selectable model capabilities.
- **Latest refinements on tested head:** selectable text models sort first; aliases show all known model versions; per-credential model mapping only includes models whose supportedGenerationMethods includes `generateContent`.
- **Merge/deploy:** PR #7 remains open as of this log entry; not deployed to Altare yet.
- **Next:** Verify final docs-only CI, merge PR #7, then verify runtime health and Telegram owner model catalog. Do not treat GitHub merge as proof of production deployment.
- **Local sync:** After merge only and only if local working tree is clean: `git pull --rebase origin main`.

## 2026-12-26T21:14:26.979Z (2026-12-26T23:14:26+02:00 Europe/Helsinki) — ChatGPT — ادغام کاتالوگ کامل Gemini (PR #7)

- **Status:** MERGED TO MAIN; production deployment not verified.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/7
- **Merge commit:** efbfe2ae135096d11d6e4d5626168b5f8d88bc1f.
- **CI:** Node.js 24 / PostgreSQL 17 run `52009319935` on implementation head `59278b5bd6ba1f06522fd4df9cbf7b1143abef2e`: 45/45 PASS. Final docs-only follow-up run `52009468202` on commit `787d7e767912f978898cd969a92b4a9aeac4f9ed`: 45/45 PASS. 0 failures, 0 skipped.
- **Change:** Complete native `GET /v1beta/models` catalog (pagination) with all API-returned models, display metadata, methods, token limits, versions/aliases. Non-chat models remain visible and locked; only `generateContent` is selectable. Native `generateContent` is now the runtime for chat as well.
- **Per-key safety:** Only store `generateContent` models in each key's selectable map; runtime does not route text-chat models to a key which does not list them as generateContent-capable. Test-before-save retained.
- **Deployment:** Merge to main may trigger Altare Auto Deploy. `https://alfredo-ai.go.altare.global/health` could not be verified using the available request client. Do not claim production health or Telegram live state until owner confirms deployment and actual Telegram refresh/test.
- **Next:** After Altare deploy, Telegram `/owner` → «مدل هوش مصنوعی» → «بروزرسانی فهرست کامل». Confirm total count / chat count, select a text model (real test before save), then check normal private reply and group invocation. Keep other model families visible but locked for text chat.
- **Local sync:** User should only run `git pull --rebase origin main` after confirming the local working tree is clean.

## 2026-12-26T21:34:22.893Z (2026-12-26T23:34:22 EET Europe/Helsinki) — ChatGPT — بازگردانی تجربهٔ انتخاب ارائه‌دهنده و فهرست مدل‌ها از بی‌معرفتی

- **Status:** WORK IN PROGRESS on branch `fix/restore-provider-model-picker`; no production change yet.
- **Reason / product decision:** The owner explicitly superseded the earlier Gemini-only model-selection decision. The current live owner screen is not useful when Gemini catalog discovery fails and does not match the simple provider → paginated model list → select-one flow in the earlier `Haj3in/bi-marefati-worker` project.
- **Source reference:** `bi-marefati-stage35.mjs` in the old repository. The reference picker used an OpenRouter text/free model catalog, a small ManageIt list, a Gemini model catalog, one selectable model per row, an active checkmark, 8-item pagination, refresh and back navigation.
- **Planned implementation:** Restore the simple owner-only provider/model picker in Alfredo; keep the already-tested native Gemini API, add OpenRouter and ManageIt adapters with optional platform secrets, test a chosen model before saving, and preserve existing scoped Gemini credentials as scoped overrides. Do not copy Cloudflare KV/Worker-specific storage or group ownership mechanics into PostgreSQL Alfredo.
- **Branch base:** current `main` at deployment head `f8d36236cf309a5e2e26fc4d1445110c65a00d75`.
- **Next:** Implement provider catalog, provider-aware settings/orchestration, concise picker UI, Altare environment documentation and tests; run `npm run check` / CI before opening and merging a PR.
- **Deploy:** NOT DEPLOYED. Altare's currently confirmed live version remains `f8d3623` until a reviewed code change is merged and a new successful deployment is confirmed.
- **Local sync:** No local-tree status is known. Do not ask the user to pull until local changes are checked.


## 2026-12-26T21:38:30.240Z (2026-12-26T23:38:30 EET Europe/Helsinki) — ChatGPT — پیاده‌سازی انتخاب‌گر سادهٔ مدل و بازگردانی چند ارائه‌دهنده

- **Status:** IMPLEMENTED ON BRANCH; awaiting CI / PR review.
- **Branch:** `fix/restore-provider-model-picker`; based on deployed main head `f8d36236cf309a5e2e26fc4d1445110c65a00d75`.
- **Source behavior restored:** The legacy `Haj3in/bi-marefati-worker` picker presented provider choices first, then one model per row, active checkmark, 8-model pages, previous/next, refresh and back navigation. The old OpenRouter list used the public models endpoint, retained free text-chat models and the `openrouter/free` router; ManageIt used its 7-item curated list; Gemini had its own live catalog.
- **Alfredo owner UI:** Replaced the verbose Gemini diagnostic/catalog screen with a concise platform-owner provider picker and paginated model list. Provider choices: OpenRouter, ManageIt and Google Gemini. Only the current provider/model receives a checkmark. The model list is one button per row, 8 per page, with refresh and provider-back navigation.
- **Runtime:** Added OpenRouter and ManageIt chat-completion adapters, optional `OPENROUTER_API_KEY` / `MANAGEIT_API_KEY` environment secrets, platform-wide provider/model settings in existing `global_settings.ai`, and provider-aware orchestration. Existing private/group Gemini credentials remain scoped overrides; selected hosted provider is attempted before platform Gemini fallback. Gemini continues using the native Models List and native `generateContent` implementation from PR #7.
- **Selection safety:** A selected model is tested with a short real request before platform settings are updated. OpenRouter model listing is public (no key required to display); actual use requires `OPENROUTER_API_KEY`. ManageIt list is the previous 7-model catalog; actual use requires `MANAGEIT_API_KEY`. Gemini selection still requires a selectable native model and active system Gemini key.
- **Storage / migrations:** Provider choice and model IDs are stored in the existing PostgreSQL `global_settings.ai` JSON setting. No schema migration was added. OpenRouter catalog cache is also stored there, not Cloudflare KV.
- **Files:** `src/ai/model-definitions.js`, `src/ai/model-picker.js`, `src/ai/providers/openrouter.js`, `src/ai/model-settings.js`, `src/ai/orchestrator.js`, `src/config/env.js`, `src/bot/keyboards.js`, `src/bot/handlers.js`, `.env.example`, `docs/ALTARE_APP_HOSTING_FA.md`, `tests/model-picker.test.js`, this log.
- **Tests:** Added coverage for free text-chat OpenRouter filtering, the legacy ManageIt list, provider buttons, one-row model list pagination/checkmark, and OpenRouter/ManageIt request routing. CI has not yet run; no pass claim is made yet.
- **Deploy:** NOT DEPLOYED. User confirmed the currently live Altare commit is still `f8d3623`. This branch must pass CI, merge to main, then be deployed by Altare before Telegram verification.
- **Next:** Open PR, run Node.js 24/PostgreSQL 17 CI, fix failures, merge only when green, then check Altare Live SHA and test provider → model selection in Telegram. User must add optional hosted-provider secrets in Altare before selecting OpenRouter or ManageIt as the runtime provider.
- **Local sync:** User's local working tree is unknown; do not advise pulling until it is checked for local modifications.


## 2026-12-26T21:42:53.687Z (2026-12-26T23:42:53 EET Europe/Helsinki) — ChatGPT — CI سبز و بازبینی نهایی PR #8

- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/8
- **Previously tested head:** `d909a9cc2f74d6df61c3ffbb46c22608de7266f3`; GitHub Actions run `52012762772` completed successfully on Node.js 24 / PostgreSQL 17: **50/50 PASS, 0 FAIL, 0 SKIPPED**.
- **Additional cleanup:** Removed the obsolete `DEFAULT_AI_PROVIDER` row from Altare guide; provider is stored in the existing PostgreSQL `global_settings.ai` setting. Preserved optional hosted-provider secrets documentation.
- **Latest branch commit after docs cleanup:** the docs-only follow-up will be checked by CI before merge.
- **Review:** PR reports mergeable; latest code was reviewed for provider selection, Telegram callbacks, model ID validation, hosted route, Gemini native route and user/group Gemini key isolation.
- **Deploy:** NOT MERGED / NOT DEPLOYED at this log entry. Current Altare production stays on `f8d3623` until PR #8 is merged and Altare confirms a successful new deploy.
- **Next:** Confirm CI for the docs-cleaned PR head; merge only if green; then confirm Altare Live SHA and Telegram model picker. Add `OPENROUTER_API_KEY` and/or `MANAGEIT_API_KEY` via Altare Secrets before using those providers.
- **Local sync:** User's local working tree is unknown; do not advise a pull until it is checked.


## 2026-12-26T21:44:11.263Z (2026-12-26T23:44:11 EET Europe/Helsinki) — ChatGPT — ادغام PR #8، بازگردانی انتخاب‌گر مدل‌های بی‌معرفتی

- **Status:** MERGED TO MAIN; Altare production deployment not yet verified.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/8
- **Merge commit:** `0f0868088ec051845f8e740298cb19965e151775` (squash merge).
- **CI:** GitHub Actions run `52012933355` on code-equivalent branch commit `0dbf7e166ca258fd285b631d7c09544091712758`, Node.js 24 / PostgreSQL 17: **50/50 PASS, 0 FAIL, 0 SKIPPED**. The only commit after the tested code/docs was this coordination-log update.
- **Delivered:** Owner-only provider selector then simple one-model-per-row list, checkmark for the saved model per provider, 8 models per page, previous/next, refresh and back to providers. Providers are OpenRouter, ManageIt and Google Gemini. OpenRouter free text-chat catalog is loaded from the legacy public models API and cached in PostgreSQL; ManageIt uses the same seven models as the legacy Bi-Marefati picker; Gemini retains Alfredo's native Models List / generateContent adapter.
- **Runtime:** Platform provider/model selection is persisted in `global_settings.ai`; private/group Gemini key scopes stay isolated and retain priority. OpenRouter and ManageIt require Altare Secrets `OPENROUTER_API_KEY` and `MANAGEIT_API_KEY` respectively to test/run. Selection is tested before saving. No schema migration.
- **Files:** `src/ai/model-definitions.js`, `src/ai/model-picker.js`, `src/ai/providers/openrouter.js`, `src/ai/model-settings.js`, `src/ai/orchestrator.js`, `src/config/env.js`, `src/bot/keyboards.js`, `src/bot/handlers.js`, `.env.example`, `docs/ALTARE_APP_HOSTING_FA.md`, `tests/model-picker.test.js`, this log.
- **Deploy:** Merge to main may trigger Altare Auto Deploy. At this log entry, Altare Live SHA has not been confirmed; the user must verify a new successful deployment of commit `0f08680` (or later main commit). Do not claim Telegram UI is updated until that is confirmed.
- **Next:** Verify Altare deployment logs; add the optional OpenRouter/ManageIt secrets directly in Altare if those providers are to be used; reopen `/owner` and test provider → model selection. No API key should be sent in chat.
- **Local sync:** User's local working tree is unknown. Do not instruct `git pull` until local changes are checked; safe sync after a clean working tree is `git pull --rebase origin main`.


## 2026-12-27T03:42:12.583Z (2026-12-27T05:42:12 EET Europe/Helsinki) — ChatGPT — اصلاح اتصال کلید Gemini و لینک عضویت مستقیم تلگرام

- **Status:** WORK IN PROGRESS on branch `fix/gemini-key-connect-and-telegram-channel-links`; no production change.
- **Reported defects:** API keys copied from Google AI Studio do not connect; mandatory-channel buttons open Alfredo's external `/join/<token>` URL instead of the channel's own Telegram link, even though membership checking and channel title are correct.
- **Source findings:** `verifyGeminiKey` reduced Google responses to `valid/invalid/unknown` and treated every HTTP 403 as an invalid key without reading Google's error payload. Bare-key detection only covered a narrow character set. In `checkChannelMembership`, pending channels were assigned `getChannelJoinUrl(...)`, which intentionally returns `PUBLIC_BASE_URL/join/<token>`; this is the exact source of the external button URL.
- **Planned correction:** Preserve Google's structured status/error code, distinguish invalid key from 401 authentication, 403 project/API access, 429 quota, network and 5xx failures; accept current AI Studio key forms (`AIza...`, `AQ....`) in both direct-paste and `/geminikey` flows; only report a key as connected after a successful Gemini API check. For channel buttons, return validated `https://t.me/...` / `https://telegram.me/...` saved channel URLs directly; retain membership checks. Add regression tests for both issues.
- **Branch base:** current `main` after PR #8 provider picker merge and its coordination log.
- **Next:** Implement provider error parsing and key-input handling, direct Telegram channel URLs, regression tests; run Node.js 24 / PostgreSQL 17 CI. Open a PR and merge only after green CI.
- **Deploy:** NOT DEPLOYED. Altare live status must be checked after merge; do not claim the fixes are active in Telegram until deployment and live tests are confirmed.
- **Secrets:** Never request or print the user's actual Gemini API key. Redact keys in all provider error messages and logs.
- **Local sync:** Local working-tree status is unknown; do not suggest pulling until checked.


## 2026-12-27T03:48:28.345Z (2026-12-27T05:48:28 EET Europe/Helsinki) — ChatGPT — اصلاح کامل‌تر مسیر Gemini و لینک عضویت

- **Status:** IMPLEMENTED ON BRANCH; awaiting CI.
- **Gemini key input:** Added a shared validator for legacy `AIza...` and new Google AI Studio `AQ....` authentication-key formats, including direct-paste and `/geminikey` input. The AQ dot prefix and URL-safe characters are covered by regression tests.
- **Gemini verification:** Replaced the previous one-status check with a structured result. It now fetches all pages of the native `GET /v1beta/models` catalog (up to 30 pages), distinguishes invalid key / authentication / access denied / quota / timeout / network / server failures, then attempts a tiny real native `generateContent` call using one of the returned text-capable models. A key is only saved and reported connected after generation succeeds; the user's actual key is redacted from errors.
- **Project access handling:** HTTP 403 no longer permanently marks a credential invalid. It places the affected credential or shared project credentials into a temporary cooldown, since a project/API restriction does not prove that the key string itself is malformed. HTTP 401 still marks invalid credentials.
- **Mandatory-channel buttons:** Root cause confirmed: pending channel entries were assigned Alfredo's tracking URL returned by `getChannelJoinUrl`, not the stored Telegram link. The user-facing buttons now use a validated direct `https://t.me/...` or `https://telegram.me/...` URL. Membership is still checked with Telegram `getChatMember`; the old tracked invite route remains in place for other existing flows but is no longer used as the join button.
- **Broken-link safety:** External/insecure links are rejected from Telegram button data; if membership is required but no valid Telegram URL exists, the gate remains active and does not silently show the normal start menu.
- **Files:** `src/ai/key-input.js`, `src/ai/key-pool.js`, `src/ai/providers/gemini.js`, `src/bot/channel-links.js`, `src/bot/channel-gate.js`, `src/bot/keyboards.js`, `src/bot/handlers.js`, `tests/gemini-key-and-channel-links.test.js`, updated `tests/core.test.js`, this log.
- **Regression tests:** Legacy `AIza` and new `AQ.` formats; paginated model discovery; real text generation before key success; invalid-key vs 403 project denial; 401/429/5xx/network classification; direct Telegram channel URL and rejection of external tracking URLs; mandatory gate remains locked when a saved link is malformed. CI not yet run; no pass claim is made.
- **Deploy:** NOT DEPLOYED. Branch must pass Node.js 24 / PostgreSQL 17 CI, merge, then Altare must deploy before Telegram behavior can be called fixed.
- **Next:** Open PR, confirm latest head CI green, merge if green, then check Altare Live SHA and run one redacted AI Studio key through the new verify-and-generate test and one non-member user through the mandatory channel flow. Never ask the user to paste a key into chat.
- **Local sync:** User's local working tree is unknown; do not advise `git pull` until local changes are checked.


## 2026-12-27T03:52:24.279Z (2026-12-27T05:52:24 EET Europe/Helsinki) — ChatGPT — ادغام PR #9، اصلاح Gemini و لینک عضویت مستقیم

- **Status:** MERGED TO MAIN; Altare deployment and Telegram live test not yet verified.
- **PR:** https://github.com/Haj3in/alfredo-ai-v2/pull/9
- **Merge commit:** `aac30fff9f3a888e5b48870b5773ab082c26980c` (squash merge).
- **CI:** GitHub Actions run `52053056878` on tested branch head `dac47a985b65ace8139bc5d030bcf535dce0c2a7`, Node.js 24 / PostgreSQL 17: **57/57 PASS, 0 FAIL, 0 SKIPPED**.
- **Gemini key fix:** accepts legacy `AIza...` and new Google AI Studio `AQ....` strings in direct paste and `/geminikey`. Uses native `x-goog-api-key`, paginates Models List (100/page, up to 30 pages), tests a short actual `generateContent` request on a model returned for the same key, and stores only after that succeeds. Error responses preserve Google's code/message for invalid key, 401 authentication, 403 project access, 429 quota, 5xx, timeout and network. Actual key values are redacted. A 403 no longer permanently marks a credential invalid; it enters temporary cooldown.
- **Mandatory join fix:** previously pending channels used Alfredo's `/join/<token>` tracking URL. They now use the validated stored `https://t.me/...` or `https://telegram.me/...` channel URL directly. Telegram `getChatMember` verification remains unchanged. If a link is invalid, the gate remains active and does not silently let the user through.
- **Files:** `src/ai/key-input.js`, `src/ai/key-pool.js`, `src/ai/providers/gemini.js`, `src/bot/channel-links.js`, `src/bot/channel-gate.js`, `src/bot/keyboards.js`, `src/bot/handlers.js`, `tests/gemini-key-and-channel-links.test.js`, updated `tests/core.test.js`, this log.
- **Deploy:** Merge to main may trigger Altare Auto Deploy. Altare Live SHA and Telegram behavior have not been independently confirmed. Do not tell the owner the fixes are live until Altare reports a successful deployment of `aac30ff` or later and Telegram tests pass.
- **Next:** Verify Altare deployment/runtime log; have the owner test `/geminikey` in Telegram with the key pasted privately (never send the key in chat here). Then check an unjoined test account sees a direct `t.me` button and can pass `gate:verify` after joining.
- **Local sync:** User's local working tree is unknown; do not advise `git pull` until local changes are checked. After confirming clean, use `git pull --rebase origin main`.


## 2026-12-27T03:57:08.821Z (2026-12-27, 05:57:08 Europe/Helsinki) — ChatGPT — تشخیص دقیق محدودیت جغرافیایی Gemini

- **Status:** IMPLEMENTED ON BRANCH; awaiting CI and PR review. No production deployment.
- **Observed failure:** Google returned HTTP 400 / `FAILED_PRECONDITION` with `User location is not supported for the API use.` This is a regional/account/IP eligibility rejection, not evidence that an `AQ.` key is malformed.
- **Code change:** Gemini verification now classifies this exact Google response as `location_unsupported` whether it occurs during Models List or the real `generateContent` probe. The Telegram explanation no longer tells the owner to re-check the key format; it points to the Google account region and Altare egress IP. The Google error code/message remain visible, and the key is not stored.
- **Regression coverage:** Added tests for location rejection at both Models List and generateContent stages, ensuring it is not classified as an invalid key.
- **Important limitation:** This code change improves diagnosis only. It cannot override Google's regional restrictions or repair an incorrectly geolocated Altare egress IP. Google developer-forum reports recommend checking server egress IP, trying another supported-region IP/network or IPv4/IPv6 path, and reporting IP misclassification to Google/hosting provider.
- **Security:** A Gemini API key was pasted into chat and must be revoked/rotated by the owner. It was not used, stored, or copied into project files.
- **Next:** CI must pass before merge. Then deploy and retest using a newly rotated key entered only in Alfredo's private Telegram chat. If the same error remains, investigate Altare outbound IPv4/IPv6 and Google IP geolocation; do not keep regenerating keys.
- **Local sync:** User's local working tree is unknown; do not advise pulling until it is checked.


## 2026-12-27T03:59:25.702Z (2026-12-27, 05:59:25 Europe/Helsinki) — ChatGPT — اصلاح شکست CI در استخراج کد خطای Gemini

- **CI failure:** PR #10 run `52053632409` failed at `tests/gemini-key-and-channel-links.test.js:77`. 57/58 tests passed. The only failing assertion expected Google code `FAILED_PRECONDITION` from the generateContent path but received local fallback `LOCATION_UNSUPPORTED`.
- **Root cause:** `requestGemini` wraps Google's JSON response in a `ProviderError` string (`Gemini HTTP 400: { ... }`). `parseGoogleError` attempted to JSON.parse the entire prefixed string, so it could not recover Google's canonical status. The Models List path stripped its prefix first, which is why the companion test passed.
- **Fix:** `parseGoogleError` now extracts the embedded JSON object from a prefixed ProviderError message before parsing. This preserves Google's status and message consistently in both API stages.
- **Validation:** Added no new behavior beyond the failing assertion; rerunning the full CI is required. Do not merge until the latest head passes all tests.
- **Deploy:** No production deployment. Altare state is unchanged.


## 2026-12-27T04:04:22.491Z (2026-12-27, 06:04:22 Europe/Helsinki) — ChatGPT — تشخیص IP خروجی Altare برای Gemini

- **Context:** PR #10 merged successfully and its corrected CI run passed. The reported Google error remains an external location/eligibility failure; parser changes only improve classification and cannot change Google's decision.
- **New diagnostic:** When the Platform Owner tests a Gemini key in private chat and Google returns `location_unsupported`, Alfredo performs a key-free lookup from the running Altare process using `https://ipwho.is/`. The owner-only Telegram response shows the observed public egress IP, country code, region/city, ISP/organization and ASN. This lets us compare the server's outbound network with Google's supported-region list and hosting network records.
- **Privacy:** The geo lookup sends no Gemini key. Its result is shown only in the Platform Owner's private chat and is not logged or persisted. Lookup failure is handled safely.
- **Policy note:** Google's Additional Terms effective March 23, 2026 state that API Clients made available to users in the EEA, Switzerland or UK must use Paid Services. For Gemini API, Paid Services means the Cloud Project has an active billing account. This is a separate compliance condition from IP geolocation and should be checked for a public bot.
- **Regression tests:** Added successful geo-response parsing and safe-unavailable handling. CI required before merge.
- **Deploy:** Not deployed until PR passes and Altare's Live commit is confirmed.
- **Security:** The previously pasted key remains compromised and must be revoked. Do not copy it into Altare, GitHub or diagnostics. A newly generated key should be entered only in Alfredo private chat after deployment.


## 2026-12-27T04:45:34Z (2026-12-27, 06:45:34 Europe/Helsinki) — Claude — واسطهٔ اختیاری Gemini (Cloudflare relay)

- **Evidence:** تست مستقل A/B: models و generateContent از Cloudflare هر دو 200 (B با cf-placement=remote-IAD). ثبت کلید از Altare (23.109.214.189, AS7979) همچنان FAILED_PRECONDITION. فرض: همان کلید تازه. علت محتمل: مسیر خروجی Altare.
- **Change:** پوشهٔ `relay/` (Worker محدود با توکن، بدون log)؛ متغیرهای `GEMINI_RELAY_URL` و `GEMINI_RELAY_TOKEN`. خالی = رفتار قبلی. بدون migration.
- **Untested:** مسیر واقعی Altare → relay → Google هنوز آزمایش نشده.
- **Risk:** کلید و متن چت از Worker عبور می‌کند؛ محدودیت منطقه‌ای شرایط استفادهٔ Google برطرف نمی‌شود.
- **Status:** PR باز، بدون merge تا تأیید حسین.


## 2026-12-27T05:00:13Z (2026-12-27, 07:00:13 Europe/Helsinki) — Claude — رفع شکست build در Altare

- **Failure:** `npm run check` در Altare با متغیرهای `GEMINI_RELAY_*` اجرا می‌شود؛ تست مسیر مستقیم در `tests/core.test.js` از محیط می‌خواند و رد می‌شد. نسخهٔ قبلی همچنان در حال اجرا بود.
- **Fix:** تست، route مستقیم را صریح می‌دهد. کد ربات تغییری نکرد.
- **Validation:** محلی، ۴۹/۴۹ (بدون integration) با و بدون متغیرهای relay.


---

## Change Log — 2026-12-27 (Europe/Helsinki) — ChatGPT — Group interaction recovery (PR pending)

**Branch:** `fix/group-interaction-and-token-caps`

**Scope:** Restore group invocation detection and simplify group settings; add owner-configurable output token caps.

**Changes committed on the feature branch:**
- Invocation detection now checks Telegram `mention` and `text_mention` entities, reply-to-bot numeric ID, natural Persian/Latin vocatives, and caption entities. Telegram UTF-16 offsets are handled with JavaScript string slicing.
- Group message intake now handles text and caption-bearing messages rather than text-only updates.
- Direct mention/reply and automatic participation are separate switches. The legacy `ai_enabled` value is migrated into `mention_enabled` via `004_group_mention_toggle.sql`; automatic participation retains its own opt-in, 7% chance and daily/cooldown controls.
- Group settings are restricted to the user recorded as the group binder, plus Platform Owner. The group menu exposes profile, politeness intensity, memory, auto participation, and mention/reply controls.
- `my_chat_member` updates can register the adding administrator as initial group owner without overwriting an existing owner; webhook allowed updates include this update type.
- Added persistent `global_settings.ai_token_caps` values for private and group output limits, owner menu controls, and `/tokencap private|group N` for custom values. Defaults: private 512, group direct 400; automatic group replies remain capped at 128 or the lower owner-set group cap.
- Scoped output caps are passed through the queue and orchestrator to Gemini, OpenRouter, and ManageIt; quota reservation estimates use the same effective output cap.
- Added focused Telegram invocation tests.

**Known operational prerequisite:** For ordinary group messages and automatic participation, Telegram BotFather Privacy Mode must be disabled or the bot must have sufficient group permissions. Mention/reply may still arrive while Privacy Mode is enabled, but normal messages will not.

**Validation status:** Automated CI and live Telegram group test are pending. Do not deploy or merge until CI passes and group behavior is tested in a real test group. No production secrets or database values were changed.


### Validation update — 2026-12-27 08:31 Europe/Helsinki

- Renumbered the new schema migration to `004_group_mention_toggle.sql` so it follows the existing migration sequence.
- Added PostgreSQL integration coverage for independent private/group token caps, persistence, invalid values, owner token-cap menu rendering, and binder-only group setting changes.
- Corrected two issues found during CI: JavaScript syntax in the username fallback and owner command registration, then adjusted the group settings heading to preserve existing integration expectations.
- Final GitHub Actions run #53 on the current PR head: **72 passed, 0 failed, 0 skipped** (Node.js 24, PostgreSQL 17).
- **Not yet performed:** live Telegram group test, BotFather Privacy Mode verification, production deployment. PR #15 remains Draft and unmerged.


### Behavior and memory correction — 2026-12-27 09:16 Europe/Helsinki — ChatGPT

- **Unfiltered personality:** Tightened the unfiltered profile: default one-sentence punchline for jokes/banter, direct entry without filler or explaining the joke, and freer natural Persian profanity in friendly banter. Longer answers remain available when the request genuinely needs information or analysis.
- **Memory capture:** Expanded private-chat automatic extraction for occupation, education, work, interests, preferences, projects, and explicit “remember this” phrasing. Capture is based only on the user's own message; a persistence failure does not produce a false confirmation.
- **Memory retrieval:** Stable context/project facts are prioritized in the long-term memory context and /memory listing. The system prompt now distinguishes recent conversation history from persisted long-term memories and tells Alfredo not to claim an item is remembered unless it appears in the supplied memory block. Disabled memory is described as disabled, not as an empty store.
- **Group invocation:** Added Persian spelling variants and natural lead-ins for Alfredo vocatives; added regression cases for “الفردو خوبی؟”, Latin “Alfredo خوبی؟”, long messages beginning with Alfredo, and non-vocative incidental mentions.
- **Tests:** Added tests/memory-extractor.test.js and expanded tests/group-invocation.test.js. The relevant extraction and invocation cases were manually exercised in Node and passed. The full npm run check suite has not been run on this head; GitHub reports no workflow run/status for the latest commit.
- **Operational caveat:** If Alfredo still does not receive a plain-text group message such as “الفردو خوبی؟”, verify BotFather /setprivacy is set to Disable (or make Alfredo a group admin). Telegram requires removing and re-adding the bot after changing Privacy Mode. This is a Telegram delivery setting; application code cannot process an update Telegram never sends.
- **Status:** PR #15 remains Draft and unmerged. No production deployment or database migration was performed.

## 1405-10-07T05:17:08Z — Codex — Personality migration

- Replaced the existing five profiles with the complete Stage 35 definitions, including descriptions, frequency guidance, instructions and all five independent 0–5 levels.
- The selected profile and its levels are now included in the existing model prompt path.
- Files: src/personality/profiles.js, tests/personality-profiles.test.js, tests/core.test.js, docs/PROJECT_COORDINATION.md.
- Validation: focused profile tests 2/2 passed. Node.js 24.24.0 npm run check: 63 passed, 0 failed, 1 skipped (PostgreSQL integration requires TEST_DATABASE_URL). No deployment or merge performed.

## 1405-10-07T05:17:44Z — Codex — Adaptive response guidance

- Added task-specific guidance for greetings, banter, simple questions, education, research, technical work, complex analysis and emotional conversations.
- Files: src/personality/profiles.js, tests/personality-profiles.test.js, docs/PROJECT_COORDINATION.md.
- Validation: focused tests 3/3 passed. Node.js 24.24.0 npm run check: 64 passed, 0 failed, 1 skipped (PostgreSQL integration, TEST_DATABASE_URL unset). No deployment.


## 1405-10-07T05:20:41Z — Codex — Targeted conversation moderation

- Added deterministic detection of repeated bot-directed insults, with a warning and 2/5/10-minute chat-and-user scoped mutes persisted in PostgreSQL. Commands remain available. Queued replies check mute state before loading context or reserving quota.
- Files: migrations/005_targeted_conversation_mutes.sql, src/bot/targeted-spam*.js, src/bot/handlers.js, src/queue/worker.js, tests/targeted-spam.test.js, tests/integration.test.js, this document.
- Validation: focused policy tests 3/3 passed. Node.js 24.24.0 npm run check: 67 passed, 0 failed, 1 skipped (PostgreSQL integration). Database-backed scope and queued-reply tests are written and await a test database. No deployment.


## 1405-10-07T05:24:22Z — Codex — Persistent memory diagnosis

- Reproduced the private Telegram handler → extractor → PostgreSQL → /memory → later prompt path with «من تریدرم» on a disposable PostgreSQL 17 database. The path passed and private facts were absent from group and other-user context.
- The reported production failure could not be reproduced locally. Its root cause remains unconfirmed. Previously, automatic save errors were silently swallowed. Added content-free error-code diagnostics while preserving the no-false-confirmation behavior.
- Files: src/memory/extractor.js, tests/integration.test.js, this document. No additional extraction patterns were introduced.
- Validation: PostgreSQL integration 21/21 passed, including simulated save failure. Node.js 24.24.0 npm run check: 88 passed, 0 failed, 0 skipped.

## Roadmap — Telegram response formatting

- Plan selective headings and bold text, readable paragraphs, code blocks, links and quotations for educational and research replies.
- Choose Telegram HTML, MarkdownV2 or Message Entities as appropriate. Handle escaping and message-length limits correctly. Implementation is deferred.

## 1405-10-07T05:24:44Z — Codex — Final validation

- Reviewed the combined diff and recorded the Telegram formatting roadmap. No merge or deployment was performed.
- Validation environment: Node.js 24.24.0 and disposable PostgreSQL 17.12. Full npm run check: 88 passed, 0 failed, 0 skipped before final documentation-only update.
- Remaining verification: live Telegram behavior and the original production memory report.

## 1405-10-07T05:39:20Z — Codex — AI-assisted private memory learning

- Adapted the Nazgol handoff's structured reply and evidence-based memory suggestions to Alfredo's existing provider and PostgreSQL pipeline. Private replies can propose up to two durable facts from the current user message. No additional model call is made.
- Validated evidence against the current message, rejected sensitive content and unsupported categories, and skipped duplicates. Group conversations do not collect personal memories. Existing deterministic capture remains available.
- Files: src/memory/learned-facts.js, src/memory/repository.js, src/queue/worker.js, tests/learned-facts.test.js, tests/integration.test.js, this document.
- Validation: Node.js 24.24.0 and disposable PostgreSQL 17.12, npm run check: 92 passed, 0 failed, 0 skipped. Live provider and Telegram behavior remain unverified. No deployment performed.
## 2026-12-28T06:06:06Z — Codex — Conversation cooldown after repeated spam

- Seven targeted insults or narrow argument-bait phrases within 60 seconds trigger one playful reply followed by a scoped 2/5/10-minute cooldown. Seven identical non-question messages within 30 seconds also trigger cooldown. Ordinary disagreement and commands remain available.
- Repeat detection stores a message fingerprint and window in PostgreSQL. Queued replies already check the active cooldown before AI work.
- Files: migrations/006_conversation_repeat_window.sql, src/bot/targeted-spam-policy.js, src/bot/targeted-spam.js, src/bot/handlers.js, tests/targeted-spam.test.js, tests/integration.test.js, this document.
- Validation: Node.js 24 and PostgreSQL 17, npm run check: 90 passed, 0 failed, 0 skipped. Live Telegram behavior has not been tested. No merge or deployment performed.

## 2026-12-28T06:06:06Z — Codex — Telegram AI response formatting

- Converted model Markdown headings, emphasis, lists, links and code into escaped Telegram HTML. Long replies split with balanced tags. The model is guided to use occasional context-appropriate emoji.
- Files: src/bot/format-ai-response.js, src/queue/worker.js, src/personality/profiles.js, tests/format-ai-response.test.js, this document.
- Validation: Node.js 24 and PostgreSQL 17, npm run check: 93 passed, 0 failed, 0 skipped. Telegram live rendering remains unverified. No deployment performed.


## 2026-12-28T08:53:47+02:00 — Claude — Private Mode فاز ۱ (کنترل دسترسی و جداسازی)

- **Status:** APPLIED ON BRANCH; awaiting review/merge
- **Commit/Branch:** `feat/private-mode-foundation`
- **Files:** `migrations/007_private_mode.sql`، `migrations/rollback/007_private_mode.down.sql`، `src/private-mode/`، `src/bot/{handlers,commands}.js`، `src/queue/worker.js`، `src/ai/orchestrator.js`، `src/memory/*`، `src/quotas/manager.js`، `src/admin/owner-service.js`، `src/database/repository.js`، `tests/`، `README.md`، `docs/ARCHITECTURE_FA.md`
- **Change:** کلید سراسری و allowlist؛ فرمان‌های مالک؛ مسیریابی پی‌وی؛ بررسی مجدد در Worker؛ scope، سهمیه و تنظیمات مستقل.
- **تصمیم‌های اجرایی:** سقف سراسری سهمیه مشترک مانده؛ مخزن اشتراکی و تبلیغات در پروفایل خصوصی خاموش‌اند؛ قفل کانال و block و ضداسپم مثل قبل اعمال می‌شوند؛ فرمان‌های حافظه روی پروفایل فعال همان لحظه کار می‌کنند.
- **Tests:** `npm run check` محلی، Node 22 و PostgreSQL 16 یک‌بارمصرف: 106/106 PASS، 0 skipped (پیش از تغییر 97/97). CI (Node 24/PostgreSQL 17) روی PR بررسی شود. تماس زنده Telegram/Gemini تست نشده.
- **Deploy:** NOT DEPLOYED — هیچ migration روی production اجرا نشده.
- **Next:** بازبینی PR؛ Backup پیش از merge (شاخه main خودکار deploy می‌شود و migration 007 را اجرا می‌کند). `/usage` هنوز سهمیه `private_user` را نشان نمی‌دهد. هشدار rollback در `ARCHITECTURE_FA.md`.
- **Local sync:** `git fetch origin && git switch feat/private-mode-foundation && git pull`


## 2026-12-28T08:59:43+02:00 — Claude — رفع محدودیت‌های Private Mode فاز ۱

- **Status:** APPLIED ON BRANCH; awaiting review/merge
- **Commit/Branch:** `feat/private-mode-foundation`، PR #19
- **Files:** `migrations/007_private_mode.sql` و rollback آن، `src/private-mode/settings.js`، `src/{ai,bot,queue,quotas,database,admin}`، `tests/integration.test.js`، مستندات
- **Change:** جایگزین تصمیم‌ها و محدودیت‌های ورودی قبلی: سقف سراسری جدا (`private_global`)؛ پیام خصوصی فقط Gemini؛ تنظیم لحن مستقل؛ `/usage` پروفایل فعال؛ نوع job مستقل `ai_reply_private` برای جلوگیری از اجرای عمومی پس از rollback. Migration 007 ویرایش شد چون هنوز merge یا روی production اجرا نشده بود.
- **Tests:** `npm run check` محلی، Node 22 و PostgreSQL 16: 109/109 PASS، 0 skipped. تماس زنده Telegram/Gemini تست نشده.
- **Deploy:** NOT DEPLOYED
- **Next:** بازبینی PR، Backup، سپس merge؛ تست زنده با دو حساب. اگر محیط آزمایشی migration قبلی 007 را اجرا کرده، باید از نو ساخته شود.
- **Local sync:** `git pull` روی همین شاخه.


## 2026-12-28T09:16:53+02:00 — Claude — رفع race بین revoke و نوشتن داده خصوصی

- **Status:** APPLIED ON BRANCH; awaiting review/merge
- **Commit/Branch:** `feat/private-mode-foundation`، PR #19
- **Files:** `src/private-mode/{lock,service,settings}.js`، `src/memory/{repository,extractor}.js`، `src/queue/worker.js`، `src/bot/handlers.js`، `src/database/repository.js`، `tests/integration.test.js`، `docs/ARCHITECTURE_FA.md`
- **Change:** بررسی grant و نوشتن خصوصی در یک transaction زیر advisory lock؛ تغییر دسترسی و حذف حساب همان قفل را انحصاری می‌گیرند. یافته بازبینی ChatGPT؛ همان مشکل در `/remember`، تنظیم لحن، `/forget` و `/clearhistory` هم رفع شد. بدون تغییر schema یا provider routing.
- **Tests:** `npm run check` محلی، Node 22 و PostgreSQL 16: 113/113 PASS. بدون قفل یا بدون بررسی داخل transaction، تست‌های جدید FAIL می‌شوند. ۱۵ اجرای تکراری `node --test` بدون شکست.
- **Deploy:** NOT DEPLOYED
- **Next:** بازبینی مجدد. خارج از تضمین این تغییر: پیام در حال ارسال به Telegram یا Provider، و متن job که ممکن است هم‌زمان با revoke صف شود (اجرا نمی‌شود و با claim پاک می‌شود).
- **Local sync:** `git pull` روی همین شاخه.


## 2026-12-28 — ChatGPT — Private Mode فاز ۲ (شخصیت و سیاست پاسخ‌گویی)

- **Status:** IMPLEMENTED ON FEATURE BRANCH; awaiting CI and review
- **Scope:** مسیر شخصیت خصوصی از شخصیت عمومی جدا شد؛ سیاست صداقت، شایعه/گمانه‌زنی مشروط، حریم خصوصی، محتوای بزرگسالانه مجاز، ایمنی سایبری/نظامی و prompt-injection به prompt خصوصی اضافه شد.
- **Files:** `src/private-mode/personality.js`, `src/queue/worker.js`, `tests/private-personality.test.js`.
- **Compatibility:** پنج پروفایل و prompt عمومی بدون تغییر؛ تنظیمات خصوصی موجود همچنان منبع tone هستند.
- **Limits:** Research Mode در این فاز موتور وب‌گردی نیست و مدل نباید ادعای جست‌وجوی انجام‌نشده کند. محدودیت‌های Provider قابل دور زدن نیستند.
- **Validation:** تست‌های جدید اضافه شدند؛ اجرای CI روی PR لازم است. این محیط امکان اجرای محلی تست Node/PostgreSQL پروژه را ندارد.
- **Deploy:** NOT DEPLOYED — PR همچنان Draft و بدون merge باقی می‌ماند.


## 2026-12-28 — ChatGPT — Private Mode فاز ۳ (حافظه خصوصی)

- **Status:** IMPLEMENTED ON FEATURE BRANCH; awaiting CI and review
- **Scope:** خواندن حافظه بلندمدت، خلاصه گفتگو و تاریخچه خصوصی اکنون با همان grant معتبر و advisory shared lock بررسی می‌شود؛ لغو دسترسی بین enqueue و خواندن context مانع خواندن داده خصوصی توسط job قدیمی می‌شود.
- **Files:** `src/memory/repository.js`, `src/memory/context.js`, `src/queue/worker.js`, `src/bot/handlers.js`, `tests/integration.test.js`.
- **Existing behavior retained:** حافظه خصوصی و عمومی همچنان scope جدا دارند؛ /remember، /memory، /forget و /clearhistory در محدوده پروفایل فعال عمل می‌کنند؛ لغو دسترسی داده‌ها را حذف نمی‌کند.
- **Tests:** تست integration برای رد خواندن با grant نامعتبر/تهی و پذیرش grant معتبر اضافه شد. اجرای CI روی آخرین commit لازم است.
- **Deploy:** NOT DEPLOYED — PR همچنان Draft و بدون merge باقی می‌ماند.

## 2026-12-28 — ChatGPT — Private Mode فاز ۴ (Vision Engine، مرحله اول)

- **Status:** IMPLEMENTED ON FEATURE BRANCH; awaiting CI and review
- **Scope:** دریافت عکس‌های معمول Telegram در پی‌وی با Private Mode فعال؛ انتخاب نسخه باکیفیت عکس؛ صف‌کردن فقط شناسه فایل و فراداده؛ دانلود تصویر در Worker؛ ارسال متن و تصویر به Gemini با `inlineData`.
- **Security:** قابلیت فقط در مسیر Private Mode و بعد از grant معتبر قابل استفاده است؛ مسیر گروه و پروفایل عمومی تغییر نکرده؛ حجم فایل به ۱۰ MiB محدود شده؛ محتوای تصویر یا URL دارای Bot Token در لاگ ثبت نمی‌شود؛ تصویر در دیتابیس/صف به‌صورت باینری ذخیره نمی‌شود.
- **Files:** `src/bot/handlers.js`, `src/queue/worker.js`, `src/ai/providers/gemini.js`, `tests/core.test.js`.
- **Validation:** تست واحد برای حفظ متن و inline image در بدنه Gemini اضافه شد؛ CI روی آخرین commit باید اجرا و تأیید شود.
- **Limitations:** فعلاً Telegram photo messages؛ ارسال تصویر به‌صورت document، چندتصویری، OCR تخصصی/ساختاریافته و vision در گروه خارج از این مرحله‌اند. کیفیت و فرمت تصویر به نسخه‌ای که Telegram به‌عنوان photo ارائه می‌کند محدود است.
- **Deploy:** NOT DEPLOYED — PR همچنان Draft؛ هیچ migration یا تغییر Production انجام نشده.


## 2026-12-28 — ChatGPT — Private Mode فاز ۵ (Research & Rumor Mode، مرحله اول)

- **Status:** IMPLEMENTED ON `feat/private-research-mode`; awaiting CI and live validation.
- **Base:** شاخه از `main` پس از Merge شدن PR #19 ساخته شد. هیچ تغییری مستقیماً روی `main` اعمال نشده است.
- **Scope:** اتصال opt-in به Google Search grounding رسمی Gemini برای درخواست‌های پژوهشی صریح در Private Mode؛ متن پاسخ همراه با عنوان/URL منابع و عبارات جست‌وجوی واقعی برگشتی از `groundingMetadata` ارائه می‌شود.
- **Private-only:** فلگ جست‌وجو فقط از Worker خصوصی به Orchestrator/Gemini منتقل می‌شود. پیام‌های عمومی و گروهی و مکالمه خصوصی عادی جست‌وجو را فعال نمی‌کنند.
- **Prompt:** تقویت ارزیابی منبع، استقلال شواهد، تفکیک اطلاعات تأییدشده/گزارش تأییدنشده/شایعه/تحلیل و مرزبندی prompt injection برای محتوای وب.
- **Files:** `src/ai/providers/gemini.js`, `src/ai/orchestrator.js`, `src/queue/worker.js`, `src/private-mode/personality.js`, `tests/core.test.js`, `docs/PRIVATE_MODE_SPEC_FA.md`.
- **Tests:** تست واحد برای روشن‌نشدن جست‌وجو در حالت عادی و فعال‌شدن `googleSearch` با درخواست صریح اضافه شد. CI هنوز باید اجرا شود؛ تست زنده Gemini/Google Search انجام نشده است.
- **Limitations:** تشخیص درخواست پژوهشی فعلاً کلیدواژه‌ای است؛ پشتیبانی و هزینه/سهمیه Google Search به مدل و پروژه Gemini بستگی دارد. مرور چندمرحله‌ای صفحات، اعتبارسنجی مستقل ناشر و استناد دقیق درون‌متنی در این مرحله نیست.
- **Deploy/Merge:** هیچ Merge یا Deploy جدیدی انجام نشده؛ PR فاز ۵ باید جداگانه بررسی شود.


## 2026-12-28 — ChatGPT — Private Mode فاز ۶ (Model Manager، مرحله اول)

- **Status:** IMPLEMENTED ON `feat/private-model-manager`; CI pending.
- **Base:** branched from `feat/private-research-mode`; Phase 5 remains in the ancestry.
- **Scope:** private-only preferred Gemini model and up to three ordered fallback models; owner-only `/privatemodel` command; additive migration 008; orchestrator tries candidates in order; unit tests cover candidate ordering and validation.
- **Isolation:** worker passes model preferences only for private profile. Public/group routing and platform model settings are unchanged. Existing private restriction against hosted/shared providers remains.
- **Validation:** CI pending. No production migration, merge, or deploy.
- **Next:** verify the workflow; then add provider/model catalogue refresh and usage/cost dashboard as separate increments.


### Phase 6 follow-up — image-aware private research

- Private photo input continues through Gemini Vision.
- Added a tested research-intent helper so explicit image lookup requests can enable Google Search grounding while ordinary photo analysis stays vision-only.
- No reverse-image-search provider was added; identification relies on Gemini Vision plus grounded web search.
- Changes are isolated to the private request path; public and group behavior remains unchanged.


## 2026-12-28 — ChatGPT — Phase 6 follow-up: private model catalogue and live test

- Added Owner-only `/privatemodel list`, `/privatemodel list refresh`, and `/privatemodel test MODEL` commands in the private chat.
- Model selection now validates the preferred model and up to three fallbacks against the current selectable Gemini text-generation catalogue; unknown and non-text models are rejected.
- The live test uses one eligible system Gemini credential and a minimal request; API keys are not displayed or logged by this feature.
- Added unit tests for valid, unknown, non-text and empty-catalogue selections.
- Validation: tests added; GitHub Actions status must be checked on the new head. No production migration, merge, or deploy.
