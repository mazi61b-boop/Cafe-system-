'use strict';
// Per-person staff accounts: login by name + own PIN, user management, sales & activity by person.
const ROLE_FA = { manager: 'مدیر', cashier: 'صندوقدار' };
S.range = S.range || 'today';

loginView = function () {
  setTimeout(async () => {
    const box = $('#lu'); if (!box) return;
    try {
      const us = await (await fetch('/api/login/users')).json();
      S.loginUser = null;
      box.innerHTML = us.map((u) => `<button type="button" class="chip" data-act="pickUser" data-id="${u.id}">${esc(u.name)}<small> ${ROLE_FA[u.role]}</small></button>`).join('');
    } catch { box.textContent = 'خطا در دریافت فهرست کاربران'; }
  }, 0);
  return `<div class="login"><h1>☕ خانه قهوه</h1><p>نام خود را انتخاب کنید و رمزتان را بزنید</p>
    <div id="lu" class="cats" style="justify-content:center">…</div>
    <form id="loginForm"><input name="pin" type="password" inputmode="numeric" autocomplete="off" placeholder="رمز" autofocus>
    <button class="btn" style="width:100%;margin-top:12px">ورود</button></form></div>`;
};
doLogin = async function (pin) {
  if (!S.loginUser) throw new Error('ابتدا نام خود را انتخاب کنید');
  const r = await api('/api/login', 'POST', { user_id: S.loginUser, pin: toEn(pin) });
  S.token = r.token; S.user = r.user; sessionStorage.setItem('token', r.token); sessionStorage.setItem('user', JSON.stringify(r.user));
  S.tab = 'pos'; await render();
};

TABS.splice(TABS.length - 2, 0, ['staff', 'کارکنان', true]);

