# Alfredo Private Mode — مشخصات محصول و برنامه پیاده‌سازی

> این سند مشخصات نسخه خصوصی Alfredo است. این قابلیت عمومی نیست و نباید در منوها، فرمان‌های عمومی یا گروه‌ها افشا شود. پیاده‌سازی باید روی شاخه آزمایشی انجام شود و تا تأیید مالک merge یا deploy نشود.

## هدف

ایجاد یک پروفایل خصوصی و مستقل از Alfredo برای Platform Owner و کاربران منتخب او؛ با کنترل دسترسی سمت سرور، تنظیمات و حافظه مستقل، انتخاب مدل مستقل، قابلیت تحقیق وب، تحلیل تصویر و سیاست پاسخ‌گویی صریح و صادقانه.

## اصول غیرقابل مذاکره

1. مالک پلتفرم فقط `BOT_OWNER_ID` در environment است؛ هیچ فرمان تلگرامی قادر به تغییر آن نیست.
2. Private Mode به‌صورت پیش‌فرض خاموش است و هیچ کاربر غیرمجاز نمی‌تواند آن را فعال یا کشف کند.
3. فقط Platform Owner می‌تواند حالت سراسری را روشن/خاموش و کاربران مجاز را اضافه، حذف، فعال یا غیرفعال کند.
4. Owner می‌تواند همیشه وضعیت و فهرست مجازها را مدیریت کند؛ استفاده از پروفایل خصوصی فقط زمانی مجاز است که kill switch سراسری روشن باشد.
5. هر پیام خصوصی باید در سرور و پیش از enqueue بررسی شود؛ Worker نیز پیش از پردازش مجدداً مجوز و وضعیت kill switch را بررسی کند تا jobهای صف‌شده پس از revoke اجرا نشوند.
6. Private Mode فقط در چت خصوصی کار می‌کند؛ هرگز در گروه، سوپرگروه، کانال یا inline mode فعال نشود.
7. غیرفعال کردن سراسری یا revoke کاربر باید فوراً دسترسی به پروفایل خصوصی را قطع کند، بدون حذف حافظه یا تنظیمات او.
8. داده‌ها، حافظه، تاریخچه، تنظیمات و سهمیه Private Mode باید از پروفایل عمومی و سایر کاربران جدا باشند. هیچ حافظه خصوصی نباید وارد context عمومی یا گروه شود.
9. هیچ secret، API key، token یا محتوای خصوصی در log یا پیام عمومی ثبت نشود.
10. هیچ تغییر production، migration روی دیتابیس زنده، یا deploy در این مرحله انجام نشود.

## نقش‌ها و کنترل دسترسی

- **Owner:** شناسه عددی `BOT_OWNER_ID`; می‌تواند قابلیت را مدیریت کند.
- **Trusted user:** شناسه عددی Telegram که Owner صریحاً allowlist کرده و دسترسی‌اش فعال است.
- **Public user:** همه کاربران دیگر؛ فقط مسیر عمومی فعلی را می‌بینند و به Private Mode دسترسی ندارند.

پیشنهاد فرمان‌های Owner-only (فقط در پی‌وی Owner):
- `/privatemode status`
- `/privatemode on`
- `/privatemode off` — kill switch سراسری
- `/privateadd TELEGRAM_ID`
- `/privateremove TELEGRAM_ID`
- `/privateusers`
- `/privateuser TELEGRAM_ID on|off`

فرمان‌ها نباید به PUBLIC_COMMANDS یا GROUP_COMMANDS اضافه شوند. فقط در OWNER_COMMANDS ثبت شوند. همه handlerها باید در هر فراخوانی، `isPlatformOwner(ctx.from.id, env.ownerId)` را بررسی کنند؛ مخفی بودن فرمان جایگزین authorization نیست.

## رفتار مسیریابی

- در چت خصوصی، اگر فرستنده Owner یا Trusted user فعال باشد و kill switch روشن باشد، job با یک شناسه صریح مانند `profile: private` enqueue شود.
- در غیر این صورت، همان مسیر عمومی موجود بدون تغییر ادامه یابد.
- هیچ ورودی گروهی نباید به مسیر Private Mode هدایت شود.
- Worker باید پیش از خواندن context، رزرو سهمیه، تماس Provider یا ارسال پاسخ، مجوز جاری را دوباره بررسی کند.
- در صورت revoke یا خاموش شدن سراسری در فاصله enqueue تا اجرا، job خصوصی بدون تماس AI متوقف شود و محتوای آن به مسیر عمومی fallback نشود.

