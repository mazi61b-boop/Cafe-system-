'use strict';
// Customer web shop (PWA): menu -> cart -> SMS login -> payment -> order tracking.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('fa-IR');
const money = (n) => nf.format(Math.round(n || 0)) + ' تومان';
const toEn = (s) => String(s ?? '').replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632);
const dtf = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' });

const store = {
  get token() { return localStorage.getItem('shop_token'); }, set token(v) { v ? localStorage.setItem('shop_token', v) : localStorage.removeItem('shop_token'); },
  get cart() { try { return JSON.parse(localStorage.getItem('shop_cart') || '{}'); } catch { return {}; } }, set cart(v) { localStorage.setItem('shop_cart', JSON.stringify(v)); },
  get gear() { try { return JSON.parse(localStorage.getItem('shop_gear') || '{}'); } catch { return {}; } }, set gear(v) { localStorage.setItem('shop_gear', JSON.stringify(v)); },
  get grind() { try { return JSON.parse(localStorage.getItem('shop_grind') || '{}'); } catch { return {}; } }, set grind(v) { localStorage.setItem('shop_grind', JSON.stringify(v)); },
  get del() { try { return JSON.parse(localStorage.getItem('shop_delivery') || '{}'); } catch { return {}; } }, set del(v) { localStorage.setItem('shop_delivery', JSON.stringify(v)); },
};
let CFG = { cafe_name: 'خانه قهوه', shipping_fee: 0, free_shipping_over: 0, pay_enabled: true };
let MENU = [];
let cat = null;
let pollTimer = null;

async function api(path, method = 'GET', body) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...(store.token ? { Authorization: 'Bearer ' + store.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (res.status === 401) store.token = null;
  if (!res.ok) throw new Error(data?.error || 'خطا در ارتباط با سرور');
  return data;
}
function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3500); }
let sheetClick = null;
function sheet(html) { const s = $('#sheet'); s.innerHTML = `<div>${html}</div>`; s.classList.remove('hidden'); s.onclick = (e) => { if (e.target === s) closeSheet(); else sheetClick?.(e); }; }
function closeSheet() { sheetClick = null; $('#sheet').classList.add('hidden'); $('#sheet').innerHTML = ''; }

// ---------- cart ----------
const cartLines = () => Object.entries(store.cart).map(([id, q]) => ({ p: MENU.find((m) => m.id === Number(id)), q })).filter((l) => l.p);
const gearLines = () => Object.entries(store.gear).map(([id, q]) => ({ g: (typeof GEAR !== 'undefined' ? GEAR : []).find((x) => x.id === Number(id)), q })).filter((l) => l.g);
const gearSub = () => gearLines().reduce((s, l) => s + l.g.price * l.q, 0);
const gearShipFee = (type) => (type === 'ship' ? gearLines().reduce((s, l) => s + (l.g.ship_fee || 0) * l.q, 0) : 0);
const subtotal = () => cartLines().reduce((s, l) => s + l.p.price * l.q, 0) + gearSub() + (typeof bulkSub === 'function' ? bulkSub() : 0);
const icon = (m) => (m.type === 'drink' ? (/لاته|کاپوچینو|شیر/.test(m.name) ? '🥛' : '☕') : /کاکائو|پودر/.test(m.name) ? '🍫' : '🫘');
const hasDrink = () => cartLines().some((l) => l.p.type === 'drink');
function shippingFee(type, sub) { if (type !== 'ship') return 0; return (CFG.free_shipping_over > 0 && sub >= CFG.free_shipping_over ? 0 : CFG.shipping_fee) + gearShipFee(type); }
function setQty(id, q) {
  const p = MENU.find((m) => m.id === id); const c = store.cart;
  q = Math.max(0, Math.min(q, p?.max ?? 0));
  if (q) c[id] = q; else delete c[id];
  store.cart = c; updateBar();
}
function updateBar() {
  const n = Object.values(store.cart).reduce((a, b) => a + b, 0) + Object.values(store.gear).reduce((a, b) => a + b, 0) + (typeof BK !== 'undefined' ? BK.lines.length : 0);
  const cnt = $('#cartCount'); cnt.textContent = nf.format(n); cnt.classList.toggle('hidden', !n);
  const bar = $('#cartbar'); const onMenu = (location.hash || '#/') === '#/';
  if (n && onMenu) { bar.innerHTML = `<a class="btn" href="#/cart"><span>مشاهده سبد خرید (${nf.format(n)})</span><b>${money(subtotal())}</b></a>`; bar.classList.remove('hidden'); } else bar.classList.add('hidden');
}

