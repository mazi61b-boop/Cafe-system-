// Cafe system - phase 1 backend: products, silo inventory, orders, shifts, backup.
// Zero dependencies: Node 22+ (node:sqlite).
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORT = Number(process.env.PORT || 3000);
const BACKUP_KEEP = 30;
fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
const db = new DatabaseSync(process.env.DB_PATH || path.join(DATA_DIR, 'cafe.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('manager','cashier')),
  pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS stock_items(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL CHECK(unit IN ('g','ml','pcs')),
  quantity REAL NOT NULL DEFAULT 0, capacity REAL NOT NULL, min_qty REAL NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'other', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS stock_movements(
  id INTEGER PRIMARY KEY, stock_item_id INTEGER NOT NULL REFERENCES stock_items(id),
  delta REAL NOT NULL, reason TEXT NOT NULL, ref TEXT, user_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('drink','retail')), price INTEGER NOT NULL,
  pack_item_id INTEGER REFERENCES stock_items(id), pack_qty REAL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS recipes(
  product_id INTEGER NOT NULL REFERENCES products(id), stock_item_id INTEGER NOT NULL REFERENCES stock_items(id),
  qty REAL NOT NULL, PRIMARY KEY(product_id, stock_item_id));
CREATE TABLE IF NOT EXISTS shifts(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, opened_at TEXT NOT NULL, closed_at TEXT,
  opening_cash INTEGER NOT NULL, cash_sales INTEGER, card_sales INTEGER,
  expected_cash INTEGER, counted_cash INTEGER, diff INTEGER, status TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, shift_id INTEGER NOT NULL REFERENCES shifts(id), channel TEXT NOT NULL DEFAULT 'pos',
  total INTEGER NOT NULL, payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','card')),
  status TEXT NOT NULL DEFAULT 'paid', user_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS order_items(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL,
  name TEXT NOT NULL, type TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_logs(
  id INTEGER PRIMARY KEY, user_id INTEGER, user_name TEXT, action TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL);
`);

const now = () => new Date().toISOString();
const hashPin = (pin) => crypto.createHash('sha256').update('cafe-salt:' + pin).digest('hex');
const tx = (fn) => {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
};
const audit = (u, action, detail) =>
  db.prepare('INSERT INTO audit_logs(user_id,user_name,action,detail,created_at) VALUES(?,?,?,?,?)')
    .run(u?.id ?? null, u?.name ?? null, action, detail ?? null, now());

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg, status = 400) => new HttpError(status, msg);

// ---------- seed (sample data, editable from the admin panel) ----------
function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c) return;
  const u = db.prepare('INSERT INTO users(name,role,pin_hash) VALUES(?,?,?)');
  u.run('مدیر', 'manager', hashPin('1234'));
  u.run('صندوقدار', 'cashier', hashPin('1111'));
  const s = db.prepare('INSERT INTO stock_items(name,unit,quantity,capacity,min_qty,kind) VALUES(?,?,?,?,?,?)');
  const silo = (n, u2, q, c, m, k) => Number(s.run(n, u2, q, c, m, k).lastInsertRowid);
  const beanA = silo('سیلوی ۱ - دان اسپرسو', 'g', 3800, 5000, 1000, 'bean');
  silo('سیلوی ۲ - دان هاوس بلند', 'g', 2200, 5000, 1000, 'bean');
  silo('سیلوی ۳ - دان بدون کافئین', 'g', 450, 3000, 600, 'bean');
  const milk = silo('شیر', 'ml', 12000, 20000, 4000, 'milk');
  const cocoa = silo('پودر کاکائو', 'g', 1500, 2000, 300, 'powder');
  const p = db.prepare('INSERT INTO products(name,category,type,price,pack_item_id,pack_qty) VALUES(?,?,?,?,?,?)');
  const r = db.prepare('INSERT INTO recipes(product_id,stock_item_id,qty) VALUES(?,?,?)');
  const drink = (n, price, parts) => {
    const id = Number(p.run(n, 'نوشیدنی', 'drink', price, null, null).lastInsertRowid);
    for (const [item, q] of parts) r.run(id, item, q);
  };
  drink('اسپرسو', 85000, [[beanA, 18]]);
  drink('لاته', 140000, [[beanA, 18], [milk, 200]]);
  drink('کاپوچینو', 135000, [[beanA, 18], [milk, 150]]);
  drink('هات چاکلت', 150000, [[cocoa, 25], [milk, 200]]);
  p.run('دان اسپرسو ۲۵۰ گرم', 'دان و پودر', 'retail', 280000, beanA, 250);
  p.run('دان اسپرسو ۵۰۰ گرم', 'دان و پودر', 'retail', 540000, beanA, 500);
  p.run('دان اسپرسو ۱ کیلو', 'دان و پودر', 'retail', 1050000, beanA, 1000);
  p.run('پودر کاکائو ۲۵۰ گرم', 'دان و پودر', 'retail', 190000, cocoa, 250);
}
seed();

// ---------- domain helpers ----------
const components = (product) =>
  product.type === 'retail'
    ? [{ stock_item_id: product.pack_item_id, qty: product.pack_qty }]
    : db.prepare('SELECT stock_item_id, qty FROM recipes WHERE product_id=?').all(product.id);

function addMovement(itemId, delta, reason, ref, userId) {
  db.prepare('UPDATE stock_items SET quantity = quantity + ? WHERE id=?').run(delta, itemId);
  db.prepare('INSERT INTO stock_movements(stock_item_id,delta,reason,ref,user_id,created_at) VALUES(?,?,?,?,?,?)')
    .run(itemId, delta, reason, ref ?? null, userId ?? null, now());
}

const currentShift = () => db.prepare("SELECT * FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1").get();

function shiftSummary(shift) {
  const t = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN payment_method='cash' THEN total END),0) cash,
      COALESCE(SUM(CASE WHEN payment_method='card' THEN total END),0) card,
      COUNT(*) n
    FROM orders WHERE shift_id=? AND status='paid'`).get(shift.id);
  const byType = db.prepare(`SELECT oi.type, COALESCE(SUM(oi.qty*oi.price),0) total FROM order_items oi
    JOIN orders o ON o.id=oi.order_id WHERE o.shift_id=? AND o.status='paid' GROUP BY oi.type`).all(shift.id);
  const voided = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE shift_id=? AND status='void'").get(shift.id);
  return {
    ...shift, cash_sales_now: t.cash, card_sales_now: t.card, orders: t.n,
    expected_cash_now: shift.opening_cash + t.cash,
    sales_by_type: Object.fromEntries(byType.map((x) => [x.type, x.total])),
    voided_count: voided.c, voided_total: voided.s,
  };
}

function makeBackup(reason) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  let name = `cafe-${stamp}-${reason}.db`;
  const dir = path.join(DATA_DIR, 'backups');
  let n = 1;
  while (fs.existsSync(path.join(dir, name))) name = `cafe-${stamp}-${reason}-${n++}.db`;
  db.exec(`VACUUM INTO '${path.join(dir, name).replace(/'/g, "''")}'`);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
  for (const old of files.slice(0, Math.max(0, files.length - BACKUP_KEEP))) fs.unlinkSync(path.join(dir, old));
  return name;
}

const stockView = (i) => ({ ...i, pct: i.capacity ? Math.max(0, Math.min(100, (i.quantity / i.capacity) * 100)) : 0, low: i.quantity < i.min_qty });

function productsView() {
  const items = new Map(db.prepare('SELECT * FROM stock_items').all().map((i) => [i.id, i]));
  return db.prepare('SELECT * FROM products ORDER BY category, id').all().map((p) => {
    const comps = components(p);
    const can = comps.length ? Math.min(...comps.map((c) => Math.floor((items.get(c.stock_item_id)?.quantity ?? 0) / c.qty))) : 0;
    return { ...p, recipe: p.type === 'drink' ? comps : undefined, can_make: Math.max(0, can) };
  });
}

// ---------- routes ----------
const sessions = new Map();
const routes = [];
const route = (method, pattern, roles, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, re, keys, roles, handler });
};
const M = ['manager'], ANY = ['manager', 'cashier'], PUBLIC = null;