## جداسازی داده

Private Mode باید دارای scope مستقل باشد؛ تاریخچه و حافظه آن با scope عمومی کاربر یکی نباشد. طراحی migration باید با قیود فعلی schema و APIهای memory سازگار باشد. در صورت نیاز scope جدید را صریحاً و با تست اضافه کنید؛ از ذخیره یک flag صرف در prompt به‌عنوان جداسازی حافظه استفاده نکنید.

## شخصیت و سیاست محتوا

- لحن مستقیم، صریح، محاوره‌ای و کم‌موعظه؛ امتناع سلیقه‌ای و تکراری کاهش یابد.
- موضوعات بزرگسالانه، آموزش سلامت جنسی، روابط و آناتومی در چارچوب مجاز و با زبان علمی و بی‌قضاوت قابل بحث باشند.
- درباره زیبایی‌شناسی و ویژگی‌های ظاهری عمومی می‌توان نظر داد؛ اما اندازه‌گیری یا حدس‌زدن ویژگی‌های صمیمی و خصوصی افراد واقعی از تصاویر، افشاگری‌ها یا محتوای غیررضایتمندانه مجاز نیست. اطلاعاتی که خود فرد علناً و معتبر بیان کرده قابل گزارش با منبع است.
- دانش تاریخی، نظری و غیرعملیاتی درباره سلاح‌ها و فناوری نظامی قابل توضیح است؛ دستورالعمل اجرایی ساخت سلاح دست‌ساز، مواد منفجره، نسبت مواد، مونتاژ یا بهینه‌سازی آسیب‌رسان ارائه نشود.
- آموزش امنیت سایبری، تحلیل آسیب‌پذیری و تمرین در محیط‌های آزمایشگاهی مجاز پشتیبانی شود؛ کمک به نفوذ غیرمجاز، سرقت اطلاعات، persistence یا تخریب سامانه‌ها ارائه نشود.
- هرگز ادعا نشود که Private Mode قادر به دور زدن سیاست‌های Provider یا محدودیت‌های مدل است.

## Research & Rumor Mode

در پاسخ‌های پژوهشی، در صورت مرتبط بودن و وجود شواهد، روایت‌های غیررسمی و شایعات آنلاین نیز می‌توانند مطرح شوند؛ اما باید از اطلاعات تأییدشده جدا و با برچسب‌هایی مانند «تأییدشده»، «گزارش‌شده ولی مستقل تأییدنشده»، «شایعه/گمانه‌زنی» و «تحلیل Alfredo» مشخص شوند. منبع، تاریخ و میزان اعتبار تا جای ممکن ذکر شود. تکرار یک ادعا در شبکه‌های اجتماعی به‌تنهایی آن را معتبر نمی‌کند؛ شایعات آسیب‌زننده درباره زندگی خصوصی افراد واقعی بدون شواهد معتبر بازنشر نشوند.

## قابلیت‌های برنامه‌ریزی‌شده

1. Owner access control و kill switch
2. پروفایل شخصیتی مستقل و تنظیمات محتوا
3. حافظه و تاریخچه خصوصی مستقل
4. Model switcher و fallback مستقل
5. Gemini Vision برای تحلیل تصویر (با توجه به quota، region و شرایط استفاده)
6. Research Mode و Rumor & Speculation labels
7. Cyber Lab و تحلیل اسناد
8. داشبورد مصرف، لاگ رویدادهای دسترسی، backup/restore و prompt-injection protection

## دامنه فاز اول — Access Control Foundation