// ---------- views ----------
async function loadBase() {
  [CFG, MENU] = await Promise.all([api('/api/shop/config'), api('/api/shop/menu')]);
  if (store.token) { try { const mp = await api('/api/shop/my-prices'); for (const m of MENU) if (mp[m.id]) m.price = mp[m.id]; } catch {} } // customer's own price list
  $('#cafeName').textContent = '☕ ' + CFG.cafe_name; document.title = CFG.cafe_name + ' | قهوه، دان و پودر، تجهیزات کافه';
  const c = store.cart; for (const id of Object.keys(c)) { const p = MENU.find((m) => m.id === Number(id)); if (!p || !p.available) delete c[id]; else c[id] = Math.min(c[id], p.max); } store.cart = c;
  if (typeof BK !== 'undefined') BK.lines = BK.lines.filter((l) => bulkCalc(l)?.p.available);
}
async function viewMenu() {
  await loadBase();
  const cats = [...new Set(MENU.map((m) => m.category))];
  if (!cat || !cats.includes(cat)) cat = cats.includes('نوشیدنی') ? 'نوشیدنی' : cats[0];
  $('#view').innerHTML = `<div class="board"><span>منوی امروز</span><small>تازه، برشته و داغ ☕</small><i class="steam"><b></b><b></b><b></b></i></div><a class="gearban" href="#/gear">🛍️ ویترین تجهیزات کافه: دستگاه اسپرسو، آسیاب و لوازم <b>←</b></a><div class="cats">${cats.map((c) => `<button class="chip ${c === cat ? 'on' : ''}" data-act="cat" data-id="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    ${MENU.filter((m) => m.category === cat).map((m) => { const q = store.cart[m.id] || 0;
      if (m.type === 'bulk') return bulkRow(m);
      return `<div class="item ${m.available ? '' : 'off'}"><div class="ico">${icon(m)}</div><div class="info"><div class="n">${esc(m.name)}</div><div class="p">${money(m.price)}</div></div>
      ${!m.available ? '<span class="mute">ناموجود</span>' : q ? `<div class="qty"><button class="minus" data-act="dec" data-id="${m.id}">−</button><b>${nf.format(q)}</b><button data-act="inc" data-id="${m.id}">+</button></div>` : `<button class="add" data-act="inc" data-id="${m.id}" aria-label="افزودن">+</button>`}</div>`; }).join('') || '<p class="mute">منو خالی است.</p>'}`;
  updateBar();
}
async function viewCart() {
  if (!MENU.length) await loadBase();
  if (Object.keys(store.gear).length && typeof loadGear === 'function') await loadGear();
  const lines = cartLines(); const gl = gearLines(); const d = store.del;
  const bl = typeof bulkLines === 'function' ? bulkLines() : [];
  if (!lines.length && !gl.length && !bl.length) { $('#view').innerHTML = '<div class="card"><p>سبد خرید خالی است.</p><a class="btn" href="#/">بازگشت به منو</a></div>'; updateBar(); return; }
  const type = d.type === 'ship' && !hasDrink() ? 'ship' : 'pickup';
  const sub = subtotal(), fee = shippingFee(type, sub);
  $('#view').innerHTML = `<h2>سبد خرید</h2><div class="card">${gl.map((l) => `<div class="item" style="border:0;padding:6px 0;margin:0"><div class="ico">🛍️</div><div class="info"><div class="n">${esc(l.g.name)}</div><div class="p">${money(l.g.price * l.q)}</div></div>
      <div class="qty"><button class="minus" data-act="gdec" data-id="${l.g.id}">−</button><b>${nf.format(l.q)}</b><button data-act="ginc" data-id="${l.g.id}">+</button></div></div>`).join('')}${typeof bulkCartRows === 'function' ? bulkCartRows() : ''}${lines.map((l) => `<div class="item" style="border:0;padding:6px 0;margin:0"><div class="info"><div class="n">${esc(l.p.name)}</div><div class="p">${money(l.p.price * l.q)}</div>${l.p.grindable ? `<label class="grind">⚙️ نوع آسیاب<select data-grind="${l.p.id}">${Object.entries(CFG.grinds || { whole: 'دان کامل' }).map(([k, v]) => `<option value="${k}" ${(store.grind[l.p.id] || 'whole') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}</div>
      <div class="qty"><button class="minus" data-act="dec" data-id="${l.p.id}">−</button><b>${nf.format(l.q)}</b><button data-act="inc" data-id="${l.p.id}">+</button></div></div>`).join('')}</div>
    <div class="card"><b>نحوه‌ی دریافت</b><div class="seg" style="margin-top:10px"><label><input type="radio" name="dt" value="pickup" ${type === 'pickup' ? 'checked' : ''} data-act="dtype"><span>تحویل در کافه</span></label>
      <label class="${hasDrink() ? 'dis' : ''}"><input type="radio" name="dt" value="ship" ${type === 'ship' ? 'checked' : ''} ${hasDrink() ? 'disabled' : ''} data-act="dtype"><span>ارسال</span></label></div>
      ${hasDrink() ? '<p class="mute">نوشیدنی فقط در کافه تحویل داده می‌شود. برای ارسال، فقط دان و پودر انتخاب کنید.</p>' : ''}
      ${type === 'ship' ? `<label>آدرس کامل</label><textarea id="addr" placeholder="شهر، خیابان، پلاک، واحد، کدپستی">${esc(d.address || '')}</textarea>` : (CFG.pickup_note ? `<p class="mute">${esc(CFG.pickup_note)}</p>` : '')}
      <label>توضیح برای کافه (اختیاری)</label><input id="note" value="${esc(d.note || '')}" maxlength="200"></div>
    <div class="card"><div class="row"><span>جمع کالاها</span><span>${money(sub)}</span></div>${type === 'ship' ? `<div class="row"><span>هزینه‌ی ارسال</span><span>${fee ? money(fee) : 'رایگان'}</span></div>` : ''}
      <div class="row total"><span>مبلغ قابل پرداخت</span><span>${money(sub + fee)}</span></div></div>
    <button class="btn" data-act="checkout" ${CFG.pay_enabled ? '' : 'disabled'}>${store.token ? 'پرداخت آنلاین' : 'ورود و پرداخت'}</button>
    ${CFG.pay_enabled ? '' : '<p class="err">پرداخت آنلاین فعلاً فعال نیست.</p>'}
    <p class="mute">موجودی تا ${nf.format(CFG.pending_minutes || 20)} دقیقه برای شما نگه داشته می‌شود.</p>`;
  updateBar();
}
function readDelivery() {
  const type = document.querySelector('input[name=dt]:checked')?.value || 'pickup';
  store.del = { type, address: $('#addr')?.value ?? store.del.address, note: $('#note')?.value ?? store.del.note };
  return store.del;
}

// ---------- login (SMS code) ----------
function openLogin(after) {
  const step1 = () => sheet(`<h3>ورود با شماره موبایل</h3><label>شماره موبایل</label><input id="ph" inputmode="numeric" placeholder="۰۹۱۲۳۴۵۶۷۸۹" dir="ltr" autofocus>
    <button class="btn" style="margin-top:14px" id="send">دریافت کد پیامکی</button><p class="mute" id="msg"></p>`);
  step1();
  sheetClick = (e) => { if (e.target.id === 'send') send(); else if (e.target.id === 'verify') verify(); };
  async function send() {
    const phone = toEn($('#ph').value).trim(); $('#send').disabled = true;
    try {
      const r = await api('/api/shop/otp/request', 'POST', { phone });
      sheet(`<h3>کد تأیید</h3><p class="mute">کد ۵ رقمی به ${esc(phone)} پیامک شد.${r.dev_code ? `<br><b class="err">حالت آزمایشی - کد: ${esc(r.dev_code)}</b>` : ''}</p>
        <label>کد پیامک‌شده</label><input id="code" inputmode="numeric" dir="ltr" maxlength="5" autofocus><label>نام شما (برای اولین بار)</label><input id="nm" maxlength="60">
        <button class="btn" style="margin-top:14px" id="verify">تأیید و ادامه</button>`);
      window.__phone = phone;
    } catch (e) { $('#send').disabled = false; $('#msg').textContent = e.message; $('#msg').className = 'mute err'; }
  }
  async function verify() {
    try {
      const r = await api('/api/shop/otp/verify', 'POST', { phone: window.__phone, code: toEn($('#code').value), name: $('#nm').value });
      store.token = r.token; closeSheet(); toast('وارد شدید'); if (after) after(); else route();
    } catch (e) { toast(e.message, true); }
  }
}

async function checkout() {
  const d = readDelivery();
  if (!store.token) return openLogin(checkout);
  const type = d.type === 'ship' && !hasDrink() ? 'ship' : 'pickup';
  try {
    const r = await api('/api/shop/orders', 'POST', { gear_items: gearLines().map((l) => ({ equipment_id: l.g.id, qty: l.q })), items: cartLines().map((l) => ({ product_id: l.p.id, qty: l.q, grind: l.p.grindable ? (store.grind[l.p.id] || 'whole') : undefined })).concat(typeof bulkItems === 'function' ? bulkItems() : []), delivery_type: type, address: d.address, note: d.note });
    sessionStorage.setItem('pending_order', String(r.order_id));
    location.href = r.pay_url;
  } catch (e) {
    toast(e.message, true);
    if (/وارد شوید/.test(e.message)) openLogin(checkout);
    else await loadBase().then(viewCart);
  }
}

// ---------- order tracking & account ----------
const STAGES = {
  confirmed: ['✔️', 'تأیید سفارش', 'پرداخت شما تأیید و موجودی و آدرس بررسی شد'],
  new: ['💳', 'پرداخت شد', 'سفارش شما ثبت شد و در صف آماده‌سازی است'], preparing: ['☕', 'ساخت نوشیدنی', 'باریستا در حال ساختن نوشیدنی شماست'],
  weighing: ['⚖️', 'توزین', 'دان یا پودر شما در حال وزن‌کشی است'], grinding: ['⚙️', 'آسیاب', 'دان شما با نوع آسیاب انتخابی‌تان آسیاب می‌شود'],
  packing: ['📦', 'بسته‌بندی', 'در حال بسته‌بندی با شیر هوا و برچسب تاریخ برشته‌کاری'], shipped: ['🚚', 'ارسال شد', 'سفارش شما برای ارسال تحویل داده شد'],
  ready: ['🏪', 'آماده‌ی تحویل', 'سفارش شما روی پیشخوان آماده است'], done: ['✅', 'تحویل داده شد', 'نوش جان!'],
};
const FUL_LABEL = Object.fromEntries(Object.entries(STAGES).map(([k, v]) => [k, v[1]]));
const tf = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit' });
function tracker(o) {
  const idx = Math.max(0, o.flow.indexOf(o.fulfilment)); const pct = o.flow.length > 1 ? (idx / (o.flow.length - 1)) * 100 : 0;
  return `<div class="track" style="--n:${o.flow.length}"><div class="rail"><i style="height:${pct}%"></i></div>${o.flow.map((k, i) => {
    const st = i < idx || (k === 'done' && i === idx) ? 'past' : i === idx ? 'cur' : 'next'; const at = o.stage_log?.[k];
    return `<div class="tstep ${st} k-${k}"><div class="dot"><span>${STAGES[k][0]}</span></div><div class="tx"><b>${STAGES[k][1]}</b>${st === 'cur' ? `<small>${STAGES[k][2]}</small>` : ''}${at ? `<em>${tf.format(new Date(at))}</em>` : ''}</div></div>`;
  }).join('')}</div>`;
}
async function viewOrder(id, failed) {
  if (!store.token) { $('#view').innerHTML = '<div class="card"><p>برای دیدن سفارش وارد شوید.</p><button class="btn" data-act="login">ورود</button></div>'; return; }
  let o;
  try { o = await api('/api/shop/orders/' + id); } catch (e) { $('#view').innerHTML = `<div class="card err">${esc(e.message)}</div>`; return; }
  if (o.status === 'paid' && sessionStorage.getItem('pending_order') === String(o.id)) { store.cart = {}; store.gear = {}; if (typeof BK !== 'undefined') BK.lines = []; sessionStorage.removeItem('pending_order'); updateBar(); }
  const badge = o.status === 'paid' ? `<span class="badge good">${FUL_LABEL[o.fulfilment] || 'ثبت شد'}</span>` : o.status === 'pending_payment' ? '<span class="badge">در انتظار پرداخت</span>'
    : o.status === 'void' ? '<span class="badge bad">ابطال شد</span>' : '<span class="badge bad">پرداخت انجام نشد</span>';
  $('#view').innerHTML = `<h2>سفارش ${nf.format(o.id)}</h2>${failed || o.status === 'expired' ? '<div class="card err">پرداخت انجام نشد یا زمان آن تمام شد. اگر مبلغی کم شده، طی ۷۲ ساعت به حساب شما برمی‌گردد. می‌توانید دوباره سفارش بدهید.</div>' : ''}
    <div class="card">${badge}${o.status === 'paid' ? tracker(o) : ''}
    <p class="mute">${dtf.format(new Date(o.paid_at || o.created_at))}${o.ref_id ? ` · کد پیگیری پرداخت: ${esc(o.ref_id)}` : ''}</p>
    ${o.items.map((i) => `<div class="row"><span>${esc(i.name)} ${i.unit === 'g' ? '— ' + Weight.describe(i.qty) : '× ' + nf.format(i.qty)}${i.grind_name ? `<br><small class="mute">آسیاب: ${esc(i.grind_name)}</small>` : ''}</span><span>${money(i.price * i.qty)}</span></div>`).join('')}
    ${o.delivery_fee ? `<div class="row"><span>هزینه‌ی ارسال</span><span>${money(o.delivery_fee)}</span></div>` : ''}<div class="row total"><span>جمع</span><span>${money(o.total)}</span></div>
    ${o.delivery_type === 'ship' ? `<p class="mute">آدرس: ${esc(o.address)}</p>` : `<p class="mute">${esc(CFG.pickup_note || 'تحویل در کافه')}</p>`}</div><a class="btn ghost" href="#/">بازگشت به منو</a>`;
  clearTimeout(pollTimer);
  if (o.status === 'pending_payment' || (o.status === 'paid' && o.fulfilment !== 'done')) pollTimer = setTimeout(() => { if (location.hash.startsWith('#/order/')) viewOrder(id, failed); }, 8000);
}
async function viewAccount() {
  if (!store.token) { $('#view').innerHTML = '<div class="card"><h2>حساب من</h2><p>برای دیدن سفارش‌ها وارد شوید.</p><button class="btn" data-act="login">ورود با شماره موبایل</button></div>'; return; }
  let me; try { me = await api('/api/shop/me'); } catch (e) { return viewAccount(); }
  $('#view').innerHTML = `<h2>حساب من</h2><div class="card"><label>نام</label><input id="pn" value="${esc(me.customer.name)}" maxlength="60"><label>آدرس پیش‌فرض ارسال</label><textarea id="pa">${esc(me.customer.address || '')}</textarea>
    <p class="mute" dir="ltr" style="text-align:right">${esc(me.customer.phone)}</p><button class="btn" data-act="saveMe">ذخیره</button> <button class="btn ghost" style="margin-top:8px" data-act="logout">خروج</button></div>
    <h2>سفارش‌های من</h2>${me.orders.map((o) => `<a class="card" style="display:block;text-decoration:none;color:inherit" href="#/order/${o.id}"><div class="row"><b>سفارش ${nf.format(o.id)}</b><span>${money(o.total)}</span></div>
      <div class="mute">${dtf.format(new Date(o.created_at))} · ${o.status === 'paid' ? FUL_LABEL[o.fulfilment] : o.status === 'pending_payment' ? 'در انتظار پرداخت' : o.status === 'void' ? 'ابطال شده' : 'پرداخت‌نشده'}</div></a>`).join('') || '<p class="mute">هنوز سفارشی ندارید.</p>'}`;
}

// ---------- routing & events ----------
async function route() {
  clearTimeout(pollTimer);
  const [path, qs] = (location.hash || '#/').slice(1).split('?');
  const failed = new URLSearchParams(qs || '').get('failed') === '1';
  try {
    if (path === '/' || path === '') await viewMenu();
    else if (path === '/cart') await viewCart();
    else if (path === '/account') await viewAccount();
    else if (path.startsWith('/gear')) await viewGear(path);
    else if (path.startsWith('/order/')) { if (!MENU.length) await loadBase(); await viewOrder(path.split('/')[2], failed); }
    else await viewMenu();
  } catch (e) { $('#view').innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
  updateBar(); window.scrollTo(0, 0);
}
const ACT = {
  cat: ({ id }) => { cat = id; viewMenu(); },
  inc: ({ id }) => { setQty(Number(id), (store.cart[id] || 0) + 1); rerender(); },
  dec: ({ id }) => { setQty(Number(id), (store.cart[id] || 0) - 1); rerender(); },
  dtype: () => { readDelivery(); viewCart(); },
  checkout, login: () => openLogin(),
  saveMe: async () => { try { await api('/api/shop/me', 'PUT', { name: $('#pn').value, address: $('#pa').value }); toast('ذخیره شد'); } catch (e) { toast(e.message, true); } },
  logout: () => { store.token = null; route(); },
};
function rerender() { const h = location.hash || '#/'; if (h === '#/cart') viewCart(); else viewMenu(); }
document.addEventListener('click', (e) => { const t = e.target.closest('[data-act]'); if (t && t.tagName !== 'INPUT') { e.preventDefault(); ACT[t.dataset.act]?.({ ...t.dataset }); } });
document.addEventListener('change', (e) => { if (e.target.dataset?.grind) { const g = store.grind; g[e.target.dataset.grind] = e.target.value; store.grind = g; }
  if (e.target.dataset?.act === 'dtype') ACT.dtype(); });
window.addEventListener('hashchange', route);

// install hint (iPhone has no install prompt: explain Add to Home Screen)
(function installHint() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent); const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!standalone && ios && !localStorage.getItem('hint_closed')) {
    const el = $('#install'); el.innerHTML = '<span>برای نصب مثل اپ: دکمه‌ی اشتراک‌گذاری (Share) را بزنید و «Add to Home Screen» را انتخاب کنید.</span><button aria-label="بستن">✕</button>';
    el.classList.remove('hidden'); el.querySelector('button').onclick = () => { localStorage.setItem('hint_closed', '1'); el.classList.add('hidden'); };
  }
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/shop/sw.js', { scope: '/shop/' }).catch(() => {});
route();