route('POST', '/api/login', PUBLIC, ({ body }) => {
  const u = db.prepare('SELECT * FROM users WHERE pin_hash=? AND active=1').get(hashPin(String(body.pin ?? '')));
  if (!u) throw bad('رمز اشتباه است', 401);
  const token = crypto.randomBytes(24).toString('hex');
  const user = { id: u.id, name: u.name, role: u.role };
  sessions.set(token, user);
  return { token, user };
});

route('GET', '/api/products', ANY, () => productsView());
route('POST', '/api/products', M, ({ body, user }) => saveProduct(null, body, user));
route('PUT', '/api/products/:id', M, ({ params, body, user }) => saveProduct(Number(params.id), body, user));

function saveProduct(id, b, user) {
  const name = String(b.name ?? '').trim();
  if (!name || !(b.price >= 0) || !['drink', 'retail'].includes(b.type)) throw bad('اطلاعات محصول ناقص است');
  return tx(() => {
    if (id === null) {
      id = Number(db.prepare('INSERT INTO products(name,category,type,price,pack_item_id,pack_qty,active) VALUES(?,?,?,?,?,?,?)')
        .run(name, b.category || (b.type === 'drink' ? 'نوشیدنی' : 'دان و پودر'), b.type, Math.round(b.price),
          b.type === 'retail' ? b.pack_item_id : null, b.type === 'retail' ? b.pack_qty : null, b.active === false ? 0 : 1).lastInsertRowid);
      audit(user, 'product.create', name);
    } else {
      const old = db.prepare('SELECT * FROM products WHERE id=?').get(id);
      if (!old) throw bad('محصول پیدا نشد', 404);
      db.prepare('UPDATE products SET name=?,category=?,price=?,pack_item_id=?,pack_qty=?,active=? WHERE id=?')
        .run(name, b.category || old.category, Math.round(b.price), old.type === 'retail' ? b.pack_item_id ?? old.pack_item_id : null,
          old.type === 'retail' ? b.pack_qty ?? old.pack_qty : null, b.active === false ? 0 : 1, id);
      if (old.price !== Math.round(b.price)) audit(user, 'product.price', `${name}: ${old.price} -> ${Math.round(b.price)}`);
    }
    if (b.type === 'drink' && Array.isArray(b.recipe)) {
      db.prepare('DELETE FROM recipes WHERE product_id=?').run(id);
      for (const c of b.recipe) if (c.qty > 0) db.prepare('INSERT OR REPLACE INTO recipes VALUES(?,?,?)').run(id, c.stock_item_id, c.qty);
    }
    return { id };
  });
}

