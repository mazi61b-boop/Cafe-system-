// Phase 2: web shop API (customer PWA) + online-order queue for the cafe staff.
// Customer login = SMS one-time code. Payment = Zarinpal (or a clearly-labelled test gateway outside production).
import { normalizePhone } from './credit.js';

const PROD = process.env.NODE_ENV === 'production';
const SMS_KEY = process.env.KAVENEGAR_KEY || '';
const SMS_TEMPLATE = process.env.KAVENEGAR_TEMPLATE || 'verify';
const ZP_MERCHANT = process.env.ZARINPAL_MERCHANT || '';
const ZP_CURRENCY = process.env.ZARINPAL_CURRENCY || 'IRT'; // amounts in this app are toman
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const MOCK_PAY = !ZP_MERCHANT && !PROD; // fake gateway only when not in production
const DEV_OTP = !SMS_KEY && !PROD; // show the SMS code in the API response only when not in production
const PENDING_MINUTES = Number(process.env.PENDING_MINUTES || 20); // unpaid online orders release their reserved stock after this long
const OTP_TTL_MS = 2 * 60 * 1000;
const SESSION_MS = 30 * 24 * 3600 * 1000;
export default function registerShop({ db, route, tx, bad, audit, now, M, ANY, PUBLIC, sessions, crypto, addMovement, productsView, buildOrder, assertStock, saveLines, restoreStock, getSetting, setSetting, GRINDS, components, BULK_MIN, BULK_MAX, effectivePrice }) {
// stages depend on what was ordered: drinks are made, beans are weighed (+ ground on request) and packed
function flowFor(o) {
  const items = db.prepare('SELECT type, grind FROM order_items WHERE order_id=?').all(o.id);
  const f = ['new'];
  const gear = items.some((i) => i.type === 'gear'), retail = items.some((i) => i.type === 'retail');
  if (gear) f.push('confirmed');
  if (items.some((i) => i.type === 'drink')) f.push('preparing');
  if (retail) { f.push('weighing'); if (items.some((i) => i.grind && i.grind !== 'whole')) f.push('grinding'); f.push('packing'); }
  else if (gear) f.push('packing');
  f.push(o.delivery_type === 'ship' ? 'shipped' : 'ready', 'done');
  return f;
}
const stampStage = (id, stage) => {
  const cur = db.prepare('SELECT stage_log FROM orders WHERE id=?').get(id)?.stage_log;
  const log = cur ? JSON.parse(cur) : {}; if (!log[stage]) log[stage] = new Date().toISOString();
  db.prepare('UPDATE orders SET stage_log=? WHERE id=?').run(JSON.stringify(log), id);
};
  const CUSTOMER = ['customer'];
  const intSetting = (k, d) => Math.max(0, Math.round(Number(getSetting(k, d)) || 0));
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const baseUrl = (req) => PUBLIC_URL || `http://${req.headers.host}`;

  // ---------- reservation expiry ----------
  function expirePending() {
    const cutoff = new Date(Date.now() - PENDING_MINUTES * 60000).toISOString();
    for (const o of db.prepare("SELECT id FROM orders WHERE channel='online' AND status='pending_payment' AND created_at<?").all(cutoff))
      tx(() => { restoreStock(o.id, 'expire', null); db.prepare("UPDATE orders SET status='expired' WHERE id=? AND status='pending_payment'").run(o.id); });
  }
  setInterval(() => { try { expirePending(); } catch (e) { console.error('expire failed', e); } }, 60 * 1000).unref();

  // ---------- one-time codes ----------
  const otps = new Map(); // phone -> { hash, exp, tries, sentAt }
  const ipHits = new Map(); // ip -> [timestamps]
  async function sendSms(phone, code) {
    if (SMS_KEY) {
      const r = await fetch(`https://api.kavenegar.com/v1/${SMS_KEY}/verify/lookup.json?receptor=${phone}&token=${code}&template=${encodeURIComponent(SMS_TEMPLATE)}`);
      const j = await r.json().catch(() => null);
      if (j?.return?.status !== 200) throw bad('ارسال پیامک ناموفق بود', 502);
      return null;
    }
    if (DEV_OTP) { console.log(`[DEV] کد ورود ${phone}: ${code}`); return code; }
    throw bad('سرویس پیامک تنظیم نشده است', 503);
  }

  route('POST', '/api/shop/otp/request', PUBLIC, async ({ body, req }) => {
    const phone = normalizePhone(body.phone);
    if (!phone) throw bad('شماره موبایل نامعتبر است');
    const ip = req.socket.remoteAddress || '?';
    const hits = (ipHits.get(ip) || []).filter((t) => Date.now() - t < 3600 * 1000);
    if (hits.length >= 20) throw bad('تعداد درخواست‌ها زیاد است؛ بعداً دوباره تلاش کنید', 429);
    const prev = otps.get(phone);
    if (prev && Date.now() - prev.sentAt < 60 * 1000) throw bad('لطفاً ۱ دقیقه صبر کنید و دوباره تلاش کنید', 429);
    const code = String(crypto.randomInt(10000, 100000));
    const dev = await sendSms(phone, code);
    otps.set(phone, { hash: sha(code + ':' + phone), exp: Date.now() + OTP_TTL_MS, tries: 0, sentAt: Date.now() });
    ipHits.set(ip, [...hits, Date.now()]);
    return { ok: true, ...(dev ? { dev_code: dev } : {}) };
  });

  route('POST', '/api/shop/otp/verify', PUBLIC, ({ body }) => {
    const phone = normalizePhone(body.phone);
    const o = phone && otps.get(phone);
    if (!o || o.exp < Date.now()) throw bad('کد منقضی شده؛ دوباره کد بگیرید', 400);
    if (o.tries >= 5) { otps.delete(phone); throw bad('تعداد تلاش‌ها زیاد بود؛ دوباره کد بگیرید', 429); }
    o.tries++;
    const given = Buffer.from(sha(String(body.code ?? '').trim() + ':' + phone));
    const real = Buffer.from(o.hash);
    if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) throw bad('کد اشتباه است');
    otps.delete(phone);
    let c = db.prepare('SELECT * FROM customers WHERE phone=?').get(phone);
    if (c && !c.active) throw bad('این حساب غیرفعال است', 403);
    if (!c) {
      const name = String(body.name ?? '').trim().slice(0, 60) || 'مشتری';
      const id = Number(db.prepare('INSERT INTO customers(name,phone,created_at) VALUES(?,?,?)').run(name, phone, now()).lastInsertRowid);
      c = db.prepare('SELECT * FROM customers WHERE id=?').get(id);
    }
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { id: 'c' + c.id, customer_id: c.id, name: c.name, role: 'customer', exp: Date.now() + SESSION_MS });
    return { token, customer: { id: c.id, name: c.name, phone: c.phone, address: c.address } };
  });

  // ---------- public shop data ----------
  route('GET', '/api/shop/config', PUBLIC, () => ({
    grinds: GRINDS, bulk_min: BULK_MIN, bulk_max: BULK_MAX,
    cafe_name: getSetting('cafe_name', 'خانه قهوه'), shipping_fee: intSetting('shipping_fee', 0), free_shipping_over: intSetting('free_shipping_over', 0),
    pickup_note: getSetting('pickup_note', ''), mock_pay: MOCK_PAY, pay_enabled: MOCK_PAY || !!ZP_MERCHANT, pending_minutes: PENDING_MINUTES,
  }));
  route('GET', '/api/shop/menu', PUBLIC, () => {
    expirePending();
    return productsView().filter((p) => p.active).map((p) => ({
      id: p.id, name: p.name, category: p.category, type: p.type, price: p.price, available: p.can_make > 0, max: p.type === 'bulk' ? Math.min(p.can_make, BULK_MAX) : Math.min(p.can_make, 20),
      grindable: p.type !== 'drink' && db.prepare('SELECT kind FROM stock_items WHERE id=?').get(p.pack_item_id)?.kind === 'bean',
    }));
  });

  // ---------- customer account ----------
  const orderView = (o) => ({
    id: o.id, status: o.status, total: o.total, delivery_fee: o.delivery_fee, delivery_type: o.delivery_type, address: o.address,
    fulfilment: o.fulfilment, created_at: o.created_at, paid_at: o.paid_at, ref_id: o.ref_id,
    flow: flowFor(o), stage_log: o.stage_log ? JSON.parse(o.stage_log) : {},
    items: db.prepare('SELECT name,qty,price,type,grind,unit FROM order_items WHERE order_id=?').all(o.id).map((i) => ({ ...i, grind_name: i.grind ? GRINDS[i.grind] : null })),
  });
  route('GET', '/api/shop/me', CUSTOMER, ({ user }) => {
    const c = db.prepare('SELECT id,name,phone,address FROM customers WHERE id=?').get(user.customer_id);
    return { customer: c, orders: db.prepare("SELECT * FROM orders WHERE customer_id=? AND channel='online' ORDER BY id DESC LIMIT 20").all(c.id).map(orderView) };
  });
  route('PUT', '/api/shop/me', CUSTOMER, ({ user, body }) => {
    const name = String(body.name ?? '').trim().slice(0, 60);
    if (!name) throw bad('نام لازم است');
    db.prepare('UPDATE customers SET name=?, address=? WHERE id=?').run(name, String(body.address ?? '').trim().slice(0, 300) || null, user.customer_id);
    user.name = name;
    return { ok: true };
  });
  route('GET', '/api/shop/orders/:id', CUSTOMER, ({ user, params }) => {
    expirePending();
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND customer_id=? AND channel='online'").get(Number(params.id), user.customer_id);
    if (!o) throw bad('سفارش پیدا نشد', 404);
    return orderView(o);
  });

  // ---------- placing an order ----------
  route('POST', '/api/shop/orders', CUSTOMER, async ({ user, body, req }) => {
    expirePending();
    if (!MOCK_PAY && !ZP_MERCHANT) throw bad('پرداخت آنلاین هنوز فعال نشده است', 503);
    const customer = db.prepare('SELECT * FROM customers WHERE id=? AND active=1').get(user.customer_id);
    if (!customer) throw bad('حساب شما فعال نیست', 403);
    const type = body.delivery_type === 'ship' ? 'ship' : 'pickup';
    const address = String(body.address ?? '').trim().slice(0, 300);

    const order = tx(() => {
      const gearIn = Array.isArray(body.gear_items) ? body.gear_items : [];
      const hasMenu = Array.isArray(body.items) && body.items.length;
      if (!hasMenu && !gearIn.length) throw bad('سفارش خالی است');
      const b0 = hasMenu ? buildOrder(body.items, user.customer_id) : { lines: [], need: new Map(), total: 0 };
      const { lines, need } = b0; const gearLines = []; let gearTotal = 0, gearShip = 0;
      for (const gi of gearIn) {
        const e = db.prepare('SELECT * FROM equipment WHERE id=? AND active=1').get(Number(gi.equipment_id)); const q = Math.floor(Number(gi.qty));
        if (!e || !(q > 0) || q > 20) throw bad('کالای انتخاب‌شده نامعتبر است');
        if (e.price <= 0) throw bad(`«${e.name}» فقط با استعلام قیمت قابل خرید است`);
        if (e.stock < q) throw bad(`موجودی «${e.name}» کافی نیست (موجود: ${e.stock})`, 409);
        gearLines.push({ e, q }); gearTotal += e.price * q; gearShip += e.ship_fee * q;
      }
      const total = b0.total + gearTotal;
      if (type === 'ship') {
        if (lines.some((l) => l.p.type === 'drink')) throw bad('نوشیدنی ارسال نمی‌شود؛ فقط دان و پودر قابل ارسال است');
        if (address.length < 10) throw bad('آدرس کامل را وارد کنید');
      }
      assertStock(need);
      const free = intSetting('free_shipping_over', 0);
      const fee = type === 'ship' ? (!(free > 0 && total >= free) ? intSetting('shipping_fee', 0) : 0) + gearShip : 0;
      const id = Number(db.prepare(`INSERT INTO orders(shift_id,channel,total,payment_method,status,customer_id,fulfilment,delivery_type,address,delivery_fee,note,created_at)
        VALUES(NULL,'online',?,'online','pending_payment',?,'new',?,?,?,?,?)`)
        .run(total + fee, customer.id, type, type === 'ship' ? address : null, fee, String(body.note ?? '').slice(0, 200) || null, now()).lastInsertRowid);
      saveLines(id, lines);
      for (const { e, q } of gearLines) {
        db.prepare('INSERT INTO order_items(order_id,product_id,name,type,qty,price,equipment_id) VALUES(?,?,?,?,?,?,?)').run(id, -e.id, e.name, 'gear', q, e.price, e.id);
        db.prepare('UPDATE equipment SET stock=stock-? WHERE id=?').run(q, e.id);
      }
      for (const [itemId, q] of need) addMovement(itemId, -q, 'online', String(id), null); // reserve stock now
      if (type === 'ship') db.prepare('UPDATE customers SET address=? WHERE id=?').run(address, customer.id);
      return { id, total: total + fee };
    });

    try {
      const pay = await startPayment(order, customer, req);
      db.prepare('UPDATE orders SET authority=? WHERE id=?').run(pay.authority, order.id);
      return { order_id: order.id, total: order.total, pay_url: pay.url, mock: MOCK_PAY };
    } catch (e) {
      tx(() => { restoreStock(order.id, 'void', null); db.prepare("UPDATE orders SET status='expired' WHERE id=?").run(order.id); });
      throw e.status ? e : bad('اتصال به درگاه پرداخت ناموفق بود', 502);
    }
  });

  // ---------- gateway ----------
  async function startPayment(order, customer, req) {
    if (MOCK_PAY) return { authority: 'MOCK' + order.id, url: `/api/shop/mockpay?order=${order.id}` };
    const r = await fetch('https://api.zarinpal.com/pg/v4/payment/request.json', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ merchant_id: ZP_MERCHANT, amount: order.total, currency: ZP_CURRENCY, description: `سفارش شماره ${order.id}`,
        callback_url: `${baseUrl(req)}/api/shop/pay/callback?order=${order.id}`, metadata: { mobile: customer.phone } }),
    });
    const j = await r.json().catch(() => null);
    if (j?.data?.code !== 100 || !j.data.authority) throw bad('درگاه پرداخت پاسخ نداد', 502);
    return { authority: j.data.authority, url: `https://www.zarinpal.com/pg/StartPay/${j.data.authority}` };
  }
  async function verifyPayment(order, authority) {
    if (MOCK_PAY) return { ok: authority === 'MOCK' + order.id, ref: 'MOCK-' + order.id };
    const r = await fetch('https://api.zarinpal.com/pg/v4/payment/verify.json', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ merchant_id: ZP_MERCHANT, amount: order.total, currency: ZP_CURRENCY, authority }),
    });
    const j = await r.json().catch(() => null);
    return { ok: [100, 101].includes(j?.data?.code), ref: String(j?.data?.ref_id ?? '') };
  }

  route('GET', '/api/shop/mockpay', PUBLIC, ({ query }) => {
    if (!MOCK_PAY) throw bad('پیدا نشد', 404);
    const id = Number(query.get('order'));
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND channel='online'").get(id);
    if (!o) throw bad('سفارش پیدا نشد', 404);
    return { __html: `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <body style="font-family:Tahoma,sans-serif;max-width:420px;margin:12vh auto;padding:20px;text-align:center">
      <h2>درگاه پرداخت آزمایشی</h2><p style="color:#b8402f">این صفحه فقط برای آزمایش است؛ پول واقعی برداشت نمی‌شود.</p>
      <p>سفارش ${id} — مبلغ ${o.total.toLocaleString('fa-IR')} تومان</p>
      <p><a href="/api/shop/pay/callback?order=${id}&Authority=MOCK${id}&Status=OK" style="display:block;padding:14px;background:#3f7d58;color:#fff;border-radius:10px;text-decoration:none;margin-bottom:10px">پرداخت موفق</a>
      <a href="/api/shop/pay/callback?order=${id}&Authority=MOCK${id}&Status=NOK" style="display:block;padding:14px;background:#b8402f;color:#fff;border-radius:10px;text-decoration:none">انصراف / پرداخت ناموفق</a></p></body></html>` };
  });

  // the gateway sends the customer back here
  route('GET', '/api/shop/pay/callback', PUBLIC, async ({ query }) => {
    const id = Number(query.get('order'));
    const authority = String(query.get('Authority') ?? '');
    const done = (ok) => ({ __redirect: `/shop/#/order/${id}${ok ? '' : '?failed=1'}` });
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND channel='online'").get(id);
    if (!o || !o.authority || o.authority !== authority) return { __redirect: '/shop/' };
    if (o.status === 'paid') return done(true);
    if (o.status === 'void') return done(false);

    if (query.get('Status') !== 'OK') {
      tx(() => {
        const cur = db.prepare('SELECT status FROM orders WHERE id=?').get(id);
        if (cur.status === 'pending_payment') { restoreStock(id, 'void', null); db.prepare("UPDATE orders SET status='expired' WHERE id=?").run(id); }
      });
      return done(false);
    }
    const v = await verifyPayment(o, authority);
    if (!v.ok) {
      tx(() => {
        const cur = db.prepare('SELECT status FROM orders WHERE id=?').get(id);
        if (cur.status === 'pending_payment') { restoreStock(id, 'void', null); db.prepare("UPDATE orders SET status='expired' WHERE id=?").run(id); }
      });
      return done(false);
    }
    const ok = tx(() => {
      const cur = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
      if (cur.status === 'paid') return true;
      if (cur.status === 'expired') { // paid after the reservation lapsed: take the stock again if it is still there
        const need = new Map(); const gneed = [];
        for (const it of db.prepare('SELECT * FROM order_items WHERE order_id=?').all(id)) {
          if (it.equipment_id) { gneed.push(it); continue; }
          const p = db.prepare('SELECT * FROM products WHERE id=?').get(it.product_id);
          const comps = components(p);
          for (const c of comps) need.set(c.stock_item_id, (need.get(c.stock_item_id) || 0) + c.qty * it.qty);
        }
        try { assertStock(need); for (const g of gneed) if (db.prepare('SELECT stock FROM equipment WHERE id=?').get(g.equipment_id).stock < g.qty) throw bad('x'); } catch {
          db.prepare("UPDATE orders SET ref_id=?, note=COALESCE(note,'')||' | پرداخت پس از انقضا و موجودی کافی نبود؛ بازپرداخت لازم است' WHERE id=?").run(v.ref, id);
          audit(null, 'online.refund_needed', `#${id} کد پیگیری ${v.ref}`);
          return false;
        }
        for (const [itemId, q] of need) addMovement(itemId, -q, 'online', String(id), null);
        for (const g of gneed) db.prepare('UPDATE equipment SET stock=stock-? WHERE id=?').run(g.qty, g.equipment_id);
      }
      db.prepare("UPDATE orders SET status='paid', paid_at=?, ref_id=? WHERE id=?").run(now(), v.ref, id);
      stampStage(id, 'new');
      audit(null, 'online.paid', `#${id} مبلغ ${cur.total} کد پیگیری ${v.ref}`);
      return true;
    });
    return done(ok);
  });

  // ---------- staff: online order queue ----------
  const staffOrder = (o) => {
    const c = db.prepare('SELECT name,phone FROM customers WHERE id=?').get(o.customer_id);
    return { ...orderView(o), customer_name: c?.name, customer_phone: c?.phone, note: o.note };
  };
  route('GET', '/api/online/orders', ANY, () => {
    expirePending();
    return db.prepare("SELECT * FROM orders WHERE channel='online' AND status IN ('paid','void') ORDER BY (fulfilment='done'), id DESC LIMIT 60").all().map(staffOrder);
  });
  route('GET', '/api/online/count', ANY, () => ({ new_orders: db.prepare("SELECT COUNT(*) c FROM orders WHERE channel='online' AND status='paid' AND fulfilment='new'").get().c }));
  route('PUT', '/api/online/orders/:id/fulfilment', ANY, ({ params, body, user }) => {
    const o = db.prepare("SELECT * FROM orders WHERE id=? AND channel='online'").get(Number(params.id));
    if (!o) throw bad('سفارش پیدا نشد', 404);
    if (o.status !== 'paid') throw bad('فقط سفارش‌های پرداخت‌شده قابل پیگیری‌اند', 409);
    if (!flowFor(o).includes(body.fulfilment)) throw bad('این مرحله برای این سفارش معتبر نیست');
    db.prepare('UPDATE orders SET fulfilment=? WHERE id=?').run(body.fulfilment, o.id);
    stampStage(o.id, body.fulfilment);
    audit(user, 'online.fulfil', `#${o.id} → ${body.fulfilment}`);
    return staffOrder(db.prepare('SELECT * FROM orders WHERE id=?').get(o.id));
  });

  // ---------- settings ----------
  const SETTING_KEYS = ['cafe_name', 'pickup_note', 'shipping_fee', 'free_shipping_over'];
  route('GET', '/api/settings', M, () => ({ cafe_name: getSetting('cafe_name', 'خانه قهوه'), pickup_note: getSetting('pickup_note', ''),
    shipping_fee: intSetting('shipping_fee', 0), free_shipping_over: intSetting('free_shipping_over', 0), gateway: ZP_MERCHANT ? 'zarinpal' : MOCK_PAY ? 'mock' : 'none', sms: SMS_KEY ? 'kavenegar' : DEV_OTP ? 'dev' : 'none' }));
  route('PUT', '/api/settings', M, ({ body, user }) => {
    for (const k of SETTING_KEYS) {
      if (body[k] === undefined) continue;
      const v = k.endsWith('fee') || k.endsWith('over') ? Math.max(0, Math.round(Number(body[k]) || 0)) : String(body[k]).slice(0, 200);
      setSetting(k, v);
    }
    audit(user, 'settings.update', JSON.stringify(body));
    return { ok: true };
  });
}
