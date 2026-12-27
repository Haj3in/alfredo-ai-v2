# Gemini relay

Cloudflare Worker بین Alfredo و Gemini، برای وقتی که گوگل IP خروجی هاست را رد می‌کند.
فقط `GET /v1beta/models` و `POST ...:generateContent`، با توکن مشترک، بدون log و ذخیره‌سازی.

## دیپلوی
`node setup.mjs` سپس در Altare:
- `GEMINI_RELAY_URL` = آدرس workers.dev
- `GEMINI_RELAY_TOKEN` = محتوای `relay-token.txt`

برای برگشت به حالت مستقیم هر دو متغیر را حذف و Redeploy کنید.

## نکته‌ها
- کلید و متن چت کاربران از این Worker عبور می‌کند؛ log اضافه نکنید.
- این واسطه محدودیت‌های منطقه‌ای در شرایط استفادهٔ Google را برطرف نمی‌کند.
