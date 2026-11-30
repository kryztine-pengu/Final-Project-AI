const $ = s => document.querySelector(s), peso = n => '₱' + (n % 1 ? n.toFixed(2) : n.toFixed(0)),
  t12 = t => { const [h, m] = t.split(':').map(Number); return ((h + 11) % 12 + 1) + ':' + String(m).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STEPS = ['Received', 'Preparing', 'Ready', 'Completed'];
let menu = [], cat = 'All', cart = JSON.parse(localStorage.getItem('cart') || '{}'), pin = '', poll, pick = {};

async function api(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin, ...(opt.headers || {}) } });
  const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Something went wrong.'); return d;
}
const save = () => { localStorage.setItem('cart', JSON.stringify(cart)); renderCart(); };

/* ---------- tabs ---------- */
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  ['menu', 'track', 'staff'].forEach(t => $('#tab-' + t).hidden = t !== b.dataset.tab);
  clearInterval(poll);
  if (b.dataset.tab === 'track') { const c = localStorage.getItem('lastOrder'); if (c) { $('#trackCode').value = c; track(c); } }
  if (b.dataset.tab === 'staff' && pin) { loadStaff(); poll = setInterval(loadStaff, 5000); }
});

/* ---------- menu ---------- */
async function loadMenu() {
  const d = await api('/api/menu'); menu = d.menu;
  $('#fTime').min = d.open; $('#fTime').max = d.close; $('#openHrs').textContent = t12(d.open) + ' to ' + t12(d.close);
  renderMenu();
}
function renderMenu() {
  const cats = ['All', ...new Set(menu.map(m => m.cat))];
  $('#cats').innerHTML = cats.map(c => `<button class="${c === cat ? 'on' : ''}" data-c="${c}">${c}</button>`).join('');
  $('#cats').querySelectorAll('button').forEach(b => b.onclick = () => { cat = b.dataset.c; renderMenu(); });
  const q = $('#search').value.toLowerCase();
  const list = menu.filter(m => (cat === 'All' || m.cat === cat) && m.name.toLowerCase().includes(q));
  $('#menuGrid').innerHTML = list.length ? list.map(m => {
    const out = !m.available || m.stock < 1, max = Math.min(10, m.stock), q = Math.min(pick[m.id] || 1, max || 1);
    return `<article class="item ${out ? 'out' : ''}"><div class="meta"><span class="cat">${esc(m.cat)}</span><span class="left ${m.stock <= 10 ? 'low' : ''}">${out ? 'Sold out' : m.stock + ' left'}</span></div>
      <h3>${esc(m.name)}</h3>
      <div class="buy"><span class="price">${peso(m.price)}</span>
      ${out ? '' : `<div class="qty pick"><button data-id="${m.id}" data-d="-1" aria-label="Fewer">−</button><span>${q}</span><button data-id="${m.id}" data-d="1" aria-label="More">+</button></div>`}</div>
      <button class="btn add" data-id="${m.id}" ${out ? 'disabled' : ''}>${out ? 'Sold out' : 'Add to cart'}</button></article>`;
  }).join('') : '<p class="empty">No items match your search.</p>';
  $('#menuGrid').querySelectorAll('.pick button').forEach(b => b.onclick = () => {
    const m = menu.find(x => x.id == b.dataset.id);
    pick[m.id] = Math.max(1, Math.min(10, m.stock, (pick[m.id] || 1) + Number(b.dataset.d))); renderMenu();
  });
  $('#menuGrid').querySelectorAll('.add').forEach(b => b.onclick = () => addToCart(Number(b.dataset.id)));
}
$('#search').oninput = renderMenu;

function addToCart(id) {
  const m = menu.find(x => x.id === id), have = cart[id] || 0, max = Math.min(10, m.stock), add = Math.min(pick[id] || 1, max - have);
  if (add < 1) return toast(`You already have the most ${m.name} you can order.`, true);
  cart[id] = have + add; pick[id] = 1; save(); renderMenu();
  toast(`Added ${add} × ${m.name} to your cart`);
}
function toast(msg, warn) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (warn ? ' warn' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = 'toast', 2400);
}