route('GET', '/api/stock', ANY, () => db.prepare('SELECT * FROM stock_items WHERE active=1 ORDER BY id').all().map(stockView));
route('POST', '/api/stock', M, ({ body, user }) => {
  if (!body.name || !(body.capacity > 0) || !['g', 'ml', 'pcs'].includes(body.unit)) throw bad('اطلاعات سیلو ناقص است');
  const id = Number(db.prepare('INSERT INTO stock_items(name,unit,quantity,capacity,min_qty,kind) VALUES(?,?,?,?,?,?)')
    .run(body.name, body.unit, 0, body.capacity, body.min_qty || 0, body.kind || 'other').lastInsertRowid);
  audit(user, 'stock.create', body.name);
  return { id };
});
route('PUT', '/api/stock/:id', M, ({ params, body, user }) => {
  const it = db.prepare('SELECT * FROM stock_items WHERE id=?').get(Number(params.id));
  if (!it) throw bad('سیلو پیدا نشد', 404);
  db.prepare('UPDATE stock_items SET name=?,capacity=?,min_qty=? WHERE id=?')
    .run(body.name ?? it.name, body.capacity ?? it.capacity, body.min_qty ?? it.min_qty, it.id);
  audit(user, 'stock.update', it.name);
  return { ok: true };
});
route('POST', '/api/stock/:id/move', M, ({ params, body, user }) => tx(() => {
  const it = db.prepare('SELECT * FROM stock_items WHERE id=?').get(Number(params.id));
  if (!it) throw bad('سیلو پیدا نشد', 404);
  const q = Number(body.qty);
  if (!Number.isFinite(q) || q < 0) throw bad('مقدار نامعتبر است');
  if (body.type === 'receive') {
    if (q <= 0) throw bad('مقدار باید بیشتر از صفر باشد');
    if (it.quantity + q > it.capacity + 1e-9) throw bad(`ظرفیت سیلو پر می‌شود (فضای خالی: ${it.capacity - it.quantity})`);
    addMovement(it.id, q, 'purchase', null, user.id);
  } else if (body.type === 'waste') {
    if (q <= 0 || q > it.quantity) throw bad('مقدار ضایعات نامعتبر است');
    addMovement(it.id, -q, 'waste', body.note, user.id);
  } else if (body.type === 'adjust') {
    if (q > it.capacity) throw bad('مقدار شمارش‌شده از ظرفیت بیشتر است');
    addMovement(it.id, q - it.quantity, 'adjust', body.note, user.id);
  } else throw bad('نوع حرکت نامعتبر است');
  audit(user, 'stock.' + body.type, `${it.name}: ${q}`);
  return stockView(db.prepare('SELECT * FROM stock_items WHERE id=?').get(it.id));
}));
route('GET', '/api/stock/:id/movements', ANY, ({ params }) =>
  db.prepare('SELECT * FROM stock_movements WHERE stock_item_id=? ORDER BY id DESC LIMIT 50').all(Number(params.id)));

