// Cafe system - phase 1 backend: products, silo inventory, orders, shifts, backup.
// Zero dependencies: Node 22+ (node:sqlite).
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import registerCredit from './credit.js';
import registerEquipment from './equipment.js';
import registerWarehouse from './warehouse.js';
import registerShop from './shop.js';
import registerStaff from './staff.js';
import registerSales from './sales.js';
import registerMarketing from './marketing.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORT = Number(process.env.PORT || 3000);
const BACKUP_KEEP = 30;
fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });
const db = new DatabaseSync(process.env.DB_PATH || path.join(DATA_DIR, 'cafe.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// payment_method: cash/card/credit at the register, online for the web shop.
// status: pending_payment/expired only exist for online orders waiting on the gateway.
const ordersDDL = (name) => `CREATE TABLE IF NOT EXISTS ${name}(
  id INTEGER PRIMARY KEY, shift_id INTEGER REFERENCES shifts(id), channel TEXT NOT NULL DEFAULT 'pos',
  total INTEGER NOT NULL, payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','card','credit','online','split')),
  status TEXT NOT NULL DEFAULT 'paid' CHECK(status IN ('paid','void','pending_payment','expired')),
  user_id INTEGER, customer_id INTEGER, fulfilment TEXT, delivery_type TEXT, address TEXT,
  delivery_fee INTEGER NOT NULL DEFAULT 0, note TEXT, authority TEXT, ref_id TEXT,
  stage_log TEXT, payment_ref TEXT, discount INTEGER NOT NULL DEFAULT 0, cash_part INTEGER, card_part INTEGER, discount_by TEXT,
  created_at TEXT NOT NULL, paid_at TEXT)`;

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
  type TEXT NOT NULL CHECK(type IN ('drink','retail','bulk')), price INTEGER NOT NULL,
  pack_item_id INTEGER REFERENCES stock_items(id), pack_qty REAL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS recipes(
  product_id INTEGER NOT NULL REFERENCES products(id), stock_item_id INTEGER NOT NULL REFERENCES stock_items(id),
  qty REAL NOT NULL, PRIMARY KEY(product_id, stock_item_id));
CREATE TABLE IF NOT EXISTS shifts(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, opened_at TEXT NOT NULL, closed_at TEXT,
  opening_cash INTEGER NOT NULL, cash_sales INTEGER, card_sales INTEGER,
  expected_cash INTEGER, counted_cash INTEGER, diff INTEGER, status TEXT NOT NULL DEFAULT 'open');
${ordersDDL('orders')};
CREATE TABLE IF NOT EXISTS order_items(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL,
  name TEXT NOT NULL, type TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_logs(
  id INTEGER PRIMARY KEY, user_id INTEGER, user_name TEXT, action TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL);
-- phase 2: customers, ledger (signed: charge +, payment -), cheques, settings
CREATE TABLE IF NOT EXISTS customers(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT UNIQUE,
  settle_type TEXT NOT NULL DEFAULT 'cash' CHECK(settle_type IN ('cash','weekly','monthly')),
  credit_limit INTEGER NOT NULL DEFAULT 0, address TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger(
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), amount INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('charge','payment','cheque','bounce','void','adjust')),
  method TEXT, order_id INTEGER, cheque_id INTEGER, shift_id INTEGER, note TEXT, user_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cheques(
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES customers(id), number TEXT NOT NULL, bank TEXT,
  amount INTEGER NOT NULL, due_date TEXT NOT NULL, issuer TEXT, note TEXT,
  status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','deposited','cleared','bounced')),
  created_at TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS returns(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, shift_id INTEGER, user_id INTEGER, approved_by TEXT,
  amount INTEGER NOT NULL, method TEXT NOT NULL, restock INTEGER NOT NULL DEFAULT 0, note TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS return_items(
  id INTEGER PRIMARY KEY, return_id INTEGER NOT NULL REFERENCES returns(id), order_item_id INTEGER NOT NULL, qty INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS customer_prices(
  customer_id INTEGER NOT NULL REFERENCES customers(id), product_id INTEGER NOT NULL, price INTEGER NOT NULL, PRIMARY KEY(customer_id, product_id));
CREATE TABLE IF NOT EXISTS campaigns(
  id INTEGER PRIMARY KEY, text TEXT NOT NULL, audience TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'sending', simulated INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sms_log(
  id INTEGER PRIMARY KEY, campaign_id INTEGER, phone TEXT NOT NULL, status TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_ledger_customer ON ledger(customer_id);
CREATE INDEX IF NOT EXISTS ix_orders_status ON orders(status, channel);
`);

// --- migrations for databases created by phase 1 ---
{
  const ordersSql = db.prepare("SELECT sql FROM sqlite_master WHERE name='orders'").get().sql;
  if (!ordersSql.includes("'credit'")) {
    db.exec('PRAGMA foreign_keys = OFF; BEGIN;');
    db.exec(`${ordersDDL('orders_new')};
      INSERT INTO orders_new(id,shift_id,channel,total,payment_method,status,user_id,created_at,paid_at)
        SELECT id,shift_id,channel,total,payment_method,status,user_id,created_at,created_at FROM orders;
      DROP TABLE orders; ALTER TABLE orders_new RENAME TO orders;
      CREATE INDEX IF NOT EXISTS ix_orders_status ON orders(status, channel);
      COMMIT; PRAGMA foreign_keys = ON;`);
  }
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!db.prepare("SELECT sql FROM sqlite_master WHERE name='orders'").get().sql.includes("'split'")) { // split cash+card payments
    const have = cols('orders'), want = cols('orders'); db.exec(`${ordersDDL('orders_new')}`);
    const common = cols('orders_new').filter((c) => have.includes(c)).join(',');
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN; INSERT INTO orders_new(${common}) SELECT ${common} FROM orders;
      DROP TABLE orders; ALTER TABLE orders_new RENAME TO orders;
      CREATE INDEX IF NOT EXISTS ix_orders_status ON orders(status, channel); COMMIT; PRAGMA foreign_keys = ON;`);
  }
  if (!cols('customers').includes('kind')) db.exec("ALTER TABLE customers ADD COLUMN kind TEXT NOT NULL DEFAULT 'retail'");
  if (!cols('customers').includes('price_adjust_pct')) db.exec('ALTER TABLE customers ADD COLUMN price_adjust_pct REAL NOT NULL DEFAULT 0');
  if (!cols('customers').includes('sms_optin')) db.exec('ALTER TABLE customers ADD COLUMN sms_optin INTEGER NOT NULL DEFAULT 0');
  // allow the loose-by-weight product type in databases created before it existed
  if (!/'bulk'/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='products'").get().sql)) {
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN;
      CREATE TABLE products_new(id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('drink','retail','bulk')), price INTEGER NOT NULL,
        pack_item_id INTEGER REFERENCES stock_items(id), pack_qty REAL, active INTEGER NOT NULL DEFAULT 1);
      INSERT INTO products_new SELECT id,name,category,type,price,pack_item_id,pack_qty,active FROM products;
      DROP TABLE products; ALTER TABLE products_new RENAME TO products;
      COMMIT; PRAGMA foreign_keys = ON;`);
  }
  for (const c of ['credit_sales', 'cash_collected', 'card_collected'])
    if (!cols('shifts').includes(c)) db.exec(`ALTER TABLE shifts ADD COLUMN ${c} INTEGER`);
  if (!cols('order_items').includes('equipment_id')) db.exec('ALTER TABLE order_items ADD COLUMN equipment_id INTEGER');
  if (!cols('order_items').includes('grind')) db.exec('ALTER TABLE order_items ADD COLUMN grind TEXT');
  if (!cols('order_items').includes('unit')) db.exec('ALTER TABLE order_items ADD COLUMN unit TEXT');
  if (!cols('orders').includes('payment_ref')) db.exec('ALTER TABLE orders ADD COLUMN payment_ref TEXT');
  if (!cols('orders').includes('stage_log')) db.exec('ALTER TABLE orders ADD COLUMN stage_log TEXT');
}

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
  p.run('دان اسپرسو (وزنی؛ هر کیلو)', 'دان و پودر', 'bulk', 1050000, beanA, null);
  p.run('پودر کاکائو ۲۵۰ گرم', 'دان و پودر', 'retail', 190000, cocoa, 250);
}
seed();

// ---------- domain helpers ----------
const components = (product) =>
  product.type === 'retail'
    ? [{ stock_item_id: product.pack_item_id, qty: product.pack_qty }]
    : product.type === 'bulk' // sold loose by weight: order qty is in grams, 1 g of silo per unit
    ? [{ stock_item_id: product.pack_item_id, qty: 1 }]
    : db.prepare('SELECT stock_item_id, qty FROM recipes WHERE product_id=?').all(product.id);

function addMovement(itemId, delta, reason, ref, userId) {
  db.prepare('UPDATE stock_items SET quantity = quantity + ? WHERE id=?').run(delta, itemId);
  db.prepare('INSERT INTO stock_movements(stock_item_id,delta,reason,ref,user_id,created_at) VALUES(?,?,?,?,?,?)')
    .run(itemId, delta, reason, ref ?? null, userId ?? null, now());
}

const currentShift = () => db.prepare("SELECT * FROM shifts WHERE status='open' ORDER BY id DESC LIMIT 1").get();

const balanceOf = (customerId) => db.prepare('SELECT COALESCE(SUM(amount),0) b FROM ledger WHERE customer_id=?').get(customerId).b;
const getSetting = (key, def) => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(key); return r ? r.value : def; };
const setSetting = (key, value) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));

function shiftSummary(shift) {
  const t = db.prepare(`SELECT
      COALESCE(SUM(CASE payment_method WHEN 'cash' THEN total WHEN 'split' THEN cash_part END),0) cash,
      COALESCE(SUM(CASE payment_method WHEN 'card' THEN total WHEN 'split' THEN card_part END),0) card,
      COALESCE(SUM(CASE WHEN payment_method='credit' THEN total END),0) credit,
      COUNT(*) n
    FROM orders WHERE shift_id=? AND status='paid'`).get(shift.id);
  // money taken from credit customers during this shift also goes through the drawer / card reader
  const coll = db.prepare(`SELECT COALESCE(SUM(CASE WHEN method='cash' THEN -amount END),0) cash,
      COALESCE(SUM(CASE WHEN method='card' THEN -amount END),0) card
    FROM ledger WHERE shift_id=? AND kind='payment'`).get(shift.id);
  const byType = db.prepare(`SELECT oi.type, COALESCE(SUM(oi.qty*oi.price),0) total FROM order_items oi
    JOIN orders o ON o.id=oi.order_id WHERE o.shift_id=? AND o.status='paid' GROUP BY oi.type`).all(shift.id);
  const voided = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(total),0) s FROM orders WHERE shift_id=? AND status='void'").get(shift.id);
  const disc = db.prepare("SELECT COALESCE(SUM(discount),0) d FROM orders WHERE shift_id=? AND status='paid'").get(shift.id).d;
  const ret = db.prepare(`SELECT COALESCE(SUM(amount),0) total, COALESCE(SUM(CASE WHEN method='cash' THEN amount END),0) cash,
      COALESCE(SUM(CASE WHEN method='card' THEN amount END),0) card, COUNT(*) n FROM returns WHERE shift_id=?`).get(shift.id);
  return {
    ...shift, discount_total: disc, returns_total: ret.total, returns_cash: ret.cash, returns_card: ret.card, returns_count: ret.n,
    cash_sales_now: t.cash, card_sales_now: t.card, credit_sales_now: t.credit, orders: t.n,
    cash_collected_now: coll.cash, card_collected_now: coll.card,
    expected_cash_now: shift.opening_cash + t.cash + coll.cash - ret.cash,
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

// ---------- shared order helpers (register + web shop) ----------
const GRINDS = { whole: 'دان کامل', espresso: 'اسپرسو', moka: 'موکاپات', filter: 'فیلتر / V60', french: 'فرنچ‌پرس' };
const BULK_MIN = 50, BULK_MAX = 20000; // grams
// A customer may have their own price list: per-product override, else a % adjustment (negative = discount, positive = markup)
function effectivePrice(p, customerId) {
  if (!customerId) return p.price;
  const o = db.prepare('SELECT price FROM customer_prices WHERE customer_id=? AND product_id=?').get(customerId, p.id);
  if (o) return o.price;
  const pct = db.prepare('SELECT price_adjust_pct FROM customers WHERE id=?').get(customerId)?.price_adjust_pct || 0;
  return pct ? Math.max(0, Math.round((p.price * (1 + pct / 100)) / 100) * 100) : p.price;
}
function buildOrder(items, customerId) {
  if (!Array.isArray(items) || !items.length) throw bad('سفارش خالی است');
  const need = new Map(); const lines = []; let total = 0;
  for (const it of items) {
    let p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(Number(it.product_id));
    if (p && customerId) p = { ...p, price: effectivePrice(p, customerId) };
    if (p && p.type === 'bulk') {
      const hasAmount = it.amount !== undefined && it.amount !== null && it.amount !== '';
      let grams, lineTotal;
      if (hasAmount) { // buying by money: charge exactly that amount, weigh what it buys
        lineTotal = Math.round(Number(it.amount));
        if (!(lineTotal >= 1000)) throw bad('مبلغ نامعتبر است');
        grams = Math.floor((lineTotal * 1000) / p.price);
      } else {
        grams = Math.round(Number(it.grams ?? it.qty));
        if (!Number.isFinite(grams)) throw bad('وزن نامعتبر است');
        lineTotal = Math.round((p.price * grams) / 1000 / 100) * 100;
      }
      if (grams < BULK_MIN || grams > BULK_MAX) throw bad(`وزن باید بین ${BULK_MIN} گرم و ${BULK_MAX / 1000} کیلوگرم باشد`);
      const grind = db.prepare('SELECT kind FROM stock_items WHERE id=?').get(p.pack_item_id)?.kind === 'bean' ? (GRINDS[it.grind] ? it.grind : 'whole') : null;
      lines.push({ p, qty: grams, grind, unit: 'g', unitPrice: lineTotal / grams }); total += lineTotal;
      need.set(p.pack_item_id, (need.get(p.pack_item_id) || 0) + grams);
      continue;
    }
    const qty = Math.floor(Number(it.qty));
    if (!p || !(qty > 0) || qty > 100) throw bad('آیتم سفارش نامعتبر است');
    let grind = null;
    if (p.type === 'retail' && db.prepare("SELECT kind FROM stock_items WHERE id=?").get(p.pack_item_id)?.kind === 'bean') {
      grind = GRINDS[it.grind] ? it.grind : 'whole';
    }
    lines.push({ p, qty, grind }); total += p.price * qty;
    for (const c of components(p)) need.set(c.stock_item_id, (need.get(c.stock_item_id) || 0) + c.qty * qty);
  }
  return { lines, need, total };
}
function assertStock(need) {
  for (const [id, q] of need) {
    const si = db.prepare('SELECT * FROM stock_items WHERE id=?').get(id);
    if (si.quantity + 1e-9 < q) throw bad(`موجودی «${si.name}» کافی نیست (موجود: ${si.quantity}، لازم: ${q})`, 409);
  }
}
function saveLines(orderId, lines) {
  for (const { p, qty, grind, unit, unitPrice } of lines)
    db.prepare('INSERT INTO order_items(order_id,product_id,name,type,qty,price,grind,unit) VALUES(?,?,?,?,?,?,?,?)')
      .run(orderId, p.id, p.name, p.type === 'bulk' ? 'retail' : p.type, qty, unitPrice ?? p.price, grind ?? null, unit ?? null);
}
function restoreStock(orderId, reason, userId) {
  for (const it of db.prepare('SELECT * FROM order_items WHERE order_id=?').all(orderId)) {
    if (it.equipment_id) { db.prepare('UPDATE equipment SET stock=stock+? WHERE id=?').run(it.qty, it.equipment_id); continue; }
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(it.product_id);
    for (const c of components(p)) addMovement(c.stock_item_id, c.qty * it.qty, reason, String(orderId), userId);
  }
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

const loginFails = new Map(); // user id -> { n, until }
// A cashier may need a manager to approve a discount or a return: manager picks own name and types own PIN.
function approvedBy(user, approver) {
  if (user.role === 'manager') return user;
  const a = approver || {};
  const m = db.prepare("SELECT * FROM users WHERE id=? AND role='manager' AND active=1").get(Number(a.user_id));
  if (!m) throw bad('برای این کار تأیید مدیر لازم است', 403);
  const f = loginFails.get(m.id);
  if (f?.until > Date.now()) throw bad('تلاش‌های ناموفق زیاد بود؛ یک دقیقه بعد دوباره امتحان کنید', 429);
  if (m.pin_hash !== hashPin(String(a.pin ?? ''))) {
    const n = (f?.n || 0) + 1; loginFails.set(m.id, n >= 5 ? { n: 0, until: Date.now() + 60000 } : { n, until: 0 });
    throw bad('رمز مدیر اشتباه است', 403);
  }
  loginFails.delete(m.id);
  return { id: m.id, name: m.name, role: m.role };
}
route('POST', '/api/login', PUBLIC, ({ body }) => {
  const pin = String(body.pin ?? '');
  let u;
  if (body.user_id) {
    u = db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(Number(body.user_id));
    if (!u) throw bad('کاربر پیدا نشد', 401);
    const f = loginFails.get(u.id);
    if (f?.until > Date.now()) throw bad('تلاش‌های ناموفق زیاد بود؛ یک دقیقه بعد دوباره امتحان کنید', 429);
    if (u.pin_hash !== hashPin(pin)) {
      const n = (f?.n || 0) + 1; loginFails.set(u.id, { n, until: n >= 5 ? Date.now() + 60000 : 0 }); if (n >= 5) loginFails.set(u.id, { n: 0, until: Date.now() + 60000 });
      throw bad('رمز اشتباه است', 401);
    }
    loginFails.delete(u.id);
  } else { // legacy: PIN only (works only while it is unique among active users)
    const all = db.prepare('SELECT * FROM users WHERE pin_hash=? AND active=1').all(hashPin(pin));
    if (all.length !== 1) throw bad('رمز اشتباه است', 401);
    u = all[0];
  }
  const token = crypto.randomBytes(24).toString('hex');
  const user = { id: u.id, name: u.name, role: u.role, exp: Date.now() + 12 * 3600e3 };
  audit(user, 'login', null);
  sessions.set(token, user);
  return { token, user };
});

route('GET', '/api/products', ANY, () => productsView());
route('POST', '/api/products', M, ({ body, user }) => saveProduct(null, body, user));
route('PUT', '/api/products/:id', M, ({ params, body, user }) => saveProduct(Number(params.id), body, user));

function saveProduct(id, b, user) {
  const name = String(b.name ?? '').trim();
  if (!name || !(b.price >= 0) || !['drink', 'retail', 'bulk'].includes(b.type)) throw bad('اطلاعات محصول ناقص است');
  return tx(() => {
    if (id === null) {
      id = Number(db.prepare('INSERT INTO products(name,category,type,price,pack_item_id,pack_qty,active) VALUES(?,?,?,?,?,?,?)')
        .run(name, b.category || (b.type === 'drink' ? 'نوشیدنی' : 'دان و پودر'), b.type, Math.round(b.price),
          b.type !== 'drink' ? b.pack_item_id : null, b.type === 'retail' ? b.pack_qty : null, b.active === false ? 0 : 1).lastInsertRowid);
      audit(user, 'product.create', name);
    } else {
      const old = db.prepare('SELECT * FROM products WHERE id=?').get(id);
      if (!old) throw bad('محصول پیدا نشد', 404);
      db.prepare('UPDATE products SET name=?,category=?,price=?,pack_item_id=?,pack_qty=?,active=? WHERE id=?')
        .run(name, b.category || old.category, Math.round(b.price), old.type !== 'drink' ? b.pack_item_id ?? old.pack_item_id : null,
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
    db.prepare(`UPDATE shifts SET closed_at=?, cash_sales=?, card_sales=?, credit_sales=?, cash_collected=?, card_collected=?,
        expected_cash=?, counted_cash=?, diff=?, status='closed' WHERE id=?`)
      .run(now(), sum.cash_sales_now, sum.card_sales_now, sum.credit_sales_now, sum.cash_collected_now, sum.card_collected_now,
        sum.expected_cash_now, counted, diff, s.id);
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
  if (!['cash', 'card', 'credit', 'split'].includes(body.payment_method)) throw bad('روش پرداخت نامعتبر است');
  const pc = body.customer_id ? db.prepare('SELECT * FROM customers WHERE id=? AND active=1').get(Number(body.customer_id)) : null;
  if (body.customer_id && !pc) throw bad('مشتری پیدا نشد');
  const built = buildOrder(body.items, pc?.id);
  const { lines, need } = built;
  assertStock(need);
  // discount (percent or fixed amount); anyone but a manager needs a manager's PIN
  let discount = 0, discountBy = null;
  if (body.discount && Number(body.discount.value) > 0) {
    const d = body.discount, v = Number(d.value);
    if (d.type === 'percent') { if (v > 100) throw bad('درصد تخفیف نامعتبر است'); discount = Math.round((built.total * v) / 100); }
    else if (d.type === 'amount') discount = Math.round(v);
    else throw bad('نوع تخفیف نامعتبر است');
    if (!(discount > 0) || discount > built.total) throw bad('مبلغ تخفیف نامعتبر است');
    const ap = approvedBy(user, body.approver);
    discountBy = ap.name;
    audit(user, 'order.discount', `${discount} از ${built.total}${ap.id !== user.id ? ` (تأیید ${ap.name})` : ''}`);
  }
  const total = built.total - discount;
  let cashPart = null, cardPart = null;
  if (body.payment_method === 'split') {
    cashPart = Math.round(Number(body.cash_amount)); cardPart = total - cashPart;
    if (!(cashPart > 0) || !(cardPart > 0)) throw bad('در پرداخت ترکیبی هر دو مبلغ نقد و کارت باید بیشتر از صفر باشد');
  }
  let customer = null;
  if (body.payment_method === 'credit') {
    customer = pc;
    if (!customer) throw bad('برای نسیه مشتری را انتخاب کنید');
    if (customer.settle_type === 'cash') throw bad('این مشتری حساب نسیه ندارد', 409);
    const bal = balanceOf(customer.id);
    if (customer.credit_limit > 0 && bal + total > customer.credit_limit)
      throw bad(`سقف اعتبار پر می‌شود (مانده: ${bal}، سقف: ${customer.credit_limit})`, 409);
  }
  const t = now();
  const oid = Number(db.prepare('INSERT INTO orders(shift_id,channel,total,payment_method,user_id,customer_id,created_at,paid_at,payment_ref,discount,discount_by,cash_part,card_part) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(shift.id, 'pos', total, body.payment_method, user.id, pc?.id ?? null, t, t, ['card', 'split'].includes(body.payment_method) && body.payment_ref ? String(body.payment_ref).slice(0, 40) : null, discount, discountBy, cashPart, cardPart).lastInsertRowid);
  saveLines(oid, lines);
  for (const [id, q] of need) addMovement(id, -q, 'sale', String(oid), user.id);
  if (customer) {
    db.prepare("INSERT INTO ledger(customer_id,amount,kind,order_id,shift_id,user_id,created_at) VALUES(?,?,'charge',?,?,?,?)")
      .run(customer.id, total, oid, shift.id, user.id, t);
    audit(user, 'credit.sale', `${customer.name}: ${total}`);
  }
  const low = db.prepare('SELECT * FROM stock_items WHERE id IN (' + [...need.keys()].join(',') + ')').all().filter((i) => i.quantity < i.min_qty).map((i) => i.name);
  return { id: oid, total, discount, low_stock: low, customer_balance: customer ? balanceOf(customer.id) : undefined };
}));
route('GET', '/api/orders/:id', ANY, ({ params }) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(params.id));
  if (!o) throw bad('سفارش پیدا نشد', 404);
  return { ...o, items: db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id) };
});
route('POST', '/api/orders/:id/void', M, ({ params, user }) => tx(() => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(params.id));
  if (!o) throw bad('سفارش پیدا نشد', 404);
  if (o.status !== 'paid') throw bad('این سفارش قابل ابطال نیست (قبلاً ابطال شده یا هنوز پرداخت نشده)', 409);
  if (db.prepare('SELECT 1 FROM returns WHERE order_id=?').get(o.id)) throw bad('این سفارش مرجوعی دارد؛ ابطال ممکن نیست', 409);
  const sh = o.shift_id ? db.prepare('SELECT * FROM shifts WHERE id=?').get(o.shift_id) : null;
  if (sh && sh.status !== 'open') throw bad('شیفت بسته شده؛ ابطال ممکن نیست', 409);
  restoreStock(o.id, 'void', user.id);
  if (o.payment_method === 'credit' && o.customer_id)
    db.prepare("INSERT INTO ledger(customer_id,amount,kind,order_id,shift_id,note,user_id,created_at) VALUES(?,?,'void',?,?,?,?,?)")
      .run(o.customer_id, -o.total, o.id, o.shift_id, 'ابطال سفارش', user.id, now());
  db.prepare("UPDATE orders SET status='void' WHERE id=?").run(o.id);
  audit(user, 'order.void', `#${o.id} مبلغ ${o.total}${o.channel === 'online' ? ' (آنلاین؛ بازپرداخت را از پنل درگاه انجام دهید)' : ''}`);
  return { ok: true };
}));

route('GET', '/api/reports/daily', M, () => {
  const days = db.prepare(`SELECT date(o.created_at,'+3 hours','+30 minutes') day, COUNT(*) orders, SUM(o.total) net, SUM(o.discount) discounts
    FROM orders o WHERE o.status='paid' GROUP BY day ORDER BY day DESC LIMIT 14`).all();
  const kinds = db.prepare(`SELECT date(o.created_at,'+3 hours','+30 minutes') day,
      SUM(CASE WHEN oi.type='drink' THEN oi.qty*oi.price ELSE 0 END) drinks, SUM(CASE WHEN oi.type='retail' THEN oi.qty*oi.price ELSE 0 END) retail
    FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE o.status='paid' GROUP BY day`).all();
  const rets = db.prepare("SELECT date(created_at,'+3 hours','+30 minutes') day, SUM(amount) r FROM returns GROUP BY day").all();
  return days.map((d) => {
    const k = kinds.find((x) => x.day === d.day) || {}, r = rets.find((x) => x.day === d.day)?.r || 0;
    return { day: d.day, orders: d.orders, drinks: k.drinks || 0, retail: k.retail || 0, discounts: d.discounts, returns: r, total: d.net - r };
  });
});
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

// ---------- phase 2 modules ----------
const hooks = { after: [] };
const ctx = { db, route, tx, bad, audit, now, M, ANY, PUBLIC, sessions, crypto, components, addMovement, currentShift,
  balanceOf, getSetting, setSetting, productsView, buildOrder, assertStock, saveLines, restoreStock, stockView, GRINDS, hooks, BULK_MIN, BULK_MAX, hashPin, approvedBy, shiftSummary, effectivePrice, CUSTOMER: ['customer'] };
registerWarehouse(ctx);
registerEquipment(ctx);
registerCredit(ctx);
registerShop(ctx);
registerStaff(ctx);
registerSales(ctx);
registerMarketing(ctx);

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const PUB = path.join(__dirname, 'public');
const MAX_BODY = 480 * 1024;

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
        if (user?.exp && user.exp < Date.now()) { sessions.delete(token); user = null; }
        if (!user) throw bad('وارد شوید', 401);
        if (!r.roles.includes(user.role)) throw bad('دسترسی ندارید', 403);
      }
      let body = {};
      if (req.method === 'POST' || req.method === 'PUT') {
        const chunks = []; let size = 0;
        for await (const c of req.stream ?? req) { size += c.length; if (size > MAX_BODY) throw bad('حجم درخواست زیاد است', 413); chunks.push(c); }
        const raw = Buffer.concat(chunks).toString();
        try { body = raw ? JSON.parse(raw) : {}; } catch { throw bad('درخواست نامعتبر است'); }
      }
      const m = url.pathname.match(r.re);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const out = await r.handler({ params, body, user, query: url.searchParams, req });
      if (req.method !== 'GET') for (const f of hooks.after) f();
      if (out?.__file) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${out.name}"` });
        return fs.createReadStream(out.__file).pipe(res);
      }
      if (out?.__bin) { res.writeHead(200, { 'Content-Type': out.mime, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' }); return res.end(out.__bin); }
      if (out?.__redirect) { res.writeHead(302, { Location: out.__redirect }); return res.end(); }
      if (out?.__html) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(out.__html); }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(out ?? null));
    }
    // static files: staff app at /, customer shop (PWA) at /shop/
    // customers who open the bare domain land in the shop; staff use /staff
    if (url.pathname === '/') { res.writeHead(302, { Location: '/shop/' }); return res.end(); }
    if (url.pathname === '/staff' || url.pathname === '/staff/') url.pathname = '/index.html';
    const inShop = url.pathname === '/shop' || url.pathname.startsWith('/shop/');
    const fallback = path.join(PUB, inShop ? 'shop/index.html' : 'index.html');
    let file = path.normalize(path.join(PUB, url.pathname === '/shop' ? 'shop/index.html' : url.pathname));
    if (file.startsWith(PUB) && fs.existsSync(file) && fs.statSync(file).isDirectory() && fs.existsSync(path.join(file, 'index.html')) && !inShop) file = path.join(file, 'index.html');
    if (!file.startsWith(PUB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = fallback;
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' };
    if (file.endsWith('sw.js') || file.endsWith('.html')) headers['Cache-Control'] = 'no-cache';
    res.writeHead(200, headers);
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