// Tehran calendar day as YYYY-MM-DD, offset by n days
const ymd = (n = 0) => new Date(Date.now() + 3.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const RANGES = { today: ['امروز', () => [ymd(), ymd()]], yesterday: ['دیروز', () => [ymd(-1), ymd(-1)]], week: ['۷ روز اخیر', () => [ymd(-6), ymd()]], month: ['۳۰ روز اخیر', () => [ymd(-29), ymd()]] };
const PM_FA = { cash: 'نقد', card: 'کارت', credit: 'نسیه' };

VIEWS.staff = async () => {
  const [from, to] = RANGES[S.range][1]();
  const [rep, users] = await Promise.all([api(`/api/reports/staff?from=${from}&to=${to}`), api('/api/users')]);
  const tot = rep.staff.reduce((a, r) => a + r.net, 0);
  return `<div class="cats">${Object.entries(RANGES).map(([k, v]) => `<button class="chip ${S.range === k ? 'active' : ''}" data-act="range" data-id="${k}">${v[0]}</button>`).join('')}</div>
    <div class="card"><h3>فروش به تفکیک صندوقدار <small style="color:var(--mute)">(جمع: ${money(tot)})</small></h3>
    <table><tr><th>نام</th><th>سفارش</th><th>نقد</th><th>کارت</th><th>نسیه</th><th>جمع فروش</th><th>تخفیف</th><th>مرجوعی</th><th>خالص</th><th>ابطال</th><th></th></tr>
    ${rep.staff.map((r) => `<tr><td>${esc(r.name)}<br><small class="mute">${ROLE_FA[r.role]}</small></td><td>${nf.format(r.orders)}</td><td>${money(r.cash)}</td><td>${money(r.card)}</td><td>${money(r.credit)}</td><td>${money(r.total)}</td><td>${r.discounts ? money(r.discounts) : '—'}</td><td>${r.returns ? `<span class="neg">${nf.format(r.returns)} (${money(r.returns_total)})</span>` : '—'}</td><td><b>${money(r.net)}</b></td>
    <td>${r.voids ? `<span class="neg">${nf.format(r.voids)} (${money(r.void_total)})</span>` : '—'}</td><td><button class="btn small ghost" data-act="staffDetail" data-id="${r.id}">جزئیات</button></td></tr>`).join('') || '<tr><td colspan="11">—</td></tr>'}</table></div>
    <div class="card" style="margin-top:14px"><h3>شیفت‌ها</h3><table><tr><th>#</th><th>صندوقدار</th><th>شروع</th><th>پایان</th><th>سفارش</th><th>فروش</th><th>اختلاف صندوق</th></tr>
    ${rep.shifts.map((s) => `<tr><td>${nf.format(s.id)}</td><td>${esc(s.user_name)}</td><td>${fdt(s.opened_at)}</td><td>${s.closed_at ? fdt(s.closed_at) : '<b>باز</b>'}</td><td>${nf.format(s.orders)}</td><td>${money(s.sales)}</td>
    <td>${s.status === 'closed' ? (s.diff ? `<span class="neg">${money(s.diff)}</span>` : 'صحیح') : '—'}</td></tr>`).join('') || '<tr><td colspan="7">شیفتی نیست</td></tr>'}</table></div>
    <div class="card" style="margin-top:14px"><h3>کاربران و رمزها</h3><p><button class="btn" data-act="newUser">+ کاربر جدید</button></p>
    <table><tr><th>نام</th><th>نقش</th><th>وضعیت</th><th></th></tr>
    ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${ROLE_FA[u.role]}</td><td>${u.active ? 'فعال' : '<span class="neg">غیرفعال</span>'}</td>
    <td><button class="btn small ghost" data-act="editUser" data-id="${u.id}">ویرایش</button></td></tr>`).join('')}</table>
    <p class="mute">هر نفر با نام و رمز خودش وارد می‌شود. فروش، ابطال و شیفت‌ها به نام همان نفر ثبت می‌شود. مدیر هم رمز خودش را از همین‌جا عوض کند.</p></div>`;
};

const userForm = (u) => `<label>نام</label><input name="name" required value="${esc(u?.name ?? '')}">
  <label>نقش</label><select name="role"><option value="cashier" ${u?.role === 'cashier' ? 'selected' : ''}>صندوقدار</option><option value="manager" ${u?.role === 'manager' ? 'selected' : ''}>مدیر</option></select>
  <label>${u ? 'رمز جدید (خالی = بدون تغییر)' : 'رمز (۴ تا ۸ رقم)'}</label><input name="pin" inputmode="numeric" autocomplete="off" ${u ? '' : 'required'}>
  ${u ? `<label>وضعیت</label><select name="active"><option value="1" ${u.active ? 'selected' : ''}>فعال</option><option value="0" ${u.active ? '' : 'selected'}>غیرفعال (دیگر نمی‌تواند وارد شود)</option></select>` : ''}`;

Object.assign(A, {
  pickUser: ({ id }) => { S.loginUser = Number(id); document.querySelectorAll('#lu .chip').forEach((b) => b.classList.toggle('active', b.dataset.id === String(id))); $('#loginForm input').focus(); },
  range: async ({ id }) => { S.range = id; await refreshMain(); },
  newUser: () => modal('کاربر جدید', userForm(null), { onOk: async (d) => { await api('/api/users', 'POST', { name: d.name, role: d.role, pin: toEn(d.pin) }); await refreshMain(); } }),
  editUser: async ({ id }) => {
    const u = (await api('/api/users')).find((x) => x.id === Number(id));
    modal('ویرایش ' + u.name, userForm(u), { onOk: async (d) => { await api('/api/users/' + id, 'PUT', { name: d.name, role: d.role, active: d.active !== '0', ...(d.pin ? { pin: toEn(d.pin) } : {}) }); await refreshMain(); } });
  },
  staffDetail: async ({ id }) => {
    const [from, to] = RANGES[S.range][1]();
    const r = await api(`/api/reports/staff/${id}?from=${from}&to=${to}`);
    const st = { paid: '', void: ' <span class="neg">ابطال</span>' };
    modal(`${esc(r.user.name)} — ${RANGES[S.range][0]}`, `<h4>سفارش‌ها</h4><table><tr><th>#</th><th>زمان</th><th>مبلغ</th><th>پرداخت</th></tr>
      ${r.orders.map((o) => `<tr><td>${nf.format(o.id)}</td><td>${fdt(o.created_at)}</td><td>${money(o.total)}${st[o.status] || ''}</td><td>${PM_FA[o.payment_method] || ''}${o.customer ? ' · ' + esc(o.customer) : ''}</td></tr>`).join('') || '<tr><td colspan="4">—</td></tr>'}</table>
      <h4>عملیات ثبت‌شده</h4><table>${r.log.map((l) => `<tr><td>${fdt(l.created_at)}</td><td dir="ltr" style="text-align:right">${esc(l.action)}</td><td>${esc(l.detail ?? '')}</td></tr>`).join('') || '<tr><td>—</td></tr>'}</table>`, { ok: 'بستن', cancel: false });
  },
});

if (!S.token) render(); else if (S.tab === 'staff') render();
