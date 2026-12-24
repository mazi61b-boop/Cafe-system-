// End-to-end test: spawns the server on a temp DB and walks the whole phase-1 flow.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe-'));
const PORT = 3999;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir }, stdio: 'pipe' });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));

const base = `http://localhost:${PORT}`;
let token = '';
const api = async (p, method = 'GET', body, expect = 200) => {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
};
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);

try {
  await api('/api/login', 'POST', { pin: 'wrong' }, 401); ok('رمز اشتباه رد می‌شود');
  await api('/api/products', 'GET', null, 401); ok('بدون ورود دسترسی ندارد');

  token = (await api('/api/login', 'POST', { pin: '1111' })).token;
  await api('/api/reports/daily', 'GET', null, 403); ok('صندوقدار به گزارش مالی دسترسی ندارد');
  await api('/api/stock/1/move', 'POST', { type: 'receive', qty: 10 }, 403); ok('صندوقدار نمی‌تواند سیلو را اصلاح کند');

  const prods = await api('/api/products');
  const by = (name) => prods.find((p) => p.name === name);
  await api('/api/orders', 'POST', { items: [{ product_id: by('لاته').id, qty: 1 }], payment_method: 'cash' }, 409); ok('بدون شیفت باز سفارش ثبت نمی‌شود');

  await api('/api/shifts/open', 'POST', { opening_cash: 1000000 });
  await api('/api/shifts/open', 'POST', { opening_cash: 5 }, 409); ok('شیفت باز: دو شیفت هم‌زمان ممکن نیست');

  const silo = async (id) => (await api('/api/stock')).find((s) => s.id === id);
  const before = (await silo(1)).quantity; const milkBefore = (await silo(4)).quantity;

  // 2 latte (cash) + 1 espresso (card) + 1 retail 500g beans (cash)
  const o1 = await api('/api/orders', 'POST', { items: [{ product_id: by('لاته').id, qty: 2 }, { product_id: by('دان اسپرسو ۵۰۰ گرم').id, qty: 1 }], payment_method: 'cash' });
  const o2 = await api('/api/orders', 'POST', { items: [{ product_id: by('اسپرسو').id, qty: 1 }], payment_method: 'card' });
  assert.equal(o1.total, 140000 * 2 + 540000); assert.equal(o2.total, 85000);
  const after = (await silo(1)).quantity; const milkAfter = (await silo(4)).quantity;
  assert.equal(before - after, 18 * 2 + 500 + 18); ok(`سیلوی ۱ کم شد: ${before} → ${after} (۳۶ لاته + ۵۰۰ بسته + ۱۸ اسپرسو)`);
  assert.equal(milkBefore - milkAfter, 400); ok('شیر هم طبق دستور ساخت کم شد (۴۰۰ میلی‌لیتر)');

  await api('/api/orders', 'POST', { items: [{ product_id: by('دان اسپرسو ۱ کیلو').id, qty: 4 }], payment_method: 'cash' }, 409);
  ok('فروش بیش از موجودی سیلو رد می‌شود');
  assert.equal((await silo(1)).quantity, after); ok('سفارش ردشده روی موجودی اثری نگذاشت (تراکنش)');

  await api(`/api/orders/${o2.id}/void`, 'POST', null, 403); ok('صندوقدار نمی‌تواند ابطال کند');
  token = (await api('/api/login', 'POST', { pin: '1234' })).token;
  await api(`/api/orders/${o2.id}/void`, 'POST');
  assert.equal((await silo(1)).quantity, after + 18); ok('ابطال سفارش، مواد را به سیلو برگرداند');
  await api(`/api/orders/${o2.id}/void`, 'POST', null, 409); ok('ابطال دوباره رد می‌شود');

  // manager silo ops
  await api('/api/stock/1/move', 'POST', { type: 'receive', qty: 999999 }, 400); ok('پر کردن بیش از ظرفیت سیلو رد می‌شود');
  await api('/api/stock/3/move', 'POST', { type: 'receive', qty: 1000 }); ok('پر کردن سیلو (خرید) ثبت شد');
  await api('/api/stock/3/move', 'POST', { type: 'adjust', qty: 1200 }); assert.equal((await silo(3)).quantity, 1200); ok('اصلاح پس از شمارش');
  const low = (await silo(3)); assert.equal(low.low, false);

  // shift close
  const cur = await api('/api/shifts/current');
  assert.equal(cur.cash_sales_now, 140000 * 2 + 540000); assert.equal(cur.card_sales_now, 0);
  assert.equal(cur.expected_cash_now, 1000000 + 820000); ok(`نقد مورد انتظار: ${cur.expected_cash_now} (ابطال‌شده کارتی حساب نشد)`);
  const closed = await api('/api/shifts/close', 'POST', { counted_cash: 1815000 });
  assert.equal(closed.diff, -5000); assert.ok(closed.backup); ok(`بستن شیفت: کسری ${closed.diff} ثبت شد و بک‌آپ ساخته شد`);
  await api(`/api/orders/${o1.id}/void`, 'POST', null, 409); ok('بعد از بستن شیفت، ابطال سفارش‌های آن ممکن نیست');
  assert.equal(await api('/api/shifts/current'), null); ok('شیفت بسته شد');

  const rep = await api('/api/reports/daily'); assert.equal(rep[0].total, 820000); ok('گزارش روزانه درست است');
  const bk = await api('/api/backups'); assert.ok(bk.length >= 1); ok('فهرست بک‌آپ‌ها: ' + bk.map((b) => b.name).join(', '));
  const manual = await api('/api/backups', 'POST'); assert.ok(fs.existsSync(path.join(dir, 'backups', manual.name))); ok('بک‌آپ دستی ساخته شد');
  const logs = await api('/api/audit'); assert.ok(logs.some((l) => l.action === 'order.void') && logs.some((l) => l.action === 'shift.close')); ok('لاگ عملیات ثبت شده است');

  const html = await (await fetch(base + '/staff')).text(); assert.ok(html.includes('app.js')); ok('صفحه‌ی اصلی سرو می‌شود');
  console.log(`\nهمه ${n} تست موفق بود.`);
} catch (e) { console.error('\nFAILED:', e.message); process.exitCode = 1; } finally { srv.kill(); }
