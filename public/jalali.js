// Jalali (Persian) calendar helpers built on the browser's Intl (ICU) data, so no conversion tables to maintain.
// Dates are handled as ISO "YYYY-MM-DD" strings (Gregorian) and converted only for display / input.
const Jalali = (() => {
  const parts = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
  const monthName = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { month: 'long', timeZone: 'UTC' });
  const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
  const WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
  const DAY = 86400000;

  const at = (iso) => new Date(iso + 'T12:00:00Z');
  const iso = (d) => d.toISOString().slice(0, 10);
  const addDays = (isoDay, n) => iso(new Date(at(isoDay).getTime() + n * DAY));

  function fromIso(isoDay) {
    const p = Object.fromEntries(parts.formatToParts(at(isoDay)).filter((x) => x.type !== 'literal').map((x) => [x.type, parseInt(x.value, 10)]));
    return { y: p.year, m: p.month, d: p.day };
  }
  // search the Gregorian days around Nowruz of that year; returns null if the date does not exist
  function toIso(y, m, d) {
    if (![y, m, d].every(Number.isInteger) || m < 1 || m > 12 || d < 1 || d > 31) return null;
    let cur = `${y + 621}-03-01`;
    for (let i = 0; i < 400; i++, cur = addDays(cur, 1)) {
      const j = fromIso(cur);
      if (j.y === y && j.m === m && j.d === d) return cur;
      if (j.y > y) break;
    }
    return null;
  }
  const monthLength = (y, m) => (m <= 6 ? 31 : m <= 11 ? 30 : toIso(y, 12, 30) ? 30 : 29);
  // weekday column with Saturday = 0 ... Friday = 6
  const weekdayCol = (isoDay) => (at(isoDay).getUTCDay() + 1) % 7;

  const toEn = (s) => String(s ?? '').replace(/[۰-۹]/g, (c) => c.charCodeAt(0) - 1776).replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 1632);
  // accepts 1405/09/29, 1405-9-29, ۱۴۰۵/۹/۲۹ → ISO or null
  function parseInput(text) {
    const m = toEn(text).trim().match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
    return m ? toIso(+m[1], +m[2], +m[3]) : null;
  }
  const pad = (n) => String(n).padStart(2, '0');
  const format = (isoDay) => { const j = fromIso(isoDay); return `${j.y}/${pad(j.m)}/${pad(j.d)}`; };
  const long = (isoDay) => { const j = fromIso(isoDay); return `${WEEKDAYS[weekdayCol(isoDay)]} ${j.d} ${MONTHS[j.m - 1]} ${j.y}`; };

  // grid for one Jalali month: { y, m, name, days:[{iso,d}], offset } where offset = empty cells before day 1
  function month(y, m) {
    const first = toIso(y, m, 1);
    const len = monthLength(y, m);
    return { y, m, name: MONTHS[m - 1], first, offset: weekdayCol(first), len,
      days: Array.from({ length: len }, (_, i) => ({ d: i + 1, iso: addDays(first, i) })) };
  }
  const shiftMonth = (y, m, delta) => { const t = y * 12 + (m - 1) + delta; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; };
  const todayIso = () => iso(new Date(Date.now() + 3.5 * 3600 * 1000)); // Tehran

  return { fromIso, toIso, monthLength, weekdayCol, parseInput, format, long, month, shiftMonth, todayIso, addDays, MONTHS, WEEKDAYS, monthName };
})();
if (typeof module !== 'undefined') module.exports = Jalali;
