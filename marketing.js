// Per-customer price lists (wholesale / custom prices) and SMS campaigns (discount announcements).
const SMS_KEY = process.env.KAVENEGAR_KEY || '';
const SMS_SENDER = process.env.KAVENEGAR_SENDER || ''; // your Kavenegar line number; empty = Kavenegar default line

export default function registerMarketing({ db, route, tx, bad, audit, now, M, ANY, CUSTOMER, productsView, effectivePrice, getSetting, setSetting }) {
  const CUST = ['customer'];
  const kinds = { retail: 'خرد', wholesale: 'عمده' };

  // ---- price lists ----
  route('GET', '/api/customers/:id/prices', M, ({ params }) => {
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(Number(params.id));
    if (!c) throw bad('مشتری پیدا نشد', 404);
    const over = new Map(db.prepare('SELECT product_id, price FROM customer_prices WHERE customer_id=?').all(c.id).map((r) => [r.product_id, r.price]));
    return { customer: { id: c.id, name: c.name, kind: c.kind, price_adjust_pct: c.price_adjust_pct },
      products: db.prepare("SELECT * FROM products WHERE active=1 ORDER BY category,id").all().map((p) => ({ product_id: p.id, name: p.name, type: p.type, base: p.price, custom: over.get(p.id) ?? null, effective: effectivePrice(p, c.id) })) };
  });
  route('PUT', '/api/customers/:id/prices', M, ({ params, body, user }) => tx(() => {
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(Number(params.id));
    if (!c) throw bad('مشتری پیدا نشد', 404);
    const pct = Number(body.price_adjust_pct ?? c.price_adjust_pct);
    if (!Number.isFinite(pct) || pct < -90 || pct > 200) throw bad('درصد تعدیل قیمت باید بین ۹۰- و ۲۰۰ باشد');
    const kind = kinds[body.kind] ? body.kind : c.kind;
    db.prepare('UPDATE customers SET kind=?, price_adjust_pct=?, sms_optin=? WHERE id=?').run(kind, pct, body.sms_optin === undefined ? c.sms_optin : body.sms_optin ? 1 : 0, c.id);
    if (body.prices && typeof body.prices === 'object') for (const [pid, v] of Object.entries(body.prices)) {
      if (v === null || v === '') db.prepare('DELETE FROM customer_prices WHERE customer_id=? AND product_id=?').run(c.id, Number(pid));
      else {
        const price = Math.round(Number(v));
        if (!Number.isFinite(price) || price < 0 || price > 1e10) throw bad('قیمت نامعتبر است');
        if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(Number(pid))) throw bad('محصول نامعتبر است');
        db.prepare('INSERT INTO customer_prices(customer_id,product_id,price) VALUES(?,?,?) ON CONFLICT(customer_id,product_id) DO UPDATE SET price=excluded.price').run(c.id, Number(pid), price);
      }
    }
    audit(user, 'customer.prices', `${c.name}: ${kinds[kind]} ${pct}%`);
    return { ok: true };
  }));
  // what the logged-in shop customer pays (applied on the server at checkout too)
  route('GET', '/api/shop/my-prices', CUST, ({ user }) => {
    const out = {}; for (const p of db.prepare('SELECT * FROM products WHERE active=1').all()) { const e = effectivePrice(p, user.customer_id); if (e !== p.price) out[p.id] = e; }
    return out;
  });

  // ---- SMS campaigns ----
  const audienceSql = {
    all: 'sms_optin=1', wholesale: "sms_optin=1 AND kind='wholesale'", retail: "sms_optin=1 AND kind='retail'",
  };
  const recipients = (aud) => {
    if (!audienceSql[aud]) throw bad('گروه گیرنده نامعتبر است');
    return db.prepare(`SELECT id,name,phone FROM customers WHERE active=1 AND phone IS NOT NULL AND ${audienceSql[aud]}`).all();
  };
  const footer = () => getSetting('sms_footer', 'لغو۱۱');
  const compose = (text) => `${text.trim()}\n${getSetting('cafe_name', 'خانه قهوه')}${footer() ? '\n' + footer() : ''}`;

  async function sendOne(phone, message) {
    if (!SMS_KEY) return { simulated: true };
    const q = new URLSearchParams({ receptor: phone, message, ...(SMS_SENDER ? { sender: SMS_SENDER } : {}) });
    const r = await fetch(`https://api.kavenegar.com/v1/${SMS_KEY}/sms/send.json?${q}`);
    const j = await r.json().catch(() => null);
    if (j?.return?.status !== 200) throw new Error(j?.return?.message || 'خطای سرویس پیامک');
    return {};
  }
  async function run(id, list, message) {
    const upd = db.prepare('UPDATE campaigns SET sent=sent+?, failed=failed+? WHERE id=?'), log = db.prepare('INSERT INTO sms_log(campaign_id,phone,status,error,created_at) VALUES(?,?,?,?,?)');
    for (const c of list) {
      try { const r = await sendOne(c.phone, message); log.run(id, c.phone, r.simulated ? 'simulated' : 'sent', null, now()); upd.run(1, 0, id); }
      catch (e) { log.run(id, c.phone, 'failed', String(e.message).slice(0, 120), now()); upd.run(0, 1, id); }
      await new Promise((r) => setTimeout(r, SMS_KEY ? 120 : 5));
    }
    db.prepare("UPDATE campaigns SET status='done' WHERE id=?").run(id);
  }

  route('GET', '/api/sms/status', M, () => ({ configured: !!SMS_KEY, sender: SMS_SENDER || null, footer: footer(), limit_per_day: 3 }));
  route('PUT', '/api/sms/footer', M, ({ body, user }) => { setSetting('sms_footer', String(body.footer ?? '').slice(0, 30)); audit(user, 'sms.footer', body.footer); return { ok: true }; });
  route('POST', '/api/campaigns/preview', M, ({ body }) => {
    const list = recipients(body.audience || 'all'); const text = String(body.text ?? '');
    const len = compose(text || ' ').length; // Persian SMS: 70 chars per part (67 when multipart)
    return { count: list.length, chars: len, parts: len <= 70 ? 1 : Math.ceil(len / 67), message: compose(text || '…') };
  });
  route('POST', '/api/campaigns', M, ({ body, user }) => {
    const text = String(body.text ?? '').trim();
    if (text.length < 5 || text.length > 300) throw bad('متن پیامک باید بین ۵ تا ۳۰۰ حرف باشد');
    const aud = body.audience || 'all', list = recipients(aud);
    if (!list.length) throw bad('هیچ مشتری‌ای با رضایت دریافت پیامک در این گروه نیست', 409);
    if (Number(body.confirm_count) !== list.length) throw bad('تعداد گیرندگان تغییر کرده؛ دوباره پیش‌نمایش بگیرید', 409);
    const today = now().slice(0, 10);
    if (db.prepare("SELECT COUNT(*) c FROM campaigns WHERE created_at>=?").get(today).c >= 3) throw bad('حداکثر ۳ ارسال انبوه در روز مجاز است', 429);
    const id = Number(db.prepare('INSERT INTO campaigns(text,audience,total,simulated,created_by,created_at) VALUES(?,?,?,?,?,?)').run(text, aud, list.length, SMS_KEY ? 0 : 1, user.name, now()).lastInsertRowid);
    audit(user, 'sms.campaign', `#${id} ${list.length} گیرنده`);
    run(id, list, compose(text)).catch((e) => console.error('campaign failed', e));
    return { id, total: list.length, simulated: !SMS_KEY };
  });
  route('GET', '/api/campaigns', M, () => db.prepare('SELECT * FROM campaigns ORDER BY id DESC LIMIT 30').all());
  route('GET', '/api/campaigns/:id', M, ({ params }) => {
    const c = db.prepare('SELECT * FROM campaigns WHERE id=?').get(Number(params.id));
    if (!c) throw bad('پیدا نشد', 404);
    return { campaign: c, failures: db.prepare("SELECT phone,error FROM sms_log WHERE campaign_id=? AND status='failed' LIMIT 50").all(c.id) };
  });
}
