// تست مرجوعی، تخفیف (با تأیید مدیر) و پرداخت ترکیبی نقد+کارت
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe7-'));
const PORT = 3992, base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, NODE_ENV: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));
let token = '';
const call = async (p, method = 'GET', body, expect = 200) => {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null); assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`); return data;
};
const as = async (pin) => { token = (await call('/api/login', 'POST', { pin })).token; };
try {
  await as('1234'); const names = await call('/api/login/users'); const mgr = names.find((u) => u.role === 'manager');
  const prods = await call('/api/products'); const drink = prods.find((p) => p.type === 'drink'); const bag = prods.find((p) => p.type === 'retail');
  await call('/api/shifts/open', 'POST', { opening_cash: 1000000 });
  await as('1111');
  // ---- تخفیف ----
  const items = [{ product_id: drink.id, qty: 2 }];
  await call('/api/orders', 'POST', { items, payment_method: 'cash', discount: { type: 'percent', value: 10 } }, 403); ok('تخفیف بدون تأیید مدیر رد می‌شود');
  await call('/api/orders', 'POST', { items, payment_method: 'cash', discount: { type: 'percent', value: 10 }, approver: { user_id: mgr.id, pin: '0000' } }, 403); ok('رمز غلط مدیر رد می‌شود');
  const d1 = await call('/api/orders', 'POST', { items, payment_method: 'cash', discount: { type: 'percent', value: 10 }, approver: { user_id: mgr.id, pin: '1234' } });
  assert.equal(d1.discount, drink.price * 2 * 0.1); assert.equal(d1.total, drink.price * 2 - d1.discount); ok('تخفیف ۱۰٪ با تأیید مدیر: مبلغ نهایی درست');
  await call('/api/orders', 'POST', { items, payment_method: 'cash', discount: { type: 'amount', value: drink.price * 5 }, approver: { user_id: mgr.id, pin: '1234' } }, 400); ok('تخفیف بیشتر از مبلغ رد می‌شود');
  await as('1234'); const d2 = await call('/api/orders', 'POST', { items, payment_method: 'cash', discount: { type: 'amount', value: 5000 } }); assert.equal(d2.total, drink.price * 2 - 5000); ok('مدیر بدون تأیید تخفیف می‌دهد');
  // ---- ترکیبی ----
  await as('1111');
  const sp = await call('/api/orders', 'POST', { items: [{ product_id: drink.id, qty: 4 }], payment_method: 'split', cash_amount: 30000, payment_ref: 'RRN1' });
  assert.equal(sp.total, drink.price * 4);
  await call('/api/orders', 'POST', { items, payment_method: 'split', cash_amount: 0 }, 400); await call('/api/orders', 'POST', { items, payment_method: 'split', cash_amount: 99999999 }, 400); ok('پرداخت ترکیبی: مبلغ نقد نامعتبر رد می‌شود');
  const cur = await call('/api/shifts/current'); // نقد: d1 + d2 + 30000 ؛ کارت: بقیه‌ی ترکیبی
  assert.equal(cur.cash_sales_now, d1.total + d2.total + 30000); assert.equal(cur.card_sales_now, drink.price * 4 - 30000); assert.equal(cur.expected_cash_now, 1000000 + cur.cash_sales_now); ok('نقد و کارت شیفت: سهم هر بخش ترکیبی درست جمع شد');
  assert.equal(cur.discount_total, d1.discount + 5000); ok('جمع تخفیف‌های شیفت');
  // ---- مرجوعی ----
  const ord = await call('/api/orders/' + sp.id + '/returnable'); assert.equal(ord.items[0].remaining, 4); assert.deepEqual(ord.refund_methods, ['cash', 'card']);
  await call('/api/orders/' + sp.id + '/return', 'POST', { items: [{ order_item_id: ord.items[0].id, qty: 1 }], method: 'cash' }, 403); ok('مرجوعی صندوقدار بدون تأیید مدیر رد می‌شود');
  const ap = { user_id: mgr.id, pin: '1234' };
  const r1 = await call('/api/orders/' + sp.id + '/return', 'POST', { items: [{ order_item_id: ord.items[0].id, qty: 1 }], method: 'cash', approver: ap }); assert.equal(r1.amount, drink.price); ok('مرجوعی یکی از ۴ نوشیدنی = قیمت یکی');
  await call('/api/orders/' + sp.id + '/return', 'POST', { items: [{ order_item_id: ord.items[0].id, qty: 4 }], method: 'cash', approver: ap }, 409); ok('بیشتر از باقی‌مانده مرجوع نمی‌شود');
  const cur2 = await call('/api/shifts/current'); assert.equal(cur2.returns_total, drink.price); assert.equal(cur2.expected_cash_now, cur.expected_cash_now - drink.price); ok('بازپرداخت نقد از موجودی مورد انتظار صندوق کم می‌شود');
  const r2 = await call('/api/orders/' + sp.id + '/return', 'POST', { items: [{ order_item_id: ord.items[0].id, qty: 3 }], method: 'card', approver: ap }); assert.equal(r1.amount + r2.amount, sp.total); ok('مرجوعی بقیه: جمع دو مرجوعی = کل سفارش');
  await as('1234'); await call('/api/orders/' + sp.id + '/void', 'POST', {}, 409); ok('سفارش دارای مرجوعی ابطال نمی‌شود');
  // مرجوعی با تخفیف: متناسب
  const dis = await call('/api/orders/' + d1.id + '/returnable'); const rr = await call('/api/orders/' + d1.id + '/return', 'POST', { items: [{ order_item_id: dis.items[0].id, qty: 1 }], method: 'cash' });
  assert.equal(rr.amount, Math.round(drink.price * (d1.total / (drink.price * 2)))); ok('مرجوعی سفارش تخفیف‌دار به نسبت تخفیف است');
  // مرجوعی بسته‌ی دان + برگشت به سیلو
  const stockBefore = (await call('/api/stock')).find((s) => s.id === bag.pack_item_id).quantity;
  const bo = await call('/api/orders', 'POST', { items: [{ product_id: bag.id, qty: 1 }], payment_method: 'cash' });
  const bq = (await call('/api/stock')).find((s) => s.id === bag.pack_item_id).quantity; assert.equal(stockBefore - bq, bag.pack_qty);
  const bi = await call('/api/orders/' + bo.id + '/returnable');
  await call('/api/orders/' + bo.id + '/return', 'POST', { items: [{ order_item_id: bi.items[0].id, qty: 1 }], restock: true });
  assert.equal((await call('/api/stock')).find((s) => s.id === bag.pack_item_id).quantity, stockBefore); ok('مرجوعی بسته با «برگشت به انبار» موجودی سیلو را برمی‌گرداند');
  // نسیه
  const cu = await call('/api/customers', 'POST', { name: 'مشتری تست', phone: '09120000001', settle_type: 'monthly', credit_limit: 5000000 });
  const co = await call('/api/orders', 'POST', { items, payment_method: 'credit', customer_id: cu.id }); const bal = (await call('/api/customers')).find((c) => c.id === cu.id).balance;
  const ci = await call('/api/orders/' + co.id + '/returnable'); assert.deepEqual(ci.refund_methods, ['credit']);
  await call('/api/orders/' + co.id + '/return', 'POST', { items: [{ order_item_id: ci.items[0].id, qty: 2 }] });
  assert.equal((await call('/api/customers')).find((c) => c.id === cu.id).balance, bal - co.total); ok('مرجوعی سفارش نسیه از بدهی مشتری کم می‌شود');
  // گزارش‌ها
  const rep = await call('/api/reports/staff'); const mg = rep.staff.find((r) => r.id === mgr.id); const cs = rep.staff.find((r) => r.role === 'cashier' && r.orders);
  assert.ok(mg.returns >= 3 && cs.discounts >= d1.discount); ok('گزارش کارکنان: تخفیف و مرجوعی هر نفر');
  const daily = await call('/api/reports/daily'); assert.ok(daily[0].returns > 0 && daily[0].discounts > 0 && daily[0].total > 0); ok('گزارش روزانه خالص است (منهای مرجوعی)');
  const list = await call('/api/returns'); assert.ok(list.length >= 5); ok('فهرست مرجوعی‌ها برای مدیر');
  console.log(`\nهمه ${n} تست مرجوعی و تخفیف موفق بود.`);
} finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
