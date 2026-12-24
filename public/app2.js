'use strict';
// Phase 2 staff UI: credit customers, cheques, Jalali calendar, online orders, shop settings.
// Uses the helpers (S, api, modal, toast, VIEWS, A, money, nf, ...) defined in app.js.

const fa = (s) => String(s).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
const jdate = (iso) => (iso ? fa(Jalali.format(iso)) : '—');
const jlong = (iso) => fa(Jalali.long(iso));
const KIND = { charge: 'خرید نسیه', payment: 'دریافت وجه', cheque: 'دریافت چک', bounce: 'برگشت چک', void: 'ابطال سفارش', adjust: 'اصلاح حساب' };
const METHOD = { cash: 'نقد', card: 'کارت', cheque: 'چک' };
const SETTLE = { cash: 'نقدی', weekly: 'هفتگی', monthly: 'ماهانه' };
const CHQ = { received: 'دریافت‌شده', deposited: 'به بانک داده شده', cleared: 'وصول‌شده', bounced: 'برگشتی' };
const CHQ_NEXT = { received: [['deposited', 'واگذاری به بانک'], ['cleared', 'وصول شد'], ['bounced', 'برگشت خورد']], deposited: [['cleared', 'وصول شد'], ['bounced', 'برگشت خورد']], cleared: [], bounced: [] };
const FUL = { new: '💳 جدید', confirmed: '✔️ تأیید سفارش', preparing: '☕ ساخت نوشیدنی', weighing: '⚖️ توزین', grinding: '⚙️ آسیاب', packing: '📦 بسته‌بندی', shipped: '🚚 ارسال شد', ready: '🏪 آماده‌ی تحویل', done: '✅ تحویل شد' };
const balText = (b) => (b > 0 ? `<span class="neg">${money(b)} بدهکار</span>` : b < 0 ? `<span class="pos-n">${money(-b)} بستانکار</span>` : 'تسویه');
const wide = () => $('#modal > div')?.classList.add('wide');
const bg = () => { refreshMain().catch(() => {}); };

// ---------- credit sale at the register ----------
async function creditPicker() {
  const list = (await api('/api/customers')).filter((c) => c.settle_type !== 'cash');
  if (!list.length) return toast('هنوز مشتری نسیه‌ای تعریف نشده؛ مدیر باید در بخش مشتریان، نوع تسویه را هفتگی یا ماهانه کند', true);
  modal('فروش نسیه', `<label>مشتری</label><select name="cid">${list.map((c) => `<option value="${c.id}">${esc(c.name)} — مانده ${money(c.balance)}${c.credit_limit ? ` / سقف ${money(c.credit_limit)}` : ''}${c.overdue ? ' (سررسید گذشته)' : ''}</option>`).join('')}</select>`,
    { ok: 'ثبت نسیه', onOk: async (d) => { await submitOrder('credit', list.find((x) => x.id === Number(d.cid))); return false; } });
}

