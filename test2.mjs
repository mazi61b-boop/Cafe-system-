// Phase 2 end-to-end tests: DB migration, credit/nesiye, cheques, calendar, web shop (OTP + test gateway), online queue.
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe2-'));

// ---- 0. a database created by phase 1 must migrate without losing data ----
{
  const old = new DatabaseSync(path.join(dir, 'cafe.db'));
  old.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('manager','cashier')), pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE shifts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, opened_at TEXT NOT NULL, closed_at TEXT, opening_cash INTEGER NOT NULL, cash_sales INTEGER, card_sales INTEGER, expected_cash INTEGER, counted_cash INTEGER, diff INTEGER, status TEXT NOT NULL DEFAULT 'open');
    CREATE TABLE orders(id INTEGER PRIMARY KEY, shift_id INTEGER NOT NULL REFERENCES shifts(id), channel TEXT NOT NULL DEFAULT 'pos', total INTEGER NOT NULL, payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','card')), status TEXT NOT NULL DEFAULT 'paid', user_id INTEGER, created_at TEXT NOT NULL);
    CREATE TABLE order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL);
    INSERT INTO shifts(id,user_id,opened_at,closed_at,opening_cash,status) VALUES(1,1,'2026-01-01T08:00:00Z','2026-01-01T16:00:00Z',0,'closed');
    INSERT INTO orders(id,shift_id,total,payment_method,created_at) VALUES(7,1,85000,'cash','2026-01-01T09:00:00Z');
    INSERT INTO order_items(order_id,product_id,name,type,qty,price) VALUES(7,1,'اسپرسو','drink',1,85000);`);
  old.close();
}

const PORT = 3997, base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, PENDING_MINUTES: '0.02', NODE_ENV: '' }, stdio: 'pipe' });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));
srv.stderr.on('data', (d) => process.stderr.write(d));

let token = '';
const call = async (p, method = 'GET', body, expect = 200, tk = token) => {
  const res = await fetch(base + p, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: body ? JSON.stringify(body) : undefined });
  const data = res.status === 302 ? { location: res.headers.get('location') } : await res.json().catch(() => null);
  assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
};
const login = async (pin) => (await call('/api/login', 'POST', { pin })).token;
const stockQty = async (id) => (await call('/api/stock')).find((s) => s.id === id).quantity;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (offset = 0) => new Date(Date.now() + 12600000 + offset * 86400000).toISOString().slice(0, 10);

try {
  // seed ran on the migrated DB (empty users table): login works, and the old order survived the table rebuild
  const mgr = await login('1234'), cashier = await login('1111');
  token = mgr;
  const old = new DatabaseSync(path.join(dir, 'cafe.db'), { readOnly: true });
  const o7 = old.prepare('SELECT * FROM orders WHERE id=7').get();
  assert.equal(o7.total, 85000); assert.equal(o7.payment_method, 'cash'); assert.equal(o7.paid_at, '2026-01-01T09:00:00Z');
  assert.equal(old.prepare('SELECT COUNT(*) c FROM order_items WHERE order_id=7').get().c, 1);
  old.close(); ok('مهاجرت: سفارش قدیمی مرحله ۱ سالم ماند و جدول سفارش‌ها ارتقا یافت');

  // ---- credit customers ----
  token = cashier;
  const cashCust = await call('/api/customers', 'POST', { name: 'علی', phone: '۰۹۱۲۱۱۱۲۲۲۲', settle_type: 'monthly', credit_limit: 5 });
  assert.equal(cashCust.settle_type, 'cash'); assert.equal(cashCust.phone, '09121112222'); ok('صندوقدار نمی‌تواند نسیه فعال کند و شماره فارسی نرمال شد');
  await call('/api/customers', 'POST', { name: 'تکراری', phone: '09121112222' }, 409); ok('شماره‌ی تکراری رد می‌شود');
  await call('/api/customers', 'POST', { name: 'بد', phone: '123' }, 400); ok('شماره‌ی نامعتبر رد می‌شود');

  token = mgr;
  const weekly = await call('/api/customers', 'POST', { name: 'شرکت الف', phone: '09123334444', settle_type: 'weekly', credit_limit: 1000000 });
  const monthly = await call('/api/customers', 'POST', { name: 'شرکت ب', phone: '09125556666', settle_type: 'monthly', credit_limit: 0 });
  assert.equal(weekly.settle_type, 'weekly'); ok('مدیر مشتری هفتگی و ماهانه ساخت');

  const prods = await call('/api/products'); const by = (nm) => prods.find((p) => p.name === nm);
  const latte = by('لاته'), bag500 = by('دان اسپرسو ۵۰۰ گرم'), esp = by('اسپرسو');
  token = cashier;
  await call('/api/orders', 'POST', { items: [{ product_id: latte.id, qty: 1 }], payment_method: 'credit', customer_id: weekly.id }, 409); ok('بدون شیفت باز نسیه ثبت نمی‌شود');
  await call('/api/shifts/open', 'POST', { opening_cash: 500000 });
  await call('/api/orders', 'POST', { items: [{ product_id: latte.id, qty: 1 }], payment_method: 'credit' }, 400); ok('نسیه بدون انتخاب مشتری رد می‌شود');
  await call('/api/orders', 'POST', { items: [{ product_id: latte.id, qty: 1 }], payment_method: 'credit', customer_id: cashCust.id }, 409); ok('مشتری نقدی نسیه ندارد');

  const c1 = await call('/api/orders', 'POST', { items: [{ product_id: latte.id, qty: 2 }, { product_id: esp.id, qty: 1 }], payment_method: 'credit', customer_id: weekly.id });
  assert.equal(c1.customer_balance, 365000); ok('نسیه ثبت شد؛ مانده ۳۶۵٬۰۰۰');
  await call('/api/orders', 'POST', { items: [{ product_id: bag500.id, qty: 2 }], payment_method: 'credit', customer_id: weekly.id }, 409); ok('سقف اعتبار (۱٬۰۰۰٬۰۰۰) رعایت می‌شود');
  assert.equal((await call('/api/shifts/current')).cash_sales_now, 0);
  await call('/api/orders', 'POST', { items: [{ product_id: bag500.id, qty: 3 }], payment_method: 'credit', customer_id: monthly.id }); ok('مشتری بدون سقف (۰) خرید بزرگ دارد');

  // collecting money
  await call(`/api/customers/${weekly.id}/payments`, 'POST', { amount: 100000, method: 'cash' });
  await call(`/api/customers/${weekly.id}/payments`, 'POST', { amount: 50000, method: 'card' });
  let w = await call(`/api/customers/${weekly.id}`); assert.equal(w.customer.balance, 215000); ok('دریافت نقد و کارتی از مشتری، مانده ۲۱۵٬۰۰۰');
  const cur = await call('/api/shifts/current');
  assert.equal(cur.cash_collected_now, 100000); assert.equal(cur.card_collected_now, 50000); assert.equal(cur.credit_sales_now, 365000 + 1620000);
  assert.equal(cur.expected_cash_now, 500000 + 100000); ok('نقد دریافتی از مشتری وارد کشو می‌شود (۵۰۰٬۰۰۰ + ۱۰۰٬۰۰۰)، کارتی نه');
  await call(`/api/customers/${weekly.id}/payments`, 'POST', { amount: -5, method: 'cash' }, 400); ok('مبلغ منفی رد می‌شود');

  // void a credit sale restores balance and stock
  const before = await stockQty(1);
  const c2 = await call('/api/orders', 'POST', { items: [{ product_id: esp.id, qty: 1 }], payment_method: 'credit', customer_id: weekly.id });
  token = mgr; await call(`/api/orders/${c2.id}/void`, 'POST');
  w = await call(`/api/customers/${weekly.id}`); assert.equal(w.customer.balance, 215000); assert.equal(await stockQty(1), before); ok('ابطال نسیه: مانده و سیلو برگشت');
  assert.ok(w.entries.every((e, i, a) => e.balance_after === a.slice(0, i + 1).reduce((s, x) => s + x.amount, 0))); ok('مانده‌ی تجمعی دفتر حساب درست محاسبه می‌شود');

  // ---- cheques ----
  const due = day(10);
  token = cashier; await call('/api/cheques', 'POST', { customer_id: weekly.id, number: '123', amount: 50000, due_date: due }, 403); ok('ثبت چک فقط برای مدیر است');
  token = mgr;
  await call('/api/cheques', 'POST', { customer_id: weekly.id, number: '123', amount: 50000, due_date: '2026-02-30' }, 400); ok('تاریخ غیرواقعی رد می‌شود');
  const chq = await call('/api/cheques', 'POST', { customer_id: weekly.id, number: '123456', bank: 'ملی', amount: 100000, due_date: due });
  assert.equal((await call(`/api/customers/${weekly.id}`)).customer.balance, 115000); ok('ثبت چک ۱۰۰٬۰۰۰ مانده را به ۱۱۵٬۰۰۰ رساند');
  await call(`/api/cheques/${chq.id}/status`, 'PUT', { status: 'deposited' });
  await call(`/api/cheques/${chq.id}/status`, 'PUT', { status: 'received' }, 409); ok('وضعیت چک فقط رو به جلو می‌رود');
  const bounced = await call(`/api/cheques/${chq.id}/status`, 'PUT', { status: 'bounced' });
  assert.equal(bounced.status, 'bounced'); assert.equal((await call(`/api/customers/${weekly.id}`)).customer.balance, 215000); ok('برگشت چک، بدهی را دوباره اضافه کرد');
  await call(`/api/cheques/${chq.id}/status`, 'PUT', { status: 'cleared' }, 409); ok('چک برگشتی قطعی است');
  const chq2 = await call('/api/cheques', 'POST', { customer_id: monthly.id, number: '777', amount: 300000, due_date: day(-3) });
  assert.equal(chq2.overdue, true); ok('چک سررسید گذشته علامت overdue می‌گیرد');
  const chq3 = await call('/api/cheques', 'POST', { customer_id: monthly.id, number: '778', amount: 200000, due_date: day(3) });
  await call(`/api/cheques/${chq3.id}/status`, 'PUT', { status: 'cleared' });

  // ---- calendar & receivables ----
  const cal = await call(`/api/calendar?from=${day(-5)}&to=${day(15)}`);
  assert.ok(cal.events.some((e) => e.type === 'cheque' && e.number === '777' && e.overdue)); assert.ok(!cal.events.some((e) => e.number === '778')); ok('تقویم: چک عقب‌افتاده دیده می‌شود، چک وصول‌شده نه');
  assert.ok(cal.events.some((e) => e.type === 'settlement' && e.customer_id === weekly.id)); ok('تقویم: موعد تسویه‌ی مشتری هفتگی دیده می‌شود');
  const wDue = (await call(`/api/customers/${weekly.id}`)).customer.due_date;
  assert.ok(wDue > day(5) && wDue <= day(8)); ok(`موعد تسویه‌ی هفتگی = ۷ روز بعد از آخرین دریافت (${wDue})`);
  const rec = await call('/api/receivables');
  assert.equal(rec.total_receivable, 215000 + 1620000 - 300000 - 200000); assert.equal(rec.cheques_overdue.length, 1); ok('مطالبات: جمع بدهی خالص و چک‌های عقب‌افتاده درست است');
  await call(`/api/calendar?from=bad&to=${day()}`, 'GET', null, 400); ok('بازه‌ی نامعتبر تقویم رد می‌شود');
  token = cashier; await call('/api/calendar?from=2026-01-01&to=2026-01-31', 'GET', null, 403); await call('/api/receivables', 'GET', null, 403); ok('تقویم و مطالبات فقط برای مدیر');

  // ---- close shift with collections ----
  const closed = await call('/api/shifts/close', 'POST', { counted_cash: 600000 });
  assert.equal(closed.expected_cash, 600000); assert.equal(closed.diff, 0); assert.equal(closed.cash_collected, 100000); ok('بستن شیفت با وصول از مشتری: اختلاف صفر');
  await call(`/api/customers/${weekly.id}/payments`, 'POST', { amount: 1000, method: 'cash' }, 409); ok('بعد از بستن شیفت، دریافت وجه نقد ممکن نیست');

  // ---- web shop ----
  token = '';
  const cfg = await call('/api/shop/config', 'GET', null, 200, ''); assert.equal(cfg.mock_pay, true); ok('پیکربندی عمومی فروشگاه (درگاه آزمایشی فعال)');
  const menu = await call('/api/shop/menu', 'GET', null, 200, ''); assert.ok(menu.length >= 8 && menu[0].recipe === undefined && menu[0].can_make === undefined); ok('منوی عمومی، دستور ساخت و موجودی دقیق را فاش نمی‌کند');
  await call('/api/shop/me', 'GET', null, 401, ''); await call('/api/products', 'GET', null, 401, ''); ok('بدون ورود به بخش‌های خصوصی دسترسی نیست');
  await call('/api/shop/otp/request', 'POST', { phone: '0912' }, 400, ''); ok('شماره‌ی کوتاه رد می‌شود');
  const rq = await call('/api/shop/otp/request', 'POST', { phone: '09127778888' }, 200, ''); assert.match(rq.dev_code, /^\d{5}$/); ok('کد پیامکی ساخته شد (حالت آزمایشی)');
  await call('/api/shop/otp/request', 'POST', { phone: '09127778888' }, 429, ''); ok('درخواست مجدد کد زودتر از ۱ دقیقه رد می‌شود');
  await call('/api/shop/otp/verify', 'POST', { phone: '09127778888', code: '00000' }, 400, ''); ok('کد اشتباه رد می‌شود');
  const v = await call('/api/shop/otp/verify', 'POST', { phone: '09127778888', code: rq.dev_code, name: 'سارا' }, 200, ''); const ct = v.token;
  await call('/api/shop/otp/verify', 'POST', { phone: '09127778888', code: rq.dev_code }, 400, ''); ok('کد یک‌بار مصرف است؛ ورود موفق با ساخت حساب');
  await call('/api/customers', 'GET', null, 403, ct); await call('/api/stock', 'GET', null, 403, ct); await call('/api/online/orders', 'GET', null, 403, ct); ok('توکن مشتری به APIهای کارمند دسترسی ندارد');

  const items = (...a) => a.map(([p, q]) => ({ product_id: p.id, qty: q }));
  await call('/api/shop/orders', 'POST', { items: items([latte, 1]), delivery_type: 'ship', address: 'تهران، خیابان آزادی، پلاک ۱۲' }, 400, ct); ok('نوشیدنی قابل ارسال نیست');
  await call('/api/shop/orders', 'POST', { items: items([bag500, 1]), delivery_type: 'ship', address: 'کوتاه' }, 400, ct); ok('آدرس ناقص رد می‌شود');
  await call('/api/shop/orders', 'POST', { items: items([bag500, 101]) }, 400, ct); ok('تعداد غیرمجاز (بیش از ۱۰۰) رد می‌شود');
  token = mgr; await call('/api/settings', 'PUT', { shipping_fee: 40000, free_shipping_over: 1000000, cafe_name: 'کافه‌ی من' }); token = '';

  token = mgr; const silo0 = await stockQty(1); token = '';
  const o1 = await call('/api/shop/orders', 'POST', { items: items([bag500, 1], [latte, 0 + 1]), delivery_type: 'pickup' }, 200, ct);
  token = mgr; const silo1 = await stockQty(1); token = '';
  assert.equal(silo0 - silo1, 500 + 18); assert.equal(o1.total, 540000 + 140000); assert.match(o1.pay_url, /mockpay/); ok('سفارش آنلاین ثبت شد و موجودی همان لحظه رزرو شد (۵۱۸ گرم)');
  const pending = await call('/api/shop/orders/' + o1.order_id, 'GET', null, 200, ct); assert.equal(pending.status, 'pending_payment'); ok('وضعیت: در انتظار پرداخت');
  token = mgr; assert.equal((await call('/api/online/orders')).filter((o) => o.id === o1.order_id).length, 0); ok('سفارش پرداخت‌نشده در صف کافه نیست');

  await call(`/api/shop/pay/callback?order=${o1.order_id}&Authority=FORGED&Status=OK`, 'GET', null, 302, ''); assert.equal((await call('/api/shop/orders/' + o1.order_id, 'GET', null, 200, ct)).status, 'pending_payment'); ok('بازگشت جعلی از درگاه (Authority اشتباه) تأثیری ندارد');
  const cb = await call(`/api/shop/pay/callback?order=${o1.order_id}&Authority=MOCK${o1.order_id}&Status=OK`, 'GET', null, 302, '');
  assert.match(cb.location, new RegExp(`/shop/#/order/${o1.order_id}$`)); const paid = await call('/api/shop/orders/' + o1.order_id, 'GET', null, 200, ct);
  assert.equal(paid.status, 'paid'); assert.ok(paid.ref_id); ok('پرداخت موفق: سفارش پرداخت‌شده و کد پیگیری ثبت شد');
  await call(`/api/shop/pay/callback?order=${o1.order_id}&Authority=MOCK${o1.order_id}&Status=OK`, 'GET', null, 302, ''); token = mgr; assert.equal(await stockQty(1), silo1); ok('بازگشت دوباره از درگاه، موجودی را دوباره کم نمی‌کند');

  const queue = await call('/api/online/orders'); const q1 = queue.find((o) => o.id === o1.order_id);
  assert.equal(q1.customer_name, 'سارا'); assert.equal(q1.fulfilment, 'new'); assert.equal((await call('/api/online/count')).new_orders, 1); ok('سفارش در صف کافه با نام و موبایل مشتری دیده می‌شود (۱ جدید)');
  await call(`/api/online/orders/${o1.order_id}/fulfilment`, 'PUT', { fulfilment: 'shipped' }, 400); ok('وضعیت «ارسال شد» برای سفارش حضوری معتبر نیست');
  await call(`/api/online/orders/${o1.order_id}/fulfilment`, 'PUT', { fulfilment: 'preparing' });
  await call(`/api/online/orders/${o1.order_id}/fulfilment`, 'PUT', { fulfilment: 'ready' });
  assert.equal((await call('/api/shop/orders/' + o1.order_id, 'GET', null, 200, ct)).fulfilment, 'ready'); assert.equal((await call('/api/online/count')).new_orders, 0); ok('وضعیت آماده‌سازی به مشتری نشان داده می‌شود');

  // shipping fee & free shipping
  token = '';
  const ship1 = await call('/api/shop/orders', 'POST', { items: items([by('پودر کاکائو ۲۵۰ گرم'), 1]), delivery_type: 'ship', address: 'تهران، خیابان آزادی، پلاک ۱۲، واحد ۳' }, 200, ct);
  assert.equal(ship1.total, 190000 + 40000); ok('هزینه‌ی ارسال ۴۰٬۰۰۰ اضافه شد');
  const ship2 = await call('/api/shop/orders', 'POST', { items: items([by('دان اسپرسو ۱ کیلو'), 1]), delivery_type: 'ship', address: 'تهران، خیابان آزادی، پلاک ۱۲، واحد ۳' }, 200, ct);
  assert.equal(ship2.total, 1050000); ok('ارسال رایگان برای سفارش بالای ۱٬۰۰۰٬۰۰۰');
  const me = await call('/api/shop/me', 'GET', null, 200, ct); assert.match(me.customer.address, /آزادی/); ok('آدرس آخرین ارسال برای دفعه‌ی بعد ذخیره شد');

  // refill silo 1 (earlier orders consumed most of it), then: failed payment releases stock
  token = mgr; await call('/api/stock/1/move', 'POST', { type: 'receive', qty: 3000 }); token = '';
  token = mgr; const sBefore = await stockQty(1); token = '';
  const f1 = await call('/api/shop/orders', 'POST', { items: items([bag500, 2]) }, 200, ct);
  token = mgr; assert.equal(sBefore - await stockQty(1), 1000); token = '';
  await call(`/api/shop/pay/callback?order=${f1.order_id}&Authority=MOCK${f1.order_id}&Status=NOK`, 'GET', null, 302, '');
  token = mgr; assert.equal(await stockQty(1), sBefore); token = '';
  assert.equal((await call('/api/shop/orders/' + f1.order_id, 'GET', null, 200, ct)).status, 'expired'); ok('پرداخت ناموفق: موجودی رزروشده آزاد شد');

  // unpaid reservation expires by itself (first let the earlier unpaid test orders lapse so they don't skew the numbers)
  await sleep(2200); await call('/api/shop/menu', 'GET', null, 200, '');
  token = mgr; const eBefore = await stockQty(1); token = '';
  const e1 = await call('/api/shop/orders', 'POST', { items: items([bag500, 1]) }, 200, ct);
  await sleep(2200); await call('/api/shop/menu', 'GET', null, 200, '');
  token = mgr; assert.equal(await stockQty(1), eBefore); token = '';
  assert.equal((await call('/api/shop/orders/' + e1.order_id, 'GET', null, 200, ct)).status, 'expired'); ok('رزرو پرداخت‌نشده بعد از مهلت خودکار آزاد شد');
  await call(`/api/shop/pay/callback?order=${e1.order_id}&Authority=MOCK${e1.order_id}&Status=OK`, 'GET', null, 302, '');
  token = mgr; assert.equal(await stockQty(1), eBefore - 500);
  assert.equal((await call('/api/shop/orders/' + e1.order_id, 'GET', null, 200, ct)).status, 'paid'); ok('پرداخت دیرهنگام: اگر موجودی هست سفارش دوباره پرداخت‌شده می‌شود');

  // staff void of an online order restores stock; reports include online sales
  const vBefore = await stockQty(1);
  await call(`/api/orders/${e1.order_id}/void`, 'POST'); assert.equal(await stockQty(1), vBefore + 500); ok('ابطال سفارش آنلاین توسط مدیر، موجودی را برمی‌گرداند');
  const rep = await call('/api/reports/daily'); assert.ok(rep[0].total >= 680000); ok('گزارش روزانه، فروش آنلاین را هم می‌شمارد');
  assert.ok((await call('/api/audit')).some((l) => l.action === 'online.paid')); ok('پرداخت آنلاین در لاگ ثبت شد');

  // statics
  const html = await (await fetch(base + '/shop/')).text(); assert.ok(html.includes('manifest.webmanifest'));
  const sw = await fetch(base + '/shop/sw.js'); assert.equal(sw.status, 200); assert.match(sw.headers.get('content-type'), /javascript/);
  const man = await fetch(base + '/shop/manifest.webmanifest'); assert.match(man.headers.get('content-type'), /manifest/);
  assert.equal((await fetch(base + '/shop/icons/icon-512.png')).headers.get('content-type'), 'image/png');
  assert.equal((await fetch(base + '/jalali.js')).status, 200); ok('سایت PWA، manifest، service worker و آیکون‌ها سرو می‌شوند');
  console.log(`\nهمه ${n} تست مرحله ۲ موفق بود.`);
} catch (e) { console.error('\nFAILED:', e.stack || e.message); process.exitCode = 1; } finally { srv.kill(); }
