/* سیلوی واقعی‌نما: شیشه، قیف فلزی، دانه‌های قهوه، پودر و شیر.
   وقتی موجودی کم می‌شود، سطح آرام پایین می‌رود و دانه‌ها از دهانه‌ی پایین سیلو می‌ریزند. */
(function (root) {
  const TOP = 24, H = 168, BODY_BOTTOM = 152, SPOUT_Y = 192; // inner volume: y 24..192
  const nf = new Intl.NumberFormat('fa-IR');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let uid = 0; const last = new Map();

  const css = `
.silo{overflow:visible;display:block;margin:0 auto 14px}
.silo .sfill{transition:transform 1.6s cubic-bezier(.45,.05,.3,1)}
.silo .bn{transform-box:fill-box;transform-origin:center;animation:sfall .85s cubic-bezier(.5,0,.9,.6) forwards;opacity:0}
.silo .dr{transform-box:fill-box;transform-origin:center;animation:sdrip .7s ease-in forwards;opacity:0}
.silo .gate{transition:transform .25s}
.silo.pour .gate{transform:translateX(7px)}
@keyframes sfall{0%{transform:translate(0,0) rotate(0);opacity:0}8%{opacity:1}85%{opacity:1}100%{transform:translate(var(--dx,0px),38px) rotate(var(--r,90deg));opacity:0}}
@keyframes sdrip{0%{transform:translateY(0) scaleY(.6);opacity:0}10%{opacity:1}100%{transform:translateY(38px) scaleY(1.3);opacity:0}}
.silo .lowglow{animation:slow 1.6s ease-in-out infinite}
@keyframes slow{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.silo .sfill{transition:none}.silo .bn,.silo .dr{animation:none}}`;
  if (typeof document !== 'undefined' && !document.getElementById('silo-css')) {
    const s = document.createElement('style'); s.id = 'silo-css'; s.textContent = css; document.head.appendChild(s);
  }

  const kindOf = (i) => (i.unit === 'ml' ? 'milk' : i.kind === 'bean' ? 'bean' : 'powder');

  function bean(cx, cy, rot, s = 1, g) {
    return `<g transform="translate(${cx} ${cy}) rotate(${rot}) scale(${s})"><ellipse rx="7.6" ry="5.3" fill="url(#${g})"/>
      <path d="M-6.6 .4C-3 -2.2 3 2.6 6.6 -.2" stroke="#1b0d06" stroke-width="1.15" fill="none" stroke-linecap="round"/>
      <ellipse cx="-2.2" cy="-2.3" rx="3.2" ry="1.3" fill="#fff" opacity=".16"/></g>`;
  }

  function fillArt(kind, p, W) {
    // art is drawn for a FULL silo, then shifted down by the level
    const cx = 70, art = `x="20" y="${TOP}" width="100" height="${H + 70}"`;
    if (kind === 'bean') {
      return `<rect ${art} fill="#22110a"/>
        <rect ${art} fill="url(#${p}pb)"/><rect ${art} fill="url(#${p}pa)"/>
        <ellipse cx="${cx}" cy="${TOP + 1}" rx="52" ry="6.5" fill="url(#${p}pa)"/>
        <ellipse cx="${cx}" cy="${TOP + 1}" rx="52" ry="6.5" fill="url(#${p}top)"/>`;
    }
    if (kind === 'powder') {
      return `<rect ${art} fill="#3d2214"/><rect ${art} fill="url(#${p}pw1)"/><rect ${art} fill="url(#${p}pw2)"/>
        <path d="M20 ${TOP + 2}Q45 ${TOP - 6} ${cx} ${TOP + 1}T120 ${TOP + 2}V${TOP + 12}H20Z" fill="#6b4630"/>
        <path d="M20 ${TOP + 2}Q45 ${TOP - 6} ${cx} ${TOP + 1}T120 ${TOP + 2}" stroke="#a37653" stroke-width="1.4" fill="none" opacity=".8"/>`;
    }
    return `<rect ${art} fill="url(#${p}milk)"/>
      <path d="M20 ${TOP + 3}Q35 ${TOP - 1} 50 ${TOP + 3}T80 ${TOP + 3}T110 ${TOP + 3}T140 ${TOP + 3}V${TOP + 12}H20Z" fill="#fffaf0"/>
      <circle cx="42" cy="${TOP + 38}" r="2.2" fill="#fff" opacity=".55"/><circle cx="95" cy="${TOP + 72}" r="1.7" fill="#fff" opacity=".5"/><circle cx="64" cy="${TOP + 110}" r="2.6" fill="#fff" opacity=".4"/>`;
  }

  function render(item, w = 110) {
    const p = 's' + ++uid, kind = kindOf(item), pct = Math.max(0, Math.min(100, Number(item.pct) || 0));
    const key = String(item.id ?? item.name); const from = last.has(key) ? last.get(key) : pct;
    const low = !!item.low || pct <= 0;
    const minPct = item.capacity ? Math.min(100, (item.min_qty / item.capacity) * 100) : 0;
    const minY = TOP + H * (1 - minPct / 100);
    const ty = (1 - from / 100) * H;
    const stroke = low ? '#c0392b' : '#8b7a6b';
    const lbl = nf.format(Math.round(pct)) + '٪';
    return `<svg class="silo ${kind}" data-sid="${esc(key)}" data-pct="${pct}" data-from="${from}" data-kind="${kind}" viewBox="0 0 140 244" width="${w}" role="img" aria-label="${esc(item.name)} ${Math.round(pct)} درصد">
<defs>
 <radialGradient id="${p}bg" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="#a8754c"/><stop offset=".55" stop-color="#5e3a22"/><stop offset="1" stop-color="#2a150a"/></radialGradient>
 <radialGradient id="${p}bg2" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="#8a5a38"/><stop offset=".55" stop-color="#47291a"/><stop offset="1" stop-color="#1f0f07"/></radialGradient>
 <pattern id="${p}pa" width="34" height="30" patternUnits="userSpaceOnUse">${bean(9, 8, 25, 1, p + 'bg')}${bean(25, 7, -32, 1.02, p + 'bg')}${bean(17, 17, 82, .96, p + 'bg')}${bean(8, 23, -14, 1.04, p + 'bg')}${bean(26, 23, 52, 1, p + 'bg')}</pattern>
 <pattern id="${p}pb" width="34" height="30" patternUnits="userSpaceOnUse" patternTransform="translate(11 9) rotate(14) scale(1.12)">${bean(8, 7, -48, 1, p + 'bg2')}${bean(25, 9, 15, 1, p + 'bg2')}${bean(16, 18, -70, 1, p + 'bg2')}${bean(7, 23, 38, 1, p + 'bg2')}${bean(26, 22, -25, 1, p + 'bg2')}</pattern>
 <linearGradient id="${p}top" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#000" stop-opacity=".1"/></linearGradient>
 <pattern id="${p}pw1" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="#6b4630"/><circle cx="6.5" cy="5" r=".9" fill="#2c180d"/><circle cx="3" cy="7.5" r=".8" fill="#7e553b"/></pattern>
 <pattern id="${p}pw2" width="13" height="11" patternUnits="userSpaceOnUse"><circle cx="4" cy="3" r=".9" fill="#8a6044" opacity=".8"/><circle cx="10" cy="8" r="1.1" fill="#24120a"/></pattern>
 <linearGradient id="${p}milk" x1="0" x2="1"><stop offset="0" stop-color="#e6dccb"/><stop offset=".4" stop-color="#fbf6ea"/><stop offset="1" stop-color="#e2d7c4"/></linearGradient>
 <linearGradient id="${p}cyl" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity=".5"/><stop offset=".22" stop-color="#000" stop-opacity="0"/><stop offset=".75" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></linearGradient>
 <linearGradient id="${p}steel" x1="0" x2="1"><stop offset="0" stop-color="#6d6f73"/><stop offset=".3" stop-color="#e9eaec"/><stop offset=".55" stop-color="#a9acb1"/><stop offset="1" stop-color="#5b5d61"/></linearGradient>
 <linearGradient id="${p}glass" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".18" stop-color="#fff" stop-opacity=".04"/><stop offset=".8" stop-color="#fff" stop-opacity=".02"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/></linearGradient>
 <clipPath id="${p}in"><path d="M21 ${TOP}H119V${BODY_BOTTOM}L79 ${SPOUT_Y}H61L21 ${BODY_BOTTOM}Z"/></clipPath>
 <filter id="${p}sh" x="-20%" y="-10%" width="140%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#3a2415" flood-opacity=".28"/></filter>
</defs>
<g filter="url(#${p}sh)">
 <path d="M20 ${TOP}H120V${BODY_BOTTOM}L80 ${SPOUT_Y}H60L20 ${BODY_BOTTOM}Z" fill="#fbf7f1" fill-opacity=".55"/>
 <g clip-path="url(#${p}in)"><g class="sfill" style="transform:translateY(${ty}px)">${fillArt(kind, p)}</g>
  <path d="M20 ${TOP}H120V${BODY_BOTTOM}L80 ${SPOUT_Y}H60L20 ${BODY_BOTTOM}Z" fill="url(#${p}cyl)"/></g>
 <path d="M20 ${TOP}H120V${BODY_BOTTOM}L80 ${SPOUT_Y}H60L20 ${BODY_BOTTOM}Z" fill="url(#${p}glass)" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>
 <rect x="26" y="${TOP + 6}" width="5" height="${BODY_BOTTOM - TOP - 22}" rx="2.5" fill="#fff" opacity=".28"/>
 ${[25, 50, 75].map((t) => `<line x1="112" x2="119" y1="${TOP + H * (1 - t / 100)}" y2="${TOP + H * (1 - t / 100)}" stroke="#6b5a4c" stroke-width="1" opacity=".55"/>`).join('')}
 <rect x="14" y="${TOP - 10}" width="112" height="13" rx="6" fill="url(#${p}steel)"/>
 <rect x="52" y="${TOP - 17}" width="36" height="9" rx="3" fill="url(#${p}steel)"/>
 <rect x="16" y="${BODY_BOTTOM - 4}" width="108" height="8" rx="4" fill="url(#${p}steel)"/>
 <rect x="58" y="${SPOUT_Y - 2}" width="24" height="14" rx="2" fill="url(#${p}steel)"/>
 <rect class="gate" x="54" y="${SPOUT_Y + 14}" width="32" height="7" rx="3" fill="#3b3d41"/>
 <rect x="60" y="${SPOUT_Y + 14.5}" width="14" height="2.5" rx="1" fill="#8d9096"/>
</g>
${low ? `<g class="lowglow"><line x1="14" x2="126" y1="${minY}" y2="${minY}" stroke="#c0392b" stroke-width="1.4" stroke-dasharray="4 3"/></g>` : `<line x1="14" x2="126" y1="${minY}" y2="${minY}" stroke="#c0392b" stroke-width="1.1" stroke-dasharray="4 3" opacity=".6"/>`}
<path d="M126 ${minY - 4}L134 ${minY}L126 ${minY + 4}Z" fill="#c0392b"/>
<g><rect x="42" y="${TOP + 52}" width="56" height="24" rx="12" fill="#1f1510" fill-opacity=".66"/>
<text x="70" y="${TOP + 69}" text-anchor="middle" font-size="14.5" font-weight="700" fill="${low ? '#ffb3a7' : '#fff'}">${lbl}</text></g>
<g class="sdrop" data-spout="70"></g>
</svg>`;
  }

  function drop(svg, delta) {
    const g = svg.querySelector('.sdrop'); if (!g) return;
    const kind = svg.dataset.kind;
    const n = Math.max(5, Math.min(16, Math.round(delta * 1.2) + 5));
    const id = svg.querySelector('radialGradient')?.id;
    const ns = 'http://www.w3.org/2000/svg';
    svg.classList.add('pour'); setTimeout(() => svg.classList.remove('pour'), 1500);
    for (let k = 0; k < n; k++) {
      const el = document.createElementNS(ns, 'g');
      const dx = (Math.random() - 0.5) * 12, r = (Math.random() < 0.5 ? -1 : 1) * (120 + Math.random() * 240), dly = Math.random() * 1.1;
      el.setAttribute('class', kind === 'milk' ? 'dr' : 'bn');
      el.setAttribute('style', `--dx:${dx}px;--r:${r}deg;animation-delay:${dly.toFixed(2)}s`);
      if (kind === 'bean') el.innerHTML = bean(70 + (Math.random() - 0.5) * 8, SPOUT_Y + 26, Math.random() * 180, 0.95, id);
      else if (kind === 'powder') el.innerHTML = `<circle cx="${70 + (Math.random() - 0.5) * 10}" cy="${SPOUT_Y + 26}" r="${1 + Math.random() * 1.2}" fill="#4a2c1b"/>`;
      else el.innerHTML = `<ellipse cx="${70 + (Math.random() - 0.5) * 6}" cy="${SPOUT_Y + 26}" rx="1.8" ry="3" fill="#fbf6ea" stroke="#d9cdb8" stroke-width=".5"/>`;
      g.appendChild(el); setTimeout(() => el.remove(), 2600);
    }
  }

  function settle(scope) {
    (scope || document).querySelectorAll('svg.silo:not([data-s])').forEach((svg) => {
      svg.dataset.s = '1';
      const pct = Number(svg.dataset.pct), from = Number(svg.dataset.from), id = svg.dataset.sid;
      last.set(id, pct);
      const fill = svg.querySelector('.sfill');
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transform = `translateY(${(1 - pct / 100) * H}px)`; }));
      if (from - pct > 0.05) setTimeout(() => drop(svg, from - pct), 150);
    });
  }

  if (typeof document !== 'undefined') {
    let queued = false;
    new MutationObserver(() => { if (queued) return; queued = true; Promise.resolve().then(() => { queued = false; settle(document); }); })
      .observe(document.documentElement, { childList: true, subtree: true });
  }
  root.Silo = { render, settle, drop };
})(typeof window !== 'undefined' ? window : globalThis);