route('GET', '/api/shifts/current', ANY, () => { const s = currentShift(); return s ? shiftSummary(s) : null; });
route('POST', '/api/shifts/open', ANY, ({ body, user }) => {
  if (currentShift()) throw bad('یک شیفت باز وجود دارد', 409);
  const cash = Math.round(Number(body.opening_cash));
  if (!Number.isFinite(cash) || cash < 0) throw bad('مبلغ اولیه نامعتبر است');
  const id = Number(db.prepare('INSERT INTO shifts(user_id,opened_at,opening_cash) VALUES(?,?,?)').run(user.id, now(), cash).lastInsertRowid);
  audit(user, 'shift.open', `#${id} نقد اولیه ${cash}`);
  return shiftSummary(db.prepare('SELECT * FROM shifts WHERE id=?').get(id));
});
route('POST', '/api/shifts/close', ANY, ({ body, user }) => {
  const counted = Math.round(Number(body.counted_cash));
  if (!Number.isFinite(counted) || counted < 0) throw bad('مبلغ شمرده‌شده نامعتبر است');
  const result = tx(() => {
    const s = currentShift();
    if (!s) throw bad('شیفت بازی وجود ندارد', 409);
    const sum = shiftSummary(s);
    const diff = counted - sum.expected_cash_now;
    db.prepare(`UPDATE shifts SET closed_at=?, cash_sales=?, card_sales=?, expected_cash=?, counted_cash=?, diff=?, status='closed' WHERE id=?`)
      .run(now(), sum.cash_sales_now, sum.card_sales_now, sum.expected_cash_now, counted, diff, s.id);
    audit(user, 'shift.close', `#${s.id} مورد انتظار ${sum.expected_cash_now} شمرده ${counted} اختلاف ${diff}`);
    return shiftSummary(db.prepare('SELECT * FROM shifts WHERE id=?').get(s.id));
  });
  result.backup = makeBackup('shift');
  return result;
});
route('GET', '/api/shifts', ANY, () => db.prepare(`SELECT s.*, u.name user_name FROM shifts s JOIN users u ON u.id=s.user_id
  WHERE s.status='closed' ORDER BY s.id DESC LIMIT 30`).all());
route('GET', '/api/shifts/:id', ANY, ({ params }) => {
  const s = db.prepare('SELECT * FROM shifts WHERE id=?').get(Number(params.id));
  if (!s) throw bad('شیفت پیدا نشد', 404);
  const orders = db.prepare('SELECT * FROM orders WHERE shift_id=? ORDER BY id DESC').all(s.id);
  return { shift: shiftSummary(s), orders };
});

route('POST', '/api/orders', ANY, ({ body, user }) => tx(() => {
  const shift = currentShift();
  if (!shift) throw bad('ابتدا شیفت را باز کنید', 409);
  if (!['cash', 'card'].includes(body.payment_method)) throw bad('روش پرداخت نامعتبر است');
  if (!Array.isArray(body.items) || !body.items.length) throw bad('سفارش خالی است');
  const need = new Map(); const lines = []; let total = 0;
  for (const it of body.items) {
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(it.product_id));
    const qty = Math.floor(Number(it.qty));
    if (!p || !(qty > 0)) throw bad('آیتم سفارش نامعتبر است');
    lines.push({ p, qty }); total += p.price * qty;
    for (const c of components(p)) need.set(c.stock_item_id, (need.get(c.stock_item_id) || 0) + c.qty * qty);
  }
  for (const [id, q] of need) {
    const si = db.prepare('SELECT * FROM stock_items WHERE id=?').get(id);
    if (si.quantity + 1e-9 < q) throw bad(`موجودی «${si.name}» کافی نیست (موجود: ${si.quantity}، لازم: ${q})`, 409);
  }
  const oid = Number(db.prepare('INSERT INTO orders(shift_id,channel,total,payment_method,user_id,created_at) VALUES(?,?,?,?,?,?)')
    .run(shift.id, 'pos', total, body.payment_method, user.id, now()).lastInsertRowid);
  for (const { p, qty } of lines)
    db.prepare('INSERT INTO order_items(order_id,product_id,name,type,qty,price) VALUES(?,?,?,?,?,?)').run(oid, p.id, p.name, p.type, qty, p.price);
  for (const [id, q] of need) addMovement(id, -q, 'sale', String(oid), user.id);
  const low = db.prepare('SELECT * FROM stock_items WHERE id IN (' + [...need.keys()].join(',') + ')').all().filter((i) => i.quantity < i.min_qty).map((i) => i.name);
  return { id: oid, total, low_stock: low };
}));
route('GET', '/api/orders/:id', ANY, ({ params }) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(params.id));
  if (!o) throw bad('سفارش پیدا نشد', 404);
  return { ...o, items: db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id) };
});
route('POST', '/api/orders/:id/void', M, ({ params, user }) => tx(() => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(params.id));
  if (!o) throw bad('سفارش پیدا نشد', 404);
  if (o.status !== 'paid') throw bad('این سفارش قبلاً ابطال شده است', 409);
  const sh = db.prepare('SELECT * FROM shifts WHERE id=?').get(o.shift_id);
  if (sh.status !== 'open') throw bad('شیفت بسته شده؛ ابطال ممکن نیست', 409);
  for (const it of db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id)) {
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(it.product_id);
    for (const c of components(p)) addMovement(c.stock_item_id, c.qty * it.qty, 'void', String(o.id), user.id);
  }
  db.prepare("UPDATE orders SET status='void' WHERE id=?").run(o.id);
  audit(user, 'order.void', `#${o.id} مبلغ ${o.total}`);
  return { ok: true };
}));

