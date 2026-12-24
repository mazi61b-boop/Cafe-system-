'use strict';
// Customer price lists (wholesale / custom), register customer pick, SMS campaigns.
TABS.splice(TABS.length - 2, 0, ['sms', 'پیامک و تخفیف', true]);

const _newCust = A.newCust;
Object.assign(A, {
  newCust: () => {
    _newCust();
    $('#modal form .acts')?.insertAdjacentHTML('beforebegin', `${isManager() ? '<label>نوع مشتری</label><select name="kind"><option value="retail">خرد</option><option value="wholesale">عمده</option></select><label>تعدیل قیمت (٪؛ منفی = ارزان‌تر، مثبت = گران‌تر)</label><input name="price_adjust_pct" inputmode="numeric" value="0">' : ''}
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="sms_optin" value="1" style="width:auto"> مشتری موافقت کرده پیامک تخفیف دریافت کند</label>`);
  },
  posCustomer: async ({ id } = {}) => {
    if (id === 'off') { S.cust = null; S.prices = null; return refreshMain(); }
    const list = await api('/api/customers');
    modal('انتخاب مشتری', `<input id="pcq" placeholder="جستجوی نام یا موبایل" autofocus><div id="pcl"></div>`, { ok: 'بستن', cancel: false });
    const draw = () => { const q = toEn($('#pcq').value).trim(); $('#pcl').innerHTML = `<table>${list.filter((c) => !q || c.name.includes(q) || (c.phone || '').includes(q)).slice(0, 30).map((c) => `<tr><td>${esc(c.name)} ${c.kind === 'wholesale' ? '<small>(عمده)</small>' : ''}</td><td dir="ltr">${esc(c.phone || '')}</td><td><button type="button" class="btn small" data-act="posCustPick" data-id="${c.id}">انتخاب</button></td></tr>`).join('')}</table>`; };
    $('#pcq').oninput = draw; draw();
  },
  posCustPick: async ({ id }) => {
    const r = await api(`/api/customers/${id}/prices`);
    S.cust = { id: r.customer.id, name: r.customer.name }; S.prices = Object.fromEntries(r.products.map((p) => [p.product_id, p.effective]));
    closeModal(); await refreshMain();
  },
  custPrices: async ({ id }) => {
    const r = await api(`/api/customers/${id}/prices`); const c = r.customer;
    modal('قیمت‌های ' + esc(c.name), `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div><label>نوع مشتری</label><select name="kind"><option value="retail" ${c.kind === 'retail' ? 'selected' : ''}>خرد</option><option value="wholesale" ${c.kind === 'wholesale' ? 'selected' : ''}>عمده</option></select></div>
      <div><label>تعدیل کلی قیمت (٪)</label><input name="price_adjust_pct" inputmode="numeric" value="${c.price_adjust_pct}"></div></div>
      <p class="mute">تعدیل کلی: منفی = ارزان‌تر (مثلاً ۱۰- برای ۱۰٪ تخفیف عمده)، مثبت = گران‌تر. اگر برای محصولی قیمت اختصاصی بنویسید، همان اعمال می‌شود (برای دان وزنی = قیمت هر کیلو). خالی = قیمت عادی.</p>
      <table><tr><th>محصول</th><th>قیمت پایه</th><th>قیمت اختصاصی</th></tr>${r.products.map((p) => `<tr><td>${esc(p.name)}</td><td>${nf.format(p.base)}</td><td><input name="p${p.product_id}" inputmode="numeric" value="${p.custom ?? ''}" placeholder="${nf.format(p.effective)}" style="width:120px"></td></tr>`).join('')}</table>
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="sms_optin" value="1" style="width:auto" ${(await api('/api/customers?all=1')).find((x) => x.id === c.id)?.sms_optin ? 'checked' : ''}> رضایت دریافت پیامک تبلیغاتی</label>`,
      { ok: 'ذخیره', onOk: async (d) => {
        const prices = {}; for (const p of r.products) { const v = d['p' + p.product_id]; prices[p.product_id] = v === '' || v === undefined ? null : num(v); }
        await api(`/api/customers/${id}/prices`, 'PUT', { kind: d.kind, price_adjust_pct: num(d.price_adjust_pct || 0), sms_optin: !!d.sms_optin, prices }); toast('ذخیره شد'); await refreshMain(); } });
  },
  smsPreview: async () => {
    const text = $('#smsText').value, audience = $('#smsAud').value;
    const p = await api('/api/campaigns/preview', 'POST', { text, audience });
    $('#smsInfo').innerHTML = `<b>${nf.format(p.count)}</b> گیرنده · ${nf.format(p.chars)} حرف (${nf.format(p.parts)} پیامک برای هر نفر)<pre style="white-space:pre-wrap;background:#fbf4e6;padding:8px;border-radius:8px">${esc(p.message)}</pre>`;
    S.smsCount = p.count; return p;
  },
  smsSend: async () => {
    const p = await A.smsPreview(); const text = $('#smsText').value, audience = $('#smsAud').value;
    if (!p.count) return toast('گیرنده‌ای با رضایت پیامک در این گروه نیست', true);
    modal('تأیید ارسال', `<p>این پیام برای <b>${nf.format(p.count)}</b> نفر فرستاده می‌شود و قابل بازگشت نیست.</p><pre style="white-space:pre-wrap">${esc(p.message)}</pre>`, { ok: 'ارسال', onOk: async () => {
      const r = await api('/api/campaigns', 'POST', { text, audience, confirm_count: p.count });
      toast(r.simulated ? 'حالت آزمایشی: پیامی واقعاً فرستاده نشد (کلید پیامک تنظیم نیست)' : 'ارسال شروع شد'); S.tab = 'sms'; await render(); } });
  },
  smsFooter: async () => { await api('/api/sms/footer', 'PUT', { footer: $('#smsFoot').value }); toast('ذخیره شد'); },
});
document.addEventListener('input', (e) => { if (e.target.id === 'smsText') $('#smsCnt').textContent = nf.format(e.target.value.length) + ' / ۳۰۰'; });

