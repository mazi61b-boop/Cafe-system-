'use strict';
// ---------- helpers ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
const money = (n) => nf.format(Math.round(n ?? 0)) + ' تومان';
const UNIT = { g: 'گرم', ml: 'میلی‌لیتر', pcs: 'عدد' };
const qtyFmt = (n, u) => nf.format(Math.round(n * 10) / 10) + ' ' + UNIT[u];
const dtf = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });
const df = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' });
const fdt = (iso) => (iso ? dtf.format(new Date(iso)) : '—');
const fday = (d) => df.format(new Date(d + 'T12:00:00Z'));
const toEn = (s) => String(s ?? '').replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).replace(/[٬,\s]/g, '').replace('٫', '.');
const num = (v) => Number(toEn(v));
const signed = (n) => `<span class="${n < 0 ? 'neg' : n > 0 ? 'pos-n' : ''}">${n > 0 ? '+' : ''}${nf.format(n)}</span>`;

// loose coffee sold by weight: cart qty = grams
const pe = (p) => S.prices?.[p.id] ?? p.price; // price for the customer chosen at the register
const lt = (p, q) => (p.type === 'bulk' ? Weight.priceFor(pe(p), q) : pe(p) * q);
const qtl = (p, q) => (p.type === 'bulk' ? Weight.describe(q) : '× ' + nf.format(q));
// discount on the current register order: {type:'percent'|'amount', value, approver?}
const discOf = (gross) => (!S.disc ? 0 : Math.min(gross, S.disc.type === 'percent' ? Math.round((gross * S.disc.value) / 100) : Math.round(S.disc.value)));
const S = { token: sessionStorage.getItem('token'), user: JSON.parse(sessionStorage.getItem('user') || 'null'), tab: 'pos', cat: null, cart: new Map(), products: [], stock: [], shift: null, disc: null, cust: null, prices: null };

async function api(path, method = 'GET', body) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (S.token || '') }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (res.status === 401 && S.token) { logout(); throw new Error('نشست منقضی شد؛ دوباره وارد شوید'); }
  if (!res.ok) throw new Error(data?.error || 'خطا');
  return data;
}
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3500);
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modal').innerHTML = ''; }
function modal(title, body, { ok = 'تأیید', onOk, cancel = true } = {}) {
  const m = $('#modal');
  m.innerHTML = `<div><h3>${title}</h3><form>${body}<div class="acts"><button class="btn" type="submit">${ok}</button>${cancel ? '<button type="button" class="btn ghost" data-close>بستن</button>' : ''}</div></form></div>`;
  m.classList.remove('hidden');
  const form = m.querySelector('form');
  m.querySelector('[data-close]')?.addEventListener('click', closeModal);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const r = await onOk?.(Object.fromEntries(new FormData(form))); if (r !== false) closeModal(); } catch (err) { toast(err.message, true); }
  });
  form.querySelector('input,select')?.focus();
}
const isManager = () => S.user?.role === 'manager';

function siloSVG(i, w = 110) { return Silo.render(i, w); }

// ---------- auth ----------
function logout() { sessionStorage.clear(); S.token = null; S.user = null; S.cart.clear(); render(); }
function loginView() {
  return `<div class="login"><h1>☕ خانه قهوه</h1><p>رمز خود را وارد کنید</p>
    <form id="loginForm"><input name="pin" type="password" inputmode="numeric" autocomplete="off" placeholder="رمز" autofocus>
    <button class="btn" style="width:100%;margin-top:12px">ورود</button></form></div>`;
}
async function doLogin(pin) {
  const r = await api('/api/login', 'POST', { pin: toEn(pin) });
  S.token = r.token; S.user = r.user; sessionStorage.setItem('token', r.token); sessionStorage.setItem('user', JSON.stringify(r.user));
  S.tab = 'pos'; await render();
}

// ---------- shell ----------
const TABS = [['pos', 'صندوق'], ['online', 'سفارش آنلاین'], ['shift', 'شیفت'], ['silos', 'سیلوها'], ['warehouse', 'انبار', true], ['gear', 'ویترین تجهیزات', true], ['customers', 'مشتریان'], ['cheques', 'چک‌ها', true], ['calendar', 'تقویم', true],
  ['reports', 'گزارش', true], ['products', 'محصولات', true], ['backup', 'بک‌آپ و لاگ', true]];
