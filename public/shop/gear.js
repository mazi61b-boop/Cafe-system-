'use strict';
// ویترین تجهیزات کافه
let GEAR = [], gearCat = '';
const gimg = (id) => `/api/shop/equipment-image/${id}`;
const gprice = (g) => (g.price > 0 ? money(g.price) : 'تماس بگیرید');
const GST = { new: 'ثبت شد', contacted: 'تماس گرفته شد', sold: 'خرید نهایی شد', cancelled: 'لغو شد' };

async function loadGear() { if (!GEAR.length) GEAR = (await api('/api/shop/equipment')).items; }
async function viewGear(path) {
  const id = path.split('/')[2];
  if (!GEAR.length || !id) { const r = await api('/api/shop/equipment'); GEAR = r.items; }
  if (id) return viewGearItem(Number(id));
  const cats = [...new Set(GEAR.map((g) => g.category))];
  if (gearCat && !cats.includes(gearCat)) gearCat = '';
  const list = GEAR.filter((g) => !gearCat || g.category === gearCat);
  let mine = [];
  if (store.token) { try { mine = await api('/api/shop/equipment-requests'); } catch { /* ورود منقضی */ } }
  $('#view').innerHTML = `<div class="board gearhead"><span>ویترین تجهیزات</span><small>دستگاه، آسیاب و هر چه کافه‌ی شما لازم دارد</small></div>
    ${cats.length > 1 ? `<div class="cats"><button class="chip ${gearCat ? '' : 'on active'}" data-act="gcat" data-id="">همه</button>${cats.map((c) => `<button class="chip ${c === gearCat ? 'on active' : ''}" data-act="gcat" data-id="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
    <div class="ggrid">${list.map((g) => `<a class="gcard" href="#/gear/${g.id}"><div class="gph">${g.images[0] ? `<img loading="lazy" src="${gimg(g.images[0])}" alt="${esc(g.name)}">` : '<span>☕</span>'}${g.in_stock ? '' : '<em>ناموجود</em>'}</div>
      <div class="gtx"><small>${esc(g.brand || g.category)}</small><b>${esc(g.name)}</b><div class="gp">${gprice(g)}</div></div></a>`).join('') || '<div class="card">هنوز کالایی در ویترین نیست.</div>'}</div>
    ${mine.length ? `<h2>درخواست‌های من</h2>${mine.map((r) => `<div class="card row"><span>${esc(r.equipment_name)} × ${nf.format(r.qty)}</span><b class="gst ${r.status}">${GST[r.status] || r.status}</b></div>`).join('')}` : ''}`;
}

async function viewGearItem(id) {
  let g = GEAR.find((x) => x.id === id); if (!g) g = await api('/api/shop/equipment/' + id);
  $('#view').innerHTML = `<p><a href="#/gear" class="back">← ویترین</a></p>
    <div class="gal">${g.images.length ? g.images.map((i) => `<img src="${gimg(i)}" alt="${esc(g.name)}">`).join('') : '<div class="gph big"><span>☕</span></div>'}</div>
    <div class="card"><small class="mute">${esc(g.brand || '')} ${g.brand ? '·' : ''} ${esc(g.category)}</small><h2 style="margin:4px 0 8px">${esc(g.name)}</h2>
      <div class="gp big">${gprice(g)}</div>
      <p>${g.in_stock ? '<span class="gst sold">موجود</span>' : '<span class="gst cancelled">فعلاً ناموجود</span>'} ${g.warranty ? `<span class="gst contacted">🛡️ گارانتی: ${esc(g.warranty)}</span>` : ''}</p>
      ${g.description ? `<p style="white-space:pre-line">${esc(g.description)}</p>` : ''}
      ${g.specs.length ? `<table class="gspec">${g.specs.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}
      ${g.buyable ? `<button class="btn" style="width:100%" data-act="gadd" data-id="${g.id}">افزودن به سبد خرید</button>
        <button class="btn ghost" style="width:100%;margin-top:8px" data-act="greq" data-id="${g.id}">فقط مشاوره / استعلام</button>
        <p class="mute" style="margin-bottom:0">پرداخت آنلاین؛ بعد از پرداخت و تأیید، سفارش بسته‌بندی و ارسال می‌شود.${g.ship_fee ? ' هزینه‌ی ارسال هر دستگاه: ' + money(g.ship_fee) : ''}</p>`
      : `<button class="btn" style="width:100%" data-act="greq" data-id="${g.id}">${g.price > 0 ? 'ثبت درخواست' : 'استعلام قیمت'}</button>
        <p class="mute" style="margin-bottom:0">${g.in_stock ? '' : 'فعلاً ناموجود است. '}همکاران ما برای هماهنگی تماس می‌گیرند.</p>`}</div>`;
}

async function gearRequest(id) {
  if (!store.token) return openLogin(() => gearRequest(id));
  const g = GEAR.find((x) => x.id === Number(id)); let me; try { me = await api('/api/shop/me'); } catch { return openLogin(() => gearRequest(id)); }
  sheet(`<h3>${g.price > 0 ? 'درخواست خرید' : 'استعلام قیمت'}: ${esc(g.name)}</h3>
    <label>نام و نام خانوادگی</label><input id="gn" value="${esc(me.customer.name || '')}" maxlength="80">
    <label>تعداد</label><input id="gq" value="1" inputmode="numeric" maxlength="3">
    <label>آدرس (برای ارسال یا نصب)</label><textarea id="ga" maxlength="300">${esc(me.customer.address || '')}</textarea>
    <label>توضیح (اختیاری)</label><input id="gt" maxlength="400">
    <button class="btn" style="width:100%;margin-top:10px" data-act="gsend" data-id="${g.id}">ارسال درخواست</button>`);
}
Object.assign(ACT, {
  gadd: ({ id }) => { const c = store.gear; c[id] = Math.min((c[id] || 0) + 1, 20); store.gear = c; updateBar(); toast('به سبد اضافه شد 🛒'); },
  ginc: ({ id }) => { const c = store.gear; c[id] = Math.min((c[id] || 0) + 1, 20); store.gear = c; viewCart(); },
  gdec: ({ id }) => { const c = store.gear; c[id] = (c[id] || 0) - 1; if (c[id] <= 0) delete c[id]; store.gear = c; viewCart(); },
  gcat: ({ id }) => { gearCat = id; viewGear('/gear'); },
  greq: ({ id }) => gearRequest(id),
  gsend: async ({ id }) => {
    const toEn = (v) => v.replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
    try { await api(`/api/shop/equipment/${id}/request`, 'POST', { name: $('#gn').value, qty: Number(toEn($('#gq').value)), address: $('#ga').value, note: $('#gt').value });
      closeSheet(); toast('درخواست ثبت شد؛ به‌زودی با شما تماس می‌گیریم ✓'); viewGear('/gear'); } catch (e) { toast(e.message, true); }
  },
});
