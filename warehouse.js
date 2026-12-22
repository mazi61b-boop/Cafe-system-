// انبار، انتقال خودکار به سیلو و انبارگردانی
export default function registerWarehouse({ db, route, tx, bad, audit, now, M, addMovement, hooks }) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS wh_items(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL CHECK(unit IN ('g','ml','pcs')),
    quantity REAL NOT NULL DEFAULT 0, min_qty REAL NOT NULL DEFAULT 0,
    silo_id INTEGER REFERENCES stock_items(id), active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS wh_movements(
    id INTEGER PRIMARY KEY, wh_item_id INTEGER NOT NULL REFERENCES wh_items(id),
    delta REAL NOT NULL, reason TEXT NOT NULL, ref TEXT, user_id INTEGER, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS counts(
    id INTEGER PRIMARY KEY, status TEXT NOT NULL DEFAULT 'open', note TEXT, created_by TEXT, created_at TEXT NOT NULL, closed_at TEXT);
  CREATE TABLE IF NOT EXISTS count_lines(
    id INTEGER PRIMARY KEY, count_id INTEGER NOT NULL REFERENCES counts(id), target TEXT NOT NULL CHECK(target IN ('wh','silo')),
    item_id INTEGER NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL, expected REAL NOT NULL, counted REAL);
  `);
  const cols = db.prepare('PRAGMA table_info(stock_items)').all().map((c) => c.name);
  if (!cols.includes('auto_refill')) db.exec('ALTER TABLE stock_items ADD COLUMN auto_refill INTEGER NOT NULL DEFAULT 1');
  if (!cols.includes('refill_below')) db.exec('ALTER TABLE stock_items ADD COLUMN refill_below REAL NOT NULL DEFAULT 30');

  const round = (n) => Math.round(n * 1000) / 1000;
  const num = (v, what = 'مقدار') => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw bad(`${what} نامعتبر است`); return n; };
  function whMove(id, delta, reason, ref, userId) {
    db.prepare('UPDATE wh_items SET quantity = quantity + ? WHERE id=?').run(delta, id);
    db.prepare('INSERT INTO wh_movements(wh_item_id,delta,reason,ref,user_id,created_at) VALUES(?,?,?,?,?,?)').run(id, delta, reason, ref ?? null, userId ?? null, now());
  }
  const view = (w) => {
    const silo = w.silo_id ? db.prepare('SELECT id,name FROM stock_items WHERE id=?').get(w.silo_id) : null;
    return { ...w, silo_name: silo?.name ?? null, low: w.quantity <= w.min_qty };
  };

  // پر کردن خودکار: هر سیلویی که از آستانه پایین‌تر رفته از انبار پر می‌شود (تا ظرفیت، یا تا هرچه در انبار هست)
  function autoRefill() {
    const done = [];
    const silos = db.prepare('SELECT * FROM stock_items WHERE active=1 AND auto_refill=1 AND capacity>0').all();
    for (const s of silos) {
      if (s.quantity > (s.refill_below / 100) * s.capacity + 1e-9) continue;
      let need = s.capacity - s.quantity;
      for (const w of db.prepare('SELECT * FROM wh_items WHERE silo_id=? AND active=1 AND quantity>0 ORDER BY id').all(s.id)) {
        if (need <= 1e-9) break;
        const take = round(Math.min(need, w.quantity));
        if (take <= 0) continue;
        tx(() => { whMove(w.id, -take, 'to_silo', `silo:${s.id}`, null); addMovement(s.id, take, 'refill', `wh:${w.id}`, null); });
        need -= take; done.push({ silo: s.name, from: w.name, qty: take });
        audit(null, 'warehouse.autorefill', `${w.name} → ${s.name}: ${take}`);
      }
    }
    return done;
  }
  hooks.after.push(() => { try { autoRefill(); } catch (e) { console.error('autorefill', e); } });
  setInterval(() => { try { autoRefill(); } catch (e) { console.error('autorefill', e); } }, 30 * 1000).unref();

  route('GET', '/api/warehouse', M, () => ({
    items: db.prepare('SELECT * FROM wh_items WHERE active=1 ORDER BY id').all().map(view),
    silos: db.prepare('SELECT id,name,unit,quantity,capacity,auto_refill,refill_below FROM stock_items WHERE active=1 ORDER BY id').all(),
  }));
  route('POST', '/api/warehouse', M, ({ body, user }) => {
    const name = String(body.name || '').trim(); if (!name) throw bad('نام کالا را بنویسید');
    if (!['g', 'ml', 'pcs'].includes(body.unit)) throw bad('واحد نامعتبر است');
    const silo = body.silo_id ? Number(body.silo_id) : null;
    if (silo && !db.prepare('SELECT 1 FROM stock_items WHERE id=?').get(silo)) throw bad('سیلو پیدا نشد');
    return tx(() => {
      const id = Number(db.prepare('INSERT INTO wh_items(name,unit,quantity,min_qty,silo_id) VALUES(?,?,0,?,?)').run(name, body.unit, num(body.min_qty ?? 0, 'حداقل'), silo).lastInsertRowid);
      const q = num(body.qty ?? 0); if (q > 0) whMove(id, q, 'receive', 'initial', user.id);
      audit(user, 'warehouse.create', name);
      return view(db.prepare('SELECT * FROM wh_items WHERE id=?').get(id));
    });
  });
  route('PUT', '/api/warehouse/:id', M, ({ params, body, user }) => {
    const w = db.prepare('SELECT * FROM wh_items WHERE id=?').get(Number(params.id)); if (!w) throw bad('کالا پیدا نشد', 404);
    const silo = body.silo_id ? Number(body.silo_id) : null;
    db.prepare('UPDATE wh_items SET name=?, min_qty=?, silo_id=? WHERE id=?').run(String(body.name || w.name).trim(), num(body.min_qty ?? w.min_qty, 'حداقل'), silo, w.id);
    audit(user, 'warehouse.edit', w.name); return view(db.prepare('SELECT * FROM wh_items WHERE id=?').get(w.id));
  });
  route('POST', '/api/warehouse/:id/move', M, ({ params, body, user }) => tx(() => {
    const w = db.prepare('SELECT * FROM wh_items WHERE id=?').get(Number(params.id)); if (!w) throw bad('کالا پیدا نشد', 404);
    const q = num(body.qty);
    if (body.type === 'receive') { if (q <= 0) throw bad('مقدار باید بیشتر از صفر باشد'); whMove(w.id, q, 'receive', body.note, user.id); }
    else if (body.type === 'waste') { if (q <= 0 || q > w.quantity) throw bad('مقدار ضایعات نامعتبر است'); whMove(w.id, -q, 'waste', body.note, user.id); }
    else if (body.type === 'adjust') whMove(w.id, q - w.quantity, 'adjust', body.note, user.id);
    else if (body.type === 'to_silo') {
      if (!w.silo_id) throw bad('این کالا به سیلویی وصل نیست');
      const s = db.prepare('SELECT * FROM stock_items WHERE id=?').get(w.silo_id);
      if (q <= 0 || q > w.quantity) throw bad('در انبار به این اندازه موجودی نیست');
      if (s.quantity + q > s.capacity + 1e-9) throw bad(`ظرفیت سیلو پر می‌شود (فضای خالی: ${round(s.capacity - s.quantity)})`);
      whMove(w.id, -q, 'to_silo', `silo:${s.id}`, user.id); addMovement(s.id, q, 'refill', `wh:${w.id}`, user.id);
    } else throw bad('نوع حرکت نامعتبر است');
    audit(user, 'warehouse.' + body.type, `${w.name}: ${q}`);
    return view(db.prepare('SELECT * FROM wh_items WHERE id=?').get(w.id));
  }));
  route('GET', '/api/warehouse/:id/movements', M, ({ params }) =>
    db.prepare('SELECT * FROM wh_movements WHERE wh_item_id=? ORDER BY id DESC LIMIT 50').all(Number(params.id)));
  route('PUT', '/api/stock/:id/refill', M, ({ params, body, user }) => {
    const s = db.prepare('SELECT * FROM stock_items WHERE id=?').get(Number(params.id)); if (!s) throw bad('سیلو پیدا نشد', 404);
    const pct = Number(body.refill_below); if (!(pct >= 1 && pct <= 90)) throw bad('درصد باید بین ۱ تا ۹۰ باشد');
    db.prepare('UPDATE stock_items SET auto_refill=?, refill_below=? WHERE id=?').run(body.auto_refill ? 1 : 0, pct, s.id);
    audit(user, 'silo.refill_cfg', `${s.name}: ${body.auto_refill ? pct + '%' : 'off'}`);
    const done = autoRefill(); return { ok: true, refilled: done };
  });
  route('POST', '/api/warehouse/refill', M, () => ({ refilled: autoRefill() }));

  // ---------- انبارگردانی ----------
  route('POST', '/api/counts', M, ({ body, user }) => tx(() => {
    if (db.prepare("SELECT 1 FROM counts WHERE status='open'").get()) throw bad('یک انبارگردانی باز وجود دارد؛ اول آن را ببندید');
    const id = Number(db.prepare('INSERT INTO counts(note,created_by,created_at) VALUES(?,?,?)').run(body.note ?? null, user.name, now()).lastInsertRowid);
    const ins = db.prepare('INSERT INTO count_lines(count_id,target,item_id,name,unit,expected) VALUES(?,?,?,?,?,?)');
    for (const w of db.prepare('SELECT * FROM wh_items WHERE active=1 ORDER BY id').all()) ins.run(id, 'wh', w.id, w.name, w.unit, w.quantity);
    for (const s of db.prepare('SELECT * FROM stock_items WHERE active=1 ORDER BY id').all()) ins.run(id, 'silo', s.id, 'سیلو: ' + s.name, s.unit, s.quantity);
    audit(user, 'count.open', '#' + id); return { id };
  }));
  route('GET', '/api/counts', M, () => db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM count_lines l WHERE l.count_id=c.id AND l.counted IS NOT NULL AND ABS(l.counted-l.expected)>0.0005) AS diffs,
    (SELECT COUNT(*) FROM count_lines l WHERE l.count_id=c.id AND l.counted IS NOT NULL) AS counted_n, (SELECT COUNT(*) FROM count_lines l WHERE l.count_id=c.id) AS total_n FROM counts c ORDER BY id DESC LIMIT 20`).all());
  route('GET', '/api/counts/:id', M, ({ params }) => {
    const c = db.prepare('SELECT * FROM counts WHERE id=?').get(Number(params.id)); if (!c) throw bad('پیدا نشد', 404);
    return { ...c, lines: db.prepare('SELECT * FROM count_lines WHERE count_id=? ORDER BY id').all(c.id).map((l) => ({ ...l, variance: l.counted == null ? null : round(l.counted - l.expected) })) };
  });
  route('PUT', '/api/counts/:id/lines', M, ({ params, body }) => tx(() => {
    const c = db.prepare('SELECT * FROM counts WHERE id=?').get(Number(params.id)); if (!c) throw bad('پیدا نشد', 404);
    if (c.status !== 'open') throw bad('این انبارگردانی بسته شده است');
    const up = db.prepare('UPDATE count_lines SET counted=? WHERE id=? AND count_id=?');
    for (const l of body.lines || []) {
      if (l.counted === '' || l.counted == null) up.run(null, Number(l.id), c.id); else up.run(num(l.counted, 'عدد شمارش'), Number(l.id), c.id);
    }
    return { ok: true };
  }));
  route('POST', '/api/counts/:id/close', M, ({ params, user }) => tx(() => {
    const c = db.prepare('SELECT * FROM counts WHERE id=?').get(Number(params.id)); if (!c) throw bad('پیدا نشد', 404);
    if (c.status !== 'open') throw bad('قبلاً بسته شده است');
    let adjusted = 0;
    for (const l of db.prepare('SELECT * FROM count_lines WHERE count_id=? AND counted IS NOT NULL').all(c.id)) {
      if (l.target === 'wh') {
        const w = db.prepare('SELECT quantity FROM wh_items WHERE id=?').get(l.item_id); const d = round(l.counted - w.quantity);
        if (Math.abs(d) > 1e-9) { whMove(l.item_id, d, 'count', `count:${c.id}`, user.id); adjusted++; }
      } else {
        const s = db.prepare('SELECT quantity,capacity,name FROM stock_items WHERE id=?').get(l.item_id);
        if (l.counted > s.capacity + 1e-9) throw bad(`شمارش «${s.name}» از ظرفیت سیلو بیشتر است`);
        const d = round(l.counted - s.quantity);
        if (Math.abs(d) > 1e-9) { addMovement(l.item_id, d, 'adjust', `count:${c.id}`, user.id); adjusted++; }
      }
    }
    db.prepare("UPDATE counts SET status='closed', closed_at=? WHERE id=?").run(now(), c.id);
    audit(user, 'count.close', `#${c.id}, ${adjusted} اصلاح`); return { ok: true, adjusted };
  }));
}