// ---------- customers ----------
VIEWS.customers = async () => {
  const [list, rec] = await Promise.all([api('/api/customers'), isManager() ? api('/api/receivables') : null]);
  S.customers = list;
  const follow = rec ? [
    ...rec.overdue_customers.map((c) => `<tr><td>تسویه‌ی عقب‌افتاده</td><td>${esc(c.name)}</td><td>${money(c.balance)}</td><td class="neg">${jdate(c.due_date)}</td></tr>`),
    ...rec.cheques_overdue.map((c) => `<tr><td>چک سررسید گذشته</td><td>${esc(c.customer_name)} (${esc(c.number)})</td><td>${money(c.amount)}</td><td class="neg">${jdate(c.due_date)}</td></tr>`),
    ...rec.due_next_7_days.map((e) => `<tr><td>${e.type === 'cheque' ? 'چک' : 'تسویه'} تا ۷ روز آینده</td><td>${esc(e.title)}</td><td>${money(e.amount)}</td><td>${jdate(e.date)}</td></tr>`),
  ] : [];
  return `${rec ? `<div class="kv"><div><small>کل مطالبات از مشتریان</small><b>${money(rec.total_receivable)}</b></div><div><small>تعداد بدهکاران</small><b>${nf.format(rec.debtors)}</b></div>
      <div><small>تسویه‌های عقب‌افتاده</small><b class="${rec.overdue_customers.length ? 'neg' : ''}">${nf.format(rec.overdue_customers.length)}</b></div>
      <div><small>چک‌های در جریان</small><b>${money(rec.cheques_pending_total)}</b></div></div>
      ${follow.length ? `<div class="card" style="margin-bottom:14px"><h3>نیاز به پیگیری</h3><table>${follow.join('')}</table></div>` : ''}` : ''}
    <div style="display:flex;gap:8px;margin:12px 0"><input id="cq" placeholder="جستجوی نام یا موبایل" value="${esc(S.cq || '')}"><button class="btn" style="white-space:nowrap" data-act="newCust">+ مشتری جدید</button></div>
    <div class="card"><table><thead><tr><th>نام</th><th>موبایل</th><th>تسویه</th><th>سقف اعتبار</th><th>مانده</th><th>سررسید</th><th></th></tr></thead><tbody id="custRows">${custRows()}</tbody></table></div>`;
};
function custRows() {
  const q = toEn(S.cq || '').trim();
  const rows = (S.customers || []).filter((c) => !q || c.name.includes(q) || (c.phone || '').includes(q));
  return rows.map((c) => `<tr><td>${esc(c.name)}${c.active ? '' : ' <small class="neg">(غیرفعال)</small>'}</td><td dir="ltr" style="text-align:right">${esc(c.phone || '—')}</td><td>${SETTLE[c.settle_type]}</td>
    <td>${c.settle_type === 'cash' ? '—' : c.credit_limit ? money(c.credit_limit) : 'بدون سقف'}</td><td>${balText(c.balance)}</td>
    <td class="${c.overdue ? 'neg' : ''}">${jdate(c.due_date)}</td><td><button class="btn small ghost" data-act="cust" data-id="${c.id}">حساب</button>${isManager() ? ` <button class="btn small ghost" data-act="custPrices" data-id="${c.id}">قیمت‌ها${c.kind === 'wholesale' ? ' (عمده)' : ''}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7">مشتری‌ای پیدا نشد</td></tr>';
}
document.addEventListener('input', (e) => { if (e.target.id === 'cq') { S.cq = e.target.value; $('#custRows').innerHTML = custRows(); } });

const entryText = (e) => `${KIND[e.kind] || e.kind}${e.method ? ` (${METHOD[e.method] || e.method})` : ''}${e.order_id ? ` · سفارش ${nf.format(e.order_id)}` : ''}${e.note ? ` — ${esc(e.note)}` : ''}`;

Object.assign(A, {
  cust: async ({ id }) => {
    const d = await api('/api/customers/' + id); const c = d.customer;
    modal(esc(c.name), `<div id="receipt-print"><p style="margin-top:0;color:var(--mute)">${esc(c.phone || '')} · صورت‌حساب تا ${jlong(Jalali.todayIso())}</p>
      <div class="kv"><div><small>مانده</small><b>${balText(c.balance)}</b></div><div><small>نوع تسویه</small><b>${SETTLE[c.settle_type]}</b></div>
      <div><small>سقف اعتبار</small><b>${c.settle_type === 'cash' ? '—' : c.credit_limit ? money(c.credit_limit) : 'بدون سقف'}</b></div>
      <div><small>سررسید تسویه</small><b class="${c.overdue ? 'neg' : ''}">${jdate(c.due_date)}</b></div></div>
      <table><tr><th>تاریخ</th><th>شرح</th><th>مبلغ</th><th>مانده</th></tr>${[...d.entries].reverse().map((e) => `<tr><td>${fdt(e.created_at)}</td><td>${entryText(e)}</td><td>${signed(e.amount)}</td><td>${nf.format(e.balance_after)}</td></tr>`).join('') || '<tr><td colspan="4">هنوز گردشی ندارد</td></tr>'}</table>
      ${d.cheques.length ? `<h4>چک‌ها</h4><table>${d.cheques.map((k) => `<tr><td>${esc(k.number)}</td><td>${money(k.amount)}</td><td class="${k.overdue ? 'neg' : ''}">${jdate(k.due_date)}</td><td>${CHQ[k.status]}</td></tr>`).join('')}</table>` : ''}</div>
      <div class="row-actions" style="justify-content:flex-start;margin-top:12px"><button type="button" class="btn small good" data-act="custPay" data-id="${c.id}">دریافت وجه</button>
      ${isManager() ? `<button type="button" class="btn small" data-act="chequeAdd" data-id="${c.id}">ثبت چک</button><button type="button" class="btn small ghost" data-act="custAdjust" data-id="${c.id}">اصلاح حساب</button><button type="button" class="btn small ghost" data-act="custEdit" data-id="${c.id}">ویرایش مشتری</button>` : ''}
      <button type="button" class="btn small ghost" data-act="printDoc">چاپ صورت‌حساب</button></div>`, { ok: 'بستن', cancel: false });
    wide();
  },
  printDoc: () => window.print(),
  custPay: ({ id }) => modal('دریافت وجه از مشتری', `<label>مبلغ (تومان)</label><input name="amount" inputmode="numeric" required><label>روش دریافت</label><select name="method"><option value="cash">نقد (داخل صندوق)</option><option value="card">کارتخوان</option></select><label>توضیح (اختیاری)</label><input name="note">`,
    { ok: 'ثبت دریافت', onOk: async (d) => { await api(`/api/customers/${id}/payments`, 'POST', { amount: num(d.amount), method: d.method, note: d.note }); toast('دریافت ثبت شد'); bg(); await A.cust({ id }); return false; } }),
  custAdjust: ({ id }) => modal('اصلاح حساب', `<p style="color:var(--mute)">عدد مثبت = بدهی مشتری بیشتر می‌شود (مثلاً مانده‌ی اول دوره). عدد منفی = بدهی کم می‌شود.</p><label>مبلغ (تومان)</label><input name="amount" inputmode="numeric" required><label>توضیح (الزامی)</label><input name="note" required>`,
    { ok: 'ثبت اصلاح', onOk: async (d) => { await api(`/api/customers/${id}/adjust`, 'POST', { amount: num(d.amount), note: d.note }); toast('حساب اصلاح شد'); bg(); await A.cust({ id }); return false; } }),
  newCust: () => modal('مشتری جدید', `<label>نام</label><input name="name" required><label>موبایل</label><input name="phone" inputmode="numeric" placeholder="۰۹۱۲۳۴۵۶۷۸۹">
    ${isManager() ? `<label>نوع تسویه</label><select name="settle_type"><option value="cash">نقدی (بدون نسیه)</option><option value="weekly">هفتگی</option><option value="monthly">ماهانه</option></select><label>سقف اعتبار (تومان، ۰ = بدون سقف)</label><input name="credit_limit" inputmode="numeric" value="0">` : '<p style="color:var(--mute)">فعال‌کردن نسیه فقط با مدیر است.</p>'}`,
    { onOk: async (d) => { await api('/api/customers', 'POST', { ...d, credit_limit: num(d.credit_limit || 0) }); toast('مشتری ثبت شد'); bg(); } }),
  custEdit: async ({ id }) => {
    const { customer: c } = await api('/api/customers/' + id);
    modal('ویرایش مشتری', `<label>نام</label><input name="name" value="${esc(c.name)}" required><label>موبایل</label><input name="phone" value="${esc(c.phone || '')}"><label>آدرس</label><input name="address" value="${esc(c.address || '')}">
      <label>نوع تسویه</label><select name="settle_type">${Object.entries(SETTLE).map(([k, v]) => `<option value="${k}" ${c.settle_type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label>سقف اعتبار (۰ = بدون سقف)</label><input name="credit_limit" inputmode="numeric" value="${c.credit_limit}"><label>وضعیت</label><select name="active"><option value="1" ${c.active ? 'selected' : ''}>فعال</option><option value="0" ${c.active ? '' : 'selected'}>غیرفعال</option></select>`,
      { onOk: async (d) => { await api('/api/customers/' + id, 'PUT', { ...d, credit_limit: num(d.credit_limit || 0), active: d.active !== '0' }); toast('ذخیره شد'); bg(); await A.cust({ id }); return false; } });
  },

  // ---------- cheques ----------
  chequeAdd: async ({ id }) => {
    const list = await api('/api/customers');
    modal('ثبت چک دریافتی', `<label>مشتری</label><select name="customer_id">${list.map((c) => `<option value="${c.id}" ${String(c.id) === String(id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <label>شماره چک</label><input name="number" required inputmode="numeric"><label>بانک</label><input name="bank"><label>مبلغ (تومان)</label><input name="amount" inputmode="numeric" required>
      <label>تاریخ سررسید (شمسی)</label><input name="due" required inputmode="numeric" placeholder="${fa(Jalali.format(Jalali.todayIso()))}" dir="ltr" style="text-align:right"><label>صادرکننده (اختیاری)</label><input name="issuer"><label>توضیح (اختیاری)</label><input name="note">
      <p style="color:var(--mute);font-size:13px">با ثبت چک، بدهی مشتری همان لحظه کم می‌شود. اگر چک برگردد، بدهی دوباره اضافه می‌شود.</p>`,
      { ok: 'ثبت چک', onOk: async (d) => {
        const due = Jalali.parseInput(d.due);
        if (!due) throw new Error('تاریخ سررسید را به شکل ' + fa(Jalali.format(Jalali.todayIso())) + ' وارد کنید');
        await api('/api/cheques', 'POST', { customer_id: Number(d.customer_id), number: toEn(d.number), bank: d.bank, amount: num(d.amount), due_date: due, issuer: d.issuer, note: d.note });
        toast('چک ثبت شد'); bg();
      } });
  },
  chqFilter: ({ id }) => { S.chq = id; return refreshMain(); },
  chqSet: ({ id, to }) => {
    const go = async () => { await api(`/api/cheques/${id}/status`, 'PUT', { status: to }); toast('وضعیت چک تغییر کرد'); bg(); };
    if (to === 'bounced') return modal('برگشت چک', '<p>چک برگشت خورده ثبت شود؟ مبلغ آن دوباره به بدهی مشتری اضافه می‌شود.</p>', { ok: 'بله، برگشت خورد', onOk: go });
    return go();
  },

  // ---------- calendar ----------
  calNav: ({ d }) => { if (d === 'today') S.cal = null; else S.cal = Jalali.shiftMonth(S.cal.y, S.cal.m, Number(d)); S.calDay = null; return refreshMain(); },
  calDay: ({ id }) => { S.calDay = id; return refreshMain(); },

  // ---------- online orders ----------
  ful: async ({ id, to }) => { await api(`/api/online/orders/${id}/fulfilment`, 'PUT', { fulfilment: to }); poll(); await refreshMain(); },
});

VIEWS.cheques = async () => {
  const st = S.chq || '';
  const list = await api('/api/cheques' + (st ? '?status=' + st : ''));
  const open = list.filter((c) => ['received', 'deposited'].includes(c.status));
  return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px"><div class="cats" style="margin:0">${[['', 'همه'], ['received', 'دریافت‌شده'], ['deposited', 'به بانک'], ['cleared', 'وصول‌شده'], ['bounced', 'برگشتی']]
    .map(([k, v]) => `<button class="chip ${st === k ? 'active' : ''}" data-act="chqFilter" data-id="${k}">${v}</button>`).join('')}</div><span style="flex:1"></span><button class="btn" data-act="chequeAdd" data-id="">+ ثبت چک</button></div>
    <div class="kv"><div><small>جمع چک‌های در جریان (در این فهرست)</small><b>${money(open.reduce((s, c) => s + c.amount, 0))}</b></div></div>
    <div class="card"><table><tr><th>مشتری</th><th>شماره</th><th>بانک</th><th>مبلغ</th><th>سررسید</th><th>وضعیت</th><th></th></tr>
    ${list.map((c) => `<tr><td><a href="#" data-act="cust" data-id="${c.customer_id}">${esc(c.customer_name)}</a></td><td>${esc(c.number)}</td><td>${esc(c.bank || '—')}</td><td>${money(c.amount)}</td>
    <td class="${c.overdue ? 'neg' : ''}">${jdate(c.due_date)}${c.overdue ? ' (گذشته)' : ''}</td><td>${CHQ[c.status]}</td>
    <td>${CHQ_NEXT[c.status].map(([to, label]) => `<button class="btn small ${to === 'bounced' ? 'bad' : 'ghost'}" data-act="chqSet" data-id="${c.id}" data-to="${to}">${label}</button>`).join(' ')}</td></tr>`).join('') || '<tr><td colspan="7">چکی ثبت نشده</td></tr>'}</table></div>`;
};

VIEWS.calendar = async () => {
  if (!S.cal) { const j = Jalali.fromIso(Jalali.todayIso()); S.cal = { y: j.y, m: j.m }; }
  const g = Jalali.month(S.cal.y, S.cal.m);
  const [cal, rec] = await Promise.all([api(`/api/calendar?from=${g.first}&to=${g.days.at(-1).iso}`), api('/api/receivables')]);
  const by = {}; for (const e of cal.events) (by[e.date] ||= []).push(e);
  const cell = (day) => {
    const ev = by[day.iso] || [];
    return `<button class="cal-cell ${day.iso === cal.today ? 'today' : ''} ${day.iso === S.calDay ? 'sel' : ''}" data-act="calDay" data-id="${day.iso}"><b>${fa(day.d)}</b>
      <span class="dots">${ev.slice(0, 4).map((e) => `<i class="dot ${e.overdue ? 'od' : e.type}"></i>`).join('')}${ev.length > 4 ? `<small>+${fa(ev.length - 4)}</small>` : ''}</span></button>`;
  };
  const sel = S.calDay ? by[S.calDay] || [] : [];
  const evRow = (e) => `<tr><td>${e.type === 'cheque' ? 'چک' : 'تسویه'}</td><td><a href="#" data-act="cust" data-id="${e.customer_id}">${esc(e.title)}</a>${e.number ? ` (${esc(e.number)})` : ''}</td><td>${money(e.amount)}</td><td>${jdate(e.date)}${e.overdue ? ' <span class="neg">گذشته</span>' : ''}</td></tr>`;
  const od = [...rec.cheques_overdue.map((c) => ({ type: 'cheque', customer_id: 0, title: 'چک ' + c.customer_name, number: c.number, amount: c.amount, date: c.due_date, overdue: true })),
    ...rec.overdue_customers.map((c) => ({ type: 'settlement', customer_id: c.id, title: 'تسویه ' + c.name, amount: c.balance, date: c.due_date, overdue: true }))];
  return `<div class="card"><div style="display:flex;align-items:center;gap:8px;margin-bottom:10px"><button class="btn small ghost" data-act="calNav" data-d="1">‹ ماه بعد</button>
    <h3 style="margin:0;flex:1;text-align:center">${g.name} ${fa(g.y)}</h3><button class="btn small ghost" data-act="calNav" data-d="-1">ماه قبل ›</button><button class="btn small" data-act="calNav" data-d="today">امروز</button></div>
    <div class="cal-grid">${Jalali.WEEKDAYS.map((w) => `<div class="cal-h">${w}</div>`).join('')}${'<div></div>'.repeat(g.offset)}${g.days.map(cell).join('')}</div>
    <p class="legend"><i class="dot cheque"></i> سررسید چک <i class="dot settlement"></i> موعد تسویه مشتری <i class="dot od"></i> گذشته و پرداخت‌نشده</p></div>
    ${S.calDay ? `<div class="card" style="margin-top:14px"><h3>${jlong(S.calDay)}</h3>${sel.length ? `<table>${sel.map(evRow).join('')}</table>` : '<p style="color:var(--mute)">رویدادی در این روز نیست</p>'}</div>` : ''}
    ${od.length ? `<div class="card" style="margin-top:14px"><h3 class="neg">گذشته و پرداخت‌نشده</h3><table>${od.map(evRow).join('')}</table></div>` : ''}`;
};

// ---------- online orders ----------
VIEWS.online = async () => {
  const [orders, st] = await Promise.all([api('/api/online/orders'), isManager() ? api('/api/settings') : null]);
  S.newOnline = orders.filter((o) => o.status === 'paid' && o.fulfilment === 'new').length;
  const card = (o) => {
    const flow = o.flow || ['new', 'done']; const ci = Math.max(0, flow.indexOf(o.fulfilment)); const nxt = flow[ci + 1];
    return `<div class="card ocard ${o.status === 'void' ? 'void' : ''}"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>سفارش ${nf.format(o.id)}</b><span>${fdt(o.paid_at || o.created_at)}</span></div>
      <div>${esc(o.customer_name)} · <span dir="ltr">${esc(o.customer_phone || '')}</span></div>
      <div style="margin:6px 0"><span class="tag">${o.delivery_type === 'ship' ? 'ارسال' : 'تحویل در کافه'}</span>${o.address ? ` ${esc(o.address)}` : ''}${o.note ? `<br><small>توضیح مشتری: ${esc(o.note)}</small>` : ''}</div>
      <table>${o.items.map((i) => `<tr><td>${esc(i.name)} ${i.unit === 'g' ? '— ' + Weight.describe(i.qty) : '× ' + nf.format(i.qty)}${i.grind_name ? ` <span class="tag">آسیاب: ${esc(i.grind_name)}</span>` : ''}</td><td>${money(i.price * i.qty)}</td></tr>`).join('')}${o.delivery_fee ? `<tr><td>هزینه‌ی ارسال</td><td>${money(o.delivery_fee)}</td></tr>` : ''}
      <tr><td><b>جمع پرداخت‌شده</b>${o.ref_id ? ` <small>(پیگیری ${esc(o.ref_id)})</small>` : ''}</td><td><b>${money(o.total)}</b></td></tr></table>
      ${o.status === 'void' ? '<p class="neg">ابطال شده</p>' : `<div class="stagebar">${flow.map((s2, i) => `<span class="sg ${i < ci ? 'past' : i === ci ? 'cur' : ''}">${FUL[s2]}</span>`).join('<i></i>')}</div>
      <div class="row-actions" style="justify-content:flex-start;margin-top:8px">${nxt ? `<button class="btn good" data-act="ful" data-id="${o.id}" data-to="${nxt}">مرحله‌ی بعد: ${FUL[nxt]} ←</button>` : ''}${flow.map((s) => `<button class="btn small ${o.fulfilment === s ? '' : 'ghost'}" data-act="ful" data-id="${o.id}" data-to="${s}">${FUL[s]}</button>`).join('')}
      ${isManager() ? `<button class="btn small bad" data-act="void" data-id="${o.id}">ابطال</button>` : ''}</div>`}</div>`;
  };
  return `${st ? `<div class="card" style="margin-bottom:14px"><h3>تنظیمات فروشگاه آنلاین</h3><form id="settingsForm"><div class="kv">
      <div><label>نام کافه</label><input name="cafe_name" value="${esc(st.cafe_name)}"></div><div><label>هزینه‌ی ارسال (تومان)</label><input name="shipping_fee" inputmode="numeric" value="${st.shipping_fee}"></div>
      <div><label>ارسال رایگان از مبلغ (۰ = غیرفعال)</label><input name="free_shipping_over" inputmode="numeric" value="${st.free_shipping_over}"></div><div><label>پیام تحویل در کافه</label><input name="pickup_note" value="${esc(st.pickup_note)}"></div></div>
      <button class="btn small">ذخیره</button> <small style="color:var(--mute)">درگاه پرداخت: ${{ zarinpal: 'زرین‌پال', mock: 'آزمایشی (غیر واقعی)', none: 'تنظیم نشده' }[st.gateway]} · پیامک: ${{ kavenegar: 'کاوه‌نگار', dev: 'آزمایشی (کد در لاگ سرور)', none: 'تنظیم نشده' }[st.sms]}</small></form></div>` : ''}
    ${orders.length ? orders.map(card).join('') : '<div class="card"><p style="color:var(--mute)">هنوز سفارش آنلاینی ثبت نشده. آدرس سایت مشتری: <b dir="ltr">' + location.origin + '/shop/</b></p></div>'}`;
};
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'settingsForm') return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  try { await api('/api/settings', 'PUT', { ...d, shipping_fee: num(d.shipping_fee), free_shipping_over: num(d.free_shipping_over) }); toast('تنظیمات ذخیره شد'); } catch (err) { toast(err.message, true); }
});

// new online orders: badge + beep + auto refresh
let lastNew = null;
function beep() {
  try { const a = new (window.AudioContext || window.webkitAudioContext)(); const o = a.createOscillator(); const g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = 0.15; o.start(); setTimeout(() => { o.stop(); a.close(); }, 350); } catch { /* sound is optional */ }
}
async function poll() {
  if (!S.token) { lastNew = null; return; }
  try {
    const { new_orders } = await api('/api/online/count');
    S.newOnline = new_orders;
    const b = $('#onlineBadge'); if (b) { b.textContent = nf.format(new_orders); b.classList.toggle('hidden', !new_orders); }
    if (lastNew !== null && new_orders > lastNew) { beep(); toast('سفارش آنلاین جدید رسید'); if (['online', 'silos', 'pos'].includes(S.tab) && $('#modal').classList.contains('hidden')) bg(); }
    lastNew = new_orders;
  } catch { /* offline: try again next tick */ }
}
setInterval(poll, 15000);
setTimeout(poll, 1500);
