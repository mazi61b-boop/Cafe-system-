// Returns (مرجوعی): partial or full refund of items from a paid order, with optional restocking.
export default function registerSales({ db, route, tx, bad, audit, now, ANY, M, currentShift, components, addMovement, approvedBy, balanceOf }) {
  const returnedQty = (itemId) => db.prepare('SELECT COALESCE(SUM(qty),0) q FROM return_items WHERE order_item_id=?').get(itemId).q;
  const refundedTotal = (orderId) => db.prepare('SELECT COALESCE(SUM(amount),0) a FROM returns WHERE order_id=?').get(orderId).a;

  function view(o) {
    const items = db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id)
      .map((i) => ({ ...i, returned: returnedQty(i.id), remaining: i.qty - returnedQty(i.id) }));
    const gross = items.reduce((s, i) => s + i.qty * i.price, 0);
    return { id: o.id, channel: o.channel, status: o.status, total: o.total, discount: o.discount, payment_method: o.payment_method,
      created_at: o.created_at, customer_id: o.customer_id, items, refunded: refundedTotal(o.id), ratio: gross ? (o.total - (o.delivery_fee || 0)) / gross : 1,
      refund_methods: o.payment_method === 'credit' ? ['credit'] : o.channel === 'online' ? ['online'] : ['cash', 'card'],
      default_method: o.payment_method === 'credit' ? 'credit' : o.channel === 'online' ? 'online' : o.payment_method === 'card' ? 'card' : 'cash' };
  }

  // check a manager's PIN up front (used by the discount box)
  route('POST', '/api/approve', ANY, ({ body, user }) => { const a = approvedBy(user, body.approver); return { ok: true, by: a.name }; });

  // recent paid orders to pick from at the register
  route('GET', '/api/recent-orders', ANY, () => db.prepare(`SELECT o.id, o.channel, o.total, o.discount, o.payment_method, o.created_at, u.name user_name,
      (SELECT COALESCE(SUM(amount),0) FROM returns r WHERE r.order_id=o.id) refunded
    FROM orders o LEFT JOIN users u ON u.id=o.user_id WHERE o.status='paid' ORDER BY o.id DESC LIMIT 40`).all());
  route('GET', '/api/orders/:id/returnable', ANY, ({ params }) => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(params.id));
    if (!o) throw bad('سفارش پیدا نشد', 404);
    if (o.status !== 'paid') throw bad('فقط سفارش پرداخت‌شده مرجوع می‌شود', 409);
    return view(o);
  });

  route('POST', '/api/orders/:id/return', ANY, ({ params, body, user }) => tx(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(Number(params.id));
    if (!o) throw bad('سفارش پیدا نشد', 404);
    if (o.status !== 'paid') throw bad('فقط سفارش پرداخت‌شده مرجوع می‌شود', 409);
    const shift = currentShift();
    if (!shift) throw bad('ابتدا شیفت را باز کنید (مرجوعی در شیفت جاری ثبت می‌شود)', 409);
    const ap = approvedBy(user, body.approver);
    const v = view(o);
    const method = body.method || v.default_method;
    if (!v.refund_methods.includes(method)) throw bad('روش بازپرداخت برای این سفارش مجاز نیست');
    const picks = (Array.isArray(body.items) ? body.items : []).map((x) => ({ item: v.items.find((i) => i.id === Number(x.order_item_id)), qty: Math.round(Number(x.qty)) })).filter((x) => x.qty > 0);
    if (!picks.length) throw bad('هیچ آیتمی انتخاب نشده است');
    for (const p of picks) {
      if (!p.item) throw bad('آیتم نامعتبر است');
      if (p.qty > p.item.remaining) throw bad(`«${p.item.name}» بیشتر از مقدار باقی‌مانده (${p.item.remaining}) مرجوع نمی‌شود`, 409);
    }
    const allBack = v.items.every((i) => i.remaining === (picks.find((p) => p.item.id === i.id)?.qty ?? 0));
    const gross = picks.reduce((s, p) => s + p.item.price * p.qty, 0);
    const amount = allBack ? o.total - v.refunded : Math.min(o.total - v.refunded, Math.round(gross * v.ratio));
    if (!(amount > 0)) throw bad('مبلغ مرجوعی صفر است', 409);
    const rid = Number(db.prepare('INSERT INTO returns(order_id,shift_id,user_id,approved_by,amount,method,restock,note,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(o.id, shift.id, user.id, ap.id !== user.id ? ap.name : null, amount, method, body.restock ? 1 : 0, body.note ? String(body.note).slice(0, 200) : null, now()).lastInsertRowid);
    for (const p of picks) {
      db.prepare('INSERT INTO return_items(return_id,order_item_id,qty) VALUES(?,?,?)').run(rid, p.item.id, p.qty);
      if (body.restock && p.item.type !== 'drink') { // made drinks are never put back; bags / loose coffee / devices are
        if (p.item.equipment_id) db.prepare('UPDATE equipment SET stock = stock + ? WHERE id=?').run(p.qty, p.item.equipment_id);
        else {
          const prod = db.prepare('SELECT * FROM products WHERE id=?').get(p.item.product_id);
          if (prod) for (const c of components(prod)) addMovement(c.stock_item_id, c.qty * p.qty, 'return', String(o.id), user.id);
        }
      }
    }
    if (method === 'credit' && o.customer_id)
      db.prepare("INSERT INTO ledger(customer_id,amount,kind,order_id,shift_id,note,user_id,created_at) VALUES(?,?,'void',?,?,?,?,?)")
        .run(o.customer_id, -amount, o.id, shift.id, 'مرجوعی', user.id, now());
    audit(user, 'order.return', `#${o.id} مبلغ ${amount} (${method})${body.restock ? ' با برگشت به انبار' : ''}${ap.id !== user.id ? ` تأیید ${ap.name}` : ''}`);
    return { id: rid, amount, method, order: view(db.prepare('SELECT * FROM orders WHERE id=?').get(o.id)) };
  }));

  route('GET', '/api/returns', M, ({ query }) => db.prepare(`SELECT r.*, u.name user_name FROM returns r LEFT JOIN users u ON u.id=r.user_id
    ORDER BY r.id DESC LIMIT ?`).all(Math.min(200, Number(query.get('limit')) || 50)));
}
