// تست ویترین تجهیزات
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe4-'));
const PORT = 3993, base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, NODE_ENV: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));
srv.stderr.on('data', (d) => process.stderr.write(d));
let token = '';
const call = async (p, method = 'GET', body, expect = 200, raw = false) => {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (raw) { assert.equal(res.status, expect); return res; }
  const data = await res.json().catch(() => null); assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`); return data;
};
const payCb = async (id) => { const r = await fetch(`${base}/api/shop/pay/callback?order=${id}&Authority=MOCK${id}&Status=OK`, { redirect: 'manual' }); assert.equal(r.status, 302); };
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
try {
  token = (await call('/api/login', 'POST', { pin: '1234' })).token;
  const e = await call('/api/equipment', 'POST', { name: 'دستگاه اسپرسوساز دو گروپ', category: 'دستگاه اسپرسو', brand: 'Rancilio', price: 450000000, stock: 2, warranty: '۱۲ ماه', specs: 'ظرفیت بویلر: ۱۱ لیتر\nولتاژ: ۲۲۰', description: 'مناسب کافه' });
  await call('/api/equipment', 'POST', { name: '', price: 1 }, 400); ok('کالای جدید ساخته شد و نام خالی رد شد');
  await call(`/api/equipment/${e.id}/images`, 'POST', { data: 'data:text/html;base64,PGI+' }, 400); ok('فایل غیر عکس رد شد');
  const im = await call(`/api/equipment/${e.id}/images`, 'POST', { data: png }); ok('عکس بارگذاری شد');
  token = '';
  const pub = await call('/api/shop/equipment'); assert.equal(pub.items.length, 1); assert.equal(pub.items[0].specs[0][0], 'ظرفیت بویلر'); assert.equal(pub.items[0].in_stock, true); assert.equal(pub.items[0].stock, undefined); ok('ویترین عمومی نمایش داده می‌شود (بدون نشان‌دادن موجودی دقیق)');
  const img = await call(`/api/shop/equipment-image/${im.id}`, 'GET', null, 200, true); assert.equal(img.headers.get('content-type'), 'image/png'); assert.ok((await img.arrayBuffer()).byteLength > 20); ok('عکس بدون ورود قابل دیدن است');
  await call(`/api/shop/equipment/${e.id}/request`, 'POST', { qty: 1, name: 'x' }, 401); ok('درخواست بدون ورود مشتری رد شد');
  // مشتری با کد پیامکی
  const otp = await call('/api/shop/otp/request', 'POST', { phone: '09121234567' });
  const v = await call('/api/shop/otp/verify', 'POST', { phone: '09121234567', code: otp.dev_code }); token = v.token;
  await call(`/api/shop/equipment/${e.id}/request`, 'POST', { qty: 0, name: 'علی' }, 400);
  const rq = await call(`/api/shop/equipment/${e.id}/request`, 'POST', { qty: 2, name: 'علی', address: 'تهران', note: 'نصب هم می‌خواهم' }); ok('مشتری درخواست خرید ثبت کرد');
  assert.equal((await call('/api/shop/equipment-requests')).length, 1); ok('مشتری درخواست‌های خودش را می‌بیند');
  // ---- خرید آنلاین تجهیزات ----
  const ct2 = token; // توکن مشتری
  token = (await call('/api/login', 'POST', { pin: '1234' })).token;
  await call(`/api/equipment/${e.id}`, 'PUT', { stock: 3, ship_fee: 150000 });
  const inq = await call('/api/equipment', 'POST', { name: 'دستگاه بدون قیمت', price: 0, stock: 5 });
  token = ct2;
  await call('/api/shop/orders', 'POST', { gear_items: [{ equipment_id: inq.id, qty: 1 }], delivery_type: 'pickup' }, 400); ok('کالای بدون قیمت (استعلامی) آنلاین خریدنی نیست');
  await call('/api/shop/orders', 'POST', { gear_items: [{ equipment_id: e.id, qty: 9 }], delivery_type: 'pickup' }, 409); ok('خرید بیش از موجودی رد شد');
  await call('/api/shop/orders', 'POST', { gear_items: [], items: [], delivery_type: 'pickup' }, 400);
  const go = await call('/api/shop/orders', 'POST', { gear_items: [{ equipment_id: e.id, qty: 2 }], delivery_type: 'ship', address: 'تهران، خیابان آزادی، پلاک ۱۰، واحد ۲' });
  assert.equal(go.total, 450000000 * 2 + 150000 * 2); ok('سفارش آنلاین تجهیزات ثبت شد (مبلغ + هزینه‌ی ارسال تجهیز)');
  const mgr4 = (await call('/api/login', 'POST', { pin: '1234' })).token; token = mgr4; assert.equal((await call('/api/equipment')).find((x) => x.id === e.id).stock, 1); ok('موجودی تجهیز همان لحظه رزرو شد');
  token = ct2; await payCb(go.order_id);
  const po = await call('/api/shop/orders/' + go.order_id); assert.equal(po.status, 'paid'); assert.deepEqual(po.flow, ['new', 'confirmed', 'packing', 'shipped', 'done']); ok('بعد از پرداخت، مراحل: تأیید ← بسته‌بندی ← ارسال');
  token = mgr4; for (const st of ['confirmed', 'packing', 'shipped']) await call(`/api/online/orders/${go.order_id}/fulfilment`, 'PUT', { fulfilment: st }); ok('کارمند مراحل را جلو برد');
  const go2 = await (async () => { token = ct2; return call('/api/shop/orders', 'POST', { gear_items: [{ equipment_id: e.id, qty: 1 }], delivery_type: 'pickup' }); })();
  token = mgr4; assert.equal((await call('/api/equipment')).find((x) => x.id === e.id).stock, 0);
  await new Promise((r) => setTimeout(r, 100)); // سفارش پرداخت‌نشده را ابطال نمی‌کنیم؛ فقط بازگرداندن موجودی با لغو سفارش پرداخت‌شده را می‌سنجیم
  token = ct2; await payCb(go2.order_id); token = mgr4;
  await call(`/api/orders/${go2.order_id}/void`, 'POST', {}); assert.equal((await call('/api/equipment')).find((x) => x.id === e.id).stock, 1); ok('ابطال سفارش، موجودی تجهیز را برمی‌گرداند');
  await call(`/api/equipment/${e.id}`, 'PUT', { stock: 2 });
  token = (await call('/api/login', 'POST', { pin: '1234' })).token;
  const list = await call('/api/equipment-requests'); assert.equal(list[0].status, 'new'); assert.equal(list[0].phone, '09121234567');
  await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'contacted' });
  await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'sold' }); assert.equal((await call('/api/equipment')).find((x) => x.id === e.id).stock, 0); ok('وقتی «فروخته شد» می‌شود موجودی کم می‌شود');
  await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'cancelled' }); assert.equal((await call('/api/equipment')).find((x) => x.id === e.id).stock, 2); ok('لغو بعد از فروش موجودی را برمی‌گرداند');
  await call(`/api/equipment/${e.id}`, 'PUT', { stock: 1 }); await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'sold' }, 409); ok('فروش بیش از موجودی رد شد');
  await call(`/api/equipment/${e.id}`, 'DELETE'); token = ''; assert.ok(!(await call('/api/shop/equipment')).items.some((x) => x.id === e.id)); ok('کالای حذف‌شده در ویترین نیست');
  token = (await call('/api/login', 'POST', { pin: '1111' })).token; await call('/api/equipment', 'GET', null, 403); ok('صندوق‌دار به مدیریت تجهیزات دسترسی ندارد');
  console.log(`\nهمه ${n} تست تجهیزات موفق بود.`);
} finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