async function render() {
  const app = $('#app');
  if (!S.token) { app.innerHTML = loginView(); $('#loginForm').onsubmit = (e) => { e.preventDefault(); doLogin(new FormData(e.target).get('pin')).catch((x) => toast(x.message, true)); }; return; }
  const tabs = TABS.filter((t) => !t[2] || isManager());
  if (!tabs.find((t) => t[0] === S.tab)) S.tab = 'pos';
  app.innerHTML = `<div class="top"><span class="brand">☕ خانه قهوه</span><span class="grow"></span>
      <span class="who">${esc(S.user.name)} (${S.user.role === 'manager' ? 'مدیر' : 'صندوقدار'})</span><button class="btn small" data-act="logout">خروج</button></div>
    <div class="tabs">${tabs.map((t) => `<button class="tab ${S.tab === t[0] ? 'active' : ''}" data-act="tab" data-id="${t[0]}">${t[1]}${t[0] === 'online' ? `<span id="onlineBadge" class="nbadge ${S.newOnline ? '' : 'hidden'}">${nf.format(S.newOnline || 0)}</span>` : ''}</button>`).join('')}</div>
    <main id="main">در حال بارگذاری…</main>`;
  try { $('#main').innerHTML = await VIEWS[S.tab](); } catch (e) { $('#main').innerHTML = `<div class="card neg">${esc(e.message)}</div>`; }
}
async function refreshMain() { if (S.token) $('#main').innerHTML = await VIEWS[S.tab](); }

// ---------- views ----------
const VIEWS = {};

VIEWS.pos = async () => {
  [S.products, S.stock, S.shift] = await Promise.all([api('/api/products'), api('/api/stock'), api('/api/shifts/current')]);
  const prods = S.products.filter((p) => p.active);
  const cats = [...new Set(prods.map((p) => p.category))];
  if (!S.cat || !cats.includes(S.cat)) S.cat = cats.includes('نوشیدنی') ? 'نوشیدنی' : cats[0];
  const lines = [...S.cart].map(([id, q]) => ({ p: S.products.find((x) => x.id === id), q })).filter((l) => l.p);
  const total = lines.reduce((s, l) => s + lt(l.p, l.q), 0);
  return `${S.shift ? '' : `<div class="banner">شیفت باز نیست. برای ثبت سفارش ابتدا <a href="#" data-act="tab" data-id="shift">شیفت را باز کنید</a>.</div>`}
    <div class="silo-strip">${S.stock.filter((i) => i.kind === 'bean' || i.low).map((i) => `<div class="mini ${i.low ? 'low' : ''}">${siloSVG(i, 70)}<div>${esc(i.name.split(' - ').pop())}</div><small>${qtyFmt(i.quantity, i.unit)}</small></div>`).join('')}</div>
    <div class="grid pos"><div class="card"><div class="cats">${cats.map((c) => `<button class="chip ${c === S.cat ? 'active' : ''}" data-act="cat" data-id="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="products">${prods.filter((p) => p.category === S.cat).map((p) => `<button class="prod ${p.can_make < 1 ? 'out' : ''}" data-act="add" data-id="${p.id}">
        <div class="n">${esc(p.name)}</div><div class="p">${money(pe(p))}</div><div class="s">${p.can_make < 1 ? 'ناموجود' : 'قابل فروش: ' + nf.format(p.can_make)}</div></button>`).join('')}</div></div>
      <div class="card"><h3>سفارش جاری</h3><div style="margin:-4px 0 8px"><button class="btn small ${S.cust ? '' : 'ghost'}" data-act="posCustomer">👤 ${S.cust ? esc(S.cust.name) + ' (قیمت اختصاصی)' : 'انتخاب مشتری'}</button> ${S.cust ? '<button class="btn small ghost" data-act="posCustomer" data-id="off">✕</button>' : ''}</div>${lines.length ? lines.map((l) => `<div class="cart-row"><span class="nm">${esc(l.p.name)}<br><small>${money(lt(l.p, l.q))}</small></span>
        <span class="qty"><button data-act="dec" data-id="${l.p.id}">−</button><b>${l.p.type === 'bulk' ? Weight.describe(l.q) : nf.format(l.q)}</b><button data-act="add" data-id="${l.p.id}">+</button></span></div>`).join('') : '<p style="color:var(--mute)">محصولی انتخاب نشده</p>'}
        <div class="total"><span>جمع</span><span>${money(total)}</span></div>
        ${S.disc && lines.length ? `<div class="total"><span>تخفیف ${S.disc.type === 'percent' ? nf.format(S.disc.value) + '٪' : ''} <button class="btn small ghost" data-act="discount" data-id="off">✕</button></span><span>− ${money(discOf(total))}</span></div><div class="total"><span><b>قابل پرداخت</b></span><span><b>${money(total - discOf(total))}</b></span></div>` : ''}
        <div class="pay"><button class="btn good" data-act="pay" data-id="cash" ${lines.length && S.shift ? '' : 'disabled'}>پرداخت نقد</button><button class="btn" data-act="pay" data-id="card" ${lines.length && S.shift ? '' : 'disabled'}>کارتخوان</button>
        <button class="btn" data-act="pay" data-id="split" ${lines.length && S.shift ? '' : 'disabled'}>نقد + کارت</button><button class="btn ghost" data-act="pay" data-id="credit" ${lines.length && S.shift ? '' : 'disabled'}>نسیه</button>
        <button class="btn ghost" data-act="discount" ${lines.length ? '' : 'disabled'}>🏷️ تخفیف</button><button class="btn ghost" data-act="returns" ${S.shift ? '' : 'disabled'}>↩️ مرجوعی</button></div>
        ${lines.length ? '<button class="btn ghost small" style="margin-top:10px" data-act="clear">پاک کردن سفارش</button>' : ''}<button class="btn ghost small" style="margin-top:10px" data-act="termCfg">⚙️ کارتخوان${localStorage.getItem('term') ? ' ✓' : ''}</button></div></div>`;
};

