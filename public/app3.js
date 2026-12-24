'use strict';
// انبار، پر شدن خودکار سیلو و انبارگردانی (فقط مدیر)
const WH_R = { receive: 'ورود کالا', waste: 'ضایعات', adjust: 'اصلاح', to_silo: 'انتقال به سیلو', count: 'انبارگردانی' };
const unitOpts = (u) => ['g', 'ml', 'pcs'].map((x) => `<option value="${x}" ${u === x ? 'selected' : ''}>${UNIT[x]}</option>`).join('');
const siloOpts = (silos, sel) => `<option value="">— وصل نیست —</option>` + silos.map((s) => `<option value="${s.id}" ${String(sel) === String(s.id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('');

VIEWS.warehouse = async () => {
  if (!isManager()) return '<div class="card">فقط مدیر</div>';
  const [w, counts] = await Promise.all([api('/api/warehouse'), api('/api/counts')]);
  S.wh = w;
  const open = counts.find((c) => c.status === 'open');
  if (S.countView) return countView(S.countView);
  const mx = (i) => Math.max(i.quantity, i.min_qty * 3, 1);
  return `<p><button class="btn" data-act="whNew">+ کالای جدید در انبار</button>
    ${open ? `<button class="btn good" data-act="countOpen" data-id="${open.id}">ادامه‌ی انبارگردانی (${nf.format(open.counted_n)}/${nf.format(open.total_n)})</button>` : '<button class="btn ghost" data-act="countStart">شروع انبارگردانی</button>'}</p>
  <h3>موجودی انبار</h3><div class="whgrid">${w.items.map((i) => `<div class="card whcard ${i.low ? 'low' : ''}">
    <div class="whtop"><span class="sack">📦</span><div><b>${esc(i.name)}</b><br><small class="mute">${i.silo_name ? 'سیلو: ' + esc(i.silo_name) : 'به سیلو وصل نیست'}</small></div></div>
    <div class="whbar"><i style="width:${Math.min(100, (i.quantity / mx(i)) * 100)}%"></i><s style="right:${Math.min(100, (i.min_qty / mx(i)) * 100)}%"></s></div>
    <div class="qn">${qtyFmt(i.quantity, i.unit)} ${i.low ? '<span class="badge low">کم‌موجودی</span>' : ''}</div>
    <div class="row-actions"><button class="btn small" data-act="whMove" data-id="${i.id}" data-t="receive">ورود کالا</button>
    ${i.silo_id ? `<button class="btn small ghost" data-act="whMove" data-id="${i.id}" data-t="to_silo">انتقال به سیلو</button>` : ''}
    <button class="btn small ghost" data-act="whMove" data-id="${i.id}" data-t="waste">ضایعات</button>
    <button class="btn small ghost" data-act="whEdit" data-id="${i.id}">ویرایش</button><button class="btn small ghost" data-act="whHist" data-id="${i.id}">تاریخچه</button></div></div>`).join('') || '<div class="card">هنوز کالایی در انبار ثبت نشده. «کالای جدید» را بزنید.</div>'}</div>
  <h3>پر شدن خودکار سیلوها از انبار</h3><div class="card"><p class="mute" style="margin-top:0">وقتی موجودی سیلو از درصد تعیین‌شده پایین‌تر برود، سیستم تا سقف ظرفیت از انبار برمی‌دارد (به شرط وصل بودن کالای انبار به آن سیلو).</p>
  <table>${w.silos.map((s) => `<tr><td>${esc(s.name)}</td><td>${nf.format(Math.round((s.quantity / s.capacity) * 100))}٪ پر</td>
    <td><label><input type="checkbox" id="ar${s.id}" ${s.auto_refill ? 'checked' : ''}> خودکار</label></td>
    <td>زیر <input id="ap${s.id}" value="${s.refill_below}" inputmode="numeric" style="width:60px"> ٪</td>
    <td><button class="btn small" data-act="refillSave" data-id="${s.id}">ذخیره</button></td></tr>`).join('')}</table></div>
  <h3>سوابق انبارگردانی</h3><div class="card">${counts.filter((c) => c.status === 'closed').map((c) => `<div class="row"><span>${fa(Jalali.format(c.closed_at.slice(0, 10)))} — ${esc(c.note || 'انبارگردانی')} (${nf.format(c.diffs)} مورد مغایرت)</span><button class="btn small ghost" data-act="countOpen" data-id="${c.id}">گزارش</button></div>`).join('') || '<span class="mute">هنوز انبارگردانی انجام نشده</span>'}</div>`;
};

async function countView(id) {
  const c = await api('/api/counts/' + id); const closed = c.status === 'closed';
  const line = (l) => `<tr class="${closed && l.variance ? 'dif' : ''}"><td>${esc(l.name)}</td><td>${qtyFmt(l.expected, l.unit)}</td>
    <td>${closed ? (l.counted == null ? '—' : qtyFmt(l.counted, l.unit)) : `<input data-line="${l.id}" value="${l.counted ?? ''}" inputmode="decimal" placeholder="${UNIT[l.unit]}" style="width:110px">`}</td>
    <td class="${l.variance < 0 ? 'neg' : l.variance > 0 ? 'pos-n' : ''}">${l.variance == null ? '' : l.variance === 0 ? '✓' : (l.variance > 0 ? '+' : '') + nf.format(l.variance) + ' ' + UNIT[l.unit]}</td></tr>`;
  return `<p><button class="btn ghost" data-act="countBack">← بازگشت</button></p><div class="card"><h3 style="margin-top:0">${closed ? 'گزارش انبارگردانی' : 'انبارگردانی در جریان'} ${c.note ? '— ' + esc(c.note) : ''}</h3>
    ${closed ? '' : '<p class="mute">هر قلم را بشمارید/وزن کنید و عدد واقعی را بنویسید. ترجیحاً در زمان خلوتی انجام دهید. خانه‌ی خالی یعنی «شمارش نشده» و تغییر نمی‌کند.</p>'}
    <table><tr><th>کالا</th><th>طبق سیستم</th><th>شمارش واقعی</th><th>مغایرت</th></tr>${c.lines.map(line).join('')}</table>
    ${closed ? '' : `<div class="row-actions" style="margin-top:12px"><button class="btn ghost" data-act="countSave" data-id="${id}">ذخیره‌ی پیش‌نویس</button><button class="btn good" data-act="countClose" data-id="${id}">ثبت نهایی و اصلاح موجودی</button></div>`}</div>`;
}
const collectLines = () => [...document.querySelectorAll('[data-line]')].map((i) => ({ id: Number(i.dataset.line), counted: i.value.trim() === '' ? null : num(i.value) }));

Object.assign(A, {
  whNew: async () => {
    const { silos } = S.wh;
    modal('کالای جدید در انبار', `<label>نام کالا<input name="name" required placeholder="مثلاً کیسه‌ی دان اسپرسو"></label>
      <label>واحد<select name="unit">${unitOpts('g')}</select></label><label>موجودی اولیه<input name="qty" value="0" inputmode="decimal"></label>
      <label>حداقل موجودی (برای هشدار)<input name="min_qty" value="0" inputmode="decimal"></label><label>سیلوی مقصد (برای پر شدن خودکار)<select name="silo_id">${siloOpts(silos)}</select></label>`,
      { onOk: async (d) => { await api('/api/warehouse', 'POST', { ...d, qty: num(d.qty), min_qty: num(d.min_qty) }); toast('ثبت شد'); refreshMain(); } });
  },
  whEdit: async ({ id }) => {
    const i = S.wh.items.find((x) => x.id === Number(id));
    modal('ویرایش کالا', `<label>نام<input name="name" value="${esc(i.name)}" required></label><label>حداقل موجودی<input name="min_qty" value="${i.min_qty}" inputmode="decimal"></label>
      <label>سیلوی مقصد<select name="silo_id">${siloOpts(S.wh.silos, i.silo_id)}</select></label>
      <p class="mute">برای اصلاح عدد موجودی، از «انبارگردانی» استفاده کنید تا اثرش ثبت شود.</p>`,
      { onOk: async (d) => { await api('/api/warehouse/' + id, 'PUT', { ...d, min_qty: num(d.min_qty) }); toast('ذخیره شد'); refreshMain(); } });
  },
  whMove: async ({ id, t }) => {
    const i = S.wh.items.find((x) => x.id === Number(id)); const T = { receive: 'ورود کالا به انبار', waste: 'ثبت ضایعات', to_silo: 'انتقال به سیلو «' + (i.silo_name || '') + '»' };
    modal(T[t] + ' — ' + esc(i.name), `<label>مقدار (${UNIT[i.unit]})<input name="qty" required inputmode="decimal"></label><label>توضیح (فاکتور، دلیل...)<input name="note"></label>`,
      { onOk: async (d) => { await api(`/api/warehouse/${id}/move`, 'POST', { type: t, qty: num(d.qty), note: d.note }); toast('ثبت شد'); refreshMain(); } });
  },
  whHist: async ({ id }) => {
    const m = await api(`/api/warehouse/${id}/movements`);
    modal('تاریخچه‌ی انبار', `<table><tr><th>زمان</th><th>نوع</th><th>مقدار</th></tr>${m.map((x) => `<tr><td>${fdt(x.created_at)}</td><td>${WH_R[x.reason] || x.reason}${x.ref && !/^(silo|count):/.test(x.ref) ? ' — ' + esc(x.ref) : ''}</td><td class="${x.delta < 0 ? 'neg' : 'pos-n'}">${x.delta > 0 ? '+' : ''}${nf.format(x.delta)}</td></tr>`).join('') || '<tr><td colspan="3">بدون گردش</td></tr>'}</table>`, { cancel: true, ok: 'باشه', onOk: () => {} });
  },
  refillSave: async ({ id }) => {
    const r = await api(`/api/stock/${id}/refill`, 'PUT', { auto_refill: $('#ar' + id).checked, refill_below: num($('#ap' + id).value) });
    toast(r.refilled.length ? 'ذخیره شد و سیلو از انبار پر شد' : 'ذخیره شد'); refreshMain();
  },
  countStart: async () => modal('شروع انبارگردانی', '<label>توضیح (اختیاری)<input name="note" placeholder="مثلاً پایان آذر"></label><p class="mute">موجودی فعلی انبار و سیلوها به‌عنوان «طبق سیستم» ثبت می‌شود.</p>',
    { onOk: async (d) => { const r = await api('/api/counts', 'POST', d); S.countView = r.id; refreshMain(); } }),
  countOpen: ({ id }) => { S.countView = Number(id); return refreshMain(); },
  countBack: () => { S.countView = null; return refreshMain(); },
  countSave: async ({ id }) => { await api(`/api/counts/${id}/lines`, 'PUT', { lines: collectLines() }); toast('پیش‌نویس ذخیره شد'); },
  countClose: async ({ id }) => {
    const lines = collectLines(); const n = lines.filter((l) => l.counted != null).length;
    modal('ثبت نهایی انبارگردانی', `<p>${nf.format(n)} قلم شمرده شده. موجودی این اقلام با عدد شما یکی می‌شود و مغایرت‌ها در گزارش می‌ماند. ادامه می‌دهید؟</p>`,
      { ok: 'ثبت نهایی', onOk: async () => { await api(`/api/counts/${id}/lines`, 'PUT', { lines }); const r = await api(`/api/counts/${id}/close`, 'POST', {}); toast(`ثبت شد؛ ${nf.format(r.adjusted)} مورد اصلاح شد`); S.countView = null; refreshMain(); } });
  },
});

// ---------- کارتخوان ----------
const termCfg = () => { try { const c = JSON.parse(localStorage.getItem('term') || 'null'); return c?.url && c?.token ? c : null; } catch { return null; } };
const tcall = async (cfg, p, method = 'GET', body) => {
  let r; try { r = await fetch(cfg.url.replace(/\/$/, '') + p, { method, headers: { 'Content-Type': 'application/json', 'X-Agent-Token': cfg.token }, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error('برنامه‌ی واسط کارتخوان روی این کامپیوتر اجرا نیست'); }
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'خطا در ارتباط با کارتخوان'); return d;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const _pay = A.pay;
Object.assign(A, {
  pay: (d) => (d.id === 'card' && termCfg() ? cardTerminal() : _pay(d)),
  payManual: () => { closeModal(); return submitOrder('card'); },
  termCfg: () => { const c = JSON.parse(localStorage.getItem('term') || '{}');
    modal('تنظیمات کارتخوان (فقط روی همین کامپیوتر)', `<label>آدرس برنامه‌ی واسط<input name="url" value="${esc(c.url || 'http://127.0.0.1:3777')}"></label><label>رمز<input name="token" value="${esc(c.token || '')}"></label>
      <p class="mute">برنامه‌ی واسط باید روی همین کامپیوتر اجرا باشد (راهنما: پوشه‌ی terminal-agent). برای غیرفعال‌کردن، فیلدها را خالی کنید.</p>`,
      { onOk: async (d) => {
        if (!d.url.trim() || !d.token.trim()) { localStorage.removeItem('term'); toast('کارتخوان غیرفعال شد'); return refreshMain(); }
        localStorage.setItem('term', JSON.stringify({ url: d.url.trim(), token: d.token.trim() }));
        try { const st = await tcall({ url: d.url.trim(), token: d.token.trim() }, '/status'); toast('وصل شد: ' + st.driver); } catch (e) { toast(e.message, true); }
        refreshMain(); } });
  },
});
async function cardTerminal(amount, finish) {
  const cfg = termCfg(); const gross = [...S.cart].reduce((s, [id, q]) => s + lt(S.products.find((x) => x.id === id) || { price: 0 }, q), 0);
  const total = amount ?? gross - discOf(gross); if (!total) return;
  finish = finish || ((rrn) => submitOrder('card', null, rrn));
  S.retry = () => cardTerminal(amount, finish);
  let charge = null, stop = false;
  const box = (h) => { const b = document.querySelector('#modal .termbox'); if (b) b.innerHTML = h; };
  const failBox = (msg) => box(`<div class="neg" style="font-size:18px">${esc(msg)}</div><div class="row-actions" style="margin-top:12px;justify-content:center"><button class="btn" data-act="retryCard">تلاش دوباره</button><button class="btn ghost" data-act="payManual">پرداخت شد (دستی)</button></div>`);
  modal('پرداخت با کارتخوان', `<div class="termbox" style="text-align:center;padding:10px 0"><div class="posdev"><div class="scr">${nf.format(total)}<small>تومان</small></div></div><p>مبلغ روی کارتخوان ارسال شد.<br><b>از مشتری بخواهید کارت را بکشد و رمز را بزند…</b></p><div class="dots"><i></i><i></i><i></i></div></div>`,
    { ok: 'لغو پرداخت', cancel: false, onOk: async () => { stop = true; if (charge) await tcall(cfg, `/charge/${charge.id}/cancel`, 'POST').catch(() => {}); } });
  try { charge = await tcall(cfg, '/charge', 'POST', { amount: total, ref: 'pos' }); } catch (e) { return failBox(e.message); }
  const t0 = Date.now();
  while (!stop) {
    await sleep(1000);
    if (stop) return;
    let c; try { c = await tcall(cfg, '/charge/' + charge.id); } catch (e) { return failBox(e.message); }
    if (c.state === 'approved') {
      closeModal(); toast('پرداخت تأیید شد ✓');
      await finish(c.rrn);
      if (S.cart.size) modal('توجه', `<p class="neg"><b>پرداخت از کارت انجام شد ولی ثبت سفارش خطا داد.</b><br>کد پیگیری: ${esc(c.rrn || '—')}<br>مبلغ را به مشتری برگردانید یا سفارش را دوباره ثبت کنید.</p>`, { cancel: false, ok: 'باشه' });
      return;
    }
    if (['declined', 'error', 'cancelled'].includes(c.state)) return failBox(c.message || 'پرداخت انجام نشد');
    if (Date.now() - t0 > 180000) { await tcall(cfg, `/charge/${charge.id}/cancel`, 'POST').catch(() => {}); return failBox('زمان پرداخت تمام شد'); }
  }
}
