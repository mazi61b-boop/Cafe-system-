'use strict';
// Loose coffee by weight (kg + g) or by money ("۵۰۰ هزار تومان دان قهوه"). Uses Weight (weight.js).
const BK = {
  get lines() { try { return JSON.parse(localStorage.getItem('shop_bulk') || '[]'); } catch { return []; } },
  set lines(v) { localStorage.setItem('shop_bulk', JSON.stringify(v)); },
};
function bulkCalc(l) {
  const p = (typeof MENU !== 'undefined' ? MENU : []).find((m) => m.id === l.pid && m.type === 'bulk');
  if (!p) return null;
  const grams = l.amount ? Weight.gramsFor(p.price, l.amount) : l.grams;
  const total = l.amount ? l.amount : Weight.priceFor(p.price, grams);
  return { p, l, grams, total };
}
const bulkLines = () => BK.lines.map(bulkCalc).filter(Boolean);
const bulkSub = () => bulkLines().reduce((s, x) => s + x.total, 0);
const bulkItems = () => bulkLines().map((x) => ({ product_id: x.p.id, ...(x.l.amount ? { amount: x.l.amount } : { grams: x.l.grams }), grind: x.p.grindable ? (x.l.grind || 'whole') : undefined }));
function bulkRow(m) {
  return `<div class="item ${m.available ? '' : 'off'}"><div class="ico">🫘</div><div class="info"><div class="n">${esc(m.name)}</div><div class="p">${money(m.price)} <small class="mute">/ کیلوگرم</small></div></div>
    ${m.available ? `<button class="add wide" data-act="bopen" data-id="${m.id}">وزن یا مبلغ</button>` : '<span class="mute">ناموجود</span>'}</div>`;
}
function bulkCartRows() {
  return bulkLines().map((x) => `<div class="item" style="border:0;padding:6px 0;margin:0"><div class="ico">🫘</div><div class="info"><div class="n">${esc(x.p.name)}</div>
    <div class="p">${Weight.describe(x.grams)} — ${money(x.total)}</div>${x.l.amount ? `<small class="mute">خرید با مبلغ ${money(x.l.amount)}</small><br>` : ''}
    ${x.p.grindable ? `<label class="grind">⚙️ نوع آسیاب<select data-bgrind="${x.l.id}">${Object.entries(CFG.grinds || { whole: 'دان کامل' }).map(([k, v]) => `<option value="${k}" ${(x.l.grind || 'whole') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : ''}</div>
    <div class="qty"><button class="minus" data-act="bdel" data-id="${x.l.id}" aria-label="حذف">✕</button></div></div>`).join('');
}
function openBulk(pid) {
  const p = MENU.find((m) => m.id === pid); if (!p) return;
  const min = CFG.bulk_min || 50, max = Math.min(CFG.bulk_max || 20000, p.max);
  const chips = (arr, cls) => arr.map(([lab, v]) => `<button type="button" class="chip" data-${cls}="${v}">${lab}</button>`).join('');
  sheet(`<h3>${esc(p.name)}</h3><p class="mute">قیمت هر کیلوگرم: ${money(p.price)} · حداقل ${Weight.describe(min)}</p>
    <div class="seg"><label><input type="radio" name="bm" value="w" checked><span>با وزن</span></label><label><input type="radio" name="bm" value="a"><span>با مبلغ</span></label></div>
    <div id="bw"><div class="two"><div><label>کیلوگرم</label><input id="bkg" inputmode="decimal" placeholder="۰"></div><div><label>گرم</label><input id="bg" inputmode="numeric" placeholder="۰"></div></div>
      <div class="cats">${chips([['۲۵۰ گرم', 250], ['۵۰۰ گرم', 500], ['۱ کیلو', 1000], ['۲ کیلو', 2000], ['۵ کیلو', 5000]], 'w')}</div>
      <label>یا بنویسید (مثلاً ۲ کیلو و نیم)</label><input id="btxt" placeholder="۲ کیلو و ۳۰۰ گرم"></div>
    <div id="ba" class="hidden"><label>مبلغ (تومان)</label><input id="bamt" inputmode="numeric" placeholder="مثلاً ۵۰۰ هزار">
      <div class="cats">${chips([['۲۰۰ هزار', 200000], ['۵۰۰ هزار', 500000], ['۱ میلیون', 1000000], ['۲ میلیون', 2000000]], 'a')}</div></div>
    ${p.grindable ? `<label>⚙️ نوع آسیاب</label><select id="bgr">${Object.entries(CFG.grinds || { whole: 'دان کامل' }).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>` : ''}
    <div class="bsum" id="bsum"></div><button class="btn" id="badd" disabled>افزودن به سبد</button>`);
  let mode = 'w', src = 'parts', cur = null;
  const sh = $('#sheet');
  const calc = () => {
    let grams = 0, amount = 0, total = 0, msg = '';
    if (mode === 'w') {
      grams = src === 'text' ? (Weight.parseWeight($('#btxt').value).grams || 0) : Weight.fromParts($('#bkg').value, $('#bg').value);
      total = Weight.priceFor(p.price, grams);
    } else {
      amount = Weight.parseAmount($('#bamt').value) || 0; grams = Weight.gramsFor(p.price, amount); total = amount;
    }
    let ok = grams >= min && grams <= max;
    if (!grams) msg = 'وزن یا مبلغ را وارد کنید.';
    else if (grams < min) msg = `کمتر از حداقل سفارش (${Weight.describe(min)}) است.`;
    else if (grams > max) msg = `بیشتر از حد مجاز است (حداکثر ${Weight.describe(max)}).`;
    cur = ok ? (mode === 'a' ? { amount } : { grams }) : null;
    $('#bsum').innerHTML = grams ? `<div class="row"><span>${mode === 'a' ? `با ${money(amount)} می‌گیرید` : 'وزن سفارش'}</span><b>${Weight.describe(grams)}</b></div><div class="row"><span>مبلغ</span><b>${money(total)}</b></div>${msg ? `<p class="err">${msg}</p>` : ''}` : `<p class="mute">${msg}</p>`;
    $('#badd').disabled = !ok;
  };
  sh.oninput = (e) => {
    if (e.target.id === 'btxt') { src = 'text'; $('#bkg').value = ''; $('#bg').value = ''; } else if (e.target.id === 'bkg' || e.target.id === 'bg') { src = 'parts'; $('#btxt').value = ''; }
    calc();
  };
  sh.onchange = (e) => {
    if (e.target.name === 'bm') { mode = e.target.value; $('#bw').classList.toggle('hidden', mode !== 'w'); $('#ba').classList.toggle('hidden', mode !== 'a'); calc(); }
    if (e.target.id === 'bg' && Number(Weight.digits(e.target.value)) >= 1000) { // "2000 گرم" typed in the gram box -> fold into kilograms
      const g = Number(Weight.digits(e.target.value)); $('#bkg').value = String((parseFloat(Weight.digits($('#bkg').value)) || 0) + Math.floor(g / 1000)); e.target.value = String(g % 1000 || ''); calc();
    }
  };
  sheetClick = (e) => {
    const t = e.target.closest('[data-w],[data-a]');
    if (t?.dataset.w) { const g = Number(t.dataset.w); src = 'parts'; $('#bkg').value = g >= 1000 ? String(Math.floor(g / 1000)) : ''; $('#bg').value = g % 1000 ? String(g % 1000) : ''; $('#btxt').value = ''; calc(); }
    else if (t?.dataset.a) { $('#bamt').value = t.dataset.a; calc(); }
    else if (e.target.id === 'badd' && cur) {
      BK.lines = [...BK.lines, { id: Date.now(), pid: p.id, ...cur, grind: $('#bgr')?.value || 'whole' }];
      closeSheet(); updateBar(); toast('به سبد اضافه شد'); rerender();
    }
  };
  calc();
}
Object.assign(ACT, {
  bopen: ({ id }) => openBulk(Number(id)),
  bdel: ({ id }) => { BK.lines = BK.lines.filter((l) => String(l.id) !== String(id)); updateBar(); rerender(); },
});
document.addEventListener('change', (e) => {
  const id = e.target.dataset?.bgrind; if (!id) return;
  BK.lines = BK.lines.map((l) => (String(l.id) === id ? { ...l, grind: e.target.value } : l));
});