VIEWS.shift = async () => {
  const [cur, hist] = await Promise.all([api('/api/shifts/current'), api('/api/shifts')]);
  S.shift = cur;
  let html = '';
  if (!cur) {
    html += `<div class="card"><h3>باز کردن شیفت</h3><form id="openShift"><label>نقد اولیه‌ی صندوق (تومان)</label><input name="opening_cash" inputmode="numeric" value="0">
      <button class="btn" style="margin-top:12px">باز کردن صندوق</button></form></div>`;
  } else {
    const d = await api('/api/shifts/' + cur.id);
    html += `<div class="card"><h3>شیفت جاری <small style="color:var(--mute)">از ${fdt(cur.opened_at)}</small></h3>
      <div class="kv"><div><small>نقد اولیه</small><b>${money(cur.opening_cash)}</b></div><div><small>فروش نقد</small><b>${money(cur.cash_sales_now)}</b></div>
      <div><small>فروش کارتخوان</small><b>${money(cur.card_sales_now)}</b></div><div><small>تعداد سفارش</small><b>${nf.format(cur.orders)}</b></div>
      <div><small>نوشیدنی</small><b>${money(cur.sales_by_type.drink || 0)}</b></div><div><small>دان و پودر</small><b>${money(cur.sales_by_type.retail || 0)}</b></div>
      <div><small>فروش نسیه</small><b>${money(cur.credit_sales_now)}</b></div><div><small>وصول نقد از مشتریان</small><b>${money(cur.cash_collected_now)}</b></div>
      <div><small>وصول کارتی از مشتریان</small><b>${money(cur.card_collected_now)}</b></div>
      <div><small>ابطال‌شده</small><b>${nf.format(cur.voided_count)}</b></div><div><small>تخفیف‌ها</small><b>${money(cur.discount_total)}</b></div>
      <div><small>مرجوعی (${nf.format(cur.returns_count)})</small><b>${money(cur.returns_total)}</b></div></div>
      <h3 style="margin-top:18px">بستن صندوق</h3><form id="closeShift"><label>نقد شمرده‌شده‌ی داخل کشو (تومان)</label><input name="counted_cash" inputmode="numeric" required>
      <button class="btn bad" style="margin-top:12px">بستن شیفت و تحویل</button></form></div>
      <div class="card" style="margin-top:14px"><h3>سفارش‌های این شیفت</h3>${ordersTable(d.orders)}</div>`;
  }
  html += `<div class="card" style="margin-top:14px"><h3>شیفت‌های قبلی</h3><table><tr><th>باز شد</th><th>بسته شد</th><th>کاربر</th><th>نقد مورد انتظار</th><th>نقد شمرده‌شده</th><th>اختلاف</th></tr>
    ${hist.map((s) => `<tr><td>${fdt(s.opened_at)}</td><td>${fdt(s.closed_at)}</td><td>${esc(s.user_name)}</td><td>${money(s.expected_cash)}</td><td>${money(s.counted_cash)}</td><td>${signed(s.diff)}</td></tr>`).join('') || '<tr><td colspan="6">هنوز شیفتی بسته نشده</td></tr>'}</table></div>`;
  return html;
};
function ordersTable(orders) {
  if (!orders.length) return '<p style="color:var(--mute)">هنوز سفارشی ثبت نشده</p>';
  return `<table><tr><th>شماره</th><th>زمان</th><th>پرداخت</th><th>مبلغ</th><th>وضعیت</th><th></th></tr>${orders.map((o) => `<tr><td>${nf.format(o.id)}</td><td>${fdt(o.created_at)}</td>
    <td>${o.payment_method === 'cash' ? 'نقد' : 'کارت'}</td><td>${money(o.total)}</td><td>${o.status === 'void' ? '<span class="neg">ابطال</span>' : 'پرداخت‌شده'}</td>
    <td>${isManager() && o.status === 'paid' ? `<button class="btn small bad" data-act="void" data-id="${o.id}">ابطال</button>` : ''}</td></tr>`).join('')}</table>`;
}

