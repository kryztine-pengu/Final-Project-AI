// Canteen Ordering System - zero-dependency Node.js backend (in-memory, no database)
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 3000;
const STAFF_PIN = process.env.STAFF_PIN || '1234';   // change in production
const SLOT_CAPACITY = 40;                              // max orders per 15-minute pickup window
const OPEN = '06:30', CLOSE = '17:30';                 // canteen hours (24h HH:MM)
const fmt = t => { const [h, m] = t.split(':').map(Number); return ((h + 11) % 12 + 1) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
const bucketOf = t => { const [h, m] = t.split(':').map(Number); return h + ':' + Math.floor(m / 15); };
const STATUSES = ['Received', 'Preparing', 'Ready', 'Completed', 'Cancelled'];

const menu = [
  { id: 1, name: 'Chicken Adobo Rice Meal', cat: 'Meals', price: 65, stock: 150, available: true },
  { id: 2, name: 'Pork Sinigang Rice Meal', cat: 'Meals', price: 70, stock: 120, available: true },
  { id: 3, name: 'Veggie Pancit', cat: 'Meals', price: 45, stock: 100, available: true },
  { id: 4, name: 'Ham & Cheese Sandwich', cat: 'Snacks', price: 35, stock: 200, available: true },
  { id: 5, name: 'Banana Cue', cat: 'Snacks', price: 20, stock: 150, available: true },
  { id: 6, name: 'Siomai (4 pcs)', cat: 'Snacks', price: 30, stock: 200, available: true },
  { id: 7, name: 'Bottled Water', cat: 'Drinks', price: 20, stock: 300, available: true },
  { id: 8, name: 'Iced Tea', cat: 'Drinks', price: 25, stock: 250, available: true },
  { id: 9, name: 'Fresh Buko Juice', cat: 'Drinks', price: 30, stock: 100, available: true },
  { id: 10, name: 'Leche Flan', cat: 'Desserts', price: 30, stock: 80, available: true },
];
const orders = new Map();           // code -> order
const slotCount = {};               // slot -> count
let seq = 0, day = new Date().toDateString();
const hits = new Map();             // ip -> [timestamps] (basic rate limit)

const send = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
const body = req => new Promise((ok, no) => {
  let s = ''; req.on('data', c => { s += c; if (s.length > 20000) { req.destroy(); no(); } });
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { no(); } });
});
const isStaff = req => req.headers['x-staff-pin'] === STAFF_PIN;
const checkTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? (t < OPEN || t > CLOSE ? `Pickup time must be between ${fmt(OPEN)} and ${fmt(CLOSE)}.` : null) : 'Enter a valid pickup time.';
const clean = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 60);

