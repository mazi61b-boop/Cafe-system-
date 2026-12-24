'use strict';
// Weight / amount helpers shared by the shop and the register.
// Parses what people really type: "2 کیلو و نیم", "۲/۵ کیلوگرم", "۲ کیلو و ۳۰۰ گرم", "750 گرم", "۵۰۰ هزار تومان".
(function (root) {
  const digits = (s) => String(s ?? '')
    .replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632)
    .replace(/[٫,،]/g, '.').replace(/\//g, '.').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/‌/g, ' ');
  const KG = '(?:کیلوگرم|کیلو\\s*گرم|کیلو|کگ|kg|kilo)', G = '(?:گرم|گرمی|gr|gram|g)(?![a-z])';
  const rnd = (n) => Math.round(n);

  // returns { grams, note } ; grams = null when it cannot be understood
  function parseWeight(text) {
    let t = digits(text).toLowerCase().trim();
    if (!t) return { grams: null };
    t = t.replace(/\s+(?:و|and)\s+/g, ' و ');
    // "نیم کیلو" / "نیم" alone
    if (/^نیم\s*(?:کیلو|کیلوگرم)?$/.test(t)) return { grams: 500 };
    if (/^(?:یک\s*)?ربع\s*(?:کیلو)?$/.test(t)) return { grams: 250 };
    let total = 0, found = false;
    const re = new RegExp('(\\d+(?:\\.\\d+)?)\\s*(' + KG + '|' + G + ')?(?:\\s*و\\s*(نیم|ربع))?', 'g');
    let m;
    const words = t.replace(re, (all, num, unit, frac) => {
      found = true;
      let v = parseFloat(num);
      const isKg = unit && new RegExp('^' + KG + '$').test(unit);
      const isG = unit && !isKg;
      let g;
      if (isKg) g = v * 1000 + (frac === 'نیم' ? 500 : frac === 'ربع' ? 250 : 0);
      else if (isG) g = v + (frac === 'نیم' ? 0.5 : 0);
      else g = v < 100 ? v * 1000 + (frac === 'نیم' ? 500 : frac === 'ربع' ? 250 : 0) : v; // no unit: small = kg, big = grams
      total += g; return ' ';
    });
    if (!found) return { grams: null };
    // "2 کیلو و 300" (bare number after a kg part) = grams
    const bare = digits(text).match(/(\d+(?:\.\d+)?)\s*(?:کیلوگرم|کیلو|کگ|kg)\s*و\s*(\d+(?:\.\d+)?)\s*$/i);
    if (bare) total = parseFloat(bare[1]) * 1000 + parseFloat(bare[2]);
    return { grams: rnd(total) };
  }
  // kg + g inputs -> grams
  const fromParts = (kg, g) => rnd((parseFloat(digits(kg)) || 0) * 1000 + (parseFloat(digits(g)) || 0));

  // "500 هزار تومان", "۱.۵ میلیون", "500000", "۵۰۰ تومن" -> toman
  function parseAmount(text) {
    let t = digits(text).toLowerCase().replace(/\s+/g, ' ').trim();
    if (!t) return null;
    const m = t.match(/(\d+(?:\.\d+)?)\s*(میلیون|ملیون|هزار|k)?/);
    if (!m) return null;
    let v = parseFloat(m[1]);
    if (m[2] === 'میلیون' || m[2] === 'ملیون') v *= 1e6; else if (m[2] === 'هزار' || m[2] === 'k') v *= 1e3;
    else if (/ریال/.test(t)) v /= 10;
    else if (v < 1000) v *= 1000; // "500" alone almost surely means 500 thousand toman
    return rnd(v);
  }

  const fa = new Intl.NumberFormat('fa-IR');
  function describe(grams) {
    const kg = Math.floor(grams / 1000), g = grams % 1000;
    const parts = [];
    if (kg) parts.push(fa.format(kg) + ' کیلو');
    if (g) parts.push(fa.format(g) + ' گرم');
    return (parts.join(' و ') || '۰ گرم') + (kg && g ? ` (${fa.format(grams)} گرم)` : '');
  }
  const priceFor = (pricePerKg, grams) => Math.round((pricePerKg * grams) / 1000 / 100) * 100;
  const gramsFor = (pricePerKg, amount) => Math.floor((amount * 1000) / pricePerKg);

  const api = { parseWeight, parseAmount, fromParts, describe, priceFor, gramsFor, digits };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Weight = api;
})(typeof window !== 'undefined' ? window : globalThis);
