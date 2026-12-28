# معماری Alfredo AI V2

## اصول طراحی

- Modular Monolith روی Node.js؛ فعلاً بدون پیچیدگی Microservice.
- هویت مالک پلتفرم فقط از `BOT_OWNER_ID` در محیط سرور؛ بدون قابلیت تغییر مالک از طریق بات.
- User، Group، Group Owner و Group Admin نقش‌های مستقل دارند.
- حافظه خصوصی و حافظه گروهی Scope مستقل دارند؛ حافظه خصوصی هیچ کاربری وارد Prompt گروه نمی‌شود.
- Providerها و کلیدها قابل تعویض‌اند؛ کلید شخصی فقط در Scope همان صاحب مصرف می‌شود.
- محدودیت‌ها در سمت PostgreSQL با تراکنش و قفل اتمیک اعمال می‌شوند.

## مسیر پیام

1. Telegram Webhook با secret بررسی می‌شود.
2. Update ID در `processed_updates` Deduplicate می‌شود.
3. هویت و وضعیت Block کاربر بررسی می‌شود.
4. برای Private، قفل عضویت کانال اعمال می‌شود؛ Owner از قفل مستثناست.
5. برای Group، گروه باید با `/bind` متصل شده باشد و قابلیت AI روشن باشد.
6. Reply به پیام خود Alfredo، Mention یا خطاب طبیعی به نام Alfredo تشخیص داده می‌شود.
7. برای مشارکت خودجوش، نمونه‌گیری ۷٪، سقف ۱۰ تلاش روزانه و Cooldown سه‌دقیقه‌ای اعمال می‌شود؛ مدل می‌تواند `[[NO_REPLY]]` برگرداند.
8. Context از تاریخچه و حافظه همان Scope ساخته می‌شود.
9. سهمیه روزانه و RPM برای Global، User، Group و Member-in-Group رزرو می‌شود.
10. ترتیب کلیدهای Gemini: کلید شخصی/گروهی، سیستمی، سپس مخزن اشتراکی.
11. سهمیه با تعداد توکن گزارش‌شده یا برآورد محافظه‌کارانه نهایی می‌شود.
12. پاسخ ارسال و تاریخچه به‌روزرسانی می‌شود؛ تبلیغ فقط در صورت فعال بودن و پس از موفقیت پاسخ بررسی می‌شود.

## حافظه

- خصوصی: `scope_type=private`, `scope_id=telegram_user_id`.
- گروهی: `scope_type=group`, `scope_id=telegram_chat_id`.
- تاریخچه: حداکثر ۶ رفت‌وبرگشت اخیر (۱۲ ردیف پیام کاربر/دستیار) خوانده می‌شود.
- وقتی تعداد ردیف‌های گفتگو از ۳۰ بیشتر شود، ردیف‌های قدیمی‌تر به خلاصه Extractive با سقف ۱۸۰۰ کاراکتر فشرده می‌شوند و ۱۲ ردیف اخیر (۶ رفت‌وبرگشت) باقی می‌مانند.
- حافظه بلندمدت به ۲۰ مورد برای هر Scope محدود است و در هر درخواست حداکثر ۱۲ مورد بازیابی می‌شود.
- ثبت خودکار فقط برای نشانه‌های صریح در پی‌وی فعال است؛ حافظه گروهی از دستور `/remember` و با اجازه مدیر گروه ثبت می‌شود.
- داده حساس مثل رمز، API Key، CVV، کد ملی و نشانی دقیق رد می‌شود. کاربر `/clearhistory` را برای پاک‌کردن تاریخچه و `/deleteaccount` را برای حذف داده‌های خصوصی دارد.

## Private Mode (فاز ۱: کنترل دسترسی)

مشخصات کامل: [PRIVATE_MODE_SPEC_FA.md](PRIVATE_MODE_SPEC_FA.md). پیش‌فرض خاموش است.

- دسترسی فقط در `src/private-mode/service.js` تصمیم‌گیری می‌شود: مالک (`BOT_OWNER_ID`) یا کاربر فعال allowlist، کلید سراسری روشن، و فقط پی‌وی.
- هر فعال‌سازی یک شماره grant تازه می‌سازد. job خصوصی با نوع `ai_reply_private`، `profile=private` و همان grant صف می‌شود. Worker پیش از خواندن context، رزرو سهمیه، هر تلاش Provider و هر تکه ارسال دوباره بررسی می‌کند. در صورت عدم تطابق، job بی‌صدا کنار گذاشته می‌شود و به مسیر عمومی برنمی‌گردد. فعال‌سازی مجدد، job قدیمی را زنده نمی‌کند.
- هر نوشتن خصوصی (حافظه، تاریخچه، تنظیمات و حذف‌ها) با بررسی grant در **یک transaction** و زیر advisory lock اشتراکی انجام می‌شود (`withPrivateGrant`). تغییر دسترسی و حذف حساب همان قفل را انحصاری می‌گیرند؛ پس revoke یا منتظر commit نوشتن جاری می‌ماند، یا نوشتن آن را می‌بیند و رد می‌شود. بعد از بازگشت فرمان revoke هیچ داده خصوصی‌ای با grant قدیمی نوشته نمی‌شود.
- Scope حافظه و تاریخچه: `private_mode` (در کنار `private` که همان پی‌وی پروفایل عمومی است). `/memory`، `/remember`، `/forget` و `/clearhistory` روی پروفایلی عمل می‌کنند که پی‌وی همان لحظه به آن مسیریابی می‌شود. `/deleteaccount` هر دو را حذف می‌کند.
- سهمیه کاملاً جدا: `private_user` برای هر کاربر و `private_global` برای سقف کل پروفایل خصوصی (`/quota private_user ID ...` و `/quota private_global platform ...`). سقف کل مصرف پلتفرم در بدترین حالت جمع دو سقف است. `/usage` پروفایل فعال را نشان می‌دهد.
- تنظیمات: در `private_mode_settings`؛ `/settings` در حالت فعال همین را تغییر می‌دهد و `user_settings` خوانده نمی‌شود.
- پیام خصوصی فقط به Gemini می‌رود (کلید شخصی یا سیستمی)؛ OpenRouter، ManageIt، مخزن اشتراکی و تبلیغات در این پروفایل استفاده نمی‌شوند.
- لاگ و `jobs.last_error` برای job خصوصی فقط کد خطا را ثبت می‌کنند.

