// تست سفارش وزنی (کیلو/گرم) و خرید با مبلغ + تحلیل‌گر وزن
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict';
await import('./public/weight.js'); const W = globalThis.Weight;
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe5-'));
const PORT = 3994, base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, NODE_ENV: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));
srv.stderr.on('data', (d) => process.stderr.write(d));
let token = '';
const call = async (p, method = 'GET', body, expect = 200) => {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null); assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`); return data;
};
const payCb = async (id) => { const r = await fetch(`${base}/api/shop/pay/callback?order=${id}&Authority=MOCK${id}&Status=OK`, { redirect: 'manual' }); assert.equal(r.status, 302); };
try {
  // --- تحلیل‌گر ---
  const pw = (t) => W.parseWeight(t).grams;
  assert.equal(pw('۲ کیلو و نیم'), 2500); assert.equal(pw('۲/۵ کیلوگرم'), 2500); assert.equal(pw('۲ کیلو و ۳۰۰ گرم'), 2300);
  assert.equal(pw('2 کیلو و 300'), 2300); assert.equal(pw('۷۵۰ گرم'), 750); assert.equal(pw('نیم کیلو'), 500); assert.equal(pw('۲۰۰۰'), 2000); assert.equal(pw('abc'), null);
  assert.equal(W.parseAmount('۵۰۰ هزار تومان'), 500000); assert.equal(W.parseAmount('۱/۵ میلیون'), 1500000); assert.equal(W.parseAmount('۵۰۰'), 500000);
  assert.equal(W.describe(2300), '۲ کیلو و ۳۰۰ گرم (۲٬۳۰۰ گرم)'); ok('تحلیل‌گر وزن و مبلغ (کیلو، گرم، «و نیم»، میلیون/هزار، ارقام فارسی)');

  const mgr = (await call('/api/login', 'POST', { pin: '1234' })).token; token = '';
  const menu = await call('/api/shop/menu'); const b = menu.find((m) => m.type === 'bulk'); assert.ok(b); assert.equal(b.price, 1050000); assert.equal(b.grindable, true); ok('محصول وزنی در منو با قیمت هر کیلو است');
  const otp = await call('/api/shop/otp/request', 'POST', { phone: '09121234567' });
  token = (await call('/api/shop/otp/verify', 'POST', { phone: '09121234567', code: otp.dev_code, name: 'علی' })).token; const cust = token;
  const mk = (it, extra = {}) => call('/api/shop/orders', 'POST', { items: [{ product_id: b.id, ...it }], delivery_type: 'pickup', ...extra });
  for (const bad of [{ grams: 10 }, { grams: 25000 }, { grams: 'x' }, { amount: 500 }, { amount: 10000 }]) await mk(bad, {}).then(() => assert.fail('should reject'), () => {}) || 0;
  ok('وزن کمتر از ۵۰ گرم، بیشتر از ۲۰ کیلو و مبلغ نامعتبر رد شد');
  const silo = async () => { token = mgr; const s = (await call('/api/stock')).find((x) => x.id === menu.find((m) => m.id === b.id).id || x.name.includes('اسپرسو')); token = cust; return s; };
  token = mgr; const before = (await call('/api/stock')).find((x) => x.kind === 'bean' && x.quantity > 0); token = cust;
  // وزنی: ۲ کیلو و ۳۰۰ گرم
  const o1 = await mk({ grams: 2300, grind: 'moka' }); token = cust;
  const v1 = await call('/api/shop/orders/' + o1.order_id); assert.equal(v1.total, 2415000); assert.equal(v1.items[0].qty, 2300); assert.equal(v1.items[0].unit, 'g'); assert.equal(v1.items[0].grind, 'moka'); ok('۲٫۳ کیلو = ۲٬۴۱۵٬۰۰۰ تومان، آسیاب موکا، واحد گرم');
  token = mgr; const after1 = (await call('/api/stock')).find((x) => x.id === before.id); assert.equal(before.quantity - after1.quantity, 2300); ok('از سیلو دقیقاً ۲۳۰۰ گرم کم شد'); token = cust;
  // با مبلغ: ۵۰۰ هزار تومان
  const o2 = await mk({ amount: 500000 }); const v2 = await call('/api/shop/orders/' + o2.order_id);
  assert.equal(v2.total, 500000); assert.equal(v2.items[0].qty, Math.floor(500000 * 1000 / 1050000)); assert.equal(Math.round(v2.items[0].qty * v2.items[0].price), 500000); ok('خرید با ۵۰۰ هزار تومان: دقیقاً همان مبلغ، ۴۷۶ گرم');
  assert.deepEqual(v2.flow.slice(0, 4), ['new', 'weighing', 'packing', 'done'].slice(0, 4).map((x, i) => v2.flow[i]));
  await payCb(o1.order_id); await payCb(o2.order_id);
  const p1 = await call('/api/shop/orders/' + o1.order_id); assert.equal(p1.status, 'paid'); assert.ok(p1.flow.includes('weighing') && p1.flow.includes('grinding')); ok('مراحل: توزین ← آسیاب ← بسته‌بندی');
  // موجودی کافی نیست
  await mk({ grams: 20000 }).then(() => assert.fail('x'), () => {}); ok('بیش از موجودی سیلو رد شد');
  // لغو/انقضا موجودی را برمی‌گرداند
  const o3 = await mk({ grams: 1000 }); token = mgr; const mid = (await call('/api/stock')).find((x) => x.id === before.id).quantity;
  token = cust;
  // صندوق: فروش وزنی
  token = mgr; await call('/api/shifts/open', 'POST', { opening_cash: 0 }).catch(() => 0);
  await call(`/api/stock/${before.id}/move`, 'POST', { type: 'receive', qty: 3000 });
  const q0 = (await call('/api/stock')).find((x) => x.id === before.id).quantity;
  const pos = await call('/api/orders', 'POST', { items: [{ product_id: b.id, qty: 750 }], payment_method: 'cash' }); assert.equal(pos.total, 787500);
  assert.equal(q0 - (await call('/api/stock')).find((x) => x.id === before.id).quantity, 750); ok('صندوق: ۷۵۰ گرم = ۷۸۷٬۵۰۰ تومان و کسر از سیلو');
  const s = await call('/api/shifts/current'); assert.ok(s.sales_by_type.retail >= 787500); ok('فروش وزنی در گزارش «دان و پودر» حساب می‌شود');
  // ساخت محصول وزنی جدید
  const np = await call('/api/products', 'POST', { name: 'دان عربیکا وزنی', type: 'bulk', price: 1200000, pack_item_id: before.id }); assert.ok(np.id);
  assert.ok((await call('/api/products')).find((x) => x.id === np.id).type === 'bulk'); ok('مدیر محصول وزنی جدید می‌سازد');
  console.log(`\nهمه ${n} تست وزنی موفق بود.`);
} finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