/* ---------- cart ---------- */
function renderCart() {
  const ids = Object.keys(cart).filter(id => menu.find(m => m.id == id));
  let total = 0, count = 0;
  $('#cartLines').innerHTML = ids.length ? ids.map(id => {
    const m = menu.find(x => x.id == id), q = cart[id]; total += m.price * q; count += q;
    return `<div class="line"><div>${esc(m.name)}<br><small>${peso(m.price)} each</small><br><button class="remove" data-id="${id}">Remove</button></div>
      <div class="qty"><button data-d="-1" data-id="${id}" aria-label="Remove one">−</button><span>${q}</span><button data-d="1" data-id="${id}" aria-label="Add one">+</button></div>
      <b>${peso(m.price * q)}</b></div>`;
  }).join('') : '<p class="empty">Your cart is empty. Add something from the menu.</p>';
  $('#cartLines').querySelectorAll('.remove').forEach(b => b.onclick = () => {
    const m = menu.find(x => x.id == b.dataset.id); delete cart[b.dataset.id]; save(); toast(`Removed ${m.name} from your cart`, true);
  });
  $('#cartTotal').textContent = peso(total); $('#cartCount').textContent = count; $('#placeBtn').disabled = !ids.length;
  $('#cartLines').querySelectorAll('.qty button').forEach(b => b.onclick = () => {
    const m = menu.find(x => x.id == b.dataset.id);
    cart[b.dataset.id] = Math.min(10, m.stock, cart[b.dataset.id] + Number(b.dataset.d));
    if (cart[b.dataset.id] < 1) delete cart[b.dataset.id]; save();
  });
}
const toggleCart = open => { $('#drawer').classList.toggle('open', open); $('#scrim').hidden = !open; };
$('#cartBtn').onclick = () => toggleCart(true); $('#closeCart').onclick = $('#scrim').onclick = () => toggleCart(false);

$('#checkout').onsubmit = async e => {
  e.preventDefault(); $('#formErr').textContent = ''; $('#placeBtn').disabled = true;
  try {
    const order = await api('/api/orders', { method: 'POST', body: JSON.stringify({
      name: $('#fName').value, schoolId: $('#fId').value, note: $('#fNote').value,
      time: $('#fTime').value, payment: document.querySelector('input[name=pay]:checked').value,
      items: Object.entries(cart).map(([id, qty]) => ({ id: Number(id), qty })) }) });
    cart = {}; save(); localStorage.setItem('lastOrder', order.code);
    localStorage.setItem('who', JSON.stringify([order.name, order.schoolId]));
    toggleCart(false); showReceipt(order); loadMenu();
  } catch (err) { $('#formErr').textContent = err.message; loadMenu(); }
  renderCart();
};
const who = JSON.parse(localStorage.getItem('who') || '[]'); $('#fName').value = who[0] || ''; $('#fId').value = who[1] || '';

/* ---------- receipt ---------- */
function showReceipt(o) {
  const t = new Date(o.createdAt).toLocaleString();
  $('#paper').innerHTML = `<h2>SCHOOL CANTEEN</h2><div style="text-align:center">Order receipt</div><hr>
    <div class="big">${o.code}</div><div style="text-align:center">Pickup: ${esc(o.slot)}</div><hr>
    ${o.lines.map(l => `<div class="r"><span>${l.qty} × ${esc(l.name)}</span><span>${peso(l.subtotal)}</span></div>`).join('')}<hr>
    <div class="r"><b>TOTAL</b><b>${peso(o.total)}</b></div><div class="r"><span>Payment</span><span>${esc(o.payment)} (pay at counter)</span></div><hr>
    <div>${esc(o.name)} (${esc(o.schoolId)})</div>${o.note ? `<div>Note: ${esc(o.note)}</div>` : ''}<div>${t}</div>
    <hr><div style="text-align:center">Show this number at the counter.</div>`;
  $('#receipt').hidden = false;
}
$('#closeReceipt').onclick = () => $('#receipt').hidden = true;

