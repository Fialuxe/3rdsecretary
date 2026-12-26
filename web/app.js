import * as C from './core.js';
import { remote } from './remote.js';
const $ = id => document.getElementById(id), esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const W = 168, H = 76, G = 46, P = 14, HEAD = 44;
const keep = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 無くても動く */ } } };
const sp = { ev: [], pos: {}, shut: keep.get('shut') ?? {}, auto: {} };
let S = C.build([]), V = C.view(S), L = new Map(), cam = { x: 0, y: 0, z: 1 }, sel = null, panel = null, recalled = false, recall = null, busy = false, later = false, fresh = true;
const day = () => C.today();

/* ---------- 積む ---------- */
// 画面の操作は、それ自体が出典になる。先に手元へ積んで見せ、Acasicへ送る
function mine(ops) {
  const batch = C.newId('p'), happened = C.stamp(), r = C.add(sp.ev, ops, { by: '本人', certainty: 'said', source: { type: 'screen', ref: '画面操作' }, happened }, { batch, start: S });
  if (!r.ok) { toast(r.message); return false; }
  fresh = false; sp.ev = [...sp.ev, ...r.events]; book.add({ batch, ops, happened, events: r.events }); refresh(); return true;
}
function place(id, x, y) { sp.pos[id] = { x: Math.round(x), y: Math.round(y) }; book.place(id, sp.pos[id]); }
const unplace = id => { delete sp.pos[id]; delete sp.auto[id]; book.place(id, null); };
function undo() {
  const u = C.undoable(S, 'me'); if (!u.ok) return toast(u.message);
  if (mine([{ kind: 'void', data: { ids: u.ids } }])) toast(`「${C.say(S, u.last)}」を打ち消しました。`);
}