VIEWS.silos = async () => {
  S.stock = await api('/api/stock');
  return `${isManager() ? '<p><button class="btn" data-act="newSilo">+ سیلوی جدید</button></p>' : ''}<div class="silos">${S.stock.map((i) => `<div class="card silo-card ${i.low ? 'low' : ''}">${siloSVG(i, 120)}
    <div class="nm">${esc(i.name)}</div><div class="qn">${qtyFmt(i.quantity, i.unit)} از ${qtyFmt(i.capacity, i.unit)}</div>
    <div>${i.low ? '<span class="badge low">زیر حداقل (' + qtyFmt(i.min_qty, i.unit) + ')</span>' : '<span class="badge">موجودی مناسب</span>'}</div>
    <div class="row-actions" style="margin-top:10px"><button class="btn small ghost" data-act="moves" data-id="${i.id}">تاریخچه</button>
    ${isManager() ? `<button class="btn small" data-act="receive" data-id="${i.id}">پر کردن</button><button class="btn small ghost" data-act="waste" data-id="${i.id}">ضایعات</button>
    <button class="btn small ghost" data-act="adjust" data-id="${i.id}">شمارش</button><button class="btn small ghost" data-act="editSilo" data-id="${i.id}">ویرایش</button>` : ''}</div></div>`).join('')}</div>`;
};

VIEWS.reports = async () => {
  const [daily, top] = await Promise.all([api('/api/reports/daily'), api('/api/reports/top')]);
  const max = Math.max(1, ...daily.map((d) => d.total));
  return `<div class="card"><h3>فروش روزانه (۱۴ روز اخیر)</h3><table><tr><th>روز</th><th>سفارش</th><th>نوشیدنی</th><th>دان و پودر</th><th>تخفیف</th><th>مرجوعی</th><th>خالص</th><th style="width:25%"></th></tr>
    ${daily.map((d) => `<tr><td>${fday(d.day)}</td><td>${nf.format(d.orders)}</td><td>${money(d.drinks)}</td><td>${money(d.retail)}</td><td>${d.discounts ? money(d.discounts) : '—'}</td><td>${d.returns ? money(d.returns) : '—'}</td><td><b>${money(d.total)}</b></td><td><div class="bar"><i style="width:${(d.total / max) * 100}%"></i></div></td></tr>`).join('') || '<tr><td colspan="6">هنوز فروشی ثبت نشده</td></tr>'}</table></div>
    <div class="card" style="margin-top:14px"><h3>پرفروش‌ترین‌ها</h3><table><tr><th>محصول</th><th>تعداد</th><th>فروش</th></tr>
    ${top.map((t) => `<tr><td>${esc(t.name)}</td><td>${nf.format(t.qty)}</td><td>${money(t.total)}</td></tr>`).join('') || '<tr><td colspan="3">—</td></tr>'}</table></div>`;
};