function rolloverDay() {            // reset counters each new day
  const d = new Date().toDateString();
  if (d !== day) { day = d; seq = 0; orders.clear(); for (const k in slotCount) delete slotCount[k]; menu.forEach(m => m.stock = Math.max(m.stock, 100)); }
}
function limited(ip) {
  const now = Date.now(), t = (hits.get(ip) || []).filter(x => now - x < 60000);
  t.push(now); hits.set(ip, t); return t.length > 10;   // 10 orders / minute / IP
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean);   // ['api', 'orders', code]
  rolloverDay();
  try {
    if (req.method === 'GET' && parts[1] === 'menu') return send(res, 200, { menu, open: OPEN, close: CLOSE });

    if (req.method === 'POST' && parts[1] === 'orders') {
      if (limited(req.socket.remoteAddress)) return send(res, 429, { error: 'Too many orders. Please wait a minute.' });
      const b = await body(req);
      const name = clean(b.name), schoolId = clean(b.schoolId);
      if (!name || !schoolId) return send(res, 400, { error: 'Name and school ID are required.' });
      const payment = ['Cash', 'GCash'].includes(b.payment) ? b.payment : null;
      if (!payment) return send(res, 400, { error: 'Choose Cash or GCash.' });
      const time = String(b.time || '');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return send(res, 400, { error: 'Enter a valid pickup time.' });
      if (time < OPEN || time > CLOSE) return send(res, 400, { error: `Pickup time must be between ${fmt(OPEN)} and ${fmt(CLOSE)}.` });
      const bucket = bucketOf(time);
      if ((slotCount[bucket] || 0) >= SLOT_CAPACITY) return send(res, 409, { error: 'Too many orders around that time. Try a few minutes earlier or later.' });
      if (!Array.isArray(b.items) || !b.items.length || b.items.length > 15) return send(res, 400, { error: 'Your cart is empty.' });
      const lines = [], need = {};
      for (const it of b.items) {                      // price is ALWAYS computed server-side
        const m = menu.find(x => x.id === it.id), qty = Number(it.qty);
        if (!m || !Number.isInteger(qty) || qty < 1 || qty > 10) return send(res, 400, { error: 'Invalid item in cart.' });
        need[m.id] = (need[m.id] || 0) + qty;
        if (!m.available || m.stock < need[m.id]) return send(res, 409, { error: `${m.name} is sold out or low on stock.` });
        lines.push({ id: m.id, name: m.name, price: m.price, qty, subtotal: m.price * qty });
      }
      for (const id in need) menu.find(x => x.id == id).stock -= need[id];
      slotCount[bucket] = (slotCount[bucket] || 0) + 1;
      const code = 'C-' + String(++seq).padStart(4, '0');
      const total = Math.round(lines.reduce((s, l) => s + l.subtotal, 0) * 100) / 100;
      const order = { code, name, schoolId, slot: fmt(time), time, bucket, note: clean(b.note), payment, lines, total, status: 'Received', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      orders.set(code, order);
      return send(res, 201, order);
    }

    if (req.method === 'GET' && parts[1] === 'orders' && parts[2]) {   // customer tracking by code
      const o = orders.get(parts[2].toUpperCase());
      return o ? send(res, 200, o) : send(res, 404, { error: 'Order not found.' });
    }

    // ---- staff only ----
    if (parts[1] === 'staff' && !isStaff(req)) return send(res, 401, { error: 'Wrong PIN.' });
    if (req.method === 'GET' && parts[1] === 'staff' && parts[2] === 'orders') {
      const list = [...orders.values()].reverse();
      const sales = list.filter(o => o.status !== 'Cancelled').reduce((s, o) => s + o.total, 0);
      return send(res, 200, { orders: list, sales, count: list.length, menu });
    }
    if (req.method === 'PUT' && parts[1] === 'staff' && parts[2] === 'orders' && parts[3]) {   // edit an open order
      const o = orders.get(parts[3]), b = await body(req);
      if (!o) return send(res, 404, { error: 'Order not found.' });
      if (['Completed', 'Cancelled'].includes(o.status)) return send(res, 409, { error: 'Completed or cancelled orders cannot be edited.' });
      if (!Array.isArray(b.items) || !b.items.length || b.items.length > 15) return send(res, 400, { error: 'An order needs at least one item. Cancel it instead.' });
      const old = {}, need = {}, lines = [];
      o.lines.forEach(l => old[l.id] = (old[l.id] || 0) + l.qty);
      for (const it of b.items) {
        const qty = Number(it.qty), m = menu.find(x => x.id === it.id), ol = o.lines.find(l => l.id === it.id);
        if (!Number.isInteger(qty) || qty < 1 || qty > 20 || (!m && !ol)) return send(res, 400, { error: 'Invalid item.' });
        need[it.id] = (need[it.id] || 0) + qty;
        if (m && need[it.id] > m.stock + (old[it.id] || 0)) return send(res, 409, { error: `Not enough stock for ${m.name}.` });
        const src = ol || m;                                    // keep the price the customer was quoted
        lines.push({ id: it.id, name: src.name, price: src.price, qty, subtotal: src.price * qty });
      }
      let time = o.time, bucket = o.bucket;
      if (b.time !== undefined && b.time !== o.time) {
        const err = checkTime(String(b.time)); if (err) return send(res, 400, { error: err });
        const nb = bucketOf(b.time);
        if (nb !== o.bucket && (slotCount[nb] || 0) >= SLOT_CAPACITY) return send(res, 409, { error: 'That pickup window is full.' });
        time = b.time; bucket = nb;
      }
      for (const id in old) { const m = menu.find(x => x.id == id); if (m) m.stock += old[id]; }
      for (const id in need) { const m = menu.find(x => x.id == id); if (m) m.stock -= need[id]; }
      if (bucket !== o.bucket) { slotCount[o.bucket] = Math.max(0, (slotCount[o.bucket] || 1) - 1); slotCount[bucket] = (slotCount[bucket] || 0) + 1; }
      Object.assign(o, { lines, total: Math.round(lines.reduce((s, l) => s + l.subtotal, 0) * 100) / 100, time, bucket, slot: fmt(time),
        note: b.note === undefined ? o.note : clean(b.note), edited: true, updatedAt: new Date().toISOString() });
      return send(res, 200, o);
    }
    if (req.method === 'PATCH' && parts[1] === 'staff' && parts[2] === 'orders' && parts[3]) {
      const o = orders.get(parts[3]), b = await body(req);
      if (!o) return send(res, 404, { error: 'Order not found.' });
      if (!STATUSES.includes(b.status)) return send(res, 400, { error: 'Invalid status.' });
      if (b.status === 'Cancelled' && o.status !== 'Cancelled') {   // restore stock
        o.lines.forEach(l => { const m = menu.find(x => x.id === l.id); if (m) m.stock += l.qty; });
        slotCount[o.bucket] = Math.max(0, (slotCount[o.bucket] || 1) - 1);
      }
      o.status = b.status; o.updatedAt = new Date().toISOString();
      return send(res, 200, o);
    }
    if (req.method === 'POST' && parts[1] === 'staff' && parts[2] === 'menu') {      // add dish
      const b = await body(req), name = clean(b.name), cat = clean(b.cat) || 'Meals', price = Number(b.price), stock = Number(b.stock);
      if (!name || !(price > 0) || price > 10000 || !Number.isInteger(stock) || stock < 0) return send(res, 400, { error: 'Enter a name, a price above 0, and a stock of 0 or more.' });
      if (menu.some(m => m.name.toLowerCase() === name.toLowerCase())) return send(res, 409, { error: 'That dish is already on the menu.' });
      const m = { id: Math.max(0, ...menu.map(x => x.id)) + 1, name, cat, price: Math.round(price * 100) / 100, stock, available: true };
      menu.push(m); return send(res, 201, m);
    }
    if (req.method === 'DELETE' && parts[1] === 'staff' && parts[2] === 'menu' && parts[3]) {   // remove dish
      const i = menu.findIndex(x => x.id == parts[3]);
      if (i < 0) return send(res, 404, { error: 'Item not found.' });
      const [m] = menu.splice(i, 1); return send(res, 200, { removed: m.name });
    }
    if (req.method === 'PATCH' && parts[1] === 'staff' && parts[2] === 'menu' && parts[3]) {
      const m = menu.find(x => x.id == parts[3]), b = await body(req);
      if (!m) return send(res, 404, { error: 'Item not found.' });
      if (typeof b.available === 'boolean') m.available = b.available;
      if (Number.isInteger(b.stock) && b.stock >= 0) m.stock = b.stock;
      return send(res, 200, m);
    }
    send(res, 404, { error: 'Not found.' });
  } catch { send(res, 400, { error: 'Bad request.' }); }
}

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return api(req, res, url);
  const file = path.join(__dirname, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (e, d) => {
    if (e) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/plain' }); res.end(d);
  });
}).listen(PORT, () => console.log(`Canteen running at http://localhost:${PORT}  (staff PIN: ${STAFF_PIN})`));