فرمان‌های مالک (فقط پی‌وی): `/privatemode status|on|off`، `/privateadd ID`، `/privateremove ID`، `/privateuser ID on|off`، `/privateusers`.

**Rollback:** کد قبل از Private Mode نوع `ai_reply_private` را نمی‌شناسد، پس job منتظر را اجرا نمی‌کند و بعد از چند تلاش `failed` می‌شود. متن آن تا پاک‌سازی ۳۰روزه در جدول `jobs` می‌ماند؛ برای حذف فوری: `DELETE FROM jobs WHERE job_type='ai_reply_private';`. برگشت کامل schema (مخرب): `migrations/rollback/007_private_mode.down.sql`.

## چرا KV و D1 استفاده نمی‌شوند؟

KV و D1 به Cloudflare وابسته‌اند. چون Runtime جدید روی VPS است، منطق ذخیره‌سازی روی PostgreSQL بازنویسی شده است. این کار مصرف KV را صفر می‌کند و Queryها، تاریخچه، حافظه، صف، کلیدها و سهمیه‌ها را در یک دیتابیس تراکنشی نگه می‌دارد. PostgreSQL جایگزین قابلیت‌های مورد استفاده KV و D1 است؛ این مهاجرت به معنی انتقال خودکار داده‌های زنده قدیمی از Cloudflare نیست.

## چرخش Gemini

- هر کلید Gemini باید `project_ref` داشته باشد.
- چند کلید از یک Project سهمیه مشترک دارند.
- با 429، تمام کلیدهای ثبت‌شده همان Project وارد Cooldown مشترک می‌شوند.
- پس از اتمام Cooldown، کلیدها دوباره قابل انتخاب‌اند.
- خطای احراز هویت، کلید مشخص را Invalid می‌کند.
- خطای شبکه/Timeout و 502/503/504 Cooldown کوتاه دارد.
- کلیدهای اشتراکی سقف روزانه مستقل و رزرو اتمیک دارند و با Flag `shared_api_pool_enabled` (پیش‌فرض خاموش) کنترل می‌شوند.
- OpenRouter غیرفعال است؛ کلیدهای قدیمی آن رمزنگاری‌شده و `disabled` باقی مانده‌اند.

## نقش‌ها و دسترسی

- Platform Owner: مدیریت کل سرویس، API Pool، سهمیه، قفل کانال، پیام همگانی و تبلیغات.
- User: حساب، تنظیمات، حافظه و API شخصی.
- Group Owner: کاربری که `/bind` را در گروه به‌عنوان ادمین اجرا می‌کند.
- Group Admin: کنترل قابلیت‌های گروه، از جمله لحن، AI و حافظه مشترک.

## اجزای ذخیره‌سازی

- `users`, `telegram_groups`, `group_members`: هویت و نقش‌ها.
- `user_settings`, `group_settings`, `global_settings`: تنظیمات.
- `api_credentials`: کلید رمزنگاری‌شده و وضعیت Provider.
- `quota_policies`, `quota_buckets`, `quota_minute_buckets`, `quota_reservations`: سهمیه و رزرو.
- `conversations`, `conversation_summaries`, `memories`: حافظه.
- `jobs`, `processed_updates`: صف و Deduplication.
- `ai_usage`: مصرف و خطاهای Provider.
- `broadcasts`, `broadcast_recipients`: پیام همگانی.
- `ad_campaigns`, `ad_delivery_counters`: تبلیغات و آمار.

## محدودیت‌های Alpha

- برای اولین استقرار فقط یک Replica از Bot اجرا شود؛ هماهنگی نرخ پیام همگانی بین چند Replica هنوز پیاده‌سازی نشده است.
- تست PostgreSQL واقعی و Telegram Sandbox هنوز باید اجرا شود.
- Summary فعلی Extractive و کم‌هزینه است؛ خلاصه‌سازی AI و Vector Retrieval در این نسخه پیاده نشده است.
- پنل مالک از Inline Keyboard و دستورهای مالک استفاده می‌کند؛ پنل وب در این فاز وجود ندارد.