/* ---------- 並べる ---------- */
function layout() {
  const at = new Map(), cols = Math.max(1, Math.floor($('board').clientWidth / 410));
  const leaf = n => !C.inside(S, n.id).length || sp.shut[n.id];
  function size(n) {
    if (leaf(n)) return { w: W, h: H };
    const kids = C.inside(S, n.id), r = flow(kids, n.id);
    return { w: Math.max(W * 2 + 16 + P * 2, r.w + P), h: r.h + P };
  }
  function flow(kids, parent) {
    const sz = new Map(kids.map(k => [k.id, size(k)])), xy = new Map(), root = !parent, x0 = root ? 0 : P, y0 = root ? 0 : HEAD + 6;
    const fixed = kids.filter(k => sp.pos[k.id] || (leaf(k) && sp.auto[k.id]?.in === parent && !root)), rest = kids.filter(k => !fixed.includes(k));
    for (const k of fixed) { const p = sp.pos[k.id] ?? sp.auto[k.id]; xy.set(k.id, root ? { x: p.x, y: p.y } : { x: Math.max(P, p.x), y: Math.max(y0, p.y) }); }
    const bottom = fixed.length ? Math.max(...fixed.map(k => xy.get(k.id).y + sz.get(k.id).h)) + G : y0;
    if (root) {
      const col = Array(cols).fill(rest.length && fixed.length ? bottom : 0), wide = 2 * W + 16 + 2 * P + 22;
      for (const k of [...rest].sort((a, b) => leaf(a) - leaf(b))) { const i = col.indexOf(Math.min(...col)); xy.set(k.id, { x: i * wide, y: col[i] }); col[i] += sz.get(k.id).h + 22; }
    } else {
      const lv = new Map(), rank = (k, trail = []) => { if (lv.has(k.id)) return lv.get(k.id); if (trail.includes(k.id)) return 0; const v = Math.max(-1, ...S.links.filter(l => l.to === k.id && kids.some(m => m.id === l.from)).map(l => rank(C.find(S, l.from), [...trail, k.id]))) + 1; lv.set(k.id, v); return v; };
      rest.forEach(k => rank(k)); let y = bottom;
      for (const v of [...new Set(rest.map(k => lv.get(k.id)))].sort((a, b) => a - b)) {
        let x = x0, tall = 0;
        for (const k of rest.filter(k => lv.get(k.id) === v)) { const z = sz.get(k.id); if (x > x0 && x + z.w > x0 + 2 * W + 16) { x = x0; y += tall + G; tall = 0; } xy.set(k.id, { x, y }); if (leaf(k)) sp.auto[k.id] = { in: parent, x, y }; x += z.w + 16; tall = Math.max(tall, z.h); }
        y += tall + G;
      }
    }
    for (const k of kids) at.set(k.id, { ...xy.get(k.id), ...sz.get(k.id), leaf: leaf(k), parent });
    return { w: Math.max(0, ...kids.map(k => xy.get(k.id).x + sz.get(k.id).w)), h: Math.max(y0, ...kids.map(k => xy.get(k.id).y + sz.get(k.id).h)) };
  }
  flow(S.nodes.filter(n => !n.in), null);
  const abs = new Map(), go = (n, x, y, d) => { const p = at.get(n.id), q = { ...p, x: x + p.x, y: y + p.y, d }; abs.set(n.id, q); if (!p.leaf) C.inside(S, n.id).forEach(k => go(k, q.x, q.y, d + 1)); };
  S.nodes.filter(n => !n.in).forEach(n => go(n, 0, 0, 0));
  return abs;
}
const shown = id => { let n = C.find(S, id); while (n && !L.has(n.id)) n = C.find(S, n.in); return n?.id; };
const hue = n => { const st = V.st.get(n.id), old = ['ready', 'theirs', 'unset', 'wait'].includes(st) && C.idle(n, V.day) >= C.LIMIT.stale; return { st, old }; };
function caption(n) {
  const { st, old } = hue(n), kids = C.inside(S, n.id), out = [];
  if (kids.length) { const all = C.below(S, n.id); return `中に${all.length}件、今できる${all.filter(k => V.st.get(k.id) === 'ready').length}件`; }
  out.push(st === 'wait' ? `${n.who || '相手'} ${C.waited(S, n, V.day)}日` : st === 'habit' ? (n.did === V.day ? '今日やった' : '習慣') : st === 'block' ? [n.on.length && C.daysText(n.on), n.weekly && C.weeklyText(n.weekly)].filter(Boolean).join('、') || C.STATE.block : st === 'done' && n.result ? `${n.result}に決まった`  : st === 'theirs' ? `${C.charge(S, n).text}の番` : st === 'unset' ? '担当未定' : C.STATE[st]);
  if (n.on.length && st !== 'done' && st !== 'block') out.push(C.daysText(n.on)); else if (n.by && st !== 'done') out.push(`${C.wt(n.by)}まで`); else if (n.maybe.length && st !== 'done') out.push('候補あり');
  if (old) out.push(`${C.idle(n, V.day)}日前`);
  return out.join('・');
}
function draw() {
  L = layout(); let boxes = '', ns = '', ps = '', tags = '', dots = '';
  for (const [id, p] of L) {
    const n = C.find(S, id), { st, old } = hue(n), css = `left:${p.x}px;top:${p.y}px`;
    if (p.leaf) {
      ns += `<div class="n ${st} ${old ? 'old' : ''} ${n.top ? 'top' : ''} ${sel === id ? 'sel' : ''}" data-id="${esc(id)}" tabindex="0" role="button" style="${css}"><b>${esc(n.title)}</b><small>${esc(caption(n))}</small></div>`;
      dots += `<div class="dot" data-dot="${esc(id)}" style="left:${p.x + W / 2 - 22}px;top:${p.y + H - 16}px"></div>`;
    } else boxes += `<div class="box ${p.d % 2 ? 'deep' : ''} ${sel === id ? 'sel' : ''}" data-box="${esc(id)}" style="${css};width:${p.w}px;height:${p.h}px"><div data-id="${esc(id)}"><b>${esc(n.title)}</b><small>${n.top ? '最優先' : ''}</small><button data-shut="${esc(id)}">たたむ</button></div></div>`;
  }
  const done = new Set();
  for (const l of S.links) {
    const a = shown(l.from), b = shown(l.to); if (!a || !b || a === b || done.has(a + b + l.when)) continue; done.add(a + b + l.when);
    const p = L.get(a), q = L.get(b), x1 = p.x + p.w / 2, y1 = p.y + p.h, x2 = q.x + q.w / 2, y2 = q.y - 3, k = Math.max(20, Math.abs(y2 - y1) / 2), d = `M${x1} ${y1}C${x1} ${y1 + k} ${x2} ${y2 - k} ${x2} ${y2}`;
    const off = C.isOff(S, C.find(S, l.to));
    ps += `<path class="l ${off ? 'off' : ''}" d="${d}" marker-end="url(#ar)"/><path class="hit" data-link="${esc(l.from)}|${esc(l.to)}" d="${d}"/>`;
    if (l.when) tags += `<div class="tag" style="left:${(x1 + x2) / 2}px;top:${(y1 + y2) / 2}px">${esc(l.when)}</div>`;
  }
  $('world').innerHTML = `${boxes}<svg width="1" height="1"><defs><marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8Z" fill="var(--line)"/></marker></defs>${ps}<path id="pull" class="l"/></svg>${ns}${dots}${tags}`;
  $('hint').hidden = S.nodes.length > 0;
  $('hint').innerHTML = `空いている所をダブルタップ<small>その場所に項目が生えます。</small>`;
  move();
}
const move = () => { $('world').style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.z})`; };
function fit() {
  const b = $('board'), v = [...L.values()]; if (!v.length) { cam = { x: 0, y: 0, z: 1 }; return move(); }
  const x0 = Math.min(...v.map(p => p.x)), y0 = Math.min(...v.map(p => p.y)), w = Math.max(...v.map(p => p.x + p.w)) - x0, h = Math.max(...v.map(p => p.y + p.h)) - y0;
  const z = Math.max(.35, Math.min(1.1, (b.clientWidth - 20) / w, h > b.clientHeight * 2 ? 9 : Math.max(.72, (b.clientHeight - 24) / h)));
  cam = { z, x: Math.max(10, (b.clientWidth - w * z) / 2) - x0 * z, y: 12 - y0 * z }; move();
}
function go(id) {
  let open = false; for (const p of C.around(S, id)) if (sp.shut[p.id]) { delete sp.shut[p.id]; open = true; } if (open) draw();
  const p = L.get(id), b = $('board'), low = innerWidth < 860 && panel ? .16 : .45; if (!p) return;
  cam.z = Math.max(cam.z, .8); cam.x = b.clientWidth / 2 - (p.x + Math.min(p.w, 340) / 2) * cam.z; cam.y = b.clientHeight * low - (p.y + 38) * cam.z; move();
}
function refresh() {
  S = C.build(sp.ev); V = C.view(S, day()); if (sel && !sel.includes('|') && !C.find(S, sel)) { sel = null; if (panel === 'item') shut(); }
  if (!act && !busy) draw(); else later = true;
  if (panel) { if ($('side').contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) stalePanel = true; else show(); }
}
let stalePanel = false, act = null;

/* ---------- 触る ---------- */
const pts = new Map(); let tapAt = null;
const world = (x, y) => { const r = $('board').getBoundingClientRect(); return { x: (x - r.left - cam.x) / cam.z, y: (y - r.top - cam.y) / cam.z }; };
function under(x, y, skip) {
  const w = world(x, y); let hit = null; const no = skip ? new Set([skip, ...C.below(S, skip).map(n => n.id)]) : new Set();
  for (const [id, p] of L) if (!no.has(id) && w.x >= p.x && w.x <= p.x + p.w && w.y >= p.y && w.y <= p.y + p.h && (!hit || p.d >= L.get(hit).d)) hit = id;
  return hit;
}
const mark = id => { document.querySelectorAll('.over').forEach(e => e.classList.remove('over')); if (id) document.querySelector(`.n[data-id="${CSS.escape(id)}"],.box[data-box="${CSS.escape(id)}"]`)?.classList.add('over'); };
$('board').addEventListener('pointerdown', e => {
  if (e.button || e.target.closest('#tools,#back,#naming,[data-shut]')) return;
  if (naming) { finish(true); }
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { $('board').setPointerCapture(e.pointerId); } catch { /* 合図だけの試験 */ }
  if (pts.size === 2) { clearTimeout(act?.hold); const [a, b] = [...pts.values()]; drop(); act = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.z, w: world((a.x + b.x) / 2, (a.y + b.y) / 2) }; return; }
  if (pts.size > 2) return;
  const dot = e.target.closest('[data-dot]')?.dataset.dot, id = e.target.closest('[data-id]')?.dataset.id, link = e.target.closest('[data-link]')?.dataset.link;
  act = { type: dot ? 'link' : 'press', id: dot ?? id, link, x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
  // 指では、長押しで持ち上げる。すぐ動かした時は地図を動かす
  if (!dot && id) { if (e.pointerType === 'mouse') act.grab = true; else act.hold = setTimeout(() => { if (act?.type === 'press' && !act.moved) { lift(); navigator.vibrate?.(12); } }, 380); }
});
function lift() { act.type = 'carry'; act.el = [...document.querySelectorAll(`.n[data-id="${CSS.escape(act.id)}"],.box[data-box="${CSS.escape(act.id)}"]`)]; act.el.forEach(x => x.classList.add('held')); }
function drop() { act?.el?.forEach(x => { x.classList.remove('held'); x.style.transform = ''; }); mark(null); $('pull')?.setAttribute('d', ''); }
$('board').addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId) || !act) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (act.type === 'pinch') { const [a, b] = [...pts.values()]; if (!b) return; const r = $('board').getBoundingClientRect(); cam.z = Math.min(2.5, Math.max(.25, act.z * Math.hypot(a.x - b.x, a.y - b.y) / act.d)); cam.x = (a.x + b.x) / 2 - r.left - act.w.x * cam.z; cam.y = (a.y + b.y) / 2 - r.top - act.w.y * cam.z; return move(); }
  const dx = e.clientX - act.x, dy = e.clientY - act.y;
  if (!act.moved && Math.hypot(dx, dy) < 9) return;
  if (!act.moved) { act.moved = true; clearTimeout(act.hold); if (act.type === 'press' && act.grab) lift(); }
  if (act.type === 'press') { cam.x = act.cx + dx; cam.y = act.cy + dy; move(); }
  if (act.type === 'carry') { act.el.forEach(x => { x.style.transform = `translate(${dx / cam.z}px,${dy / cam.z}px)`; }); act.over = under(e.clientX, e.clientY, act.id); mark(act.over !== C.find(S, act.id).in ? act.over : null); }
  if (act.type === 'link') { const p = L.get(act.id), w = world(e.clientX, e.clientY); $('pull').setAttribute('d', `M${p.x + p.w / 2} ${p.y + p.h}L${w.x} ${w.y}`); act.over = under(e.clientX, e.clientY, act.id); mark(act.over); }
});
function up(e) {
  if (!pts.delete(e.pointerId) || !act) return; clearTimeout(act.hold);
  if (act.type === 'pinch') { if (!pts.size) act = null; tapAt = null; return; }
  const a = act; drop(); act = null;
  if (e.type === 'pointercancel') { if (later) draw(); later = false; return; }
  if (a.type === 'carry' && a.moved) {
    const n = C.find(S, a.id), p = L.get(a.id), x = p.x + (e.clientX - a.x) / cam.z, y = p.y + (e.clientY - a.y) / cam.z, into = a.over ?? null, q = into && L.get(into);
    const same = into === n.in;
    if (same || mine([{ kind: 'move', item: n.id, data: { in: into } }])) {
      if (q?.leaf) { place(n.id, P, HEAD + 6); } else place(n.id, x - (q?.x ?? 0), y - (q?.y ?? 0));
      if (!same) toast(into ? `「${C.find(S, into).title}」の中に入れました。` : '外に出しました。', ['戻す', undo]);
    }
    return draw();
  }
  if (a.type === 'link') {
    if (a.moved && a.over) { const key = `${a.id}|${a.over}`; if (mine([{ kind: 'link', item: a.id, data: { to: a.over } }])) toast(`「${C.find(S, a.id).title}」の次に「${C.find(S, a.over).title}」`, ['条件を書く', () => open('link', key)]); }
    else if (!a.moved) toast('この丸から次の項目まで線を引くと、順番になります。');
    return draw();
  }
  if (later) { draw(); later = false; }
  if (a.moved || a.type === 'carry') { tapAt = null; return; }
  if (a.link) return open('link', a.link);
  if (a.id) { tapAt = null; return open('item', a.id); }
  // 空いている所の2回目で、その場所に生やす。ここで焦点を当てないと、スマホのキーボードが開かない
  const now = performance.now();
  if (tapAt && now - tapAt.t < 380 && Math.hypot(e.clientX - tapAt.x, e.clientY - tapAt.y) < 30) { tapAt = null; grow(e.clientX, e.clientY); } else tapAt = { t: now, x: e.clientX, y: e.clientY };
}
for (const t of ['pointerup', 'pointercancel']) $('board').addEventListener(t, up);
// 指を離した後にブラウザーが作る「マウスの押し下げ」が、名前の欄から焦点を奪うのを止める
const own = e => !e.target.closest('#tools,#back,#naming,[data-shut]');
$('board').addEventListener('touchend', e => { if (own(e) && e.cancelable) e.preventDefault(); }, { passive: false });
$('board').addEventListener('mousedown', e => { if (own(e)) e.preventDefault(); });
$('board').addEventListener('wheel', e => { e.preventDefault(); const r = $('board').getBoundingClientRect(); zoom(Math.exp(-e.deltaY * .0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
$('board').addEventListener('contextmenu', e => e.preventDefault());
function zoom(k, x = $('board').clientWidth / 2, y = $('board').clientHeight / 2) { const z = Math.min(2.5, Math.max(.25, cam.z * k)); cam.x = x - (x - cam.x) * z / cam.z; cam.y = y - (y - cam.y) * z / cam.z; cam.z = z; move(); }
$('world').addEventListener('click', e => { const id = e.target.closest('[data-shut]')?.dataset.shut; if (id) { sp.shut[id] = true; keep.set('shut', sp.shut); draw(); } });
$('world').addEventListener('keydown', e => { const id = e.target.closest('.n')?.dataset.id; if (id && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open('item', id); } });
$('fit').onclick = fit; $('plus').onclick = () => zoom(1.25); $('minus').onclick = () => zoom(.8);

let naming = null;
function grow(cx, cy) {
  const w = world(cx, cy), r = $('board').getBoundingClientRect(); let into = under(cx, cy); while (into && L.get(into).leaf) into = C.find(S, into).in;
  const p = into ? L.get(into) : { x: 0, y: 0 }; naming = { into, x: w.x - W / 2 - p.x, y: w.y - H / 2 - p.y }; busy = true;
  const f = $('naming'), i = $('newname'); f.style.display = 'flex'; i.value = '';
  let sx = cx - r.left - 105, sy = cy - r.top - 22; const lim = r.height * .4;
  if (sy > lim && matchMedia('(pointer:coarse)').matches) { naming.up = sy - lim; cam.y -= sy - lim; sy = lim; move(); } // キーボードに隠れない所まで、地図ごと上げる。書き終えたら戻す
  f.style.left = `${Math.max(8, Math.min(r.width - 218, sx))}px`; f.style.top = `${Math.max(8, sy)}px`; i.focus({ preventScroll: true });
}
function finish(ok) {
  if (!naming) return; if (naming.up) { cam.y += naming.up; move(); } const t = $('newname').value.replace(/\s+/g, ' ').trim(), at = naming; naming = null; busy = false; $('naming').style.display = 'none'; $('newname').blur();
  if (ok && t) { const id = C.newId('k'); sp.pos[id] = { x: Math.round(at.x), y: Math.round(at.y) }; if (mine([{ kind: 'make', item: id, data: { title: t, in: at.into, kind: 'task' } }])) place(id, at.x, at.y); } else if (later) { later = false; draw(); }
}
$('naming').onsubmit = e => { e.preventDefault(); finish(true); };
$('newname').onblur = () => finish(true);
$('newname').onkeydown = e => { if (e.key === 'Escape') finish(false); };

/* ---------- 横の紙 ---------- */
function open(p, id) { $('toast').style.display = 'none'; if (p === 'item' || p === 'link') sel = id; panel = p; draw(); show(); $('body').scrollTop = 0; if (p === 'item') { const q = L.get(id), y = q && q.y * cam.z + cam.y; if (innerWidth < 860 && y > $('board').clientHeight * .22) { cam.y -= y - $('board').clientHeight * .08; move(); } } }
function shut() { panel = null; sel = null; $('side').classList.remove('on'); draw(); }
$('close').onclick = shut;
let span = 1, shift = 0; $('b-day').onclick = () => { shift = 0; open('day'); };
$('b-list').onclick = () => { if (!recalled) recall = { t: Date.now() }; open(recalled ? 'list' : 'recall'); };
$('b-out').onclick = () => open('out'); $('b-undo').onclick = undo;
const src = e => `${esc(e.by)}・${C.SURE[e.certainty]}・${e.source.type === 'screen' ? '画面操作' : `${C.SOURCE[e.source.type] ?? ''} ${esc(e.source.ref)}`}`;
const when = e => (e.happened.slice(0, 10) === V.day ? '今日' : C.md(e.happened));
const btn = (a, t, cls = '') => `<button data-a="${esc(a)}" class="${cls}">${esc(t)}</button>`;
const pick = (n, sub) => `<button class="pick" data-go="${esc(n.id)}">${esc(n.title)}<small>${esc(sub)}</small></button>`;
function show() {
  stalePanel = false; $('side').classList.add('on'); const [t, h] = ({ item, link, list, day: dayPage, recall: askFirst, compare, out: outPage, key: askKey })[panel](); $('title').textContent = t; $('body').innerHTML = h;
}
function item() {
  const n = C.find(S, sel), st = V.st.get(sel), l = n.last, o = C.options(S, n), hist = S.all.filter(e => e.item === sel).reverse(), idle = C.idle(n, V.day), d = C.due(S, n, V.day);
  const acts = st === 'done' ? [btn('reopen', 'まだ終わっていない')] : n.kind === 'habit' ? [n.did === V.day ? '' : btn('did', '今日やった', 'main')] : n.kind === 'wish' || n.kind === 'block' ? [] : o.length ? o.map(x => btn(`decide:${x}`, `「${x}」に決まった`, 'main')) : n.kind === 'wait' ? [btn('reply', '返事が来た', 'main'), btn('done', 'もう待たない')] : [btn('done', '終わった', 'main'), btn('ask', '相手に渡した')];
  const g = V.asks.filter(e => e.item === sel), [m] = n.maybe;
  return [n.title, `<div class="last"><span class="soft">最後の出来事</span><b>${esc(C.say(S, l))}</b>${esc(when(l))}${idle ? `（${idle}日前）` : ''}・${src(l)}${['chat', 'mail', 'calendar'].includes(l.source.type) ? '<p class="soft">出典はMuseが書いたもので、照合はしていません。</p>' : ''}${l.source.quote ? `<p class="soft">「${esc(l.source.quote)}」</p>` : ''}</div>
  <label>メモ<textarea id="f-note" rows="3" maxlength="5000" placeholder="考えたこと、気をつけること">${esc(n.note)}</textarea></label>
  <p>${C.STATE[st]}${n.kind === 'block' ? `。効く範囲は${esc(C.reach(S, n).name)}` : `。担当は${esc(C.charge(S, n).text || '未定')}${C.charge(S, n).from ? `（「${esc(C.charge(S, n).from.title)}」から）` : ''}`}${st === 'wait' ? `。${esc(n.who || '相手は未記入')}を${C.waited(S, n, V.day)}日${n.until ? `。${n.until.day ? `${C.wt(n.until.day)}まで待つ` : ''}${n.until.then ? `。来なければ「${esc(n.until.then)}」` : ''}` : ''}` : ''}${st === 'rest' ? (C.blockers(S, n).length ? `。先に${C.blockers(S, n).map(b => `「${esc(b.title)}」`).join('')}` : '。決まった日はまだ来ていない') : ''}${d && d.node !== n ? `。この先に「${esc(d.node.title)}」（${C.wt(d.date)}）` : ''}${n.checked && n.checked !== l ? `。最後に確かめたのは${C.md(n.checked.happened)}（${src(n.checked)}）` : ''}</p>
  ${g.map(e => `<div class="last"><span class="soft">Museの推測。まだ反映していません</span><b>${esc(C.say(S, e))}</b>${esc(e.source.ref)}<div class="row">${btn(`yes:${e.id}`, 'そう', 'main')}${btn(`no:${e.id}`, '違う')}</div></div>`).join('')}
  <div class="row">${acts.join('')}${btn('check', '今もこのまま')}</div>
  <h3>出来事</h3><div class="book">${hist.map(e => `<div class="${S.dead.has(e.id) ? 'dead' : ''}"><time>${C.md(e.happened)}</time><span>${esc(C.say(S, e))}<small>${src(e)}${S.dead.has(e.id) ? '・打ち消した' : S.late.has(e.id) ? '・後から届いた古い出来事なので、今の状態は変えていない' : ''}</small></span>${S.dead.has(e.id) || e.kind === 'make' ? '' : `<button data-a="void:${esc(e.id)}">打ち消す</button>`}</div>`).join('')}</div>
  <h3>決めてあること</h3>
  <label>名前<input id="f-name" value="${esc(n.title)}" maxlength="80"></label>
  <div class="two"><label>種類<select id="f-type">${Object.entries(C.TYPE).map(([k, v]) => `<option value="${k}" ${k === n.kind ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>待つ相手<input id="f-who" value="${esc(n.who)}"></label>
  <label>締切<input id="f-by" type="date" value="${n.by.slice(0, 10)}"></label><label>締切の時刻<input id="f-byt" type="time" value="${n.by.slice(11)}"></label>
  <label>${n.kind === 'block' ? '使えない日' : '決まった日'}<input id="f-on" type="date" value="${n.on[0]?.slice(0, 10) ?? ''}"></label><label>その時刻<input id="f-ont" value="${n.on[0]?.slice(11) ?? ''}" placeholder="16:00-17:00"></label>
  ${n.kind === 'wait' ? `<label>いつまで待つか<input id="f-ud" type="date" value="${n.until?.day.slice(0, 10) ?? ''}"></label><label>来なければ<input id="f-ut" value="${esc(n.until?.then)}" maxlength="80"></label>` : ''}${n.kind === 'block' ? `<label>毎週の曜日<input id="f-wd" value="${n.weekly ? n.weekly.week.map(i => '日月火水木金土'[i]).join('') : ''}" placeholder="土"></label><label>毎週の時刻<input id="f-wt" value="${n.weekly?.from ? n.weekly.from + (n.weekly.to && `-${n.weekly.to}`) : ''}" placeholder="10:00-12:00"></label>` : ''}
  <label>候補のはじめ<input id="f-ma" type="date" value="${m?.[0] ?? ''}"></label><label>候補のおわり<input id="f-mb" type="date" value="${m?.[1] ?? ''}"></label>
  <label>担当者<input id="f-owner" value="${esc(n.owner)}" placeholder="${esc(C.charge(S, n).text || '本人、未定、名前')}"></label><label>所要の幅（日）<input id="f-size" placeholder="2-5" value="${n.size ? n.size.join('-') : ''}"></label></div>
  ${n.on.length > 1 ? `<p class="soft">日は${esc(C.daysText(n.on))}。上の欄で書き換えると1つになります。</p>` : ''}${n.maybe.length > 1 ? `<p class="soft">候補は${esc(n.maybe.map(C.spanText).join('か'))}。上の欄で書き換えると1つになります。</p>` : ''}
  <div class="row">${btn('top', n.top ? '最優先の印を外す' : '最優先の印を付ける')}${sp.shut[n.id] ? btn('unfold', '中を開く') : ''}${n.in ? btn('outside', '外に出す') : ''}${btn('drop', 'やめる')}</div>`];
}
function link() {
  const [a, b] = sel.split('|'), l = S.links.find(x => x.from === a && x.to === b); if (!l) return ['線', '<p>この線は外れています。</p>'];
  return ['順番', `<p>「${esc(C.find(S, a).title)}」が終わったら「${esc(C.find(S, b).title)}」</p><label>この道に進む条件<input id="f-cond" value="${esc(l.when)}" placeholder="続ける" maxlength="40"></label><div class="row">${btn('cond:続ける', '続ける')}${btn('cond:抜ける', '抜ける')}${btn('cond:', '条件なし')}${btn('unlink', '線を外す')}</div><p class="soft">同じ項目から、条件の違う線を2本引くと分かれ道になります。</p>`];
}
const guess = e => (e.kind === 'make' ? `<div class="last"><span class="soft">Museの推測。まだ項目になっていません</span><b>${esc(e.data.title)}</b>${esc(e.source.ref)}<div class="row">${btn(`yes:${e.id}`, 'そう', 'main')}${btn(`no:${e.id}`, '違う')}</div></div>` : pick(C.find(S, e.item), `推測: ${C.say(S, e)}`));
const plus = n => `${C.charge(S, n).text ? `。担当 ${C.charge(S, n).text}` : ''}${n.until ? `。${n.until.day ? `${C.wt(n.until.day)}まで待つ` : ''}${n.until.then ? `。来なければ「${n.until.then}」` : ''}` : ''}`;
// 今日か、今日から7日の枠。全体の一覧とは別に、その中で重なるもの、待つもの、決めることだけを見せる
function dayPage() {
  const wide = span || C.horizon(S, V.day), start = C.addDays(V.day, shift * wide), f = C.frame(S, start, wide, V), sec = (t, xs) => (xs.length ? `<h3>${t}</h3>${xs.join('')}` : ''), what = { on: '予定', by: '締切', block: '使えない時間' }, name = d => `${C.md(d)}（${'日月火水木金土'[new Date(d).getUTCDay()]}）`;
  const who = n => { const c = C.charge(S, n); return c.side === 'theirs' ? `・${c.text}` : c.side === 'unset' && n.kind !== 'block' ? '・担当未定' : ''; };
  const body = `${meName()}${wide > 14 ? axis(f, start, wide) : f.days.map(d => sec(name(d.date), [...d.rows.map(r => `<div class="slot"><time>${esc(r.time || '時刻なし')}</time>${pick(r.n, what[r.what] + who(r.n))}</div>`), ...(d.mins ? [`<p class="soft">予定は合わせて${Math.floor(d.mins / 60) ? `${Math.floor(d.mins / 60)}時間` : ''}${d.mins % 60 ? `${d.mins % 60}分` : ''}</p>`] : []), ...d.over.map(([a, b]) => `<p class="hit2">重なり: ${esc(a.title)}と${esc(b.title)}</p>`)])).join('')}
  ${sec('使えない時間が効くところ', V.limits.filter(l => l.hits.some(h => C.dayOf(h.to) >= f.day && C.dayOf(h.to) <= f.last)).map(limit))}
  ${sec('待ち', f.waits.map(w => pick(w.n, `${w.who} ${w.days}日${plus(w.n)}`)))}${sec('決めること', f.decide.map(x => pick(x.n, x.text)))}${sec('この枠に締切がかかっていて、今できること', f.work.map(x => pick(x.n, x.why)))}${sec('ほかの人の番', f.theirs.map(theirs))}${sec('担当が決まっていない', f.unset.map(x => pick(x.n, x.why)))}`;
  const title = wide === 1 ? `${shift ? '' : '今日 '}${name(start)}` : `${C.md(start)}〜${wide > 300 ? `${f.last.slice(0, 4)}/` : ''}${C.md(f.last)}`;
  return [title, `<div class="scale">${[[1, '1日'], [7, '7日'], [30, '30日'], [0, '締切まで']].map(([n, t]) => `<button data-a="span:${n}" class="${n === span ? 'main' : ''}" aria-pressed="${n === span}">${t}</button>`).join('')}</div>${span ? `<div class="row">${btn('shift:-1', '前へ')}${btn('shift:1', '次へ')}${shift ? btn('shift:0', '今日へ') : ''}</div>` : ''}${body.trim() || '<p>この枠にかかるものはありません。</p>'}<p class="soft">枠の外に、待ち${f.rest.waits}件、確かめること${f.rest.asks}件。</p>`];
}
const theirs = x => pick(x.n, `${x.who}。${x.why}${x.next.length ? `。終わると「${x.next.map(n => n.title).join('」「')}」へ` : ''}`);
const limit = l => pick(l.n, `${caption(l.n)}。効く範囲は${l.scope}${l.hits.map(x => `。「${x.n.title}」は${C.wt(x.to)}まで使える日が${x.free}/${x.all}日`).join('')}`);
// 長さが見える1枚。棒は、始められる日から締切まで。斜線は、全部に効く使えない日
function axis(f, start, wide) {
  const at = d => Math.max(0, Math.min(100, C.gap(start, C.dayOf(d)) / wide * 100)), ticks = []; let last = -99;
  for (let i = 0; i < wide; i++) { const d = C.addDays(start, i); if ((wide > 60 ? d.endsWith('-01') : new Date(d).getUTCDay() === 1) && i - last > wide / 7) { ticks.push(d); last = i; } }
  const no = Array.from({ length: wide }, (_, i) => C.addDays(start, i)).filter(d => V.blocks.some(b => C.reach(S, b).name === '全部' && (b.on.includes(d) || (b.weekly && !b.weekly.from && b.weekly.week.includes(new Date(d).getUTCDay())))));
  if (!f.bars.length) return '';
  return `<h3>日付のあるもの ${f.bars.length}件</h3><div class="axis">${ticks.map(d => `<span class="tick" style="left:${at(d)}%">${C.md(d)}</span>`).join('')}${no.map(d => `<span class="no" style="left:${at(d)}%;width:${100 / wide}%"></span>`).join('')}${f.bars.map(x => `<button class="bar ${x.soft ? 'soft' : ''} ${x.who.side === 'theirs' ? 'side' : ''}" data-go="${esc(x.n.id)}">${esc(x.n.title)}<small>${x.left > 300 ? `${x.to.slice(0, 4)}/` : ''}${C.wt(x.to)}${x.soft ? 'の候補' : x.n.by ? 'まで' : ''}。${x.left < 0 ? `${-x.left}日過ぎ` : `あと${x.left}日`}${x.by.size ? `、使える日${x.free}日` : ''}${x.who.side === 'theirs' ? `。${esc(x.who.text)}` : x.who.side === 'unset' ? '。担当未定' : ''}</small><i style="--a:${at(x.from)}%;--b:${Math.min(100, at(x.to) + 100 / wide)}%"></i></button>`).join('')}</div>${f.beyond ? `<p class="soft">この先の締切が、ほかに${f.beyond}件。</p>` : ''}`;
}
// 担当に出てくる名前のどれが本人かを、1度だけ押して決める
function meName() {
  const xs = S.me.set ? [] : [...new Set(S.nodes.flatMap(n => C.owners(n.owner)).filter(o => o !== '本人' && o !== '未定'))];
  return xs.length ? `<div class="last"><b>この中に、あなたの名前はありますか</b>決めるまで、全員をほかの人として扱います。<div class="row">${xs.slice(0, 6).map(x => btn(`me:${x}`, x)).join('')}${btn('me:', 'ない')}</div></div>` : '';
}
function list() {
  const sec = (t, xs) => (xs.length ? `<h3>${t}</h3>${xs.join('')}` : ''), v = V;
  return ['一覧', `<p class="soft">並びは日付と印から決めた情報で、勧めではありません。</p>
  ${meName()}${sec(`今できること ${v.now.length}件`, v.now.slice(0, 8).map(x => pick(x.n, x.why)))}
  ${sec('ほかの人の番', v.theirs.map(theirs))}${sec('担当が決まっていない', v.unset.map(x => pick(x.n, x.why)))}
  ${sec('待ち', v.waits.map(x => pick(x.n, `${x.who} ${x.days}日${plus(x.n)}。最後は${C.say(S, x.n.last)}（${x.n.last.source.ref}）`)))}
  ${sec('確かめること', v.asks.map(guess))}
  ${sec('決まった予定が同じ日', v.clash.map(c => `<p><b>${C.md(c.date)}</b> ${esc(c.items.map(n => n.title).join('、'))}</p>`))}
  ${sec('予定と候補が同じ日', v.soft.map(c => `<p><b>${C.md(c.date)}</b> 予定は${esc(c.on.map(n => n.title).join('、'))}。候補は${esc(c.maybe.map(n => n.title).join('、'))}</p>`))}
  ${sec('締切が同じ日', v.dues.map(c => `<p><b>${C.md(c.date)}</b> ${esc(c.items.map(n => n.title).join('、'))}</p>`))}
  ${sec('分かれ目', v.forks.map(f => pick(f.n, f.options.map(o => `${o.name}なら${o.to.join('、')}`).join('。'))))}
  ${sec('習慣', v.habits.map(h => pick(h.n, h.did ? '今日やった' : '今日はまだ')))}
  ${sec('使えない時間', v.limits.map(limit))}
  ${sec('点検', v.found.filter(f => !/同じ日/.test(f.title)).slice(0, 12).map(f => pick(f.n, `${f.title}。${f.text}`)))}
  <div class="row">${btn('again', '思い出してから見る')}</div>`];
}
const Q = ['今やること、上から3つ', '誰の返事を待っているか、何日か', '予定が重なっている日'];
function askFirst() { return ['見る前に、思い出す', `<p>合っていなくて大丈夫です。飛ばしても構いません。</p>${Q.map((q, i) => `<label>${q}<input id="q${i}" autocomplete="off"></label>`).join('')}<div class="row">${btn('answer', '記録と比べる', 'main')}${btn('skip', '飛ばして一覧へ')}</div>`]; }
function compare() {
  const r = recall; return ['思い出した答えと、記録', `${Q.map((q, i) => `<div class="ans"><b>${q}</b><p>自分: ${esc(r.answers[i] || '空欄')}</p><p>記録: ${esc(r.record[i])}</p><div class="row">${['合っていた', '違った', '記録の方が古い'].map(x => `<button data-a="judge:${i}:${x}" aria-pressed="${r.verdicts[i] === x}">${x}</button>`).join('')}</div></div>`).join('')}<p class="soft">かかった時間は${Math.round(r.ms / 1000)}秒。答えはAcasicに残り、後で比べられます。</p><div class="row">${btn('list', '一覧へ', 'main')}</div>`];
}
const saveRecall = () => book.recall({ id: recall.id, at: recall.at, ms: recall.ms, answers: recall.answers, record: recall.record, verdicts: recall.verdicts.map(v => v ?? ''), seq: S.seq });
function text() {
  const out = [`Acasic　${V.day}`, ''], walk = (n, d) => { out.push(`${'　'.repeat(d)}・${n.title}（${caption(n)}）`); C.inside(S, n.id).forEach(k => walk(k, d + 1)); };
  S.nodes.filter(n => !n.in).forEach(n => walk(n, 0)); out.push('', '順番'); S.links.forEach(l => out.push(`・${C.find(S, l.from).title} → ${C.find(S, l.to).title}${l.when ? `（${l.when}場合）` : ''}`));
  out.push('', '出来事'); S.all.forEach(e => out.push(`${e.happened} ${e.by} ${S.all.find(x => x.kind === 'make' && x.item === e.item)?.data.title ?? ''} ${C.say(S, e)}［${C.SURE[e.certainty]}、${C.SOURCE[e.source.type] ?? ''} ${e.source.ref}］${S.dead.has(e.id) ? '（打ち消した）' : ''}`)); return out.join('\n');
}
function outPage() {
  return ['記録', `<p>全項目と全出来事を書き出せます。道具がなくても読めます。</p><div class="row">${btn('o-text', '文章で保存', 'main')}${btn('o-json', 'JSONで保存')}${btn('o-copy', '文章を写す')}</div>
  <div id="measure">${measured()}</div>
  <h3>出来事（新しい順）</h3><div class="book">${[...S.all].reverse().slice(0, 60).map(e => `<div class="${S.dead.has(e.id) ? 'dead' : ''}"><time>${C.md(e.happened)}</time><span>${esc(C.find(S, e.item)?.title ?? '')} ${esc(C.say(S, e))}<small>${src(e)}</small></span></div>`).join('')}</div>${S.all.length > 60 ? `<p class="soft">ほか${S.all.length - 60}件は、書き出しに入ります。</p>` : ''}
  <h3>自分の名前</h3><div class="two"><label>見せる名前<input id="f-me" value="${esc(S.me.show)}" maxlength="20"></label><label>別の書き方<input id="f-names" value="${esc(S.me.names.join('、'))}" placeholder="、で区切る"></label></div><p class="soft">担当、題名、履歴に出る自分の名前が、見せる名前に揃います。原文は変わりません。</p>
  <h3>つなぐ</h3><p class="soft">リンクを知っている人は、中身を読んで変えられます。</p><div class="row">${btn('l-muse', 'Museに渡すリンクを写す')}${btn('l-screen', '別の端末で開くリンクを写す')}${btn('forget', 'この端末から消す')}</div>`];
}
// 思い出した答えの記録。道具が想起を弱めていないかを、自分で見るための数
let past = null;
function measured() {
  if (!past) { book.recalls().then(l => { past = l ?? []; if ($('measure')) $('measure').innerHTML = measured(); }); return ''; }
  if (!past.length) return '<h3>思い出した記録</h3><p class="soft">まだありません。一覧を開く前に答えると残ります。</p>';
  const weeks = new Map(); for (const p of past) { const w = C.addDays(p.at.slice(0, 10), -((new Date(p.at.slice(0, 10)).getUTCDay() + 6) % 7)); weeks.set(w, [...(weeks.get(w) ?? []), p]); }
  return `<h3>思い出した記録</h3>${[...weeks].slice(-8).reverse().map(([w, ps]) => { const v = ps.flatMap(p => p.verdicts).filter(Boolean), ms = ps.map(p => p.ms).sort((a, b) => a - b)[ps.length >> 1]; return `<p>${C.md(w)}の週: ${ps.length}回。合っていた${v.filter(x => x === '合っていた').length}、違った${v.filter(x => x === '違った').length}、記録の方が古い${v.filter(x => x === '記録の方が古い').length}。真ん中の時間は${Math.round(ms / 1000)}秒</p>`; }).join('')}<p class="soft">これまでに打ち消した出来事は${S.dead.size}件。</p>`;
}
function save(name, data, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
function askKey() { return ['リンクで開く', `<p>Macに出たリンクかQRで開くと、すぐ使えます。リンクを写してある時は、ここに貼っても開きます。</p><form id="keyform"><label>リンク<input id="f-key" autocomplete="off" autocapitalize="off" spellcheck="false" required></label><div class="row"><button class="main">開く</button></div></form>`]; }
const copy = t => navigator.clipboard.writeText(t).then(() => toast('写しました。'), () => toast('写せませんでした。'));

$('body').addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) { const id = g.dataset.go; open('item', id); go(id); return; }
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return; const i = a.indexOf(':'), k = i < 0 ? a : a.slice(0, i), x = i < 0 ? '' : a.slice(i + 1);
  const one = (kind, data) => mine([{ kind, item: sel, data }]), n = C.find(S, sel);
  if (panel === 'item' && document.activeElement?.blur) document.activeElement.blur();
  if (['done', 'reopen', 'did', 'reply', 'check'].includes(k)) one(k);
  else if (k === 'ask') { if (!$('f-who').value.trim()) { $('f-who').focus(); toast('待つ相手を書いてから、もう一度押してください。'); } else one('ask', { who: $('f-who').value.trim() }); }
  else if (k === 'decide') one('decide', { result: x });
  else if (k === 'void') mine([{ kind: 'void', item: sel, data: { ids: [x] } }]);
  else if (k === 'span') { span = +x; shift = 0; show(); }
  else if (k === 'shift') { shift = +x ? shift + +x : 0; show(); }
  else if (k === 'me') mine([{ kind: 'me', data: { show: '本人', names: x ? [x] : [] } }]);
  else if (k === 'yes') mine([{ kind: 'settle', item: S.guesses.find(g => g.id === x)?.item ?? sel, data: { of: x, ok: true } }]);
  else if (k === 'no') mine([{ kind: 'settle', item: S.guesses.find(g => g.id === x)?.item ?? sel, data: { of: x, ok: false } }]);
  else if (k === 'top') one('top', { yes: !n.top });
  else if (k === 'drop') { const t = n.title; if (one('drop', {})) toast(`「${t}」をやめました。`, ['戻す', undo]); }
  else if (k === 'outside') { unplace(sel); one('move', { in: C.find(S, n.in)?.in ?? null }); }
  else if (k === 'unfold') { delete sp.shut[sel]; keep.set('shut', sp.shut); draw(); show(); }
  else if (k === 'cond' || k === 'unlink') { const [f, to] = sel.split('|'); mine([{ kind: k === 'cond' ? 'link' : 'unlink', item: f, data: k === 'cond' ? { to, when: x } : { to } }]); if (k === 'unlink') shut(); }
  else if (k === 'answer') { recall = { ...recall, id: C.newId('r'), at: C.stamp(), ms: Date.now() - recall.t, answers: Q.map((_, i) => $(`q${i}`).value.trim()), verdicts: [null, null, null], record: [V.now.slice(0, 3).map(x => `${x.n.title}（${x.why}）`).join('、') || 'なし', V.waits.map(x => `${x.who} ${x.days}日`).join('、') || 'なし', V.clash.map(c => `${C.md(c.date)}（${c.items.map(n => n.title).join('、')}）`).join('、') || 'なし'] }; recalled = true; saveRecall(); document.activeElement.blur(); open('compare'); }
  else if (k === 'skip' || k === 'list') { recalled = true; open('list'); }
  else if (k === 'again') { recall = { t: Date.now() }; open('recall'); }
  else if (k === 'judge') { const j = +x[0]; recall.verdicts[j] = x.slice(2); saveRecall(); show(); }
  else if (k === 'o-copy') copy(text());
  else if (k === 'o-text') save(`acasic-${V.day}.txt`, text(), 'text/plain;charset=utf-8'); else if (k === 'o-json') save(`acasic-${V.day}.json`, JSON.stringify({ v: 1, events: sp.ev, layout: sp.pos }, null, 1), 'application/json');
  else if (k === 'l-muse') copy(book.links().muse); else if (k === 'l-screen') copy(book.links().screen);
  else if (k === 'forget') { if (book.waiting()) toast(`まだ送れていない変更が${book.waiting()}件あります。つながってから消してください。`); else { book.forget(); location.reload(); } }
});
$('body').addEventListener('submit', e => { e.preventDefault(); const k = $('f-key').value.trim(); if (k) { $('toast').style.display = 'none'; panel = null; $('side').classList.remove('on'); book.use(k); } });
$('body').addEventListener('change', e => {
  const i = e.target.id, v = e.target.value.trim(); if (i === 'f-cond') { const [f, to] = sel.split('|'); return mine([{ kind: 'link', item: f, data: { to, when: v } }]); }
  if (i === 'f-me' || i === 'f-names') return mine([{ kind: 'me', data: { show: $('f-me').value.trim() || '本人', names: C.owners($('f-names').value) } }]);
  if (panel !== 'item') return; const one = (kind, data) => mine([{ kind, item: sel, data }]);
  if (i === 'f-note') one('note', { text: v });
  if (i === 'f-name' && v) one('name', { title: v });
  if (i === 'f-type') one('type', { kind: v, who: $('f-who').value.trim() });
  if (i === 'f-who' && C.find(S, sel).kind === 'wait') one('type', { kind: 'wait', who: v });
  const join = (d, t) => (d ? d + (t && `T${t}`) : ''), of = i => $(i).value.trim();
  if (i === 'f-by' || (i === 'f-byt' && of('f-by'))) one('by', { day: join(of('f-by'), of('f-byt')) });
  if (i === 'f-on' || (i === 'f-ont' && of('f-on'))) one('on', { days: of('f-on') ? [join(of('f-on'), of('f-ont'))] : [] });
  if (i === 'f-ud' || i === 'f-ut') one('until', { day: of('f-ud'), then: of('f-ut') });
  if (i === 'f-wd' || (i === 'f-wt' && of('f-wd'))) { const [from = '', to = ''] = of('f-wt').split('-'); one('weekly', { week: [...of('f-wd')].map(c => '日月火水木金土'.indexOf(c)), from, to }); }
  if (i === 'f-owner') one('owner', { who: v });
  if (i === 'f-ma' || i === 'f-mb') { const a = $('f-ma').value, b = $('f-mb').value; if (a && b && a > b) return toast('候補のおわりが、はじめより前です。'); one('maybe', { spans: a || b ? [[a, b]] : [] }); }
  if (i === 'f-size') { const m = /^(\d+)\s*[-〜~]\s*(\d+)$/.exec(v); if (v && !m) return toast('「2-5」のように書いてください。'); one('size', { days: m ? [+m[1], +m[2]] : null }); }
});
$('body').addEventListener('focusout', () => setTimeout(() => { if (stalePanel && panel && !(/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) && $('side').contains(document.activeElement))) show(); }, 0));

