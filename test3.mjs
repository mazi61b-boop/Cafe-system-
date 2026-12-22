// تست انبار: ورود کالا، پر شدن خودکار سیلو، انبارگردانی
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import assert from 'node:assert/strict';
let n = 0; const ok = (m) => console.log(`  ✓ ${++n}. ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe3-'));
const PORT = 3995, base = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, NODE_ENV: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => srv.stdout.on('data', (d) => d.toString().includes('running') && r()));
srv.stderr.on('data', (d) => process.stderr.write(d));
let token = '';
const call = async (p, method = 'GET', body, expect = 200) => {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null); assert.equal(res.status, expect, `${method} ${p} -> ${res.status} ${JSON.stringify(data)}`); return data;
};
const qty = async (id) => (await call('/api/stock')).find((s) => s.id === id).quantity;
try {
  token = (await call('/api/login', 'POST', { pin: '1234' })).token;
  const silo = (await call('/api/stock')).find((s) => s.kind === 'bean'); const cap = silo.capacity;
  await call('/api/stock/' + silo.id + '/move', 'POST', { type: 'adjust', qty: cap * 0.5 });
  const w = await call('/api/warehouse', 'POST', { name: 'کیسه دان ۱۰ کیلویی', unit: 'g', min_qty: 5000, silo_id: silo.id, qty: 20000 });
  assert.equal(w.quantity, 20000); ok('کالای انبار با موجودی اولیه ساخته شد');
  await call('/api/warehouse/' + w.id + '/move', 'POST', { type: 'receive', qty: 5000, note: 'خرید' });
  assert.equal((await call('/api/warehouse')).items[0].quantity, 25000); ok('ورود کالا به انبار');
  await call('/api/warehouse/' + w.id + '/move', 'POST', { type: 'to_silo', qty: cap, note: 'x' }, 400); ok('انتقال بیش از ظرفیت سیلو رد شد');
  await call('/api/warehouse/' + w.id + '/move', 'POST', { type: 'to_silo', qty: 1000 }); assert.equal(await qty(silo.id), cap * 0.5 + 1000); ok('انتقال دستی از انبار به سیلو');
  // سیلو را زیر آستانه ببریم: باید خودکار پر شود
  await call('/api/stock/' + silo.id + '/move', 'POST', { type: 'adjust', qty: cap * 0.1 });
  assert.equal(await qty(silo.id), cap); ok('سیلوی کم‌موجودی بعد از هر تغییر خودکار تا سقف از انبار پر شد');
  const wh = (await call('/api/warehouse')).items[0]; assert.ok(wh.quantity < 25000 - 1000); ok('موجودی انبار به اندازه‌ی انتقال کم شد');
  // انبار ناکافی: فقط تا هرچه هست
  await call('/api/warehouse/' + w.id + '/move', 'POST', { type: 'adjust', qty: 700 });
  await call('/api/stock/' + silo.id + '/move', 'POST', { type: 'adjust', qty: 100 });
  assert.equal(await qty(silo.id), 800); assert.equal((await call('/api/warehouse')).items[0].quantity, 0); ok('اگر انبار کافی نباشد فقط به اندازه‌ی موجودی منتقل می‌شود');
  await call('/api/stock/' + silo.id + '/refill', 'PUT', { auto_refill: false, refill_below: 30 });
  await call('/api/warehouse/' + w.id + '/move', 'POST', { type: 'receive', qty: 3000 });
  await call('/api/warehouse/refill', 'POST', {}); assert.equal(await qty(silo.id), 800); ok('با خاموش‌کردن پر شدن خودکار، سیلو دست نمی‌خورد');
  // انبارگردانی
  const c = await call('/api/counts', 'POST', { note: 'پایان ماه' }); await call('/api/counts', 'POST', {}, 400); ok('فقط یک انبارگردانی باز مجاز است');
  const d = await call('/api/counts/' + c.id); const wl = d.lines.find((l) => l.target === 'wh'); assert.equal(wl.expected, 3000);
  await call(`/api/counts/${c.id}/lines`, 'PUT', { lines: [{ id: wl.id, counted: 2900 }] });
  const closed = await call(`/api/counts/${c.id}/close`, 'POST', {}); assert.equal(closed.adjusted, 1);
  assert.equal((await call('/api/warehouse')).items[0].quantity, 2900);
  const rep = await call('/api/counts/' + c.id); assert.equal(rep.status, 'closed'); assert.equal(rep.lines.find((l) => l.id === wl.id).variance, -100); ok('انبارگردانی بسته شد، کسری ۱۰۰ ثبت و موجودی اصلاح شد');
  await call(`/api/counts/${c.id}/lines`, 'PUT', { lines: [] }, 400); ok('انبارگردانی بسته قابل تغییر نیست');
  token = (await call('/api/login', 'POST', { pin: '1111' })).token; await call('/api/warehouse', 'GET', null, 403); ok('صندوق‌دار به انبار دسترسی ندارد');
  console.log(`\nهمه ${n} تست انبار موفق بود.`);
} finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
