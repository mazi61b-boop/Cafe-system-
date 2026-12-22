// برنامه‌ی واسط کارتخوان — روی همان کامپیوتر کافه اجرا می‌شود (نه روی سرور).
// پنل کارمند (مرورگر) مبلغ را به این برنامه می‌دهد و آن به کارتخوان می‌فرستد.
//   node agent.js            (متغیرها: AGENT_PORT=3777  AGENT_TOKEN=رمز  ALLOWED_ORIGIN=https://khanehghahve.ir  DRIVER=mock)
import http from 'node:http';
import crypto from 'node:crypto';
const PORT = Number(process.env.AGENT_PORT || 3777);
const TOKEN = process.env.AGENT_TOKEN || '';
const ORIGIN = process.env.ALLOWED_ORIGIN || '';
const driver = (await import(`./drivers/${process.env.DRIVER || 'mock'}.js`)).default;
if (!TOKEN) { console.error('AGENT_TOKEN را تنظیم کنید (یک رمز دلخواه).'); process.exit(1); }

const charges = new Map(); // id -> {state, amount, ...}
const json = (res, code, obj, origin) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) }); res.end(JSON.stringify(obj));
};
const cors = (origin) => ({
  'Access-Control-Allow-Origin': origin || '*', 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, X-Agent-Token',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true',
});
const allowed = (origin) => !ORIGIN || origin === ORIGIN || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '');

http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (req.method === 'OPTIONS') { res.writeHead(204, cors(allowed(origin) ? origin : '')); return res.end(); }
  if (origin && !allowed(origin)) return json(res, 403, { error: 'origin not allowed' }, '');
  const tok = Buffer.from(req.headers['x-agent-token'] || ''), want = Buffer.from(TOKEN);
  if (tok.length !== want.length || !crypto.timingSafeEqual(tok, want)) return json(res, 401, { error: 'رمز اشتباه است' }, origin);
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/status') return json(res, 200, { ok: true, driver: driver.name, device: await driver.status?.() }, origin);
    if (req.method === 'POST' && url.pathname === '/charge') {
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 5000) break; }
      const { amount, ref } = JSON.parse(raw || '{}');
      if (!Number.isInteger(amount) || amount <= 0 || amount > 1e10) return json(res, 400, { error: 'مبلغ نامعتبر است' }, origin);
      if ([...charges.values()].some((c) => c.state === 'waiting')) return json(res, 409, { error: 'یک پرداخت دیگر روی کارتخوان در جریان است' }, origin);
      const id = crypto.randomUUID(); const ch = { id, amount, ref: ref ?? null, state: 'waiting', started: Date.now() };
      charges.set(id, ch);
      driver.charge(ch, { amount, ref }).then((r) => Object.assign(ch, r)).catch((e) => Object.assign(ch, { state: 'error', message: e.message }));
      return json(res, 200, ch, origin);
    }
    const m = url.pathname.match(/^\/charge\/([\w-]+)(\/cancel)?$/);
    if (m) {
      const ch = charges.get(m[1]); if (!ch) return json(res, 404, { error: 'پیدا نشد' }, origin);
      if (m[2] && req.method === 'POST') { if (ch.state === 'waiting') { await driver.cancel?.(ch); ch.state = 'cancelled'; } }
      return json(res, 200, ch, origin);
    }
    json(res, 404, { error: 'not found' }, origin);
  } catch (e) { json(res, 500, { error: e.message }, origin); }
}).listen(PORT, '127.0.0.1', () => console.log(`Terminal agent (${driver.name}) on http://127.0.0.1:${PORT}`));
setInterval(() => { for (const [k, c] of charges) if (Date.now() - c.started > 3600e3) charges.delete(k); }, 600e3).unref();
