# اپ اندروید

سایت مشتری (`/shop/`) یک PWA کامل است. برای اپ اندروید دو راه دارید:

## ۱) نصب مستقیم (بدون ساخت APK)
در Chrome اندروید سایت را باز کنید ← «افزودن به صفحه اصلی / نصب». نیازی به استور نیست.

## ۲) APK با Bubblewrap (TWA)
روی کامپیوتر خودتان (نه این ورک‌اسپیس):
```
npm i -g @bubblewrap/cli
bubblewrap init --manifest https://cafe.example.ir/shop/manifest.webmanifest
bubblewrap build
```
سپس فایل `assetlinks.json` که Bubblewrap می‌سازد را در مسیر `/.well-known/assetlinks.json` دامنه سرو کنید (سرور برنامه این مسیر را ندارد؛ در Caddy/nginx با `file_server` یا `root` یک پوشه‌ی جدا برایش تعریف کنید) (تا نوار آدرس مخفی شود).
APK را در **کافه‌بازار** یا **مایکت** منتشر کنید.

این APK در این پروژه ساخته نشده، چون ساخت آن به Android SDK و دسترسی شبکه نیاز دارد.

## آیفون
Safari ← Share ← Add to Home Screen. راهنمای نصب داخل سایت هم نمایش داده می‌شود.
