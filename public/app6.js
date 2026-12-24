'use strict';
// Register extras: discounts (manager approval), split cash+card payment, returns.
const approverFields = async () => {
  if (isManager()) return '';
  const ms = (await (await fetch('/api/login/users')).json()).filter((u) => u.role === 'manager');
  return `<p class="mute">برای این کار تأیید مدیر لازم است:</p><label>مدیر</label><select name="ap_user">${ms.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
    <label>رمز مدیر</label><input name="ap_pin" type="password" inputmode="numeric" autocomplete="off">`;
};
const readApprover = (d) => (isManager() ? undefined : { user_id: Number(d.ap_user), pin: toEn(d.ap_pin) });

Object.assign(A, {
  retryCard: () => S.retry?.(),
  discount: async ({ id }) => {
    if (id === 'off') { S.disc = null; return refreshMain(); }
    const gross = [...S.cart].reduce((s, [pid, q]) => s + lt(S.products.find((x) => x.id === pid), q), 0); if (!gross) return;
    modal('تخفیف', `<p class="mute">جمع سفارش: ${money(gross)}</p><label>نوع</label><select name="type"><option value="percent">درصد</option><option value="amount">مبلغ (تومان)</option></select>
      <label>مقدار</label><input name="value" inputmode="numeric" required autofocus>${await approverFields()}`, { ok: 'اعمال تخفیف', onOk: async (d) => {
      const v = num(d.value); if (!(v > 0)) throw new Error('مقدار تخفیف نامعتبر است');
      if (d.type === 'percent' && v > 100) throw new Error('درصد نباید بیشتر از ۱۰۰ باشد');
      const approver = readApprover(d);
      await api('/api/approve', 'POST', { approver }); // wrong manager PIN fails here, not at payment time
      S.disc = { type: d.type, value: v, approver }; await refreshMain(); } });
  },
  returns: async () => {
    const list = await api('/api/recent-orders');
    modal('مرجوعی — سفارش را انتخاب کنید', `<table>${list.map((o) => `<tr><td>#${nf.format(o.id)}</td><td>${fdt(o.created_at)}</td><td>${money(o.total)}</td><td>${PAY_LABEL[o.payment_method] || 'نقد + کارت'}</td>
      <td>${o.refunded ? `<small class="neg">برگشتی ${money(o.refunded)}</small>` : ''}</td><td><button type="button" class="btn small" data-act="retPick" data-id="${o.id}">انتخاب</button></td></tr>`).join('') || '<tr><td>سفارشی نیست</td></tr>'}</table>
      <label>یا شماره‌ی سفارش</label><div style="display:flex;gap:6px"><input id="retNo" inputmode="numeric"><button type="button" class="btn" data-act="retPickNo">باز کردن</button></div>`, { ok: 'بستن', cancel: false });
  },
  retPickNo: () => A.retPick({ id: toEn($('#retNo').value) }),
  retPick: async ({ id }) => {
    let o; try { o = await api(`/api/orders/${id}/returnable`); } catch (e) { return toast(e.message, true); }
    const ap = await approverFields();
    modal(`مرجوعی سفارش #${nf.format(o.id)}`, `<table><tr><th>آیتم</th><th>فروخته‌شده</th><th>قبلاً برگشته</th><th>تعداد مرجوعی</th></tr>
      ${o.items.map((i) => { const g = i.unit === 'g'; return `<tr><td>${esc(i.name)}</td><td>${g ? Weight.describe(i.qty) : nf.format(i.qty)}</td><td>${i.returned ? (g ? Weight.describe(i.returned) : nf.format(i.returned)) : '—'}</td>
      <td>${i.remaining ? `<input name="q${i.id}" inputmode="numeric" placeholder="${g ? 'گرم' : '۰'}" style="width:90px">` : '—'}</td></tr>`; }).join('')}</table>
      ${o.discount ? `<p class="mute">این سفارش ${money(o.discount)} تخفیف داشته؛ مبلغ مرجوعی به نسبت محاسبه می‌شود.</p>` : ''}
      <label>بازپرداخت از</label><select name="method">${o.refund_methods.map((m) => `<option value="${m}" ${m === o.default_method ? 'selected' : ''}>${{ cash: 'نقد (از کشو)', card: 'کارت (برگشت از کارتخوان)', credit: 'کم شدن از بدهی مشتری', online: 'آنلاین (از پنل درگاه)' }[m]}</option>`).join('')}</select>
      <label><input type="checkbox" name="restock" value="1" style="width:auto"> برگردد به انبار/سیلو (فقط دان، پودر و تجهیزات؛ نوشیدنی برنمی‌گردد)</label>
      <label>علت</label><input name="note">${ap}`, { ok: 'ثبت مرجوعی', onOk: async (d) => {
      const items = o.items.filter((i) => num(d['q' + i.id]) > 0).map((i) => ({ order_item_id: i.id, qty: num(d['q' + i.id]) }));
      if (!items.length) throw new Error('تعداد مرجوعی را وارد کنید');
      const r = await api(`/api/orders/${o.id}/return`, 'POST', { items, method: d.method, restock: !!d.restock, note: d.note, approver: readApprover(d) });
      closeModal(); await refreshMain();
      modal('مرجوعی ثبت شد', `<p style="font-size:20px"><b>${money(r.amount)}</b> را به مشتری برگردانید${r.method === 'cash' ? ' (از کشو).' : r.method === 'card' ? ' (روی دستگاه کارتخوان «برگشت» بزنید).' : r.method === 'credit' ? ' — از بدهی او کم شد.' : ' — از پنل درگاه برگردانید.'}</p>`, { ok: 'باشه', cancel: false });
      return false; } });
  },
  splitPay: async (total) => {
    modal('پرداخت نقد + کارت', `<p style="font-size:18px">قابل پرداخت: <b>${money(total)}</b></p><label>مبلغ نقد (تومان)</label><input name="cash" inputmode="numeric" required autofocus id="splitCash">
      <div class="total" id="splitInfo" style="margin-top:8px"></div>`, { ok: 'ادامه به کارتخوان', onOk: async (d) => {
      const cash = num(d.cash); if (!(cash > 0 && cash < total)) throw new Error('مبلغ نقد باید بیشتر از صفر و کمتر از کل باشد');
      const card = total - cash;
      setTimeout(() => {
        const finish = (rrn) => submitOrder('split', null, rrn, { cash_amount: cash });
        if (termCfg()) cardTerminal(card, finish);
        else modal('کارتخوان', `<p style="font-size:20px;text-align:center">مبلغ <b>${money(card)}</b> را روی دستگاه بزنید.<br>نقد دریافتی: <b>${money(cash)}</b></p>`, { ok: 'پرداخت کارت انجام شد', onOk: () => { setTimeout(() => finish(null), 0); } });
      }, 0); } });
    const upd = () => { const c = num($('#splitCash').value) || 0; $('#splitInfo').innerHTML = c > 0 && c < total ? `<span>مانده برای کارتخوان</span><span><b>${money(total - c)}</b></span>` : ''; };
    $('#splitCash').oninput = upd;
  },
});
const _payBase = A.pay;
A.pay = (d) => {
  if (d.id !== 'split') return _payBase(d);
  const gross = [...S.cart].reduce((s, [pid, q]) => s + lt(S.products.find((x) => x.id === pid), q), 0);
  return A.splitPay(gross - discOf(gross));
};