VIEWS.sms = async () => {
  const [st, list, custs] = await Promise.all([api('/api/sms/status'), api('/api/campaigns'), api('/api/customers?all=1')]);
  const opt = custs.filter((c) => c.sms_optin && c.phone), whole = opt.filter((c) => c.kind === 'wholesale');
  return `${st.configured ? '' : '<div class="banner">خط پیامک هنوز وصل نیست؛ ارسال‌ها «آزمایشی» ثبت می‌شود و پیامکی نمی‌رود. راهنما در بخش پایین همین صفحه است.</div>'}
    <div class="card"><h3>پیام تخفیف / اطلاعیه</h3>
      <label>گروه گیرنده</label><select id="smsAud"><option value="all">همه‌ی مشتریان دارای رضایت (${nf.format(opt.length)} نفر)</option><option value="wholesale">فقط مشتریان عمده (${nf.format(whole.length)} نفر)</option><option value="retail">فقط مشتریان خرد (${nf.format(opt.length - whole.length)} نفر)</option></select>
      <label>متن پیام <small id="smsCnt" class="mute">۰ / ۳۰۰</small></label><textarea id="smsText" rows="4" maxlength="300" placeholder="مثلاً: این هفته ۱۰٪ تخفیف روی دان اسپرسو برای خریدهای عمده. سفارش: khanehghahve.ir"></textarea>
      <div id="smsInfo" class="mute" style="margin:8px 0">نام کافه و عبارت لغو خودکار به انتهای پیام اضافه می‌شود.</div>
      <div class="row-actions" style="justify-content:flex-start"><button class="btn ghost" data-act="smsPreview">پیش‌نمایش</button><button class="btn" data-act="smsSend">ارسال</button></div>
      <p class="mute">فقط به مشتری‌ای پیامک می‌رود که رضایتش را (در فرم مشتری) تیک زده‌اید. حداکثر ۳ ارسال انبوه در روز.</p></div>
    <div class="card" style="margin-top:14px"><h3>تنظیمات</h3><label>عبارت لغو انتهای پیام</label><div style="display:flex;gap:8px"><input id="smsFoot" value="${esc(st.footer)}"><button class="btn" data-act="smsFooter">ذخیره</button></div>
      <p class="mute">خط ارسال: ${st.configured ? esc(st.sender || 'پیش‌فرض کاوه‌نگار') : 'وصل نیست'}</p></div>
    <div class="card" style="margin-top:14px"><h3>ارسال‌های قبلی</h3><table><tr><th>زمان</th><th>متن</th><th>گیرنده</th><th>موفق</th><th>ناموفق</th><th></th></tr>
      ${list.map((c) => `<tr><td>${fdt(c.created_at)}</td><td>${esc(c.text.slice(0, 60))}</td><td>${nf.format(c.total)}</td><td>${nf.format(c.sent)}</td><td>${c.failed ? `<span class="neg">${nf.format(c.failed)}</span>` : '۰'}</td><td>${c.simulated ? '<small>آزمایشی</small>' : c.status === 'sending' ? 'در حال ارسال' : ''}</td></tr>`).join('') || '<tr><td colspan="6">—</td></tr>'}</table></div>`;
};
