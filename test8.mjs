// تست قیمت اختصاصی مشتری (عمده) و کمپین پیامکی
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe8-'));
const PORT = 3991, base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, NODE_ENV: '', KAVENEGAR_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));
let token = '';
const call = async (p, method = 'GET', body, expect = 200) => {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null); assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`); return data;
};
const as = async (pin) => { token = (await call('/api/login', 'POST', { pin })).token; };
try {
  await as('1234');
  const prods = await call('/api/products'); const drink = prods.find((p) => p.name === 'اسپرسو') || prods.find((p) => p.type === 'drink'); const bulk = prods.find((p) => p.type === 'bulk');
  const w = await call('/api/customers', 'POST', { name: 'کافه‌ی همکار', phone: '09121111111', kind: 'wholesale', price_adjust_pct: -10, sms_optin: true });
  const r = await call('/api/customers', 'POST', { name: 'مشتری خرد', phone: '09122222222', sms_optin: true });
  const x = await call('/api/customers', 'POST', { name: 'بدون رضایت', phone: '09123333333' });
  await call('/api/shifts/open', 'POST', { opening_cash: 0 });
  // -10٪
  const o1 = await call('/api/orders', 'POST', { items: [{ product_id: drink.id, qty: 2 }], payment_method: 'cash', customer_id: w.id });
  assert.equal(o1.total, Math.round(drink.price * 0.9 / 100) * 100 * 2); ok('مشتری عمده با ۱۰٪ تعدیل قیمت خرید نقدی می‌کند (بدون نسیه)');
  const o0 = await call('/api/orders', 'POST', { items: [{ product_id: drink.id, qty: 2 }], payment_method: 'cash', customer_id: r.id }); assert.equal(o0.total, drink.price * 2); ok('مشتری خرد قیمت عادی');
  assert.equal((await call('/api/customers')).find((c) => c.id === w.id).balance, 0); ok('خرید نقدی مشتری، بدهی ایجاد نمی‌کند');
  // قیمت اختصاصی محصول (بالاتر از قیمت پایه)
  await call(`/api/customers/${r.id}/prices`, 'PUT', { kind: 'wholesale', price_adjust_pct: 0, prices: { [drink.id]: drink.price + 5000, [bulk.id]: 900000 } });
  const o2 = await call('/api/orders', 'POST', { items: [{ product_id: drink.id, qty: 1 }, { product_id: bulk.id, grams: 1000 }], payment_method: 'cash', customer_id: r.id });
  assert.equal(o2.total, drink.price + 5000 + 900000); ok('قیمت اختصاصی هر محصول (بالاتر یا پایین‌تر از پایه) روی سفارش اعمال می‌شود، حتی کیلویی');
  const pr = await call(`/api/customers/${r.id}/prices`); assert.equal(pr.products.find((p) => p.product_id === drink.id).effective, drink.price + 5000); ok('فهرست قیمت‌های مشتری');
  await call(`/api/customers/${r.id}/prices`, 'PUT', { prices: { [drink.id]: null } }); assert.equal((await call(`/api/customers/${r.id}/prices`)).products.find((p) => p.product_id === drink.id).custom, null); ok('حذف قیمت اختصاصی');
  await call(`/api/customers/${r.id}/prices`, 'PUT', { price_adjust_pct: 500 }, 400); ok('درصد نامعقول رد می‌شود');
  // صندوقدار نمی‌تواند قیمت‌ها را عوض کند
  await as('1111'); await call(`/api/customers/${r.id}/prices`, 'PUT', { price_adjust_pct: -50 }, 403); await call('/api/campaigns', 'POST', { text: 'سلام تخفیف', audience: 'all' }, 403); ok('فقط مدیر قیمت و پیامک را مدیریت می‌کند');
  // پیامک
  await as('1234');
  const st = await call('/api/sms/status'); assert.equal(st.configured, false);
  const pv = await call('/api/campaigns/preview', 'POST', { audience: 'all', text: 'این هفته ۱۰٪ تخفیف دان قهوه' }); assert.equal(pv.count, 2); assert.ok(pv.message.includes('لغو۱۱')); ok('پیش‌نمایش: فقط مشتریان دارای رضایت (۲ نفر از ۳) و پانویس لغو');
  assert.equal((await call('/api/campaigns/preview', 'POST', { audience: 'wholesale', text: 'x' })).count, 2); // r became wholesale too
  await call('/api/campaigns', 'POST', { text: 'کم', audience: 'all', confirm_count: 2 }, 400);
  await call('/api/campaigns', 'POST', { text: 'این هفته ۱۰٪ تخفیف دان قهوه', audience: 'all', confirm_count: 1 }, 409); ok('تعداد تأییدی نادرست یا متن کوتاه رد می‌شود');
  const c = await call('/api/campaigns', 'POST', { text: 'این هفته ۱۰٪ تخفیف دان قهوه', audience: 'all', confirm_count: 2 }); assert.ok(c.simulated);
  let det; for (let i = 0; i < 40; i++) { det = await call('/api/campaigns/' + c.id); if (det.campaign.status === 'done') break; await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(det.campaign.sent, 2); assert.equal(det.campaign.failed, 0); ok('ارسال (حالت آزمایشی بدون کلید) برای ۲ نفر انجام و ثبت شد');
  await call('/api/campaigns', 'POST', { text: 'دومین پیام تخفیف', audience: 'all', confirm_count: 2 }); await call('/api/campaigns', 'POST', { text: 'سومین پیام تخفیف', audience: 'all', confirm_count: 2 });
  await call('/api/campaigns', 'POST', { text: 'چهارمین پیام تخفیف', audience: 'all', confirm_count: 2 }, 429); ok('سقف ۳ ارسال انبوه در روز');
  // سفارش آنلاین با قیمت اختصاصی
  token = ''; const otp = await call('/api/shop/otp/request', 'POST', { phone: '09121111111' });
  token = (await call('/api/shop/otp/verify', 'POST', { phone: '09121111111', code: otp.dev_code, name: 'x' })).token;
  const mine = await call('/api/shop/my-prices'); assert.equal(mine[drink.id], Math.round(drink.price * 0.9 / 100) * 100); ok('مشتری عمده در سایت قیمت خودش را می‌بیند');
  const oo = await call('/api/shop/orders', 'POST', { items: [{ product_id: drink.id, qty: 1 }], delivery_type: 'pickup' }); assert.equal((await call('/api/shop/orders/' + oo.order_id)).total, Math.round(drink.price * 0.9 / 100) * 100); ok('قیمت اختصاصی در خرید آنلاین هم از سمت سرور اعمال می‌شود');
  // صفحه‌ی لینک‌ها
  const lk = await (await fetch(base + '/links/')).text(); assert.ok(lk.includes('wa.me') && lk.includes('instagram')); ok('صفحه‌ی /links/ برای QR سرو می‌شود');
  console.log(`\nهمه ${n} تست قیمت اختصاصی و پیامک موفق بود.`);
} finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