VIEWS.products = async () => {
  [S.products, S.stock] = await Promise.all([api('/api/products'), api('/api/stock')]);
  const sn = (id) => S.stock.find((s) => s.id === id)?.name ?? '?';
  return `<p><button class="btn" data-act="newProd">+ محصول جدید</button></p><div class="card"><table><tr><th>نام</th><th>دسته</th><th>قیمت</th><th>مصرف از سیلو</th><th>وضعیت</th><th></th></tr>
    ${S.products.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${money(p.price)}</td>
    <td>${p.type === 'bulk' ? `وزنی از ${esc(sn(p.pack_item_id))} (قیمت هر کیلو)` : p.type === 'retail' ? `${nf.format(p.pack_qty)} از ${esc(sn(p.pack_item_id))}` : (p.recipe || []).map((c) => `${nf.format(c.qty)} ${esc(sn(c.stock_item_id))}`).join('، ')}</td>
    <td>${p.active ? 'فعال' : '<span class="neg">غیرفعال</span>'}</td><td><button class="btn small ghost" data-act="editProd" data-id="${p.id}">ویرایش</button></td></tr>`).join('')}</table></div>`;
};

VIEWS.backup = async () => {
  const [b, a] = await Promise.all([api('/api/backups'), api('/api/audit')]);
  return `<div class="card"><h3>بک‌آپ</h3><p style="color:var(--mute)">با بستن هر شیفت و هر شب به‌صورت خودکار یک نسخه ذخیره می‌شود (۳۰ نسخه‌ی آخر نگه داشته می‌شود). نسخه‌ها را دانلود و در جای دیگری هم نگه دارید.</p>
    <button class="btn" data-act="backupNow">بک‌آپ همین حالا</button>
    <table style="margin-top:12px"><tr><th>فایل</th><th>حجم</th><th></th></tr>${b.map((f) => `<tr><td dir="ltr" style="text-align:right">${esc(f.name)}</td><td>${nf.format(Math.round(f.size / 1024))} کیلوبایت</td>
    <td><button class="btn small ghost" data-act="dl" data-id="${esc(f.name)}">دانلود</button></td></tr>`).join('') || '<tr><td colspan="3">نسخه‌ای وجود ندارد</td></tr>'}</table></div>
    <div class="card" style="margin-top:14px"><h3>لاگ عملیات</h3><table><tr><th>زمان</th><th>کاربر</th><th>عملیات</th><th>جزئیات</th></tr>
    ${a.map((x) => `<tr><td>${fdt(x.created_at)}</td><td>${esc(x.user_name)}</td><td dir="ltr" style="text-align:right">${esc(x.action)}</td><td>${esc(x.detail)}</td></tr>`).join('')}</table></div>`;
};

// ---------- actions ----------
const siloOptions = (sel) => S.stock.map((s) => `<option value="${s.id}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
function productForm(p) {
  const isNew = !p; const type = p?.type || 'drink';
  const rec = p?.recipe || [];
  const rows = [0, 1, 2].map((i) => `<div style="display:flex;gap:6px;margin-top:6px"><select name="rs${i}"><option value="">— سیلو —</option>${siloOptions(rec[i]?.stock_item_id)}</select><input name="rq${i}" placeholder="مقدار" value="${rec[i]?.qty ?? ''}" style="width:90px"></div>`).join('');
  return `<label>نام</label><input name="name" required value="${esc(p?.name ?? '')}"><label>دسته</label><input name="category" value="${esc(p?.category ?? '')}" placeholder="نوشیدنی / دان و پودر">
    <label>قیمت (تومان)</label><input name="price" required inputmode="numeric" value="${p?.price ?? ''}">
    ${isNew ? `<label>نوع</label><select name="type" id="ptype"><option value="drink">نوشیدنی (دستور ساخت)</option><option value="retail">بسته‌ی دان یا پودر</option><option value="bulk">وزنی (قیمت هر کیلو)</option></select>` : `<input type="hidden" name="type" value="${type}">`}
    <div id="drinkBox" class="${type === 'drink' ? '' : 'hidden'}"><label>دستور ساخت (حداکثر ۳ ماده)</label>${rows}</div>
    <div id="retailBox" class="${type !== 'drink' ? '' : 'hidden'}"><label>سیلوی مرجع</label><select name="pack_item_id">${siloOptions(p?.pack_item_id)}</select><div id="packBox" class="${type === 'bulk' ? 'hidden' : ''}"><label>وزن بسته (گرم)</label><input name="pack_qty" inputmode="numeric" value="${p?.pack_qty ?? ''}"></div>${type === 'bulk' ? '<p class="mute">قیمت بالا = قیمت هر کیلوگرم</p>' : ''}</div>
    ${isNew ? '' : `<label>وضعیت</label><select name="active"><option value="1" ${p.active ? 'selected' : ''}>فعال</option><option value="0" ${p.active ? '' : 'selected'}>غیرفعال</option></select>`}`;
}
function readProduct(d) {
  const out = { name: d.name, category: d.category, price: num(d.price), type: d.type, active: d.active !== '0' };
  if (d.type === 'retail' || d.type === 'bulk') { out.pack_item_id = Number(d.pack_item_id); if (d.type === 'retail') out.pack_qty = num(d.pack_qty); } else {
    out.recipe = [0, 1, 2].filter((i) => d['rs' + i] && num(d['rq' + i]) > 0).map((i) => ({ stock_item_id: Number(d['rs' + i]), qty: num(d['rq' + i]) }));
  }
  return out;
}
function bindTypeToggle() { $('#ptype')?.addEventListener('change', (e) => { $('#drinkBox').classList.toggle('hidden', e.target.value !== 'drink'); $('#retailBox').classList.toggle('hidden', e.target.value === 'drink'); $('#packBox').classList.toggle('hidden', e.target.value !== 'retail'); }); }

