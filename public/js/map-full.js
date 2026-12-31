/**
 * WP Interactive Maps: large map in its own tab.
 *
 * Data comes from window.wimFull (see WIM_Fullscreen::add_script_data()).
 * Internally the map is always 1024 units wide, whatever the pixel size of
 * the image is, so sizes and zoom levels look the same for every map.
 */
(() => {
'use strict';
const CFG = window.wimFull;
if (!CFG) return;
const W = 1024, UNIT = W / CFG.width, H = CFG.height * UNIT;
const t = CFG.i18n;

const isNum = v => v !== null && v !== '' && Number.isFinite(Number(v));
const DATA = CFG.locations.map(l => {
  const c = l.coordinates || {}, points = Array.isArray(c.points) ? c.points : [];
  const valid = l.type === 'area' ? points.length > 2 && points.every(p => isNum(p[0]) && isNum(p[1])) : isNum(c.x) && isNum(c.y);
  return valid && { ...l, detail: l.type === 'place' && !!l.detail, title: l.title || t.untitled, coordinates: l.type === 'area' ? { points: points.map(p => [p[0] * UNIT, p[1] * UNIT]) } : { x: c.x * UNIT, y: c.y * UNIT } };
}).filter(Boolean).sort((a, b) => (a.type === 'place') - (b.type === 'place')); // Regionen zuerst

const $ = s => document.querySelector(s), NS = 'http://www.w3.org/2000/svg';
const map = $('#map'), cam = $('#cam'), card = $('#card'), wire = $('#wire'), list = $('#list'), lamp = $('#lamp');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const byId = Object.fromEntries(DATA.map(l => [l.id, l]));
const svg = (tag, at, parent) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); parent && parent.append(e); return e; };
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const small = () => innerWidth <= 700;

/* ---- Kartenbild und weicher Rand ---- */
const base = $('#base');
base.setAttribute('href', CFG.image); base.setAttribute('width', W); base.setAttribute('height', H);
svg('rect', { x: -1, y: -1, width: 34, height: H + 2 }, $('#edges'));
svg('rect', { x: -1, y: -1, width: 34, height: H + 2, transform: `rotate(180 ${W / 2} ${H / 2})` }, $('#edges'));
svg('rect', { width: 22, height: W + 2, transform: `translate(${W + 1} -1) rotate(90)` }, $('#edges'));
svg('rect', { width: 22, height: W + 2, transform: `translate(-1 ${H + 1}) rotate(-90)` }, $('#edges'));

