// تست حساب‌های شخصی و گزارش عملکرد کارکنان
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe6-'));
const PORT = 3993, base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, NODE_ENV: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));
let token = '';
const call = async (p, method = 'GET', body, expect = 200) => {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null); assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`); return data;
};
const login = async (user_id, pin, expect = 200) => (await call('/api/login', 'POST', { user_id, pin }, expect));
try {
  const names = await call('/api/login/users'); assert.ok(names.length >= 2 && !JSON.stringify(names).includes('pin')); ok('فهرست نام‌ها برای صفحه‌ی ورود (بدون رمز)');
  const mgrU = names.find((u) => u.role === 'manager'), cashU = names.find((u) => u.role === 'cashier');
  token = (await login(mgrU.id, '1234')).token;
  await login(mgrU.id, '1111', 401); ok('رمز دیگران برای این نام کار نمی‌کند');
  const a = await call('/api/users', 'POST', { name: 'سارا', role: 'cashier', pin: '2222' });
  const b = await call('/api/users', 'POST', { name: 'رضا', role: 'cashier', pin: '2222' }); // same pin allowed, different person
  await call('/api/users', 'POST', { name: 'سارا', role: 'cashier', pin: '3333' }, 409);
  await call('/api/users', 'POST', { name: 'x', role: 'cashier', pin: '12' }, 400); ok('ساخت کاربر، نام تکراری و رمز کوتاه رد می‌شود');
  await call('/api/login', 'POST', { pin: '2222' }, 401); ok('ورود فقط با رمز وقتی رمز تکراری است رد می‌شود');
  const mk = async (uid, items) => { token = (await login(uid, uid === a.id ? '2222' : '2222')).token; return call('/api/orders', 'POST', items); };
  // سارا شیفت را باز می‌کند و دو فروش دارد
  const prods = await call('/api/products'); const drink = prods.find((p) => p.type === 'drink');
  token = (await login(a.id, '2222')).token; await call('/api/shifts/open', 'POST', { opening_cash: 100000 });
  await call('/api/orders', 'POST', { items: [{ product_id: drink.id, qty: 2 }], payment_method: 'cash' });
  const o2 = await call('/api/orders', 'POST', { items: [{ product_id: drink.id, qty: 1 }], payment_method: 'card' });
  // رضا (همان شیفت باز) یک فروش دارد
  token = (await login(b.id, '2222')).token; await call('/api/orders', 'POST', { items: [{ product_id: drink.id, qty: 3 }], payment_method: 'cash' });
  ok('هر فروش به نام همان صندوقدار ثبت می‌شود');
  token = (await login(mgrU.id, '1234')).token;
  const rep = await call('/api/reports/staff'); const sara = rep.staff.find((r) => r.id === a.id), reza = rep.staff.find((r) => r.id === b.id);
  assert.equal(sara.orders, 2); assert.equal(sara.total, drink.price * 3); assert.equal(sara.cash, drink.price * 2); assert.equal(sara.card, drink.price);
  assert.equal(reza.orders, 1); assert.equal(reza.total, drink.price * 3); ok('گزارش فروش به تفکیک صندوقدار درست است');
  await call('/api/orders/' + o2.id + '/void', 'POST', {});
  const rep2 = await call('/api/reports/staff'); const s2 = rep2.staff.find((r) => r.id === a.id); assert.equal(s2.voids, 1); assert.equal(s2.total, drink.price * 2); ok('ابطال جدا شمرده می‌شود و از فروش کم می‌شود');
  assert.equal(rep2.shifts.length, 1); assert.equal(rep2.shifts[0].user_name, 'سارا'); ok('فهرست شیفت‌ها با نام باز‌کننده');
  const det = await call(`/api/reports/staff/${a.id}`); assert.equal(det.orders.length, 2); assert.ok(det.log.some((l) => l.action === 'order.void' || l.action === 'shift.open')); ok('جزئیات و لاگ عملیات یک نفر');
  await call('/api/reports/staff?from=2020-01-01&to=2020-01-02').then((r) => assert.equal(r.staff.reduce((x, y) => x + y.total, 0), 0)); ok('بازه‌ی تاریخ');
  token = (await login(a.id, '2222')).token; await call('/api/reports/staff', 'GET', null, 403); await call('/api/users', 'GET', null, 403); ok('صندوقدار به گزارش کارکنان و کاربران دسترسی ندارد');
  token = (await login(mgrU.id, '1234')).token;
  const old = (await login(b.id, '2222')).token;
  await call('/api/users/' + b.id, 'PUT', { active: false });
  await login(b.id, '2222', 401); token = old; await call('/api/products', 'GET', null, 401); ok('غیرفعال‌کردن کاربر ورود و نشست فعلی‌اش را قطع می‌کند');
  token = (await login(mgrU.id, '1234')).token;
  await call('/api/users/' + mgrU.id, 'PUT', { active: false }, 409); ok('مدیر نمی‌تواند خودش را غیرفعال کند');
  await call('/api/users/' + a.id, 'PUT', { pin: '5555' }); await login(a.id, '2222', 401); await login(a.id, '5555'); ok('تغییر رمز');
  for (let i = 0; i < 5; i++) await login(a.id, '0000', 401); await login(a.id, '5555', 429); ok('بعد از ۵ رمز اشتباه یک دقیقه قفل می‌شود');
  console.log(`\nهمه ${n} تست کاربران موفق بود.`);
} finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
