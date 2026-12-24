// ویترین تجهیزات کافه: دستگاه، آسیاب، لوازم... با عکس، موجودی، درخواست خرید/استعلام مشتری
export default function registerEquipment({ db, route, tx, bad, audit, now, M, PUBLIC }) {
  const CUSTOMER = ['customer'];
  db.exec(`
  CREATE TABLE IF NOT EXISTS equipment(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'سایر', brand TEXT, price INTEGER NOT NULL DEFAULT 0,
    description TEXT, specs TEXT, warranty TEXT, stock INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    featured INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS equipment_images(
    id INTEGER PRIMARY KEY, equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
    mime TEXT NOT NULL, data BLOB NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS equipment_requests(
    id INTEGER PRIMARY KEY, equipment_id INTEGER NOT NULL REFERENCES equipment(id), equipment_name TEXT NOT NULL, qty INTEGER NOT NULL DEFAULT 1,
    customer_id INTEGER, name TEXT, phone TEXT, address TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'new', stock_applied INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_eqimg ON equipment_images(equipment_id, sort);
  CREATE INDEX IF NOT EXISTS idx_eqreq ON equipment_requests(status, created_at);`);

  if (!db.prepare('PRAGMA table_info(equipment)').all().some((c) => c.name === 'ship_fee')) db.exec('ALTER TABLE equipment ADD COLUMN ship_fee INTEGER NOT NULL DEFAULT 0');
  const str = (v, max, what, req = false) => { const s = String(v ?? '').trim(); if (req && !s) throw bad(`${what} را بنویسید`); if (s.length > max) throw bad(`${what} خیلی طولانی است`); return s || null; };
  const int = (v, what, max = 1e10) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw bad(`${what} نامعتبر است`); return n; };
  const imgs = (id) => db.prepare('SELECT id FROM equipment_images WHERE equipment_id=? ORDER BY sort,id').all(id).map((x) => x.id);
  const parseSpecs = (t) => (t ? t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(':'); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : ['', l]; }) : []);
  const staffView = (e) => ({ ...e, images: imgs(e.id) });
  const pubView = (e) => ({ id: e.id, name: e.name, category: e.category, brand: e.brand, price: e.price, description: e.description, specs: parseSpecs(e.specs),
    warranty: e.warranty, ship_fee: e.ship_fee, in_stock: e.stock > 0, buyable: e.price > 0 && e.stock > 0, featured: !!e.featured, images: imgs(e.id) });
  const fields = (b) => ({
    name: str(b.name, 120, 'نام', true), category: str(b.category, 40, 'دسته') || 'سایر', brand: str(b.brand, 60, 'برند'), price: int(b.price ?? 0, 'قیمت'),
    description: str(b.description, 3000, 'توضیحات'), specs: str(b.specs, 3000, 'مشخصات'), warranty: str(b.warranty, 120, 'گارانتی'),
    ship_fee: int(b.ship_fee ?? 0, 'هزینه‌ی ارسال', 1e8), stock: int(b.stock ?? 0, 'موجودی', 1e6), featured: b.featured ? 1 : 0,
  });

  // ---------- مدیر ----------
  route('GET', '/api/equipment', M, () => db.prepare('SELECT * FROM equipment WHERE active=1 ORDER BY id DESC').all().map(staffView));
  route('POST', '/api/equipment', M, ({ body, user }) => {
    const f = fields(body);
    const id = Number(db.prepare('INSERT INTO equipment(name,category,brand,price,description,specs,warranty,stock,featured,ship_fee,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(f.name, f.category, f.brand, f.price, f.description, f.specs, f.warranty, f.stock, f.featured, f.ship_fee, now()).lastInsertRowid);
    audit(user, 'equipment.create', f.name); return staffView(db.prepare('SELECT * FROM equipment WHERE id=?').get(id));
  });
  route('PUT', '/api/equipment/:id', M, ({ params, body, user }) => {
    const e = db.prepare('SELECT * FROM equipment WHERE id=?').get(Number(params.id)); if (!e) throw bad('پیدا نشد', 404);
    const f = fields({ ...e, ...body });
    db.prepare('UPDATE equipment SET name=?,category=?,brand=?,price=?,description=?,specs=?,warranty=?,stock=?,featured=?,ship_fee=? WHERE id=?')
      .run(f.name, f.category, f.brand, f.price, f.description, f.specs, f.warranty, f.stock, f.featured, f.ship_fee, e.id);
    audit(user, 'equipment.edit', f.name); return staffView(db.prepare('SELECT * FROM equipment WHERE id=?').get(e.id));
  });
  route('DELETE', '/api/equipment/:id', M, ({ params, user }) => {
    const e = db.prepare('SELECT * FROM equipment WHERE id=?').get(Number(params.id)); if (!e) throw bad('پیدا نشد', 404);
    db.prepare('UPDATE equipment SET active=0 WHERE id=?').run(e.id); audit(user, 'equipment.remove', e.name); return { ok: true };
  });
  route('POST', '/api/equipment/:id/images', M, ({ params, body }) => {
    const e = db.prepare('SELECT * FROM equipment WHERE id=?').get(Number(params.id)); if (!e) throw bad('پیدا نشد', 404);
    if (imgs(e.id).length >= 6) throw bad('حداکثر ۶ عکس برای هر کالا');
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || '')); if (!m) throw bad('فقط عکس JPG، PNG یا WebP');
    const buf = Buffer.from(m[2], 'base64'); if (buf.length > 330 * 1024) throw bad('عکس بزرگ است (حداکثر ۳۳۰ کیلوبایت؛ برنامه خودش کوچک می‌کند)');
    const sort = (db.prepare('SELECT MAX(sort) m FROM equipment_images WHERE equipment_id=?').get(e.id).m ?? -1) + 1;
    const id = Number(db.prepare('INSERT INTO equipment_images(equipment_id,mime,data,sort) VALUES(?,?,?,?)').run(e.id, m[1], buf, sort).lastInsertRowid);
    return { id };
  });
  route('DELETE', '/api/equipment/images/:imgId', M, ({ params }) => { db.prepare('DELETE FROM equipment_images WHERE id=?').run(Number(params.imgId)); return { ok: true }; });
  route('GET', '/api/equipment-requests', M, () => db.prepare('SELECT * FROM equipment_requests ORDER BY (status=\'new\') DESC, id DESC LIMIT 200').all());
  route('PUT', '/api/equipment-requests/:id', M, ({ params, body, user }) => tx(() => {
    const r = db.prepare('SELECT * FROM equipment_requests WHERE id=?').get(Number(params.id)); if (!r) throw bad('پیدا نشد', 404);
    if (!['new', 'contacted', 'sold', 'cancelled'].includes(body.status)) throw bad('وضعیت نامعتبر است');
    let applied = r.stock_applied;
    if (body.status === 'sold' && !applied) {
      const e = db.prepare('SELECT stock FROM equipment WHERE id=?').get(r.equipment_id);
      if (e.stock < r.qty) throw bad(`موجودی کافی نیست (موجودی: ${e.stock})`, 409);
      db.prepare('UPDATE equipment SET stock=stock-? WHERE id=?').run(r.qty, r.equipment_id); applied = 1;
    } else if (body.status !== 'sold' && applied) { db.prepare('UPDATE equipment SET stock=stock+? WHERE id=?').run(r.qty, r.equipment_id); applied = 0; }
    db.prepare('UPDATE equipment_requests SET status=?, stock_applied=? WHERE id=?').run(body.status, applied, r.id);
    audit(user, 'equipment.request', `#${r.id} → ${body.status}`); return { ok: true };
  }));

  // ---------- مشتری ----------
  route('GET', '/api/shop/equipment', PUBLIC, () => {
    const items = db.prepare('SELECT * FROM equipment WHERE active=1 ORDER BY featured DESC, id DESC').all().map(pubView);
    return { items, categories: [...new Set(items.map((i) => i.category))] };
  });
  route('GET', '/api/shop/equipment/:id', PUBLIC, ({ params }) => {
    const e = db.prepare('SELECT * FROM equipment WHERE id=? AND active=1').get(Number(params.id)); if (!e) throw bad('پیدا نشد', 404); return pubView(e);
  });
  route('GET', '/api/shop/equipment-image/:imgId', PUBLIC, ({ params }) => {
    const i = db.prepare('SELECT i.mime,i.data FROM equipment_images i JOIN equipment e ON e.id=i.equipment_id WHERE i.id=? AND e.active=1').get(Number(params.imgId));
    if (!i) throw bad('پیدا نشد', 404); return { __bin: Buffer.from(i.data), mime: i.mime };
  });
  route('POST', '/api/shop/equipment/:id/request', CUSTOMER, ({ params, body, user }) => {
    const e = db.prepare('SELECT * FROM equipment WHERE id=? AND active=1').get(Number(params.id)); if (!e) throw bad('پیدا نشد', 404);
    const qty = int(body.qty ?? 1, 'تعداد', 100); if (qty < 1) throw bad('تعداد نامعتبر است');
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(user.customer_id);
    const today = db.prepare("SELECT COUNT(*) n FROM equipment_requests WHERE customer_id=? AND created_at > datetime('now','-1 day')").get(c.id).n;
    if (today >= 10) throw bad('تعداد درخواست امروز شما زیاد است؛ با کافه تماس بگیرید', 429);
    const name = str(body.name, 80, 'نام', true), address = str(body.address, 300, 'آدرس');
    const id = Number(db.prepare('INSERT INTO equipment_requests(equipment_id,equipment_name,qty,customer_id,name,phone,address,note,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(e.id, e.name, qty, c.id, name, c.phone, address, str(body.note, 500, 'توضیح'), now()).lastInsertRowid);
    return { id };
  });
  route('GET', '/api/shop/equipment-requests', CUSTOMER, ({ user }) =>
    db.prepare('SELECT id,equipment_name,qty,status,created_at FROM equipment_requests WHERE customer_id=? ORDER BY id DESC LIMIT 30').all(user.customer_id));
}