const A = {
  logout, tab: async ({ id }) => { S.tab = id; await render(); },
  cat: async ({ id }) => { S.cat = id; await refreshMain(); },
  add: async ({ id }) => {
    const p = S.products.find((x) => x.id === Number(id)); const cur = S.cart.get(p.id) || 0;
    if (p.type === 'bulk') return bulkPrompt(p, cur);
    if (cur + 1 > p.can_make) return toast('موجودی سیلو برای این مقدار کافی نیست', true);
    S.cart.set(p.id, cur + 1); await refreshMain();
  },
  dec: async ({ id }) => { const k = Number(id); const isBulk = S.products.find((x) => x.id === k)?.type === 'bulk'; const q = isBulk ? 0 : (S.cart.get(k) || 0) - 1; q > 0 ? S.cart.set(k, q) : S.cart.delete(k); await refreshMain(); },
  clear: async () => { S.cart.clear(); S.disc = null; S.cust = null; S.prices = null; await refreshMain(); },
  pay: async ({ id }) => (id === 'credit' ? creditPicker() : submitOrder(id)),
  void: async ({ id }) => modal('ابطال سفارش', `<p>سفارش ${nf.format(id)} ابطال شود و مواد به سیلوها برگردد؟</p>`, { ok: 'ابطال', onOk: async () => { await api(`/api/orders/${id}/void`, 'POST'); toast('ابطال شد'); await refreshMain(); } }),
  receive: ({ id }) => stockMove(id, 'receive', 'پر کردن سیلو', 'مقدار اضافه‌شده'),
  waste: ({ id }) => stockMove(id, 'waste', 'ثبت ضایعات', 'مقدار ضایعات'),
  adjust: ({ id }) => stockMove(id, 'adjust', 'اصلاح پس از شمارش', 'مقدار واقعی موجود در سیلو'),
  moves: async ({ id }) => {
    const m = await api(`/api/stock/${id}/movements`); const it = S.stock.find((x) => x.id === Number(id));
    const R = { sale: 'فروش', purchase: 'خرید/پر کردن', waste: 'ضایعات', adjust: 'اصلاح شمارش', void: 'ابطال سفارش', return: 'مرجوعی', refill: 'پر شدن از انبار' };
    modal('تاریخچه: ' + esc(it.name), `<table>${m.map((x) => `<tr><td>${fdt(x.created_at)}</td><td>${R[x.reason] || x.reason}</td><td>${signed(x.delta)}</td></tr>`).join('') || '<tr><td>حرکتی ثبت نشده</td></tr>'}</table>`, { ok: 'بستن', cancel: false });
  },
  newSilo: () => modal('سیلوی جدید', `<label>نام</label><input name="name" required><label>واحد</label><select name="unit"><option value="g">گرم</option><option value="ml">میلی‌لیتر</option><option value="pcs">عدد</option></select>
    <label>ظرفیت</label><input name="capacity" required inputmode="numeric"><label>حداقل موجودی (برای هشدار)</label><input name="min_qty" inputmode="numeric" value="0">`,
    { onOk: async (d) => { await api('/api/stock', 'POST', { name: d.name, unit: d.unit, capacity: num(d.capacity), min_qty: num(d.min_qty), kind: d.unit === 'g' ? 'bean' : 'other' }); await refreshMain(); } }),
  editSilo: ({ id }) => { const i = S.stock.find((x) => x.id === Number(id));
    modal('ویرایش سیلو', `<label>نام</label><input name="name" value="${esc(i.name)}" required><label>ظرفیت</label><input name="capacity" inputmode="numeric" value="${i.capacity}"><label>حداقل موجودی</label><input name="min_qty" inputmode="numeric" value="${i.min_qty}">`,
      { onOk: async (d) => { await api('/api/stock/' + id, 'PUT', { name: d.name, capacity: num(d.capacity), min_qty: num(d.min_qty) }); await refreshMain(); } }); },
  newProd: () => { modal('محصول جدید', productForm(null), { onOk: async (d) => { await api('/api/products', 'POST', readProduct(d)); await refreshMain(); } }); bindTypeToggle(); },
  editProd: ({ id }) => { const p = S.products.find((x) => x.id === Number(id)); modal('ویرایش محصول', productForm(p), { onOk: async (d) => { await api('/api/products/' + id, 'PUT', { ...readProduct(d), type: p.type }); await refreshMain(); } }); },
  backupNow: async () => { const r = await api('/api/backups', 'POST'); toast('بک‌آپ ساخته شد: ' + r.name); await refreshMain(); },
  dl: async ({ id }) => {
    const res = await fetch('/api/backups/' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) return toast('دانلود ناموفق بود', true);
    const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = id; a.click(); URL.revokeObjectURL(a.href);
  },
};
const PAY_LABEL = { cash: 'نقد', card: 'کارت', credit: 'نسیه', online: 'آنلاین' };
async function submitOrder(method, customer, payment_ref, extra = {}) {
  const items = [...S.cart].map(([product_id, qty]) => ({ product_id, qty }));
  const lines = [...S.cart].map(([pid, q]) => ({ p: S.products.find((x) => x.id === pid), q }));
  try {
    const gross = lines.reduce((s, l) => s + lt(l.p, l.q), 0), disc = discOf(gross);
    const r = await api('/api/orders', 'POST', { items, payment_method: method, customer_id: customer?.id ?? S.cust?.id, payment_ref, ...extra, ...(disc ? { discount: { type: S.disc.type, value: S.disc.value }, approver: S.disc.approver } : {}) });
    S.cart.clear(); S.disc = null; S.cust = null; S.prices = null;
    modal('سفارش ثبت شد', `<div id="receipt-print" class="receipt"><p><b>فیش شماره ${nf.format(r.id)}</b><br>${fdt(new Date().toISOString())}${customer ? `<br>مشتری: ${esc(customer.name)}` : ''}</p>
      ${lines.map((l) => `<div style="display:flex;justify-content:space-between"><span>${esc(l.p.name)} ${qtl(l.p, l.q)}</span><span>${money(lt(l.p, l.q))}</span></div>`).join('')}
      ${r.discount ? `<div style="display:flex;justify-content:space-between"><span>تخفیف</span><span>− ${money(r.discount)}</span></div>` : ''}${method === 'split' ? `<div style="display:flex;justify-content:space-between"><span>نقد</span><span>${money(extra.cash_amount)}</span></div><div style="display:flex;justify-content:space-between"><span>کارت</span><span>${money(r.total - extra.cash_amount)}</span></div>` : ''}
      <hr><div style="display:flex;justify-content:space-between"><b>جمع (${PAY_LABEL[method] || 'نقد + کارت'})</b><b>${money(r.total)}</b></div>
      ${r.customer_balance !== undefined ? `<div style="display:flex;justify-content:space-between"><span>مانده‌ی حساب</span><span>${money(r.customer_balance)}</span></div>` : ''}</div>
      ${r.low_stock.length ? `<p class="neg">هشدار کمبود: ${r.low_stock.map(esc).join('، ')}</p>` : ''}`, { ok: 'چاپ فیش', cancel: true, onOk: () => { window.print(); return false; } });
    await refreshMain();
  } catch (e) { toast(e.message, true); await refreshMain(); }
}
function bulkPrompt(p, cur) {
  modal(p.name + ' — وزنی', `<p class="mute">قیمت هر کیلو: ${money(pe(p))}. مثال: ۲ کیلو و نیم، ۲/۵ کیلو، ۷۵۰ گرم</p>
    <label>وزن</label><input id="bw" value="${cur ? Weight.describe(cur).replace(/ \(.*\)/, '') : ''}" autofocus>
    <label>یا مبلغ (تومان، مثلاً ۵۰۰ هزار)</label><input id="ba"><div id="bs" class="total"></div>`, { ok: 'افزودن', onOk: () => {
      const a = $('#ba').value.trim(); let g = a ? Weight.gramsFor(pe(p), Weight.parseAmount(a) || 0) : (Weight.parseWeight($('#bw').value).grams || 0);
      if (g < 50 || g > p.can_make) { toast(g < 50 ? 'حداقل ۵۰ گرم' : 'موجودی سیلو کافی نیست', true); return false; }
      S.cart.set(p.id, g); refreshMain();
    } });
  const upd = () => { const a = $('#ba').value.trim(); const g = a ? Weight.gramsFor(pe(p), Weight.parseAmount(a) || 0) : (Weight.parseWeight($('#bw').value).grams || 0);
    $('#bs').textContent = g ? `${Weight.describe(g)} = ${money(a ? Weight.parseAmount(a) : Weight.priceFor(pe(p), g))}` : ''; };
  $('#bw').oninput = upd; $('#ba').oninput = upd; upd();
}
function stockMove(id, type, title, label) {
  const it = S.stock.find((x) => x.id === Number(id));
  modal(`${title}: ${esc(it.name)}`, `<p style="color:var(--mute)">اکنون: ${qtyFmt(it.quantity, it.unit)} از ${qtyFmt(it.capacity, it.unit)}</p><label>${label} (${UNIT[it.unit]})</label><input name="qty" required inputmode="numeric">${type !== 'receive' ? '<label>توضیح (اختیاری)</label><input name="note">' : ''}`,
    { onOk: async (d) => { await api(`/api/stock/${id}/move`, 'POST', { type, qty: num(d.qty), note: d.note }); toast('ثبت شد'); await refreshMain(); } });
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  e.preventDefault();
  Promise.resolve(A[t.dataset.act]?.({ ...t.dataset })).catch((err) => toast(err.message, true));
});
document.addEventListener('submit', async (e) => {
  const f = e.target;
  try {
    if (f.id === 'openShift') { e.preventDefault(); await api('/api/shifts/open', 'POST', { opening_cash: num(new FormData(f).get('opening_cash')) }); toast('شیفت باز شد'); S.tab = 'pos'; await render(); }
    if (f.id === 'closeShift') {
      e.preventDefault();
      const counted = num(new FormData(f).get('counted_cash'));
      const r = await api('/api/shifts/close', 'POST', { counted_cash: counted });
      modal('شیفت بسته شد', `<div class="kv"><div><small>نقد مورد انتظار</small><b>${money(r.expected_cash)}</b></div><div><small>نقد شمرده‌شده</small><b>${money(r.counted_cash)}</b></div>
        <div><small>اختلاف</small><b>${signed(r.diff)} تومان</b></div><div><small>فروش کارتخوان</small><b>${money(r.card_sales)}</b></div>
        <div><small>فروش نسیه</small><b>${money(r.credit_sales)}</b></div><div><small>وصول از مشتریان (نقد / کارت)</small><b>${money(r.cash_collected)} / ${money(r.card_collected)}</b></div></div>
        <p style="color:var(--mute)">${r.diff === 0 ? 'صندوق دقیقاً مطابق است.' : r.diff < 0 ? 'کسری صندوق ثبت شد.' : 'اضافه‌ی صندوق ثبت شد.'} نسخه‌ی پشتیبان ساخته شد.</p>`, { ok: 'بستن', cancel: false });
      await render();
    }
  } catch (err) { toast(err.message, true); }
});

render();
