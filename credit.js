// Phase 2: credit customers (nesiye), ledger, weekly/monthly settlement, cheques, calendar, receivables.
// Ledger amounts are signed: charge/bounce/positive adjust = customer owes more, payment/cheque/void = owes less.

const PERIOD_DAYS = { weekly: 7, monthly: 30 };
const TEHRAN_MS = 3.5 * 3600 * 1000; // Iran has no DST since 2022
const tehranDay = (iso) => new Date(new Date(iso).getTime() + TEHRAN_MS).toISOString().slice(0, 10);
const todayIso = () => tehranDay(new Date().toISOString());
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const validDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const normalizePhone = (p) => {
  let s = String(p ?? '').replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).replace(/[\s\-+]/g, '');
  if (s.startsWith('0098')) s = s.slice(4); else if (s.startsWith('98')) s = s.slice(2);
  if (/^9\d{9}$/.test(s)) s = '0' + s;
  return /^09\d{9}$/.test(s) ? s : null;
};

export default function registerCredit({ db, route, tx, bad, audit, now, M, ANY, currentShift, balanceOf }) {
  const money = (v) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n <= 0 || n > 1e12) throw bad('مبلغ نامعتبر است');
    return n;
  };
  // Walks the ledger once: balance, and the date the current "settlement period" started
  // (first charge after a zero balance, or the latest payment while a debt remains).
  function scan(customerId) {
    const rows = db.prepare('SELECT * FROM ledger WHERE customer_id=? ORDER BY id').all(customerId);
    let bal = 0, anchor = null, lastPay = null;
    const entries = rows.map((e) => {
      const before = bal; bal += e.amount;
      if (e.kind === 'payment' || e.kind === 'cheque') lastPay = e.created_at;
      if (bal <= 0) anchor = null;
      else if (before <= 0 || e.kind === 'payment' || e.kind === 'cheque') anchor = e.created_at;
      return { ...e, balance_after: bal };
    });
    return { balance: bal, anchor, last_payment_at: lastPay, entries };
  }

  function view(c) {
    const { balance, anchor, last_payment_at } = scan(c.id);
    let due_date = null;
    if (balance > 0 && anchor && PERIOD_DAYS[c.settle_type]) due_date = addDays(tehranDay(anchor), PERIOD_DAYS[c.settle_type]);
    return { ...c, balance, last_payment_at, due_date, overdue: !!due_date && due_date < todayIso() };
  }

  route('GET', '/api/customers', ANY, ({ query }) =>
    db.prepare(`SELECT * FROM customers ${query.get('all') ? '' : 'WHERE active=1'} ORDER BY name`).all().map(view));

  route('POST', '/api/customers', ANY, ({ body, user }) => {
    const name = String(body.name ?? '').trim();
    if (!name) throw bad('نام مشتری لازم است');
    const phone = body.phone ? normalizePhone(body.phone) : null;
    if (body.phone && !phone) throw bad('شماره موبایل نامعتبر است');
    const manager = user.role === 'manager';
    const settle = manager && ['cash', 'weekly', 'monthly'].includes(body.settle_type) ? body.settle_type : 'cash';
    const limit = manager ? Math.max(0, Math.round(Number(body.credit_limit) || 0)) : 0;
    try {
      const kind = manager && body.kind === 'wholesale' ? 'wholesale' : 'retail';
      const pct = manager ? Math.max(-90, Math.min(200, Number(body.price_adjust_pct) || 0)) : 0;
      const id = Number(db.prepare('INSERT INTO customers(name,phone,settle_type,credit_limit,address,created_at,kind,price_adjust_pct,sms_optin) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(name, phone, settle, limit, body.address || null, now(), kind, pct, body.sms_optin && phone ? 1 : 0).lastInsertRowid);
      audit(user, 'customer.create', name);
      return view(db.prepare('SELECT * FROM customers WHERE id=?').get(id));
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw bad('این شماره قبلاً ثبت شده است', 409);
      throw e;
    }
  });

  route('PUT', '/api/customers/:id', M, ({ params, body, user }) => {
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(Number(params.id));
    if (!c) throw bad('مشتری پیدا نشد', 404);
    const phone = body.phone ? normalizePhone(body.phone) : null;
    if (body.phone && !phone) throw bad('شماره موبایل نامعتبر است');
    const settle = ['cash', 'weekly', 'monthly'].includes(body.settle_type) ? body.settle_type : c.settle_type;
    try {
      db.prepare('UPDATE customers SET name=?,phone=?,settle_type=?,credit_limit=?,address=?,active=? WHERE id=?')
        .run(String(body.name ?? c.name).trim() || c.name, body.phone === undefined ? c.phone : phone, settle,
          Math.max(0, Math.round(Number(body.credit_limit ?? c.credit_limit) || 0)), body.address ?? c.address, body.active === false ? 0 : 1, c.id);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw bad('این شماره قبلاً ثبت شده است', 409);
      throw e;
    }
    if (settle !== c.settle_type || Number(body.credit_limit ?? c.credit_limit) !== c.credit_limit)
      audit(user, 'customer.terms', `${c.name}: ${c.settle_type}/${c.credit_limit} -> ${settle}/${body.credit_limit ?? c.credit_limit}`);
    return view(db.prepare('SELECT * FROM customers WHERE id=?').get(c.id));
  });

  route('GET', '/api/customers/:id', ANY, ({ params }) => {
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(Number(params.id));
    if (!c) throw bad('مشتری پیدا نشد', 404);
    const s = scan(c.id);
    return {
      customer: view(c), entries: s.entries,
      cheques: db.prepare('SELECT * FROM cheques WHERE customer_id=? ORDER BY due_date').all(c.id),
    };
  });

  // collecting money from a customer: cash/card must happen inside an open shift so the drawer count stays right
  route('POST', '/api/customers/:id/payments', ANY, ({ params, body, user }) => tx(() => {
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(Number(params.id));
    if (!c) throw bad('مشتری پیدا نشد', 404);
    if (!['cash', 'card'].includes(body.method)) throw bad('روش پرداخت نامعتبر است');
    const amount = money(body.amount);
    const shift = currentShift();
    if (!shift) throw bad('برای دریافت وجه ابتدا شیفت را باز کنید', 409);
    db.prepare("INSERT INTO ledger(customer_id,amount,kind,method,shift_id,note,user_id,created_at) VALUES(?,?,'payment',?,?,?,?,?)")
      .run(c.id, -amount, body.method, shift.id, body.note || null, user.id, now());
    audit(user, 'customer.payment', `${c.name}: ${amount} (${body.method})`);
    return { balance: balanceOf(c.id) };
  }));

  route('POST', '/api/customers/:id/adjust', M, ({ params, body, user }) => tx(() => {
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(Number(params.id));
    if (!c) throw bad('مشتری پیدا نشد', 404);
    const amount = Math.round(Number(body.amount));
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1e12) throw bad('مبلغ نامعتبر است');
    if (!String(body.note ?? '').trim()) throw bad('برای اصلاح حساب توضیح لازم است');
    db.prepare("INSERT INTO ledger(customer_id,amount,kind,note,user_id,created_at) VALUES(?,?,'adjust',?,?,?)")
      .run(c.id, amount, body.note.trim(), user.id, now());
    audit(user, 'customer.adjust', `${c.name}: ${amount} - ${body.note}`);
    return { balance: balanceOf(c.id) };
  }));

  // ---------- cheques ----------
  const chequeView = (ch) => ({ ...ch, overdue: ['received', 'deposited'].includes(ch.status) && ch.due_date < todayIso() });

  route('POST', '/api/cheques', M, ({ body, user }) => tx(() => {
    const c = db.prepare('SELECT * FROM customers WHERE id=?').get(Number(body.customer_id));
    if (!c) throw bad('مشتری را انتخاب کنید');
    const amount = money(body.amount);
    if (!validDay(body.due_date)) throw bad('تاریخ سررسید نامعتبر است');
    const number = String(body.number ?? '').trim();
    if (!number) throw bad('شماره چک لازم است');
    const t = now();
    const id = Number(db.prepare('INSERT INTO cheques(customer_id,number,bank,amount,due_date,issuer,note,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(c.id, number, body.bank || null, amount, body.due_date, body.issuer || null, body.note || null, t).lastInsertRowid);
    db.prepare("INSERT INTO ledger(customer_id,amount,kind,method,cheque_id,note,user_id,created_at) VALUES(?,?,'cheque','cheque',?,?,?,?)")
      .run(c.id, -amount, id, `چک ${number}`, user.id, t);
    audit(user, 'cheque.receive', `${c.name}: ${number} / ${amount} / ${body.due_date}`);
    return chequeView(db.prepare('SELECT * FROM cheques WHERE id=?').get(id));
  }));

  const NEXT = { received: ['deposited', 'cleared', 'bounced'], deposited: ['cleared', 'bounced'], cleared: [], bounced: [] };
  route('PUT', '/api/cheques/:id/status', M, ({ params, body, user }) => tx(() => {
    const ch = db.prepare('SELECT * FROM cheques WHERE id=?').get(Number(params.id));
    if (!ch) throw bad('چک پیدا نشد', 404);
    if (!NEXT[ch.status].includes(body.status)) throw bad('تغییر به این وضعیت ممکن نیست', 409);
    const t = now();
    db.prepare('UPDATE cheques SET status=?, updated_at=? WHERE id=?').run(body.status, t, ch.id);
    if (body.status === 'bounced') // the debt comes back
      db.prepare("INSERT INTO ledger(customer_id,amount,kind,method,cheque_id,note,user_id,created_at) VALUES(?,?,'bounce','cheque',?,?,?,?)")
        .run(ch.customer_id, ch.amount, ch.id, `برگشت چک ${ch.number}`, user.id, t);
    audit(user, 'cheque.' + body.status, `#${ch.id} ${ch.number}`);
    return chequeView(db.prepare('SELECT * FROM cheques WHERE id=?').get(ch.id));
  }));

  route('GET', '/api/cheques', M, ({ query }) => {
    const st = query.get('status');
    return db.prepare(`SELECT ch.*, c.name customer_name FROM cheques ch JOIN customers c ON c.id=ch.customer_id
      ${st ? 'WHERE ch.status=?' : ''} ORDER BY ch.due_date, ch.id`).all(...(st ? [st] : [])).map(chequeView);
  });

  // ---------- calendar & receivables ----------
  route('GET', '/api/calendar', M, ({ query }) => {
    const from = query.get('from'), to = query.get('to');
    if (!validDay(from) || !validDay(to)) throw bad('بازه‌ی تاریخ نامعتبر است');
    const events = [];
    for (const ch of db.prepare(`SELECT ch.*, c.name customer_name FROM cheques ch JOIN customers c ON c.id=ch.customer_id
        WHERE ch.status IN ('received','deposited') AND ch.due_date BETWEEN ? AND ?`).all(from, to))
      events.push({ date: ch.due_date, type: 'cheque', id: ch.id, customer_id: ch.customer_id, title: `چک ${ch.customer_name}`, number: ch.number, amount: ch.amount, status: ch.status, overdue: chequeView(ch).overdue });
    const customers = db.prepare("SELECT * FROM customers WHERE active=1 AND settle_type!='cash'").all().map(view);
    for (const c of customers)
      if (c.due_date && c.due_date >= from && c.due_date <= to)
        events.push({ date: c.due_date, type: 'settlement', id: c.id, customer_id: c.id, title: `تسویه ${c.name}`, amount: c.balance, status: c.settle_type, overdue: c.overdue });
    return { events: events.sort((a, b) => a.date.localeCompare(b.date)), today: todayIso() };
  });

  route('GET', '/api/receivables', M, () => {
    const today = todayIso(), soon = addDays(today, 7);
    const customers = db.prepare('SELECT * FROM customers WHERE active=1').all().map(view);
    const debtors = customers.filter((c) => c.balance > 0);
    const cheques = db.prepare(`SELECT ch.*, c.name customer_name FROM cheques ch JOIN customers c ON c.id=ch.customer_id
      WHERE ch.status IN ('received','deposited') ORDER BY ch.due_date`).all().map(chequeView);
    return {
      total_receivable: debtors.reduce((s, c) => s + c.balance, 0),
      debtors: debtors.length,
      overdue_customers: debtors.filter((c) => c.overdue).map((c) => ({ id: c.id, name: c.name, balance: c.balance, due_date: c.due_date })),
      cheques_pending_total: cheques.reduce((s, c) => s + c.amount, 0),
      cheques_overdue: cheques.filter((c) => c.overdue).map((c) => ({ id: c.id, customer_name: c.customer_name, number: c.number, amount: c.amount, due_date: c.due_date })),
      due_next_7_days: [
        ...cheques.filter((c) => !c.overdue && c.due_date <= soon).map((c) => ({ type: 'cheque', title: `چک ${c.customer_name}`, amount: c.amount, date: c.due_date })),
        ...debtors.filter((c) => !c.overdue && c.due_date && c.due_date <= soon).map((c) => ({ type: 'settlement', title: `تسویه ${c.name}`, amount: c.balance, date: c.due_date })),
      ].sort((a, b) => a.date.localeCompare(b.date)),
    };
  });
}