/* ---- Geometrie ---- */
function smooth(p) { // Catmull-Rom: aus Polygonen werden weiche, gezeichnete Formen
  const n = p.length, f = v => v.toFixed(1); let d = `M${p[0]}`;
  for (let i = 0; i < n; i++) {
    const [a, b, c, e] = [p[(i - 1 + n) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]], t = 7;
    d += `C${f(b[0] + (c[0] - a[0]) / t)},${f(b[1] + (c[1] - a[1]) / t)} ${f(c[0] - (e[0] - b[0]) / t)},${f(c[1] - (e[1] - b[1]) / t)} ${c}`;
  }
  return d + 'Z';
}
for (const l of DATA) {
  if (l.type === 'area') {
    const p = l.coordinates.points, xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    l.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    let A = 0, X = 0, Y = 0; // Schwerpunkt
    p.forEach(([x, y], i) => { const [u, v] = p[(i + 1) % p.length], c = x * v - u * y; A += c; X += (x + u) * c; Y += (y + v) * c; });
    l.at = Math.abs(A) > 1 ? [X / (3 * A), Y / (3 * A)] : [(l.box[0] + l.box[2]) / 2, (l.box[1] + l.box[3]) / 2]; l.d = smooth(p);
  } else {
    const { x, y } = l.coordinates, r = l.detail ? 8 : 24;
    l.at = [x, y]; l.box = [x - 14, y - 14, x + 14, y + 14];
    l.d = `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
  }
}

const inside = ([x, y], p) => p.reduce((hit, [a, b], i) => { const [c, d] = p[(i || p.length) - 1]; return (b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a ? !hit : hit; }, false);
for (const l of DATA) if (l.type === 'place') l.region = (DATA.find(a => a.type === 'area' && inside(l.at, a.coordinates.points)) || {}).id;

/* ---- Zeichnen ---- */
let nth = 0;
DATA.forEach(l => {
  const isArea = l.type === 'area';
  const g = l.el = svg('g', { class: `spot ${isArea ? 'region' : 'place'}`, tabindex: 0, role: 'button', 'aria-label': l.title, style: `--c:${l.color}` }, $(isArea ? '#regions' : '#places'));
  if (isArea) {
    svg('path', { d: l.d, class: 'rest' }, g);
    svg('path', { d: l.d, class: 'draw', pathLength: 1 }, g);
  } else {
    if (l.detail) { g.classList.add('detail'); g.setAttribute('tabindex', -1); } // per Tastatur über Liste und Region erreichbar
    const p = svg('g', l.detail ? {} : { class: 'pop', style: `animation-delay:${300 + Math.min(nth++, 25) * 45}ms` }, g);
    svg('circle', { r: 13, class: 'hit' }, p); svg('circle', { r: 11, class: 'halo' }, p); svg('circle', { r: 5.5, class: 'dot' }, p);
  }
  g.addEventListener('pointerenter', e => e.pointerType === 'mouse' && !drag && hover(l));
  g.addEventListener('pointerleave', e => e.pointerType === 'mouse' && unhover());
  g.addEventListener('click', e => { e.stopPropagation(); if (!moved) open(l); });
  g.addEventListener('focus', () => { if (g.matches(':focus-visible') && !opened) { reveal(l); hover(l, true); } });
  g.addEventListener('blur', () => unhover());
  g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(l, true); } });
});

/* ---- Kamera ---- */
let view = { k: 1, x: 0, y: 0 }, raf = 0;
const toScreen = ([x, y], v = view) => [x * v.k + v.x, y * v.k + v.y];
const fitK = () => Math.min(innerWidth / W, innerHeight / H);
function bound(v) {
  v.k = clamp(v.k, fitK(), 5);
  const lim = (pos, size, full) => size <= full ? clamp(pos, 0, full - size) : clamp(pos, full * .6 - size, full * .4);
  return { k: v.k, x: lim(v.x, W * v.k, innerWidth), y: lim(v.y, H * v.k, innerHeight) };
}
function apply() {
  cam.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
  cam.style.setProperty('--k', view.k);
  // Detailpunkte (z. B. einzelne Bäume) erst ab einer Vergrößerung zeigen oder wenn ihre Region geöffnet ist.
  const near = view.k >= Math.min(4.5, Math.max(2, home().k * 1.5)), size = clamp(view.k * .42, .4, 1.5);
  for (const l of DATA) if (l.type === 'place') {
    l.el.setAttribute('transform', `translate(${toScreen(l.at)})` + (l.detail ? ` scale(${size})` : ''));
    if (l.detail) l.el.classList.toggle('away', !near && !(opened && (opened === l || (l.region && (opened.id === l.region || opened.region === l.region)))));
  }
  drawWire();
}
function fly(to, ms = 750) {
  cancelAnimationFrame(raf);
  if (calm.matches || document.hidden) { view = to; return apply(); }
  const a = view, t0 = performance.now(), cx = innerWidth / 2, cy = innerHeight / 2;
  const mid = v => [(cx - v.x) / v.k, (cy - v.y) / v.k], [ax, ay] = mid(a), [bx, by] = mid(to);
  (function step(now) {
    const t = clamp((now - t0) / ms, 0, 1), e = t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    const k = a.k * (to.k / a.k) ** e, x = ax + (bx - ax) * e, y = ay + (by - ay) * e;
    view = t === 1 ? to : { k, x: cx - x * k, y: cy - y * k };
    apply(); if (t < 1) raf = requestAnimationFrame(step);
  })(t0);
}
function home() { // Querformat: ganze Karte. Hochformat: Hoehe fuellen und schieben.
  const k = innerWidth < innerHeight ? innerHeight / H : fitK();
  return { k, x: (innerWidth - W * k) / 2, y: (innerHeight - H * k) / 2 };
}
function frame(l) { // Ziel ins Bild setzen und Platz fuer die Notizkarte lassen
  const left = list.hidden || small() ? 30 : 300, right = small() ? 30 : 420, bottom = small() ? innerHeight * .56 + 20 : 40, top = small() ? 70 : 40;
  const w = Math.max(120, innerWidth - left - right), h = Math.max(120, innerHeight - top - bottom), [a, b, c, d] = l.box;
  const k = clamp(Math.min(w / (c - a), h / (d - b)), fitK(), l.type === 'area' ? 2.4 : l.detail ? 4 : 2.6);
  return { k, x: left + w / 2 - (a + c) / 2 * k, y: top + h / 2 - (b + d) / 2 * k };
}
function reveal(l) {
  const [x, y] = toScreen(l.at);
  if (x < 40 || y < 40 || x > innerWidth - 40 || y > innerHeight - 40) { cancelAnimationFrame(raf); view = bound({ k: view.k, x: view.x + innerWidth / 2 - x, y: view.y + innerHeight / 2 - y }); apply(); }
}
function zoomAt(f, x, y) {
  cancelAnimationFrame(raf); if (!opened) clear();
  const k = clamp(view.k * f, fitK(), 5), r = k / view.k;
  return bound({ k, x: x - (x - view.x) * r, y: y - (y - view.y) * r });
}

/* ---- Notizkarte ---- */
let shown = null, opened = null, timer = 0, returnTo = null;
function light(l) {
  DATA.forEach(o => { o.el.classList.toggle('on', o === l); o.item && o.item.classList.toggle('on', o === l); });
  map.classList.toggle('focus', !!l);
  if (l) $('#cutShape').setAttribute('d', l.d);
}
function hover(l, now) {
  clearTimeout(timer); if (opened) return;
  timer = setTimeout(() => { $('#hint').classList.add('gone'); render(l, false); }, now || shown ? 0 : 70);
}
function unhover() { clearTimeout(timer); if (!opened) timer = setTimeout(clear, 140); }
function clear() { clearTimeout(timer); shown = opened = null; card.hidden = true; wire.setAttribute('hidden', ''); light(null); }

function photo(l) { // Objektbild, sonst ein Ausschnitt der Karte
  if (!l.thumb) return crop(l);
  const img = el('img', { className: 'photo', src: l.thumb.url, alt: l.thumb.alt });
  img.onerror = () => img.replaceWith(crop(l));
  return img;
}
function crop(l) {
  const [a, b, c, d] = l.box, w = l.detail ? 36 : l.type === 'place' ? 72 : Math.max(c - a, (d - b) * 1.5) * .8;
  return svg('svg', { class: 'photo', preserveAspectRatio: 'xMidYMid slice', viewBox: `${l.at[0] - w / 2} ${l.at[1] - w / 3} ${w} ${w / 1.5}`, 'aria-hidden': 'true' }).appendChild(svg('image', { href: CFG.image, width: W, height: H, preserveAspectRatio: 'none' })).parentNode;
}
function render(l, full, v = view) {
  shown = l; light(l);
  card.className = full ? 'open' : ''; card.scrollTop = 0; card.replaceChildren();
  if (full) { card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', l.title); } else { card.removeAttribute('role'); card.removeAttribute('aria-label'); }
  if (full) card.append(el('button', { className: 'close', ariaLabel: t.close, onclick: close }, '×'));
  const h = el('h2', { tabIndex: -1 }, l.title), body = el('div', { className: 'body', hidden: !l.excerpt }, l.excerpt);
  if (full) {
    card.append(h);
    if (l.region) card.append(el('p', { className: 'where' }, t.partOf + ' ', el('button', { className: 'link', onclick: () => open(byId[l.region], true) }, byId[l.region].title)));
    const ph = photo(l); ph.style.marginTop = '14px'; card.append(ph, body);
    if (l.url) card.append(el('a', { className: 'more', href: l.url, ariaLabel: `${t.more}: ${l.title}` }, t.more));
    const kids = DATA.filter(o => o.region === l.id);
    if (kids.length) card.append(el('ul', { className: 'inside', ariaLabel: t.inside }, ...kids.map(o => el('li', {}, el('button', { onclick: () => open(o, true) }, o.title)))));
  } else card.append(photo(l), h, body);
  card.hidden = false;
  card.style.animation = 'none'; card.offsetWidth; card.style.animation = '';
  position(l, v);
  wire.removeAttribute('hidden'); wire.classList.remove('go'); wire.getBoundingClientRect(); wire.classList.add('go'); drawWire();
}
function position(l, v) { // neben das Ziel, nie darauf; an den Raendern auf die andere Seite
  if (small() && opened) return;
  const [a, b] = toScreen(l.box, v), [c, d] = toScreen(l.box.slice(2), v), w = card.offsetWidth, h = card.offsetHeight, g = 34, m = 16;
  const minX = list.hidden ? m : 296, maxX = innerWidth - w - m, maxY = innerHeight - h - m;
  const midX = clamp((a + c - w) / 2, minX, maxX), midY = clamp((b + d - h) / 2, m, maxY);
  const options = [[c + g, midY], [a - g - w, midY], [midX, d + g], [midX, b - g - h]];
  const [x, y] = options.find(([x, y]) => x >= minX && x <= maxX && y >= m && y <= maxY)
    || [innerWidth - c > a ? maxX : minX, midY];
  card.style.left = x + 'px'; card.style.top = y + 'px';
}
function drawWire() {
  if (!shown || card.hidden) return;
  const [x, y] = toScreen(shown.at), l = card.offsetLeft, t = card.offsetTop, r = l + card.offsetWidth, b = t + card.offsetHeight;
  const px = clamp(x, l, r), py = clamp(y, t + 24, b - 24), side = x < l || x > r;
  const sx = side ? px : clamp(x, l + 30, r - 30), sy = side ? py : (y < t ? t : b);
  const inside = x > l && x < r && y > t && y < b;
  wire.style.opacity = inside ? 0 : 1;
  const bend = clamp(Math.hypot(x - sx, y - sy) * .18, 6, 40), q = side ? [(x + sx) / 2, (y + sy) / 2 - bend] : [(x + sx) / 2 + bend, (y + sy) / 2];
  const len = Math.hypot(x - q[0], y - q[1]) || 1, off = shown.type === 'place' ? 14 : 0;
  const ex = x + (q[0] - x) / len * off, ey = y + (q[1] - y) / len * off;
  wire.querySelector('path').setAttribute('d', `M${sx},${sy}Q${q} ${ex},${ey}`);
  const c = wire.querySelector('circle'); c.setAttribute('cx', ex); c.setAttribute('cy', ey); c.setAttribute('r', off ? 0 : 4);
}
function setHash(h) { try { history.replaceState(null, '', h ? '#' + h : location.pathname + location.search); } catch (e) {} }
function open(l, focus) {
  clearTimeout(timer); $('#hint').classList.add('gone');
  if (!opened) returnTo = document.activeElement;
  if (small()) toggleList(false);
  opened = l; const to = frame(l);
  render(l, true, to); fly(to); setHash('ort-' + l.id);
  if (focus) card.querySelector('h2').focus({ preventScroll: true });
}
function close() {
  if (!opened) return;
  const back = returnTo; returnTo = null; clear(); setHash(''); fly(home());
  if (back && back !== document.body && back.isConnected && back.getClientRects().length) back.focus({ preventScroll: true });
}

/* ---- Liste ---- */
function toggleList(on) { list.hidden = !on; $('#toggle').setAttribute('aria-expanded', on); }
for (const [name, type] of [[t.regions, 'area'], [t.places, 'place']]) {
  if (!DATA.some(l => l.type === type)) continue;
  const ul = el('ul', {}, ...DATA.filter(l => l.type === type).map(l => {
    const dot = el('i', { className: type === 'area' ? 'sq' : '' }); dot.style.setProperty('--c', l.color);
    l.item = el('button', { onclick: e => open(l, e.detail === 0), onpointerenter: e => e.pointerType === 'mouse' && hover(l), onpointerleave: unhover }, dot, l.title);
    return el('li', {}, l.item);
  }));
  $('#items').append(el('section', {}, el('h3', {}, name), ul));
}
const none = el('p', { hidden: true }, t.noResult); $('#items').append(none);
$('#list input').oninput = e => {
  const q = e.target.value.trim().toLowerCase();
  DATA.forEach(l => l.item.parentNode.hidden = !l.title.toLowerCase().includes(q));
  document.querySelectorAll('#items section').forEach(s => s.hidden = !s.querySelector('li:not([hidden])'));
  none.hidden = !!document.querySelector('#items li:not([hidden])');
};
$('#toggle').hidden = !DATA.length;
$('#toggle').onclick = () => { toggleList(list.hidden); if (!list.hidden && !small()) $('#list input').focus(); };

/* ---- Maus, Finger, Tastatur ---- */
let drag = false, moved = false; const ptr = new Map();
map.addEventListener('pointerdown', e => { if (e.button) return; cancelAnimationFrame(raf); ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) { moved = false; map._s = [e.clientX, e.clientY]; } });
addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') {
    document.body.classList.add('mouse');
    lamp.setAttribute('cx', (e.clientX - view.x) / view.k); lamp.setAttribute('cy', (e.clientY - view.y) / view.k); lamp.setAttribute('r', 130 / view.k);
  }
  const old = ptr.get(e.pointerId); if (!old) return;
  if (!moved && Math.hypot(e.clientX - map._s[0], e.clientY - map._s[1]) < 6 && ptr.size === 1) return;
  if (!moved) { moved = drag = true; map.classList.add('dragging'); if (!opened) clear(); }
  if (ptr.size === 2) {
    const o = [...ptr].find(([id]) => id !== e.pointerId)[1], dist = p => Math.hypot(p[0] - o[0], p[1] - o[1]) || 1;
    view = zoomAt(dist([e.clientX, e.clientY]) / dist(old), (e.clientX + o[0]) / 2, (e.clientY + o[1]) / 2);
  }
  const n = ptr.size; view = bound({ k: view.k, x: view.x + (e.clientX - old[0]) / n, y: view.y + (e.clientY - old[1]) / n });
  ptr.set(e.pointerId, [e.clientX, e.clientY]); apply();
});
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, e => { ptr.delete(e.pointerId); if (!ptr.size) { drag = false; map.classList.remove('dragging'); } });
map.addEventListener('click', () => { if (!moved) opened ? close() : clear(); });
map.addEventListener('wheel', e => { e.preventDefault(); view = zoomAt(Math.exp(-clamp(e.deltaY, -60, 60) * (e.ctrlKey ? .012 : .004)), e.clientX, e.clientY); apply(); }, { passive: false });
$('#zoom').onclick = e => { const b = e.target.closest('button'); if (!b) return; const z = +b.dataset.z; if (z) fly(zoomAt(z, innerWidth / 2, innerHeight / 2), 300); else opened ? close() : fly(home()); };
addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (opened) close(); else if (!list.hidden) { toggleList(false); $('#toggle').focus(); } else clear(); });
addEventListener('resize', () => { if (opened) { view = frame(opened); position(opened, view); } else { clear(); view = home(); } apply(); });
const fromHash = () => { const l = byId[decodeURIComponent(location.hash).replace('#ort-', '')]; if (l) open(l); };
addEventListener('hashchange', fromHash);

$('#hint').textContent = matchMedia('(hover: hover)').matches ? t.hintMouse : t.hintTouch;
$('#hint').hidden = !DATA.length;
view = home(); apply(); fromHash();
})();