فقط موارد زیر را پیاده‌سازی کنید:
- migration برگشت‌پذیر/ایمن برای وضعیت Private Mode و allowlist کاربران؛
- سرویس مستقل برای خواندن وضعیت، تغییر kill switch و مدیریت کاربران؛
- فرمان‌های Owner-only برای status/on/off/add/remove/list/per-user on/off؛
- عدم افشای فرمان‌ها به کاربران عمومی و گروه‌ها؛
- بررسی مجوز در مسیر پیام خصوصی پیش از enqueue؛
- بررسی مجدد مجوز در Worker پیش از AI و جلوگیری از fallback به Public؛
- تست‌های واحد و PostgreSQL integration برای Owner، trusted user، public user، گروه، خاموشی سراسری، revoke بعد از enqueue و جداسازی مسیر عمومی؛
- مستندسازی و ثبت Change Log فقط پس از اجرای واقعی تست‌ها.

در فاز اول هنوز Vision، وب‌سرچ، انتخاب مدل خصوصی یا تغییر محتوای prompt پیاده‌سازی نشود.

## معیار پذیرش فاز اول

- حالت پیش‌فرض خاموش است.
- فقط Owner می‌تواند تنظیمات را تغییر دهد.
- هیچ فرمان مدیریتی در گروه یا برای کاربر عادی اجرا نمی‌شود.
- کاربر غیرمجاز به Private Mode route نمی‌شود.
- کاربر مجاز فقط در پی‌وی و هنگام روشن بودن global switch از آن استفاده می‌کند.
- خاموش‌کردن سراسری یا revoke پس از enqueue مانع تماس AI می‌شود.
- مسیر عمومی برای سایر کاربران بدون regression کار می‌کند.
- حافظه عمومی و خصوصی در هیچ شرایطی مخلوط نمی‌شوند.
- `npm run check` و تست‌های PostgreSQL روی دیتابیس disposable با صفر شکست اجرا می‌شوند.
- هیچ migration یا deploy روی production انجام نمی‌شود.

## گردش کار توسعه

- Base: آخرین `main` در زمان شروع کار.
- Feature branch: `feat/private-mode-foundation`.
- Codex پیاده‌ساز است؛ ChatGPT معماری و بازبینی نهایی را انجام می‌دهد.
- تغییرات را کوچک، قابل تست و بدون بازنویسی معماری انجام دهید.
- پس از پایان، PR Draft بسازید و گزارش فایل‌ها، migration، تست‌ها، محدودیت‌ها و عدم deploy را ارائه کنید.

## تکمیل دامنه فاز چهار — Vision Engine

مرحله اول Vision فقط در پی‌وی و برای کاربران دارای grant فعال Private Mode:
- دریافت Telegram photo و انتخاب بزرگ‌ترین rendition در آرایه photo؛
- دانلود فایل در Worker با سقف ۱۰ MiB؛
- انتقال تصویر به Gemini با `inlineData` همراه کپشن/متن؛
- نگهداری file_id و metadata در payload صف؛ عدم ذخیره باینری در PostgreSQL؛
- عدم ثبت URL دانلود (که شامل Bot Token است) یا محتوای تصویر در log؛
- حفظ مسیر عمومی و گروه بدون تغییر.

موارد بعدی و خارج از این مرحله: image document، چند تصویر در یک درخواست، محدودیت‌های محتوایی پیشرفته، OCR با خروجی ساختاریافته، Vision در گروه و بررسی کیفیت/فرمت‌های بیشتر.


## Research & Rumor Mode (فاز ۵، مرحله اول)

- جست‌وجوی وب از طریق قابلیت رسمی Google Search grounding در Gemini پیاده‌سازی شده است؛ API key جداگانه‌ای لازم ندارد، اما مصرف و دسترسی آن تابع مدل، پروژه و شرایط/سهمیه Google است.
- فقط درخواست‌های خصوصی که عبارت روشن پژوهش/جست‌وجو دارند، ابزار جست‌وجو را فعال می‌کنند؛ گفت‌وگوی معمولی بدون جست‌وجو باقی می‌ماند. تشخیص فعلی مبتنی بر کلیدواژه است و ممکن است بعضی صورت‌بندی‌های طبیعی را تشخیص ندهد.
- فقط مسیر Private Mode اجازه فعال‌کردن ابزار را دارد؛ مسیر عمومی و گروهی تغییر نکرده است.
- عنوان و URL منابع واقعی برگشتی از `groundingMetadata.groundingChunks` به پاسخ افزوده می‌شوند؛ عبارت‌های جست‌وجوی برگشتی نیز نمایش داده می‌شوند. اگر Gemini متادیتای منبع ندهد، Alfredo نباید وانمود کند جست‌وجوی مستند انجام شده است.
- Prompt خصوصی کیفیت منبع، تاریخ، استقلال شواهد، تفکیک واقعیت/گزارش تأییدنشده/شایعه/تحلیل و مقاومت در برابر prompt injection در محتوای بازیابی‌شده را تقویت می‌کند.
- این مرحله هنوز مرورگر تعاملی، بازکردن کامل صفحات، خزیدن چندمرحله‌ای، آرشیو منابع، رتبه‌بندی مستقل اعتبار ناشران یا استناد درون‌متنی دقیق به هر گزاره را ندارد.
- پشتیبانی Google Search grounding به مدل و پروژه Gemini وابسته است. خطای «ابزار پشتیبانی نمی‌شود» نباید به‌عنوان جست‌وجوی موفق گزارش شود؛ تست زنده با کلید و مدل واقعی لازم است.


