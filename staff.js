// Staff accounts (each cashier has own name + PIN) and per-person sales / activity reports.
export default function registerStaff({ db, route, tx, bad, audit, now, M, ANY, PUBLIC, sessions, hashPin }) {
  const ROLES = { manager: 'مدیر', cashier: 'صندوقدار' };
  const validPin = (p) => /^\d{4,8}$/.test(String(p ?? ''));
  const view = (u) => ({ id: u.id, name: u.name, role: u.role, active: !!u.active });
  const kick = (id) => { for (const [t, u] of sessions) if (u.id === id) sessions.delete(t); };

  // names shown on the login screen (no secrets)
  route('GET', '/api/login/users', PUBLIC, () => db.prepare('SELECT id,name,role FROM users WHERE active=1 ORDER BY role, id').all());

  route('GET', '/api/users', M, () => db.prepare('SELECT * FROM users ORDER BY active DESC, role, id').all().map(view));
  route('POST', '/api/users', M, ({ body, user }) => {
    const name = String(body.name ?? '').trim();
    if (!name) throw bad('نام را وارد کنید');
    if (!ROLES[body.role]) throw bad('نقش نامعتبر است');
    if (!validPin(body.pin)) throw bad('رمز باید ۴ تا ۸ رقم باشد');
    if (db.prepare('SELECT 1 FROM users WHERE name=? AND active=1').get(name)) throw bad('این نام قبلاً ثبت شده است', 409);
    const id = Number(db.prepare('INSERT INTO users(name,role,pin_hash) VALUES(?,?,?)').run(name, body.role, hashPin(String(body.pin))).lastInsertRowid);
    audit(user, 'user.create', `${name} (${ROLES[body.role]})`);
    return view(db.prepare('SELECT * FROM users WHERE id=?').get(id));
  });
  route('PUT', '/api/users/:id', M, ({ params, body, user }) => tx(() => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(params.id));
    if (!u) throw bad('کاربر پیدا نشد', 404);
    const name = body.name !== undefined ? String(body.name).trim() : u.name;
    const role = body.role ?? u.role, active = body.active === undefined ? u.active : body.active ? 1 : 0;
    if (!name) throw bad('نام را وارد کنید');
    if (!ROLES[role]) throw bad('نقش نامعتبر است');
    if (body.pin !== undefined && body.pin !== '' && !validPin(body.pin)) throw bad('رمز باید ۴ تا ۸ رقم باشد');
    if (active && db.prepare('SELECT 1 FROM users WHERE name=? AND active=1 AND id<>?').get(name, u.id)) throw bad('این نام قبلاً ثبت شده است', 409);
    if (u.id === user.id && (!active || role !== 'manager')) throw bad('نمی‌توانید خودتان را غیرفعال یا تنزل دهید', 409);
    const hash = body.pin ? hashPin(String(body.pin)) : u.pin_hash;
    db.prepare('UPDATE users SET name=?, role=?, active=?, pin_hash=? WHERE id=?').run(name, role, active, hash, u.id);
    if (!active || body.pin || role !== u.role) kick(u.id);
    audit(user, 'user.update', `${name}${body.pin ? ' (رمز عوض شد)' : ''}${!active ? ' (غیرفعال)' : ''}`);
    return view(db.prepare('SELECT * FROM users WHERE id=?').get(u.id));
  }));

  // Tehran-local day boundaries -> UTC ISO strings
  const bound = (d, end) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d ?? '')) return null;
    const t = new Date(`${d}T00:00:00+03:30`); if (end) t.setDate(t.getDate() + 1);
    return t.toISOString();
  };
  const today = () => new Date(Date.now() + 3.5 * 3600e3).toISOString().slice(0, 10);

  // sales by person: ?from=YYYY-MM-DD&to=YYYY-MM-DD (Gregorian, Tehran time); default = today
  route('GET', '/api/reports/staff', M, ({ query: q }) => {
    const query = { from: q.get('from'), to: q.get('to') };
    const from = bound(query.from || today()), to = bound(query.to || query.from || today(), true);
    if (!from || !to) throw bad('تاریخ نامعتبر است');
    const rows = db.prepare(`SELECT u.id, u.name, u.role, u.active,
        COUNT(CASE WHEN o.status='paid' THEN 1 END) orders,
        COALESCE(SUM(CASE WHEN o.status='paid' THEN o.total END),0) total,
        COALESCE(SUM(CASE WHEN o.status='paid' THEN CASE o.payment_method WHEN 'cash' THEN o.total WHEN 'split' THEN o.cash_part END END),0) cash,
        COALESCE(SUM(CASE WHEN o.status='paid' THEN CASE o.payment_method WHEN 'card' THEN o.total WHEN 'split' THEN o.card_part END END),0) card,
        COALESCE(SUM(CASE WHEN o.status='paid' THEN o.discount END),0) discounts,
        COALESCE(SUM(CASE WHEN o.status='paid' AND o.payment_method='credit' THEN o.total END),0) credit,
        COUNT(CASE WHEN o.status='void' THEN 1 END) voids,
        COALESCE(SUM(CASE WHEN o.status='void' THEN o.total END),0) void_total
      FROM users u LEFT JOIN orders o ON o.user_id=u.id AND o.channel='pos' AND o.created_at>=? AND o.created_at<?
      GROUP BY u.id ORDER BY total DESC, u.id`).all(from, to);
    const ret = db.prepare('SELECT user_id, COUNT(*) n, COALESCE(SUM(amount),0) s FROM returns WHERE created_at>=? AND created_at<? GROUP BY user_id').all(from, to);
    for (const r of rows) { const x = ret.find((y) => y.user_id === r.id); r.returns = x?.n || 0; r.returns_total = x?.s || 0; r.net = r.total - r.returns_total; }
    const shifts = db.prepare(`SELECT s.id, s.user_id, u.name user_name, s.opened_at, s.closed_at, s.status, s.opening_cash, s.counted_cash, s.expected_cash, s.diff,
        (SELECT COALESCE(SUM(total),0) FROM orders WHERE shift_id=s.id AND status='paid' AND channel='pos') sales,
        (SELECT COUNT(*) FROM orders WHERE shift_id=s.id AND status='paid' AND channel='pos') orders
      FROM shifts s JOIN users u ON u.id=s.user_id WHERE s.opened_at>=? AND s.opened_at<? ORDER BY s.id DESC`).all(from, to);
    return { from: query.from || today(), to: query.to || query.from || today(), staff: rows.filter((r) => r.active || r.orders || r.voids || r.returns), shifts };
  });

  // everything one person did in a range (orders + audit log)
  route('GET', '/api/reports/staff/:id', M, ({ params, query: q }) => {
    const query = { from: q.get('from'), to: q.get('to') };
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(params.id));
    if (!u) throw bad('کاربر پیدا نشد', 404);
    const from = bound(query.from || today()), to = bound(query.to || query.from || today(), true);
    if (!from || !to) throw bad('تاریخ نامعتبر است');
    const orders = db.prepare(`SELECT o.id, o.created_at, o.total, o.payment_method, o.status, o.shift_id, c.name customer
      FROM orders o LEFT JOIN customers c ON c.id=o.customer_id WHERE o.user_id=? AND o.channel='pos' AND o.created_at>=? AND o.created_at<? ORDER BY o.id DESC LIMIT 300`).all(u.id, from, to);
    const log = db.prepare('SELECT action, detail, created_at FROM audit_logs WHERE user_id=? AND created_at>=? AND created_at<? ORDER BY id DESC LIMIT 300').all(u.id, from, to);
    return { user: view(u), orders, log };
  });
}