let quiet;
function toast(t, a) { const el = $('toast'); el.innerHTML = `<span></span>${a ? '<button></button>' : ''}`; el.firstChild.textContent = t; if (a) { el.lastChild.textContent = a[0]; el.lastChild.onclick = () => { el.style.display = 'none'; a[1](); }; } el.style.display = 'flex'; clearTimeout(quiet); quiet = setTimeout(() => { el.style.display = 'none'; }, 6000); }

/* ---------- Acasicとつなぐ ---------- */
function lastSeen() {
  const e = [...S.all].reverse().find(e => e.source.type === 'screen' && C.find(S, e.item)), b = $('back'); b.hidden = !e; if (!e) return;
  b.textContent = `前に触ったのは「${C.find(S, e.item).title}」。${C.say(S, e)}`; b.onclick = () => { b.hidden = true; open('item', e.item); go(e.item); };
}
let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; if (!naming) { draw(); fit(); } } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && V.day !== day()) refresh(); });
setInterval(() => { if (V.day !== day()) refresh(); }, 60000);

const book = remote({
  // 初めは手元の写しをすぐ見せ、届いた分だけを足す
  got(ev, pos) { sp.ev = ev; sp.pos = pos; refresh(); if (fresh && S.nodes.length) { fresh = false; fit(); lastSeen(); } },
  key(message) { if (panel !== 'key') open('key'); if (message) toast(message); },
  state(text) { $('net').textContent = text; },
  refused(message) { toast(message); },
});
refresh(); book.start();
