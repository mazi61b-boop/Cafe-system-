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
  token = (await call('/api/login', 'POST', { pin: '1234' })).token;
  const list = await call('/api/equipment-requests'); assert.equal(list[0].status, 'new'); assert.equal(list[0].phone, '09121234567');
  await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'contacted' });
  await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'sold' }); assert.equal((await call('/api/equipment'))[0].stock, 0); ok('وقتی «فروخته شد» می‌شود موجودی کم می‌شود');
  await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'cancelled' }); assert.equal((await call('/api/equipment'))[0].stock, 2); ok('لغو بعد از فروش موجودی را برمی‌گرداند');
  await call(`/api/equipment/${e.id}`, 'PUT', { stock: 1 }); await call(`/api/equipment-requests/${rq.id}`, 'PUT', { status: 'sold' }, 409); ok('فروش بیش از موجودی رد شد');
  await call(`/api/equipment/${e.id}`, 'DELETE'); token = ''; assert.equal((await call('/api/shop/equipment')).items.length, 0); ok('کالای حذف‌شده در ویترین نیست');
  token = (await call('/api/login', 'POST', { pin: '1111' })).token; await call('/api/equipment', 'GET', null, 403); ok('صندوق‌دار به مدیریت تجهیزات دسترسی ندارد');
  console.log(`\nهمه ${n} تست تجهیزات موفق بود.`);
} finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