/* ---------- order tracking ---------- */
async function track(code) {
  clearInterval(poll);
  const draw = async () => {
    try {
      const o = await api('/api/orders/' + encodeURIComponent(code));
      const i = STEPS.indexOf(o.status);
      $('#trackResult').innerHTML = `<div class="box"><h3>${o.code} <span class="badge ${o.status}">${o.status}</span></h3>
        ${o.status === 'Cancelled' ? '<p>This order was cancelled.</p>' : `<div class="status">${STEPS.map((s, n) => `<div class="${n < i ? 'done' : n === i ? 'now' : ''}">${s}</div>`).join('')}</div>`}
        <p>Pickup: ${esc(o.slot)} · Total: <b>${peso(o.total)}</b></p>
        ${o.status === 'Ready' ? '<p><b>Your order is ready. Please go to the counter.</b></p>' : ''}
        <button class="btn ghost" id="viewR">View receipt</button></div>`;
      $('#viewR').onclick = () => showReceipt(o);
      if (['Completed', 'Cancelled'].includes(o.status)) clearInterval(poll);
    } catch (err) { $('#trackResult').innerHTML = `<p class="err">${err.message}</p>`; clearInterval(poll); }
  };
  await draw(); poll = setInterval(draw, 5000);   // auto-refresh every 5s
}
$('#trackForm').onsubmit = e => { e.preventDefault(); track($('#trackCode').value.trim()); };

/* ---------- staff ---------- */
let staffData = { orders: [], menu: [] }, tf = 'all', dcat = 'All', edit = null;
const NEXT = { Received: 'Preparing', Preparing: 'Ready', Ready: 'Completed' };
const ampm = o => o.time < '12:00' ? 'AM' : 'PM';

$('#pinForm').onsubmit = async e => {
  e.preventDefault(); pin = $('#pin').value;
  try { await loadStaff(); $('#staffLogin').hidden = true; $('#staffPanel').hidden = false; poll = setInterval(loadStaff, 5000); }
  catch (err) { pin = ''; toast(err.message, true); }
};
$('#staffOut').onclick = () => { pin = ''; clearInterval(poll); $('#staffPanel').hidden = true; $('#staffLogin').hidden = false; $('#pin').value = ''; };

async function loadStaff() {
  const d = await api('/api/staff/orders'); staffData = d;
  $('#stCount').textContent = d.count; $('#stSales').textContent = peso(d.sales);
  $('#catList').innerHTML = [...new Set(d.menu.map(m => m.cat))].map(c => `<option value="${esc(c)}">`).join('');
  renderOrders();
  if (!$('#stockList').contains(document.activeElement)) renderDishes();
}