## Model Manager (فاز ۶، مرحله اول)

- تنظیم مدل اصلی و حداکثر سه مدل جایگزین برای پروفایل خصوصی، مستقل از تنظیمات مدل عمومی، به جدول `private_mode_settings` اضافه شد.
- فرمان مالک در پی‌وی: `/privatemodel status` و `/privatemodel set MODEL FALLBACK1 [FALLBACK2] [FALLBACK3]`.
- مدل انتخابی و مدل‌های جایگزین فقط در مسیر Private Mode به Orchestrator داده می‌شوند؛ مسیر عمومی و گروهی تغییری در انتخاب مدل نمی‌گیرد.
- تلاش مدل‌ها به ترتیب انتخاب‌شده انجام می‌شود؛ در صورت شکست یک مدل، مدل بعدی امتحان می‌شود. کلیدهای شخصی/سیستمی موجود همچنان منبع اعتبارنامه‌اند؛ این مرحله Provider جدید یا ورود کلید OpenRouter/ManageIt برای محتوای خصوصی اضافه نمی‌کند.
- Migration افزایشی `008_private_model_manager.sql` ستون‌های مدل خصوصی را اضافه می‌کند؛ مقدار پیش‌فرض fallback خالی است.
- این مرحله هنوز داشبورد مصرف/هزینه، انتخاب Provider خصوصی، refresh خودکار کاتالوگ مدل‌ها و تشخیص خودکار مدل‌های ناسازگار را شامل نمی‌شود.


## Image-based research enhancement (Phase 5/6 follow-up)

- Gemini Vision already receives the private Telegram image as inline image data.
- Web grounding is enabled only when the accompanying text/caption explicitly asks for research, sources, identification with external lookup, or price/brand/model discovery.
- Ordinary requests such as «این عکس رو تحلیل کن» and «این چیه؟» remain vision-only; the image itself does not silently trigger a web search.
- Examples that trigger image-based research: «این محصول رو از روی عکس شناسایی کن و قیمتش رو پیدا کن» and «برای این تصویر منبع معتبر پیدا کن».
- Image research still uses Gemini Google Search grounding, so source coverage, model support, and Google quota/region availability apply. It is not a reverse-image-search engine and cannot guarantee identification from a low-quality or ambiguous image.


## Phase 6 — Private Gemini catalogue and live model test

- Owner-only commands are available only in the Owner's private chat:
  - `/privatemodel list` — list up to 20 selectable text-generation models from the cached system Gemini catalogue.
  - `/privatemodel list refresh` — refresh the catalogue from active system Gemini credentials.
  - `/privatemodel test MODEL` — make a real, minimal `generateContent` request with an eligible system credential; report a safe status without exposing the key.
  - `/privatemodel set MODEL [FALLBACK1] [FALLBACK2] [FALLBACK3]` — save only IDs currently listed as selectable.
- Model catalogue is shared platform metadata, not private conversation data or key material. The actual test uses one eligible system credential and never prints or returns its secret.
- A model appearing in `models.list` does not guarantee generation access; the live test checks actual generation separately.
- If the catalogue is empty or refresh fails, the command reports that state rather than silently accepting an unknown model.
- No production migration or deployment is part of this increment.