route('GET', '/api/reports/daily', M, () => db.prepare(`
  SELECT date(o.created_at,'+3 hours','+30 minutes') day, COUNT(DISTINCT o.id) orders, SUM(oi.qty*oi.price) total,
    SUM(CASE WHEN oi.type='drink' THEN oi.qty*oi.price ELSE 0 END) drinks,
    SUM(CASE WHEN oi.type='retail' THEN oi.qty*oi.price ELSE 0 END) retail
  FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE o.status='paid'
  GROUP BY day ORDER BY day DESC LIMIT 14`).all());
route('GET', '/api/reports/top', M, () => db.prepare(`
  SELECT oi.name, SUM(oi.qty) qty, SUM(oi.qty*oi.price) total FROM order_items oi JOIN orders o ON o.id=oi.order_id
  WHERE o.status='paid' GROUP BY oi.product_id ORDER BY total DESC LIMIT 10`).all());

route('GET', '/api/backups', M, () => fs.readdirSync(path.join(DATA_DIR, 'backups')).filter((f) => f.endsWith('.db')).sort().reverse()
  .map((f) => ({ name: f, size: fs.statSync(path.join(DATA_DIR, 'backups', f)).size })));
route('POST', '/api/backups', M, ({ user }) => { const name = makeBackup('manual'); audit(user, 'backup.manual', name); return { name }; });
route('GET', '/api/backups/:name', M, ({ params }) => {
  const f = path.basename(params.name);
  const p = path.join(DATA_DIR, 'backups', f);
  if (!f.endsWith('.db') || !fs.existsSync(p)) throw bad('فایل پیدا نشد', 404);
  return { __file: p, name: f };
});
route('GET', '/api/audit', M, () => db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all());

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const PUB = path.join(__dirname, 'public');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) throw bad('آدرس پیدا نشد', 404);
      let user = null;
      if (r.roles) {
        const token = (req.headers.authorization || '').replace('Bearer ', '') || url.searchParams.get('token') || '';
        user = sessions.get(token);
        if (!user) throw bad('وارد شوید', 401);
        if (!r.roles.includes(user.role)) throw bad('دسترسی ندارید', 403);
      }
      let body = {};
      if (req.method === 'POST' || req.method === 'PUT') {
        const chunks = []; for await (const c of req.stream ?? req) chunks.push(c);
        const raw = Buffer.concat(chunks).toString();
        try { body = raw ? JSON.parse(raw) : {}; } catch { throw bad('درخواست نامعتبر است'); }
      }
      const m = url.pathname.match(r.re);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const out = await r.handler({ params, body, user, query: url.searchParams });
      if (out?.__file) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${out.name}"` });
        return fs.createReadStream(out.__file).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(out ?? null));
    }
    let file = path.normalize(path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUB, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: status === 500 ? 'خطای داخلی سرور' : e.message }));
  }
});

// automatic nightly backup (checked every 30 minutes, once per calendar day)
let lastAuto = '';
setInterval(() => {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== lastAuto) { try { makeBackup('auto'); lastAuto = day; } catch (e) { console.error('backup failed', e); } }
}, 30 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Cafe system running on http://localhost:${PORT}`));