function orderCard(o) {
  const open = !['Completed', 'Cancelled'].includes(o.status);
  return `<div class="box"><div><b>${o.code}</b> <span class="badge ${o.status}">${o.status}</span> <span class="badge">${esc(o.payment)}</span>${o.edited ? ' <span class="badge">Edited</span>' : ''}</div>
    <div>Pickup <b>${esc(o.slot)}</b> · ${esc(o.name)} (${esc(o.schoolId)})</div>
    <div>${o.lines.map(l => `${l.qty}× ${esc(l.name)}`).join(', ')}${o.note ? ` — <i>${esc(o.note)}</i>` : ''}</div>
    <div>Total <b>${peso(o.total)}</b></div>
    ${open ? `<div class="row-btns">${NEXT[o.status] ? `<button class="btn" data-act="status" data-c="${o.code}" data-s="${NEXT[o.status]}">Mark ${NEXT[o.status]}</button>` : ''}
      <button class="btn ghost" data-act="edit" data-c="${o.code}">Edit order</button>
      ${o.status !== 'Ready' ? `<button class="btn ghost" data-act="status" data-c="${o.code}" data-s="Cancelled">Cancel</button>` : ''}</div>` : ''}</div>`;
}
function renderOrders() {
  const q = $('#oSearch').value.trim().toLowerCase();
  const list = staffData.orders.filter(o => (tf === 'all' || ampm(o) === tf) &&
    (!q || [o.code, o.name, o.schoolId, o.payment, ...o.lines.map(l => l.name)].join(' ').toLowerCase().includes(q)));
  const byTime = (a, b) => a.time.localeCompare(b.time) || a.code.localeCompare(b.code);
  const g = [
    ['#ordNew', '#cNew', list.filter(o => o.status === 'Received').sort(byTime), 'No new orders.'],
    ['#ordOn', '#cOn', list.filter(o => ['Preparing', 'Ready'].includes(o.status)).sort(byTime), 'Nothing in progress.'],
    ['#ordDone', '#cDone', list.filter(o => ['Completed', 'Cancelled'].includes(o.status)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), 'No finished orders yet.']];
  g.forEach(([box, cnt, items, empty]) => { $(box).innerHTML = items.length ? items.map(orderCard).join('') : `<p class="empty">${empty}</p>`; $(cnt).textContent = items.length; });
}
function renderDishes() {
  const q = $('#dSearch').value.trim().toLowerCase(), menu = staffData.menu, cats = [...new Set(menu.map(m => m.cat))];
  if (dcat !== 'All' && !cats.includes(dcat)) dcat = 'All';
  $('#dishCats').innerHTML = ['All', ...cats].map(c => `<button class="${c === dcat ? 'on' : ''}" data-dc="${esc(c)}">${esc(c)}${c === 'All' ? '' : ' (' + menu.filter(m => m.cat === c).length + ')'}</button>`).join('');
  const html = cats.filter(c => dcat === 'All' || c === dcat).map(c => {
    const items = menu.filter(m => m.cat === c && (!q || m.name.toLowerCase().includes(q) || c.toLowerCase().includes(q)));
    return items.length ? `<h4>${esc(c)}</h4><div class="grid">${items.map(m => {
      const out = !m.available || m.stock < 1;
      return `<article class="item ${out ? 'out' : ''}"><div class="meta"><span class="cat">${esc(m.cat)}</span><span class="left ${m.stock <= 10 ? 'low' : ''}">${!m.available ? 'Hidden' : m.stock < 1 ? 'Sold out' : m.stock + ' left'}</span></div>
      <h3>${esc(m.name)}</h3>
      <div class="buy"><span class="price">${peso(m.price)}</span><label class="stk">Stock <input type="number" min="0" value="${m.stock}" data-stock="${m.id}" aria-label="Stock for ${esc(m.name)}"></label></div>
      <div class="dbtns"><button class="btn ghost" data-act="toggle" data-id="${m.id}" data-a="${m.available}">${m.available ? 'Hide' : 'Show'}</button>
      <button class="remove" data-act="rmdish" data-id="${m.id}" data-n="${esc(m.name)}">Remove</button></div></article>`;
    }).join('')}</div>` : '';
  }).join('');
  $('#stockList').innerHTML = html || '<p class="empty">No dishes match.</p>';
}

$('#oSearchForm').onsubmit = e => { e.preventDefault(); renderOrders(); }; $('#oSearch').oninput = renderOrders;
$('#dSearchForm').onsubmit = e => { e.preventDefault(); renderDishes(); }; $('#dSearch').oninput = renderDishes;

$('#staffPanel').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.t) { tf = b.dataset.t; document.querySelectorAll('#timeChips button').forEach(x => x.classList.toggle('on', x === b)); return renderOrders(); }
    if (b.dataset.dc) { dcat = b.dataset.dc; return renderDishes(); }
    const act = b.dataset.act; if (!act) return;
    if (act === 'edit') return openEdit(b.dataset.c);
    if (act === 'status') { await api('/api/staff/orders/' + b.dataset.c, { method: 'PATCH', body: JSON.stringify({ status: b.dataset.s }) }); }
    if (act === 'toggle') { await api('/api/staff/menu/' + b.dataset.id, { method: 'PATCH', body: JSON.stringify({ available: b.dataset.a !== 'true' }) }); loadMenu(); }
    if (act === 'rmdish') {
      if (!confirm(`Remove "${b.dataset.n}" from the menu? Existing orders keep it.`)) return;
      await api('/api/staff/menu/' + b.dataset.id, { method: 'DELETE' }); toast(`Removed ${b.dataset.n} from the menu`, true); loadMenu();
    }
    loadStaff();
  } catch (err) { toast(err.message, true); }
});
$('#staffPanel').addEventListener('change', async e => {
  if (!e.target.dataset.stock) return;
  try { await api('/api/staff/menu/' + e.target.dataset.stock, { method: 'PATCH', body: JSON.stringify({ stock: Number(e.target.value) }) }); loadMenu(); toast('Stock updated'); }
  catch (err) { toast(err.message, true); }
});

