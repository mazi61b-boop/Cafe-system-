'use strict';
// ویترین تجهیزات (مدیر): کالا، عکس، موجودی و درخواست‌های خرید مشتریان
const GCATS = ['دستگاه اسپرسو', 'آسیاب قهوه', 'قهوه‌ساز دستی و دمی', 'ابزار باریستا', 'فنجان و ظروف', 'یخچال و ویترین', 'لوازم جانبی', 'سایر'];
const RQ = { new: 'جدید', contacted: 'تماس گرفته شد', sold: 'فروخته شد', cancelled: 'لغو' };
const gUrl = (id) => `/api/shop/equipment-image/${id}`;

VIEWS.gear = async () => {
  if (!isManager()) return '<div class="card">فقط مدیر</div>';
  const [items, reqs] = await Promise.all([api('/api/equipment'), api('/api/equipment-requests')]);
  S.gear = items; const open = reqs.filter((r) => r.status === 'new').length;
  return `<p><button class="btn" data-act="gNew">+ تجهیز جدید</button> <span class="mute">در سایت مشتری از آیکن 🛍️ دیده می‌شود</span></p>
  <div class="whgrid">${items.map((g) => `<div class="card gcardS"><div class="gthumb">${g.images[0] ? `<img src="${gUrl(g.images[0])}" alt="">` : '☕'}</div>
    <b>${esc(g.name)}</b><br><small class="mute">${esc(g.category)}${g.brand ? ' · ' + esc(g.brand) : ''}</small>
    <div style="margin:6px 0">${g.price > 0 ? money(g.price) : '<span class="mute">تماس بگیرید</span>'} · موجودی: <b class="${g.stock ? '' : 'neg'}">${nf.format(g.stock)}</b></div>
    <div class="row-actions"><button class="btn small" data-act="gEdit" data-id="${g.id}">ویرایش</button><button class="btn small ghost" data-act="gImgs" data-id="${g.id}">عکس‌ها (${nf.format(g.images.length)})</button>
    <button class="btn small ghost" data-act="gDel" data-id="${g.id}">حذف</button></div></div>`).join('') || '<div class="card">هنوز تجهیزی ثبت نشده.</div>'}</div>
  <h3>درخواست‌های مشتریان ${open ? `<span class="nbadge">${nf.format(open)}</span>` : ''}</h3>
  <div class="card">${reqs.map((r) => `<div class="greq ${r.status}"><div><b>${esc(r.equipment_name)}</b> × ${nf.format(r.qty)} — ${esc(r.name || '')}
    <a href="tel:${esc(r.phone)}" dir="ltr">${esc(r.phone || '')}</a><br><small class="mute">${fdt(r.created_at)}${r.address ? ' · ' + esc(r.address) : ''}${r.note ? ' · ' + esc(r.note) : ''}</small></div>
    <div class="row-actions">${Object.entries(RQ).map(([k, v]) => `<button class="btn small ${r.status === k ? '' : 'ghost'}" data-act="gReq" data-id="${r.id}" data-to="${k}">${v}</button>`).join('')}</div></div>`).join('') || '<span class="mute">هنوز درخواستی نرسیده</span>'}</div>`;
};
const gForm = (g = {}) => `<label>نام<input name="name" value="${esc(g.name || '')}" required></label>
  <label>دسته<input name="category" list="gcats" value="${esc(g.category || GCATS[0])}"><datalist id="gcats">${GCATS.map((c) => `<option value="${c}">`).join('')}</datalist></label>
  <label>برند<input name="brand" value="${esc(g.brand || '')}"></label>
  <label>قیمت (تومان؛ ۰ = «تماس بگیرید»)<input name="price" value="${g.price ?? 0}" inputmode="numeric"></label>
  <label>موجودی (تعداد)<input name="stock" value="${g.stock ?? 0}" inputmode="numeric"></label>
  <label>هزینه‌ی ارسال هر دستگاه (تومان؛ ۰ = شامل نشود)<input name="ship_fee" value="${g.ship_fee ?? 0}" inputmode="numeric"></label>
  <label>گارانتی<input name="warranty" value="${esc(g.warranty || '')}" placeholder="مثلاً ۱۲ ماه"></label>
  <label>توضیحات<textarea name="description" rows="3">${esc(g.description || '')}</textarea></label>
  <label>مشخصات فنی (هر خط «عنوان: مقدار»)<textarea name="specs" rows="4" placeholder="ظرفیت بویلر: ۱۱ لیتر">${esc(g.specs || '')}</textarea></label>
  <label><input type="checkbox" name="featured" ${g.featured ? 'checked' : ''}> نمایش در اول ویترین</label>`;
const gBody = (d) => ({ ...d, price: num(d.price || 0), stock: num(d.stock || 0), ship_fee: num(d.ship_fee || 0), featured: !!d.featured });

// عکس را در مرورگر کوچک می‌کنیم تا سبک و سریع بارگذاری شود
const shrink = (file) => new Promise((ok, no) => {
  const im = new Image(); const u = URL.createObjectURL(file);
  im.onload = () => { const k = Math.min(1, 900 / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.8)); };
  im.onerror = () => no(new Error('این فایل عکس نیست')); im.src = u;
});
Object.assign(A, {
  gNew: () => modal('تجهیز جدید', gForm(), { onOk: async (d) => { const g = await api('/api/equipment', 'POST', gBody(d)); toast('ثبت شد؛ حالا عکس اضافه کنید'); await refreshMain(); A.gImgs({ id: g.id }); return false; } }),
  gEdit: ({ id }) => modal('ویرایش', gForm(S.gear.find((x) => x.id === Number(id))), { onOk: async (d) => { await api('/api/equipment/' + id, 'PUT', gBody(d)); toast('ذخیره شد'); refreshMain(); } }),
  gDel: ({ id }) => modal('حذف از ویترین', '<p>این کالا از ویترین برداشته شود؟</p>', { ok: 'حذف', onOk: async () => { await api('/api/equipment/' + id, 'DELETE'); refreshMain(); } }),
  gImgs: async ({ id }) => {
    const g = (await api('/api/equipment')).find((x) => x.id === Number(id));
    modal('عکس‌های ' + esc(g.name), `<div class="gimgs">${g.images.map((i) => `<div><img src="${gUrl(i)}" alt=""><button type="button" class="btn small bad" data-act="gImgDel" data-id="${i}" data-g="${g.id}">حذف</button></div>`).join('') || '<span class="mute">هنوز عکسی نیست</span>'}</div>
      <label>افزودن عکس (حداکثر ۶؛ می‌توانید چند عکس انتخاب کنید)<input type="file" id="gfile" accept="image/*" multiple></label><div id="gprog" class="mute"></div>`,
      { ok: 'بستن', cancel: false, onOk: () => refreshMain() });
    $('#gfile').onchange = async (e) => {
      const files = [...e.target.files]; let n = 0;
      for (const f of files) { try { $('#gprog').textContent = `در حال بارگذاری ${nf.format(++n)} از ${nf.format(files.length)}…`; await api(`/api/equipment/${id}/images`, 'POST', { data: await shrink(f) }); } catch (er) { toast(er.message, true); break; } }
      A.gImgs({ id });
    };
  },
  gImgDel: async ({ id, g }) => { await api('/api/equipment/images/' + id, 'DELETE'); A.gImgs({ id: g }); },
  gReq: async ({ id, to }) => { try { await api('/api/equipment-requests/' + id, 'PUT', { status: to }); toast('ثبت شد'); } catch (e) { toast(e.message, true); } refreshMain(); },
});