$('#dishForm').onsubmit = async e => {
  e.preventDefault();
  try {
    await api('/api/staff/menu', { method: 'POST', body: JSON.stringify({ name: $('#dName').value, cat: $('#dCat').value, price: Number($('#dPrice').value), stock: Number($('#dStock').value) }) });
    e.target.reset(); $('#dStock').value = 50; toast('Dish added to the menu'); await loadStaff(); loadMenu();
  } catch (err) { toast(err.message, true); }
};

/* ---------- staff: edit an open order ---------- */
function openEdit(code) {
  const o = staffData.orders.find(x => x.code === code); if (!o) return;
  edit = { code, lines: o.lines.map(l => ({ ...l })) };
  $('#eTitle').textContent = `Edit ${code} · ${o.name}`; $('#eTime').value = o.time; $('#eNote').value = o.note || ''; $('#eErr').textContent = '';
  $('#eAdd').innerHTML = staffData.menu.map(m => `<option value="${m.id}">${esc(m.name)} (${peso(m.price)}, ${m.stock} left)</option>`).join('');
  renderEdit(); $('#editModal').hidden = false;
}
function renderEdit() {
  $('#eLines').innerHTML = edit.lines.map((l, i) => `<div class="eline"><span>${esc(l.name)}<br><small>${peso(l.price)} each</small></span>
    <div class="qty"><button type="button" data-i="${i}" data-d="-1" aria-label="Fewer">−</button><span>${l.qty}</span><button type="button" data-i="${i}" data-d="1" aria-label="More">+</button></div>
    <b>${peso(l.price * l.qty)}</b><button type="button" class="remove" data-rm="${i}">Remove</button></div>`).join('') || '<p class="empty">No items. Add one below, or cancel the order instead.</p>';
  $('#eTotal').textContent = peso(edit.lines.reduce((s, l) => s + l.price * l.qty, 0));
}
$('#eLines').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.rm !== undefined) edit.lines.splice(Number(b.dataset.rm), 1);
  else { const l = edit.lines[b.dataset.i]; l.qty = Math.max(1, Math.min(20, l.qty + Number(b.dataset.d))); }
  renderEdit();
};
$('#eAddBtn').onclick = () => {
  const m = staffData.menu.find(x => x.id == $('#eAdd').value); if (!m) return;
  const l = edit.lines.find(x => x.id === m.id);
  if (l) l.qty = Math.min(20, l.qty + 1); else edit.lines.push({ id: m.id, name: m.name, price: m.price, qty: 1 });
  renderEdit();
};
$('#eClose').onclick = () => $('#editModal').hidden = true;
$('#eSave').onclick = async () => {
  $('#eErr').textContent = '';
  try {
    await api('/api/staff/orders/' + edit.code, { method: 'PUT', body: JSON.stringify({ items: edit.lines.map(l => ({ id: l.id, qty: l.qty })), time: $('#eTime').value, note: $('#eNote').value }) });
    $('#editModal').hidden = true; toast(`Order ${edit.code} updated`); loadStaff(); loadMenu();
  } catch (err) { $('#eErr').textContent = err.message; }
};

loadMenu().then(renderCart);
setInterval(() => { if (!$('#tab-menu').hidden) loadMenu(); }, 30000);   // keep stock fresh
