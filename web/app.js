import * as C from './core.js';
import {remote} from './remote.js';
const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const W = 168;
const H = 76;
const G = 46;
const P = 14;
const HEAD = 44;
const keep = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(k));
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* 無くても動く */
    }
  },
};
const sp = {ev: [], pos: {}, shut: keep.get('shut') ?? {}, auto: {}};
let S = C.build([]);
let V = C.view(S);
let L = new Map();
let cam = {x: 0, y: 0, z: 1};
let sel = null;
let panel = null;
let tab = 'todo';
let root = null;
let busy = false;
let later = false;
let fitted = false;
const folds = new Set();
const day = () => C.today();

/* ---------- 積む ---------- */
// 画面の操作は、それ自体が出典になる。先に手元へ積んで見せ、Acasicへ送る
function mine(ops) {
  const batch = C.newId('p');
  const happened = C.stamp();
  const r = C.add(
    sp.ev,
    ops,
    {
      by: '本人',
      certainty: 'said',
      source: {type: 'screen', ref: '画面操作'},
      happened,
    },
    {batch, start: S},
  );
  if (!r.ok) {
    toast(r.message);
    return false;
  }
  fitted = true;
  sp.ev = [...sp.ev, ...r.events];
  book.add({batch, ops, happened, events: r.events});
  refresh();
  // 何をしたかを毎回言い、その場で戻せるようにする
  const e = r.events.at(-1);
  const n = C.find(S, e.item);
  if (ops[0].kind !== 'void') {
    toast(`${n ? `「${n.title}」 ` : ''}${C.say(S, e)}`, ['戻す', undo]);
  }
  return true;
}
function place(id, x, y) {
  sp.pos[id] = {x: Math.round(x), y: Math.round(y)};
  book.place(id, sp.pos[id]);
}
const unplace = (id) => {
  delete sp.pos[id];
  delete sp.auto[id];
  book.place(id, null);
};
function undo() {
  const u = C.undoable(S, 'me');
  if (!u.ok) {
    return toast(u.message);
  }
  if (mine([{kind: 'void', data: {ids: u.ids}}])) {
    toast(`「${C.say(S, u.last)}」を打ち消しました。`);
  }
}

/* ---------- 並べる ---------- */
function layout() {
  const at = new Map();
  const cols = Math.max(1, Math.floor($('board').clientWidth / 410));
  const leaf = (n) => !C.inside(S, n.id).length || sp.shut[n.id];
  function size(n) {
    if (leaf(n)) {
      return {w: W, h: H};
    }
    const kids = C.inside(S, n.id);
    const r = flow(kids, n.id);
    return {w: Math.max(W * 2 + 16 + P * 2, r.w + P), h: r.h + P};
  }
  function flow(kids, parent) {
    const sz = new Map(kids.map((k) => [k.id, size(k)]));
    const xy = new Map();
    const root = !parent;
    const x0 = root ? 0 : P;
    const y0 = root ? 0 : HEAD + 6;
    const fixed = kids.filter(
      (k) => sp.pos[k.id] || (leaf(k) && sp.auto[k.id]?.in === parent && !root),
    );
    const rest = kids.filter((k) => !fixed.includes(k));
    for (const k of fixed) {
      const p = sp.pos[k.id] ?? sp.auto[k.id];
      xy.set(
        k.id,
        root ? {x: p.x, y: p.y} : {x: Math.max(P, p.x), y: Math.max(y0, p.y)},
      );
    }
    const bottom = fixed.length
      ? Math.max(...fixed.map((k) => xy.get(k.id).y + sz.get(k.id).h)) + G
      : y0;
    if (root) {
      const col = Array(cols).fill(rest.length && fixed.length ? bottom : 0);
      const wide = 2 * W + 16 + 2 * P + 22;
      for (const k of [...rest].sort((a, b) => leaf(a) - leaf(b))) {
        const i = col.indexOf(Math.min(...col));
        xy.set(k.id, {x: i * wide, y: col[i]});
        col[i] += sz.get(k.id).h + 22;
      }
    } else {
      const lv = new Map();
      const rank = (k, trail = []) => {
        if (lv.has(k.id)) {
          return lv.get(k.id);
        }
        if (trail.includes(k.id)) {
          return 0;
        }
        const v =
          Math.max(
            -1,
            ...S.links
              .filter((l) => l.to === k.id && kids.some((m) => m.id === l.from))
              .map((l) => rank(C.find(S, l.from), [...trail, k.id])),
          ) + 1;
        lv.set(k.id, v);
        return v;
      };
      rest.forEach((k) => rank(k));
      let y = bottom;
      for (const v of [...new Set(rest.map((k) => lv.get(k.id)))].sort(
        (a, b) => a - b,
      )) {
        let x = x0;
        let tall = 0;
        for (const k of rest.filter((k) => lv.get(k.id) === v)) {
          const z = sz.get(k.id);
          if (x > x0 && x + z.w > x0 + 2 * W + 16) {
            x = x0;
            y += tall + G;
            tall = 0;
          }
          xy.set(k.id, {x, y});
          if (leaf(k)) {
            sp.auto[k.id] = {in: parent, x, y};
          }
          x += z.w + 16;
          tall = Math.max(tall, z.h);
        }
        y += tall + G;
      }
    }
    for (const k of kids) {
      at.set(k.id, {...xy.get(k.id), ...sz.get(k.id), leaf: leaf(k), parent});
    }
    return {
      w: Math.max(0, ...kids.map((k) => xy.get(k.id).x + sz.get(k.id).w)),
      h: Math.max(y0, ...kids.map((k) => xy.get(k.id).y + sz.get(k.id).h)),
    };
  }
  flow(
    S.nodes.filter((n) => !n.in),
    null,
  );
  const abs = new Map();
  const go = (n, x, y, d) => {
    const p = at.get(n.id);
    const q = {...p, x: x + p.x, y: y + p.y, d};
    abs.set(n.id, q);
    if (!p.leaf) {
      C.inside(S, n.id).forEach((k) => go(k, q.x, q.y, d + 1));
    }
  };
  S.nodes.filter((n) => !n.in).forEach((n) => go(n, 0, 0, 0));
  return abs;
}
const shown = (id) => {
  let n = C.find(S, id);
  while (n && !L.has(n.id)) {
    n = C.find(S, n.in);
  }
  return n?.id;
};
const hue = (n) => {
  const st = V.st.get(n.id);
  const old =
    ['ready', 'theirs', 'unset', 'wait'].includes(st) &&
    C.idle(n, V.day) >= C.LIMIT.stale;
  return {st, old};
};
function caption(n) {
  const {st, old} = hue(n);
  const kids = C.inside(S, n.id);
  const out = [];
  if (kids.length) {
    const all = C.below(S, n.id);
    return `中に${all.length}件、今できる${all.filter((k) => V.st.get(k.id) === 'ready').length}件`;
  }
  out.push(
    st === 'wait'
      ? `${n.who || '相手'} ${C.waited(S, n, V.day)}日`
      : st === 'habit'
        ? n.did === V.day
          ? '今日やった'
          : '習慣'
        : st === 'block'
          ? [
              n.on.length && C.daysText(n.on),
              n.weekly && C.weeklyText(n.weekly),
            ]
              .filter(Boolean)
              .join('、') || C.STATE.block
          : st === 'done' && n.result
            ? `${n.result}に決まった`
            : st === 'theirs'
              ? `${C.charge(S, n).text}の番`
              : st === 'unset'
                ? '担当未定'
                : C.STATE[st],
  );
  if (n.on.length && st !== 'done' && st !== 'block') {
    out.push(C.daysText(n.on));
  } else if (n.by && st !== 'done') {
    out.push(`${C.wt(n.by)}まで`);
  } else if (n.maybe.length && st !== 'done') {
    out.push('候補あり');
  }
  if (old) {
    out.push(`${C.idle(n, V.day)}日前`);
  }
  return out.join('・');
}
function draw() {
  if (tab !== 'map') {
    return;
  }
  L = layout();
  let boxes = '';
  let ns = '';
  let ps = '';
  let tags = '';
  let dots = '';
  for (const [id, p] of L) {
    const n = C.find(S, id);
    const {st, old} = hue(n);
    const css = `left:${p.x}px;top:${p.y}px`;
    if (p.leaf) {
      ns += `<div class="n ${st} ${old ? 'old' : ''} ${n.top ? 'top' : ''} ${sel === id ? 'sel' : ''}" data-id="${esc(id)}" tabindex="0" role="button" style="${css}"><b>${esc(n.title)}</b><small>${esc(caption(n))}</small></div>`;
      dots += `<div class="dot" data-dot="${esc(id)}" style="left:${p.x + W / 2 - 22}px;top:${p.y + H - 16}px"></div>`;
    } else {
      boxes += `<div class="box ${p.d % 2 ? 'deep' : ''} ${sel === id ? 'sel' : ''}" data-box="${esc(id)}" style="${css};width:${p.w}px;height:${p.h}px"><div data-id="${esc(id)}"><b>${esc(n.title)}</b><small>${n.top ? '最優先' : ''}</small><button data-shut="${esc(id)}">たたむ</button></div></div>`;
    }
  }
  const done = new Set();
  for (const l of S.links) {
    const a = shown(l.from);
    const b = shown(l.to);
    if (!a || !b || a === b || done.has(a + b + l.when)) {
      continue;
    }
    done.add(a + b + l.when);
    const p = L.get(a);
    const q = L.get(b);
    const x1 = p.x + p.w / 2;
    const y1 = p.y + p.h;
    const x2 = q.x + q.w / 2;
    const y2 = q.y - 3;
    const k = Math.max(20, Math.abs(y2 - y1) / 2);
    const d = `M${x1} ${y1}C${x1} ${y1 + k} ${x2} ${y2 - k} ${x2} ${y2}`;
    const off = C.isOff(S, C.find(S, l.to));
    ps += `<path class="l ${off ? 'off' : ''}" d="${d}" marker-end="url(#ar)"/><path class="hit" data-link="${esc(l.from)}|${esc(l.to)}" d="${d}"/>`;
    if (l.when) {
      tags += `<div class="tag" style="left:${(x1 + x2) / 2}px;top:${(y1 + y2) / 2}px">${esc(l.when)}</div>`;
    }
  }
  $('world').innerHTML =
    `${boxes}<svg width="1" height="1"><defs><marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8Z" fill="var(--line)"/></marker></defs>${ps}<path id="pull" class="l"/></svg>${ns}${dots}${tags}`;
  $('hint').hidden = S.nodes.length > 0;
  $('hint').innerHTML =
    `まだ何もありません<small>下の「＋ 追加」で入れるか、空いている所を2回続けて押します。</small>`;
  move();
}
// 引いた時は、文字の方を大きくして読めるようにする
const move = () => {
  const k = Math.min(1.9, Math.max(1, 0.8 / cam.z));
  $('world').style.setProperty('--k', k);
  $('world').classList.toggle('far', k > 1.25);
  $('world').style.transform =
    `translate(${cam.x}px,${cam.y}px) scale(${cam.z})`;
};
function fit(whole = false) {
  const b = $('board');
  const v = [...L.values()];
  if (!v.length) {
    cam = {x: 0, y: 0, z: 1};
    return move();
  }
  const x0 = Math.min(...v.map((p) => p.x));
  const y0 = Math.min(...v.map((p) => p.y));
  const w = Math.max(...v.map((p) => p.x + p.w)) - x0;
  const h = Math.max(...v.map((p) => p.y + p.h)) - y0;
  const z = Math.max(
    0.35,
    Math.min(
      1.1,
      (b.clientWidth - 20) / w,
      whole ? (b.clientHeight - 24) / h : 9,
    ),
  );
  cam = {
    z,
    x: Math.max(10, (b.clientWidth - w * z) / 2) - x0 * z,
    y: 12 - y0 * z,
  };
  move();
}
function go(id) {
  let open = false;
  for (const p of C.around(S, id)) {
    if (sp.shut[p.id]) {
      delete sp.shut[p.id];
      open = true;
    }
  }
  if (open) {
    draw();
  }
  if (tab !== 'map') {
    return;
  }
  const p = L.get(id);
  const b = $('board');
  const low = innerWidth < 860 && panel ? 0.16 : 0.45;
  if (!p) {
    return;
  }
  cam.z = Math.max(cam.z, 0.8);
  cam.x = b.clientWidth / 2 - (p.x + Math.min(p.w, 340) / 2) * cam.z;
  cam.y = b.clientHeight * low - (p.y + 38) * cam.z;
  move();
}
function refresh() {
  S = C.build(sp.ev);
  V = C.view(S, day());
  if (sel && !sel.includes('|') && !C.find(S, sel)) {
    sel = null;
    if (panel === 'item') {
      shut();
    }
  }
  if (!act && !busy) {
    draw();
  } else {
    later = true;
  }
  if (!busy) {
    page();
  }
  if (panel) {
    if (
      $('side').contains(document.activeElement) &&
      /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
    ) {
      stalePanel = true;
    } else {
      show();
    }
  }
}
let stalePanel = false;
let act = null;

/* ---------- 触る ---------- */
const pts = new Map();
let tapAt = null;
const world = (x, y) => {
  const r = $('board').getBoundingClientRect();
  return {x: (x - r.left - cam.x) / cam.z, y: (y - r.top - cam.y) / cam.z};
};
function under(x, y, skip) {
  const w = world(x, y);
  let hit = null;
  const no = skip
    ? new Set([skip, ...C.below(S, skip).map((n) => n.id)])
    : new Set();
  for (const [id, p] of L) {
    if (
      !no.has(id) &&
      w.x >= p.x &&
      w.x <= p.x + p.w &&
      w.y >= p.y &&
      w.y <= p.y + p.h &&
      (!hit || p.d >= L.get(hit).d)
    ) {
      hit = id;
    }
  }
  return hit;
}
const mark = (id) => {
  document.querySelectorAll('.over').forEach((e) => e.classList.remove('over'));
  if (id) {
    document
      .querySelector(
        `.n[data-id="${CSS.escape(id)}"],.box[data-box="${CSS.escape(id)}"]`,
      )
      ?.classList.add('over');
  }
};
$('board').addEventListener('pointerdown', (e) => {
  if (e.button || e.target.closest('#tools,#naming,[data-shut]')) {
    return;
  }
  if (naming) {
    finish(true);
  }
  pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
  try {
    $('board').setPointerCapture(e.pointerId);
  } catch {
    /* 合図だけの試験 */
  }
  if (pts.size === 2) {
    clearTimeout(act?.hold);
    const [a, b] = [...pts.values()];
    drop();
    act = {
      type: 'pinch',
      d: Math.hypot(a.x - b.x, a.y - b.y),
      z: cam.z,
      w: world((a.x + b.x) / 2, (a.y + b.y) / 2),
    };
    return;
  }
  if (pts.size > 2) {
    return;
  }
  const dot = e.target.closest('[data-dot]')?.dataset.dot;
  const id = e.target.closest('[data-id]')?.dataset.id;
  const link = e.target.closest('[data-link]')?.dataset.link;
  act = {
    type: dot ? 'link' : 'press',
    id: dot ?? id,
    link,
    x: e.clientX,
    y: e.clientY,
    cx: cam.x,
    cy: cam.y,
    moved: false,
  };
  // 指では、長押しで持ち上げる。すぐ動かした時は地図を動かす
  if (!dot && id) {
    if (e.pointerType === 'mouse') {
      act.grab = true;
    } else {
      act.hold = setTimeout(() => {
        if (act?.type === 'press' && !act.moved) {
          lift();
          navigator.vibrate?.(12);
        }
      }, 380);
    }
  }
});
function lift() {
  act.type = 'carry';
  act.el = [
    ...document.querySelectorAll(
      `.n[data-id="${CSS.escape(act.id)}"],.box[data-box="${CSS.escape(act.id)}"]`,
    ),
  ];
  act.el.forEach((x) => x.classList.add('held'));
}
function drop() {
  act?.el?.forEach((x) => {
    x.classList.remove('held');
    x.style.transform = '';
  });
  mark(null);
  $('pull')?.setAttribute('d', '');
}
$('board').addEventListener('pointermove', (e) => {
  if (!pts.has(e.pointerId) || !act) {
    return;
  }
  pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (act.type === 'pinch') {
    const [a, b] = [...pts.values()];
    if (!b) {
      return;
    }
    const r = $('board').getBoundingClientRect();
    cam.z = Math.min(
      2.5,
      Math.max(0.25, (act.z * Math.hypot(a.x - b.x, a.y - b.y)) / act.d),
    );
    cam.x = (a.x + b.x) / 2 - r.left - act.w.x * cam.z;
    cam.y = (a.y + b.y) / 2 - r.top - act.w.y * cam.z;
    return move();
  }
  const dx = e.clientX - act.x;
  const dy = e.clientY - act.y;
  if (!act.moved && Math.hypot(dx, dy) < 9) {
    return;
  }
  if (!act.moved) {
    act.moved = true;
    clearTimeout(act.hold);
    if (act.type === 'press' && act.grab) {
      lift();
    }
  }
  if (act.type === 'press') {
    cam.x = act.cx + dx;
    cam.y = act.cy + dy;
    move();
  }
  if (act.type === 'carry') {
    act.el.forEach((x) => {
      x.style.transform = `translate(${dx / cam.z}px,${dy / cam.z}px)`;
    });
    act.over = under(e.clientX, e.clientY, act.id);
    mark(act.over !== C.find(S, act.id).in ? act.over : null);
  }
  if (act.type === 'link') {
    const p = L.get(act.id);
    const w = world(e.clientX, e.clientY);
    $('pull').setAttribute('d', `M${p.x + p.w / 2} ${p.y + p.h}L${w.x} ${w.y}`);
    act.over = under(e.clientX, e.clientY, act.id);
    mark(act.over);
  }
});
function up(e) {
  if (!pts.delete(e.pointerId) || !act) {
    return;
  }
  clearTimeout(act.hold);
  if (act.type === 'pinch') {
    if (!pts.size) {
      act = null;
    }
    tapAt = null;
    return;
  }
  const a = act;
  drop();
  act = null;
  if (e.type === 'pointercancel') {
    if (later) {
      draw();
    }
    later = false;
    return;
  }
  if (a.type === 'carry' && a.moved) {
    const n = C.find(S, a.id);
    const p = L.get(a.id);
    const x = p.x + (e.clientX - a.x) / cam.z;
    const y = p.y + (e.clientY - a.y) / cam.z;
    const into = a.over ?? null;
    const q = into && L.get(into);
    const same = into === n.in;
    if (same || mine([{kind: 'move', item: n.id, data: {in: into}}])) {
      if (q?.leaf) {
        place(n.id, P, HEAD + 6);
      } else {
        place(n.id, x - (q?.x ?? 0), y - (q?.y ?? 0));
      }
      if (!same) {
        toast(
          into
            ? `「${C.find(S, into).title}」の中に入れました。`
            : '外に出しました。',
          ['戻す', undo],
        );
      }
    }
    return draw();
  }
  if (a.type === 'link') {
    if (a.moved && a.over) {
      const key = `${a.id}|${a.over}`;
      if (mine([{kind: 'link', item: a.id, data: {to: a.over}}])) {
        toast(
          `「${C.find(S, a.id).title}」の次に「${C.find(S, a.over).title}」`,
          ['条件を書く', () => open('link', key)],
        );
      }
    } else if (!a.moved) {
      toast('この丸から次の項目まで線を引くと、順番になります。');
    }
    return draw();
  }
  if (later) {
    draw();
    later = false;
  }
  if (a.moved || a.type === 'carry') {
    tapAt = null;
    return;
  }
  if (a.link) {
    return open('link', a.link);
  }
  if (a.id) {
    tapAt = null;
    return open('item', a.id);
  }
  // 空いている所の2回目で、その場所に生やす。ここで焦点を当てないと、スマホのキーボードが開かない
  const now = performance.now();
  if (
    tapAt &&
    now - tapAt.t < 380 &&
    Math.hypot(e.clientX - tapAt.x, e.clientY - tapAt.y) < 30
  ) {
    tapAt = null;
    grow(e.clientX, e.clientY);
  } else {
    tapAt = {t: now, x: e.clientX, y: e.clientY};
  }
}
for (const t of ['pointerup', 'pointercancel']) {
  $('board').addEventListener(t, up);
}
// 指を離した後にブラウザーが作る「マウスの押し下げ」が、名前の欄から焦点を奪うのを止める
const own = (e) => !e.target.closest('#tools,#naming,[data-shut]');
$('board').addEventListener(
  'touchend',
  (e) => {
    if (own(e) && e.cancelable) {
      e.preventDefault();
    }
  },
  {passive: false},
);
$('board').addEventListener('mousedown', (e) => {
  if (own(e)) {
    e.preventDefault();
  }
});
$('board').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const r = $('board').getBoundingClientRect();
    const u = e.deltaMode ? 30 : 1;
    // 2本指の移動は地図の移動。つまむ動きと、Ctrl（⌘）を押しながらの回転は拡大
    if (e.ctrlKey || e.metaKey) {
      zoom(
        Math.exp(-e.deltaY * u * (Math.abs(e.deltaY) < 50 ? 0.01 : 0.0015)),
        e.clientX - r.left,
        e.clientY - r.top,
      );
    } else {
      cam.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * u;
      cam.y -= e.shiftKey && !e.deltaX ? 0 : e.deltaY * u;
      move();
    }
  },
  {passive: false},
);
let gz = 1;
for (const t of ['gesturestart', 'gesturechange']) {
  $('board').addEventListener(t, (e) => {
    e.preventDefault();
    if (t === 'gesturestart') {
      gz = cam.z;
    } else {
      const r = $('board').getBoundingClientRect();
      zoom((gz * e.scale) / cam.z, e.clientX - r.left, e.clientY - r.top);
    }
  });
}
$('board').addEventListener('contextmenu', (e) => e.preventDefault());
function zoom(
  k,
  x = $('board').clientWidth / 2,
  y = $('board').clientHeight / 2,
) {
  const z = Math.min(2.5, Math.max(0.25, cam.z * k));
  cam.x = x - ((x - cam.x) * z) / cam.z;
  cam.y = y - ((y - cam.y) * z) / cam.z;
  cam.z = z;
  move();
}
$('world').addEventListener('click', (e) => {
  const id = e.target.closest('[data-shut]')?.dataset.shut;
  if (id) {
    sp.shut[id] = true;
    keep.set('shut', sp.shut);
    draw();
  }
});
$('world').addEventListener('keydown', (e) => {
  const id = e.target.closest('.n')?.dataset.id;
  if (id && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    open('item', id);
  }
});
$('fit').onclick = () => fit(true);
$('legend').onclick = () => open('help');

let naming = null;
function grow(cx, cy) {
  const w = world(cx, cy);
  const r = $('board').getBoundingClientRect();
  let into = under(cx, cy);
  while (into && L.get(into).leaf) {
    into = C.find(S, into).in;
  }
  const p = into ? L.get(into) : {x: 0, y: 0};
  naming = {into, x: w.x - W / 2 - p.x, y: w.y - H / 2 - p.y};
  busy = true;
  const f = $('naming');
  const i = $('newname');
  f.style.display = 'flex';
  i.value = '';
  const sx = cx - r.left - 105;
  let sy = cy - r.top - 22;
  const lim = r.height * 0.4;
  if (sy > lim && matchMedia('(pointer:coarse)').matches) {
    naming.up = sy - lim;
    cam.y -= sy - lim;
    sy = lim;
    move();
  } // キーボードに隠れない所まで、地図ごと上げる。書き終えたら戻す
  f.style.left = `${Math.max(8, Math.min(r.width - 218, sx))}px`;
  f.style.top = `${Math.max(8, sy)}px`;
  i.focus({preventScroll: true});
}
function finish(ok) {
  if (!naming) {
    return;
  }
  if (naming.up) {
    cam.y += naming.up;
    move();
  }
  const t = $('newname').value.replace(/\s+/g, ' ').trim();
  const at = naming;
  naming = null;
  busy = false;
  $('naming').style.display = 'none';
  $('newname').blur();
  if (ok && t) {
    const id = C.newId('k');
    sp.pos[id] = {x: Math.round(at.x), y: Math.round(at.y)};
    if (
      mine([
        {kind: 'make', item: id, data: {title: t, in: at.into, kind: 'task'}},
      ])
    ) {
      place(id, at.x, at.y);
    }
  } else if (later) {
    later = false;
    draw();
  }
}
$('naming').onsubmit = (e) => {
  e.preventDefault();
  finish(true);
};
$('newname').onblur = () => finish(true);
$('newname').onkeydown = (e) => {
  if (e.key === 'Escape') {
    finish(false);
  }
};

/* ---------- 横の紙 ---------- */
function open(p, id) {
  $('toast').style.display = 'none';
  if (p === 'item' || p === 'link') {
    sel = id;
  }
  panel = p;
  draw();
  show();
  $('body').scrollTop = 0;
  if (p === 'item') {
    const q = L.get(id);
    const y = q && q.y * cam.z + cam.y;
    if (innerWidth < 860 && y > $('board').clientHeight * 0.22) {
      cam.y -= y - $('board').clientHeight * 0.08;
      move();
    }
  }
}
function shut() {
  panel = null;
  sel = null;
  $('side').classList.remove('on');
  draw();
}
$('close').onclick = shut;
let span = 7;
let shift = 0;
function turn(t, id = null) {
  tab = t;
  root = id;
  shift = 0;
  if (panel) {
    shut();
  }
  document.body.dataset.tab = t;
  for (const b of document.querySelectorAll('nav [data-tab]')) {
    b.toggleAttribute('aria-current', b.dataset.tab === t);
  }
  draw();
  page();
  $('page').scrollTop = 0;
  if (t === 'map' && !fitted && S.nodes.length) {
    fitted = true;
    fit();
  }
}
for (const b of document.querySelectorAll('nav [data-tab]')) {
  b.onclick = () => turn(b.dataset.tab);
}
$('b-add').onclick = () => {
  open('add');
  $('a-name').focus();
};
$('b-set').onclick = () => open('set');
const src = (e) =>
  `${esc(e.by)}・${C.SURE[e.certainty]}・${e.source.type === 'screen' ? '画面操作' : `${C.SOURCE[e.source.type] ?? ''} ${esc(e.source.ref)}`}`;
const when = (e) =>
  e.happened.slice(0, 10) === V.day ? '今日' : C.md(e.happened);
const btn = (a, t, cls = '') =>
  `<button data-a="${esc(a)}" class="${cls}">${esc(t)}</button>`;
const pick = (n, sub) =>
  `<button class="pick" data-go="${esc(n.id)}"><span>${esc(n.title)}</span><small>${esc(sub)}</small></button>`;
function show() {
  stalePanel = false;
  $('side').classList.add('on');
  const [t, h] = {item, link, add: addPage, set: setPage, help, key: askKey}[
    panel
  ]();
  $('title').textContent = t;
  $('body').innerHTML = h;
  unfold($('body'));
}
function item() {
  const n = C.find(S, sel);
  const st = V.st.get(sel);
  const l = n.last;
  const o = C.options(S, n);
  const hist = S.all.filter((e) => e.item === sel).reverse();
  const idle = C.idle(n, V.day);
  const d = C.due(S, n, V.day);
  const acts =
    st === 'done'
      ? [btn('reopen', 'まだ終わっていない')]
      : n.kind === 'habit'
        ? [n.did === V.day ? '' : btn('did', '今日やった', 'main')]
        : n.kind === 'wish' || n.kind === 'block'
          ? []
          : o.length
            ? o.map((x) => btn(`decide:${x}`, `「${x}」に決まった`, 'main'))
            : n.kind === 'wait'
              ? [
                  btn('reply', '返事が来た', 'main'),
                  btn('done', 'もう待たない'),
                ]
              : [btn('done', '終わった', 'main'), btn('ask', '相手に渡した')];
  const g = V.asks.filter((e) => e.item === sel);
  const [m] = n.maybe;
  return [
    n.title,
    `${g.map((e) => `<div class="last"><span class="soft">Museの推測。まだ反映していません</span><b>${esc(C.say(S, e))}</b>${esc(e.source.ref)}<div class="row">${btn(`yes:${e.id}`, 'そう', 'main')}${btn(`no:${e.id}`, '違う')}</div></div>`).join('')}
  <div class="row">${acts.join('')}</div>
  <p>${C.STATE[st]}${n.kind === 'block' ? `。効く範囲は${esc(C.reach(S, n).name)}` : `。担当は${esc(C.charge(S, n).text || '未定')}${C.charge(S, n).from ? `（「${esc(C.charge(S, n).from.title)}」から）` : ''}`}${st === 'wait' ? `。${esc(n.who || '相手は未記入')}を${C.waited(S, n, V.day)}日${n.until ? `。${n.until.day ? `${C.wt(n.until.day)}まで待つ` : ''}${n.until.then ? `。来なければ「${esc(n.until.then)}」` : ''}` : ''}` : ''}${
    st === 'rest'
      ? C.blockers(S, n).length
        ? `。先に${C.blockers(S, n)
            .map((b) => `「${esc(b.title)}」`)
            .join('')}`
        : '。決まった日はまだ来ていない'
      : ''
  }${d && d.node !== n ? `。この先に「${esc(d.node.title)}」（${C.wt(d.date)}）` : ''}${n.checked && n.checked !== l ? `。最後に確かめたのは${C.md(n.checked.happened)}（${src(n.checked)}）` : ''}</p>
  <label>メモ<textarea id="f-note" rows="3" maxlength="5000" placeholder="考えたこと、気をつけること">${esc(keep.get(`note:${n.id}`) ?? n.note)}</textarea></label>
  <div class="last"><span class="soft">最後の出来事</span><b>${esc(C.say(S, l))}</b>${esc(when(l))}${idle ? `（${idle}日前）` : ''}・${src(l)}${l.source.quote ? `<p class="soft">「${esc(l.source.quote)}」</p>` : ''}</div>
  ${fold(
    'edit',
    '名前、日付、担当を変える',
    `<label>名前<input id="f-name" value="${esc(n.title)}" maxlength="80"></label>
  <div class="two"><label>種類<select id="f-type">${Object.entries(C.TYPE)
    .map(
      ([k, v]) =>
        `<option value="${k}" ${k === n.kind ? 'selected' : ''}>${v}</option>`,
    )
    .join(
      '',
    )}</select></label><label>待つ相手<input id="f-who" value="${esc(n.who)}"></label>
  <label>締切<input id="f-by" type="date" value="${n.by.slice(0, 10)}"></label><label>締切の時刻<input id="f-byt" type="time" value="${n.by.slice(11)}"></label>
  <label>${n.kind === 'block' ? '使えない日' : '決まった日'}<input id="f-on" type="date" value="${n.on[0]?.slice(0, 10) ?? ''}"></label><label>その時刻<input id="f-ont" value="${n.on[0]?.slice(11) ?? ''}" placeholder="16:00-17:00"></label>
  ${n.kind === 'wait' ? `<label>いつまで待つか<input id="f-ud" type="date" value="${n.until?.day.slice(0, 10) ?? ''}"></label><label>来なければ<input id="f-ut" value="${esc(n.until?.then)}" maxlength="80"></label>` : ''}${n.kind === 'block' ? `<label>毎週の曜日<input id="f-wd" value="${n.weekly ? n.weekly.week.map((i) => '日月火水木金土'[i]).join('') : ''}" placeholder="土"></label><label>毎週の時刻<input id="f-wt" value="${n.weekly?.from ? n.weekly.from + (n.weekly.to && `-${n.weekly.to}`) : ''}" placeholder="10:00-12:00"></label>` : ''}
  <label>候補のはじめ<input id="f-ma" type="date" value="${m?.[0] ?? ''}"></label><label>候補のおわり<input id="f-mb" type="date" value="${m?.[1] ?? ''}"></label>
  <label>担当者<input id="f-owner" value="${esc(n.owner)}" placeholder="${esc(C.charge(S, n).text || '本人、未定、名前')}"></label><label>所要の幅（日）<input id="f-size" placeholder="2-5" value="${n.size ? n.size.join('-') : ''}"></label></div>
  ${n.on.length > 1 ? `<p class="soft">日は${esc(C.daysText(n.on))}。上の欄で書き換えると1つになります。</p>` : ''}${n.maybe.length > 1 ? `<p class="soft">候補は${esc(n.maybe.map(C.spanText).join('か'))}。上の欄で書き換えると1つになります。</p>` : ''}`,
  )}
  ${fold('past', `これまでの出来事 ${hist.length}件`, `<p class="soft">出典はMuseが書いたもので、照合はしていません。</p><div class="book">${hist.map((e) => `<div class="${S.dead.has(e.id) ? 'dead' : ''}"><time>${C.md(e.happened)}</time><span>${esc(C.say(S, e))}<small>${src(e)}${S.dead.has(e.id) ? '・打ち消した' : S.late.has(e.id) ? '・後から届いた古い出来事なので、今の状態は変えていない' : ''}</small></span>${S.dead.has(e.id) || e.kind === 'make' ? '' : `<button data-a="void:${esc(e.id)}">打ち消す</button>`}</div>`).join('')}</div>`)}
  ${fold('more', 'ほかの操作', `<div class="row">${btn('check', '今もこのままと確かめた')}${tab === 'map' ? '' : btn('onmap', '地図で見る')}${btn('top', n.top ? '最優先の印を外す' : '最優先の印を付ける')}${sp.shut[n.id] ? btn('unfold', '中を開く') : ''}${n.in ? btn('outside', '外に出す') : ''}${btn('drop', 'やめる')}</div>`)}`,
  ];
}
function link() {
  const [a, b] = sel.split('|');
  const l = S.links.find((x) => x.from === a && x.to === b);
  if (!l) {
    return ['線', '<p>この線は外れています。</p>'];
  }
  return [
    '順番',
    `<p>「${esc(C.find(S, a).title)}」が終わったら「${esc(C.find(S, b).title)}」</p><label>この道に進む条件<input id="f-cond" value="${esc(l.when)}" placeholder="続ける" maxlength="40"></label><div class="row">${btn('cond:続ける', '続ける')}${btn('cond:抜ける', '抜ける')}${btn('cond:', '条件なし')}${btn('unlink', '線を外す')}</div><p class="soft">同じ項目から、条件の違う線を2本引くと分かれ道になります。</p>`,
  ];
}
const guess = (e) =>
  e.kind === 'make'
    ? `<div class="last"><span class="soft">Museの推測。まだ項目になっていません</span><b>${esc(e.data.title)}</b>${esc(e.source.ref)}<div class="row">${btn(`yes:${e.id}`, 'そう', 'main')}${btn(`no:${e.id}`, '違う')}</div></div>`
    : pick(C.find(S, e.item), `推測: ${C.say(S, e)}`);
const fold = (id, t, h) =>
  `<details data-f="${id}" ${folds.has(id) ? 'open' : ''}><summary>${t}</summary>${h}</details>`;
function unfold(el) {
  for (const d of el.querySelectorAll('details')) {
    d.ontoggle = () => {
      if (d.open) {
        folds.add(d.dataset.f);
      } else {
        folds.delete(d.dataset.f);
      }
    };
  }
}
function page() {
  if (tab === 'map') {
    return;
  }
  const [t, h] = {todo, project, plan}[tab]();
  $('page').innerHTML = `${t && `<h2>${t}</h2>`}${h}`;
  unfold($('page'));
}
// 3つの欄。どのまとまりの中でも、同じ形で見せる
const few = (id, xs, n, none) =>
  xs.length
    ? `${xs.slice(0, n).join('')}${xs.length > n ? fold(id, `ほか${xs.length - n}件を見る`, xs.slice(n).join('')) : ''}`
    : `<p class="soft">${none}</p>`;
function decisions(v) {
  const seen = new Set();
  const once = (n, h) => (seen.has(n.id) ? [] : (seen.add(n.id), [h]));
  const week = root ? {decide: []} : C.frame(S, V.day, 7, V);
  const out = root ? [] : [meName()].filter(Boolean);
  for (const f of v.forks) {
    out.push(
      ...once(
        f.n,
        pick(f.n, `どちらにするか: ${f.options.map((o) => o.name).join('、')}`),
      ),
    );
  }
  for (const x of week.decide) {
    out.push(...once(x.n, pick(x.n, x.text)));
  }
  for (const e of v.asks) {
    out.push(guess(e));
  }
  for (const c of v.clash) {
    out.push(
      `<p><b>${C.md(c.date)}に予定が${c.items.length}つ</b>${c.items.map((n) => pick(n, C.daysText(n.on))).join('')}</p>`,
    );
  }
  return out;
}
function three(v) {
  const due = (x) => x.d && x.d.left <= 0;
  const today = v.now.filter(due);
  const next = v.now.filter((x) => !due(x));
  const row = (x) => pick(x.n, x.why === '日付も印もない' ? '日付なし' : x.why);
  const rest = [
    ...(today.length ? today.slice(3) : []),
    ...next.slice(today.length ? 0 : 3),
  ];
  const what = decisions(v);
  const late = v.waits.map((x) =>
    pick(
      x.n,
      `${x.who} ${x.days}日${x.n.until?.day ? `。${C.wt(x.n.until.day)}まで待つ` : ''}`,
    ),
  );
  return `<div class="three"><section><h3>今日やること</h3>${today.length ? today.slice(0, 3).map(row).join('') : `<p class="soft">${v.now.length ? '今日が期限のものはありません。次に近いもの' : 'ありません'}</p>${next.slice(0, 3).map(row).join('')}`}${rest.length ? fold('now', `ほかに今できること ${rest.length}件`, byTime(rest, row)) : ''}</section>
  <section><h3>待っていること</h3>${few('wait', late, 2, 'ありません')}</section>
  <section><h3>決めること</h3>${few('decide', what, what[0]?.startsWith('<div') ? 1 : 2, 'ありません')}</section></div>`;
}
const byTime = (xs, row) =>
  [
    ['7日以内', (x) => x.d && x.d.left <= 7],
    ['その先', (x) => x.d && x.d.left > 7],
    ['日付なし', (x) => !x.d],
  ]
    .map(([t, f]) => [t, xs.filter(f)])
    .filter(([, a]) => a.length)
    .map(([t, a]) => `<h4>${t}</h4>${a.map(row).join('')}`)
    .join('');
function todo() {
  return [
    '',
    `${three(V)}${V.theirs.length ? fold('theirs', `ほかの人の番 ${V.theirs.length}件`, V.theirs.map(theirs).join('')) : ''}${V.unset.length ? fold('unset', `担当が決まっていない ${V.unset.length}件`, V.unset.map((x) => pick(x.n, x.why)).join('')) : ''}`,
  ];
}
const boxes = (id) =>
  S.nodes.filter((n) => (n.in ?? null) === id && C.inside(S, n.id).length);
const card = (n) => {
  const v = C.view(S, V.day, n.id);
  const d = C.due(S, n, V.day);
  return `<button class="card" data-in="${esc(n.id)}"><b>${esc(n.title)}</b><small>今できる ${v.now.length}・待ち ${v.waits.length}・決める ${v.forks.length + v.asks.length}${d ? `<br>${C.wt(d.date)} ${esc(d.node === n ? 'まで' : d.node.title)}` : ''}</small></button>`;
};
// 中にまとまりがあれば、同じ形のまま1段ずつ入っていける
function project() {
  const n = root && C.find(S, root);
  if (root && !n) {
    root = null;
  }
  const kids = boxes(root);
  const lone = S.nodes.filter(
    (k) =>
      (k.in ?? null) === root &&
      !C.inside(S, k.id).length &&
      k.kind !== 'block',
  );
  const done = lone.filter((k) => C.isClosed(S, k));
  const left = lone.filter((k) => !done.includes(k));
  const line = (k) => pick(k, caption(k));
  const way = n
    ? `<div class="way"><button data-in="">プロジェクト</button>${[
        ...C.around(S, n.id),
      ]
        .reverse()
        .map(
          (p) =>
            `<span>›</span><button data-in="${esc(p.id)}">${esc(p.title)}</button>`,
        )
        .join('')}</div>`
    : '';
  return [
    n ? esc(n.title) : 'プロジェクト',
    `${way}${n ? `${three(C.view(S, V.day, root))}<div class="row">${`<button data-go="${esc(n.id)}">「${esc(n.title)}」のメモと日付</button>`}</div>` : ''}${kids.length ? `${n ? '<h3>中のまとまり</h3>' : ''}<div class="cards">${kids.map(card).join('')}</div>` : n ? '' : '<p class="soft">まだありません。項目を別の項目の中に入れると、ここに出ます。</p>'}
  ${left.length ? fold(`lone${root ?? ''}`, `${n ? 'ここにある項目' : 'どこにも入っていない項目'} ${left.length}件`, left.map(line).join('')) : ''}${done.length ? fold(`done${root ?? ''}`, `終わったもの ${done.length}件`, done.map(line).join('')) : ''}`,
  ];
}
// 日付の順。1日、1週間、1か月、いちばん遠い締切まで
function plan() {
  const wide = span || C.horizon(S, V.day);
  const start = C.addDays(V.day, shift * wide);
  const f = C.frame(S, start, wide, V);
  const sec = (t, xs) =>
    xs.length ? `<section><h3>${t}</h3>${xs.join('')}</section>` : '';
  const what = {on: '予定', by: '締切', block: '使えない時間'};
  const name = (d) =>
    `${d === V.day ? '今日 ' : ''}${C.md(d)}（${'日月火水木金土'[new Date(d).getUTCDay()]}）`;
  const who = (n) => {
    const c = C.charge(S, n);
    return c.side === 'theirs'
      ? `・${c.text}`
      : c.side === 'unset' && n.kind !== 'block'
        ? '・担当未定'
        : '';
  };
  const all = Array.from(
    {length: wide > 14 ? 0 : wide},
    (_, i) =>
      f.days.find((d) => d.date === C.addDays(start, i)) ?? {
        date: C.addDays(start, i),
        rows: [],
        over: [],
        mins: 0,
      },
  );
  const body = `${wide > 14 ? axis(f, start, wide) : `<div class="days">${all.map((d) => sec(name(d.date), [...(d.rows.length ? [] : ['<p class="soft">なし</p>']), ...d.rows.map((r) => `<div class="slot"><time>${esc(r.time || '時刻なし')}</time>${pick(r.n, what[r.what] + who(r.n))}</div>`), ...(d.mins ? [`<p class="soft">予定は合わせて${Math.floor(d.mins / 60) ? `${Math.floor(d.mins / 60)}時間` : ''}${d.mins % 60 ? `${d.mins % 60}分` : ''}</p>`] : []), ...d.over.map(([a, b]) => `<p class="hit2">重なり: ${esc(a.title)}と${esc(b.title)}</p>`)])).join('')}</div>`}
  ${sec('使えない時間が効くところ', V.limits.filter((l) => l.hits.some((h) => C.dayOf(h.to) >= f.day && C.dayOf(h.to) <= f.last)).map(limit))}`;
  return [
    '予定',
    `<div class="scale">${[
      [1, '1日'],
      [7, '1週間'],
      [30, '1か月'],
      [0, '締切まで'],
    ]
      .map(
        ([n, t]) =>
          `<button data-a="span:${n}" class="${n === span ? 'main' : ''}" aria-pressed="${n === span}">${t}</button>`,
      )
      .join(
        '',
      )}</div><div class="row"><b>${C.md(start)}〜${wide > 300 ? `${f.last.slice(0, 4)}/` : ''}${C.md(f.last)}</b>${span ? `${btn('shift:-1', '前へ')}${btn('shift:1', '次へ')}${shift ? btn('shift:0', '今日へ') : ''}` : ''}</div>${body.trim() || '<p>この間に、日付のあるものはありません。</p>'}`,
  ];
}
const theirs = (x) =>
  pick(
    x.n,
    `${x.who}。${x.why}${x.next.length ? `。終わると「${x.next.map((n) => n.title).join('」「')}」へ` : ''}`,
  );
const limit = (l) =>
  pick(
    l.n,
    `${caption(l.n)}。効く範囲は${l.scope}${l.hits.map((x) => `。「${x.n.title}」は${C.wt(x.to)}まで使える日が${x.free}/${x.all}日`).join('')}`,
  );
// 長さが見える1枚。棒は、始められる日から締切まで。斜線は、全部に効く使えない日
function axis(f, start, wide) {
  const at = (d) =>
    Math.max(0, Math.min(100, (C.gap(start, C.dayOf(d)) / wide) * 100));
  const ticks = [];
  let last = -99;
  for (let i = 0; i < wide; i++) {
    const d = C.addDays(start, i);
    if (
      (wide > 60 ? d.endsWith('-01') : new Date(d).getUTCDay() === 1) &&
      i - last > wide / 7
    ) {
      ticks.push(d);
      last = i;
    }
  }
  const no = Array.from({length: wide}, (_, i) => C.addDays(start, i)).filter(
    (d) =>
      V.blocks.some(
        (b) =>
          C.reach(S, b).name === '全部' &&
          (b.on.includes(d) ||
            (b.weekly &&
              !b.weekly.from &&
              b.weekly.week.includes(new Date(d).getUTCDay()))),
      ),
  );
  if (!f.bars.length) {
    return '';
  }
  return `<h3>日付のあるもの ${f.bars.length}件</h3><div class="axis">${ticks.map((d) => `<span class="tick" style="left:${at(d)}%">${C.md(d)}</span>`).join('')}${no.map((d) => `<span class="no" style="left:${at(d)}%;width:${100 / wide}%"></span>`).join('')}${f.bars.map((x) => `<button class="bar ${x.soft ? 'soft' : ''} ${x.who.side === 'theirs' ? 'side' : ''}" data-go="${esc(x.n.id)}">${esc(x.n.title)}<small>${x.left > 300 ? `${x.to.slice(0, 4)}/` : ''}${C.wt(x.to)}${x.soft ? 'の候補' : x.n.by ? 'まで' : ''}。${x.left < 0 ? `${-x.left}日過ぎ` : `あと${x.left}日`}${x.by.size ? `、使える日${x.free}日` : ''}${x.who.side === 'theirs' ? `。${esc(x.who.text)}` : x.who.side === 'unset' ? '。担当未定' : ''}</small><i style="--a:${at(x.from)}%;--b:${Math.min(100, at(x.to) + 100 / wide)}%"></i></button>`).join('')}</div>${f.beyond ? `<p class="soft">この先の締切が、ほかに${f.beyond}件。</p>` : ''}`;
}
// 担当に出てくる名前のどれが本人かを、1度だけ押して決める
function meName() {
  const xs = S.me.set
    ? []
    : [
        ...new Set(
          S.nodes
            .flatMap((n) => C.owners(n.owner))
            .filter((o) => o !== '本人' && o !== '未定'),
        ),
      ];
  return xs.length
    ? `<div class="last"><b>この中に、あなたの名前はありますか</b>決めるまで、全員をほかの人として扱います。<div class="row">${xs
        .slice(0, 6)
        .map((x) => btn(`me:${x}`, x))
        .join('')}${btn('me:', 'ない')}</div></div>`
    : '';
}
function addPage() {
  const d = keep.get('add') ?? {};
  const spots = S.nodes.filter(
    (n) => C.inside(S, n.id).length && !C.isClosed(S, n),
  );
  const at = d.in ?? (tab === 'project' ? root : '') ?? '';
  return [
    '追加',
    `<form id="addform"><label>何をする？<input id="a-name" value="${esc(d.name)}" maxlength="80" placeholder="例: 申請書を送る" autocomplete="off" enterkeyhint="done" required></label><div class="row"><button class="main">追加する</button></div>
  <label>いつまで（なくてもよい）<input id="a-by" type="date" value="${esc(d.by)}"></label><label>どのプロジェクト（なくてもよい）<select id="a-in"><option value="">入れない</option>${spots
    .map(
      (n) =>
        `<option value="${esc(n.id)}" ${n.id === at ? 'selected' : ''}>${esc(
          [...C.around(S, n.id)]
            .reverse()
            .map((p) => `${p.title} › `)
            .join('') + n.title,
        )}</option>`,
    )
    .join('')}</select></label></form>`,
  ];
}
function help() {
  const eg = (c, t) =>
    `<div class="eg"><span class="n ${c}"></span><p>${t}</p></div>`;
  return [
    '地図の見かた',
    `${eg('ready', '塗りつぶし: 今できる')}${eg('wait', '太い枠: 返事を待っている')}${eg('theirs', '点線: ほかの人の番か、担当が決まっていない')}${eg('rest', '細い枠: まだ先。前のものが終わると始められる')}${eg('block', '破線: 使えない時間')}${eg('old ready', `灰色: ${C.LIMIT.stale}日以上、動きがない`)}${eg('rest top', '黄色い印: 最優先')}
  <h3>矢印</h3><p>元が終わったら、先へ進む。矢印の上の言葉は、その道に進む条件。</p><h3>動かしかた</h3><p>2本の指でつまむと、大きさが変わる。長く押してから動かすと、置き場所が変わる。別の項目に重ねると、その中に入る。下の丸から線を引くと、順番になる。</p>`,
  ];
}
function text() {
  const out = [`Acasic　${V.day}`, ''];
  const walk = (n, d) => {
    out.push(`${'　'.repeat(d)}・${n.title}（${caption(n)}）`);
    C.inside(S, n.id).forEach((k) => walk(k, d + 1));
  };
  S.nodes.filter((n) => !n.in).forEach((n) => walk(n, 0));
  out.push('', '順番');
  S.links.forEach((l) =>
    out.push(
      `・${C.find(S, l.from).title} → ${C.find(S, l.to).title}${l.when ? `（${l.when}場合）` : ''}`,
    ),
  );
  out.push('', '出来事');
  S.all.forEach((e) =>
    out.push(
      `${e.happened} ${e.by} ${S.all.find((x) => x.kind === 'make' && x.item === e.item)?.data.title ?? ''} ${C.say(S, e)}［${C.SURE[e.certainty]}、${C.SOURCE[e.source.type] ?? ''} ${e.source.ref}］${S.dead.has(e.id) ? '（打ち消した）' : ''}`,
    ),
  );
  return out.join('\n');
}
function setPage() {
  const u = C.undoable(S, 'me');
  return [
    '設定',
    `<h3>直前の操作</h3>${u.ok ? `<p>${esc(C.find(S, u.last.item)?.title ?? '')} ${esc(C.say(S, u.last))}</p><div class="row">${btn('undo', 'これを戻す')}</div>` : '<p class="soft">戻せるものはありません。</p>'}
  ${fold(
    'log',
    'これまでの出来事',
    `<div class="book">${[...S.all]
      .reverse()
      .slice(0, 60)
      .map(
        (e) =>
          `<div class="${S.dead.has(e.id) ? 'dead' : ''}"><time>${C.md(e.happened)}</time><span>${esc(C.find(S, e.item)?.title ?? '')} ${esc(C.say(S, e))}<small>${src(e)}</small></span></div>`,
      )
      .join(
        '',
      )}</div>${S.all.length > 60 ? `<p class="soft">ほか${S.all.length - 60}件は、保存したファイルに入ります。</p>` : ''}`,
  )}
  ${fold('name', '自分の名前', `<div class="two"><label>見せる名前<input id="f-me" value="${esc(S.me.show)}" maxlength="20"></label><label>別の書き方<input id="f-names" value="${esc(S.me.names.join('、'))}" placeholder="、で区切る"></label></div><p class="soft">担当と題名に出る自分の名前が、見せる名前に揃います。</p>`)}
  ${fold('files', '全部をファイルに保存', `<div class="row">${btn('o-text', '文章で保存', 'main')}${btn('o-json', 'JSONで保存')}${btn('o-copy', '文章を写す')}</div>`)}
  ${fold('links', 'ほかの端末とMuse', `<p class="soft">リンクを知っている人は、中身を読んで変えられます。</p><div class="row">${btn('l-screen', '別の端末で開くリンクを写す')}${btn('l-muse', 'Museに渡すリンクを写す')}</div>`)}
  ${fold('bye', 'この端末で使うのをやめる', `<p>この端末からだけ消えます。中身はなくなりません。もう一度使うには、リンクが要ります。</p><div class="row">${btn('forget', 'この端末から消す')}</div>`)}`,
  ];
}
function save(name, data, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], {type}));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function askKey() {
  return [
    'リンクで開く',
    `<p>使っている端末の「設定」の「ほかの端末とMuse」でリンクを写し、ここに貼ってください。</p><form id="keyform"><label>リンク<input id="f-key" autocomplete="off" autocapitalize="off" spellcheck="false" required></label><div class="row"><button class="main">開く</button></div></form>`,
  ];
}
const copy = (t) =>
  navigator.clipboard.writeText(t).then(
    () => toast('写しました。'),
    () => toast('写せませんでした。'),
  );

for (const box of ['body', 'page']) {
  $(box).addEventListener('click', (e) => {
    const b = e.target.closest('[data-in]');
    if (b) {
      return turn('project', b.dataset.in || null);
    }
    const g = e.target.closest('[data-go]');
    if (g) {
      const id = g.dataset.go;
      open('item', id);
      go(id);
      return;
    }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) {
      return;
    }
    const i = a.indexOf(':');
    const k = i < 0 ? a : a.slice(0, i);
    const x = i < 0 ? '' : a.slice(i + 1);
    const one = (kind, data) => mine([{kind, item: sel, data}]);
    const n = C.find(S, sel);
    if (panel === 'item' && document.activeElement?.blur) {
      document.activeElement.blur();
    }
    if (['done', 'reopen', 'did', 'reply', 'check'].includes(k)) {
      one(k);
    } else if (k === 'ask') {
      if (!$('f-who').value.trim()) {
        $('f-who').focus();
        toast('待つ相手を書いてから、もう一度押してください。');
      } else {
        one('ask', {who: $('f-who').value.trim()});
      }
    } else if (k === 'decide') {
      one('decide', {result: x});
    } else if (k === 'void') {
      mine([{kind: 'void', item: sel, data: {ids: [x]}}]);
    } else if (k === 'span') {
      span = +x;
      shift = 0;
      page();
    } else if (k === 'shift') {
      shift = +x ? shift + +x : 0;
      page();
    } else if (k === 'me') {
      mine([{kind: 'me', data: {show: '本人', names: x ? [x] : []}}]);
    } else if (k === 'yes') {
      mine([
        {
          kind: 'settle',
          item: S.guesses.find((g) => g.id === x)?.item ?? sel,
          data: {of: x, ok: true},
        },
      ]);
    } else if (k === 'no') {
      mine([
        {
          kind: 'settle',
          item: S.guesses.find((g) => g.id === x)?.item ?? sel,
          data: {of: x, ok: false},
        },
      ]);
    } else if (k === 'top') {
      one('top', {yes: !n.top});
    } else if (k === 'drop') {
      const t = n.title;
      if (one('drop', {})) {
        toast(`「${t}」をやめました。`, ['戻す', undo]);
      }
    } else if (k === 'undo') {
      undo();
    } else if (k === 'onmap') {
      const id = sel;
      turn('map');
      open('item', id);
      go(id);
    } else if (k === 'outside') {
      unplace(sel);
      one('move', {in: C.find(S, n.in)?.in ?? null});
    } else if (k === 'unfold') {
      delete sp.shut[sel];
      keep.set('shut', sp.shut);
      draw();
      show();
    } else if (k === 'cond' || k === 'unlink') {
      const [f, to] = sel.split('|');
      mine([
        {
          kind: k === 'cond' ? 'link' : 'unlink',
          item: f,
          data: k === 'cond' ? {to, when: x} : {to},
        },
      ]);
      if (k === 'unlink') {
        shut();
      }
    } else if (k === 'o-copy') {
      copy(text());
    } else if (k === 'o-text') {
      save(`acasic-${V.day}.txt`, text(), 'text/plain;charset=utf-8');
    } else if (k === 'o-json') {
      save(
        `acasic-${V.day}.json`,
        JSON.stringify({v: 1, events: sp.ev, layout: sp.pos}, null, 1),
        'application/json',
      );
    } else if (k === 'l-muse') {
      copy(book.links().muse);
    } else if (k === 'l-screen') {
      copy(book.links().screen);
    } else if (k === 'forget') {
      if (book.waiting()) {
        toast(
          `まだ送れていない変更が${book.waiting()}件あります。つながってから消してください。`,
        );
      } else {
        toast('この端末から消しますか。', [
          '消す',
          () => {
            book.forget();
            location.reload();
          },
        ]);
      }
    }
  });
}
// 書きかけは、閉じられても残す
$('body').addEventListener('input', (e) => {
  if (e.target.id === 'f-note') {
    keep.set(`note:${sel}`, e.target.value);
  }
  if (e.target.closest('#addform')) {
    keep.set('add', {
      name: $('a-name').value,
      by: $('a-by').value,
      in: $('a-in').value,
    });
  }
});
$('body').addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'addform') {
    const title = $('a-name').value.replace(/\s+/g, ' ').trim();
    const day = $('a-by').value;
    const id = C.newId('k');
    if (
      title &&
      mine([
        {
          kind: 'make',
          item: id,
          data: {title, in: $('a-in').value || null, kind: 'task'},
        },
        ...(day ? [{kind: 'by', item: id, data: {day}}] : []),
      ])
    ) {
      keep.set('add', null);
      shut();
      toast(`「${title}」を追加しました。`, ['戻す', undo]);
    }
    return;
  }
  const k = $('f-key').value.trim();
  if (k) {
    $('toast').style.display = 'none';
    panel = null;
    $('side').classList.remove('on');
    book.use(k);
  }
});
$('body').addEventListener('change', (e) => {
  const i = e.target.id;
  const v = e.target.value.trim();
  if (i === 'f-cond') {
    const [f, to] = sel.split('|');
    return mine([{kind: 'link', item: f, data: {to, when: v}}]);
  }
  if (i === 'f-me' || i === 'f-names') {
    return mine([
      {
        kind: 'me',
        data: {
          show: $('f-me').value.trim() || '本人',
          names: C.owners($('f-names').value),
        },
      },
    ]);
  }
  if (panel !== 'item') {
    return;
  }
  const one = (kind, data) => mine([{kind, item: sel, data}]);
  if (i === 'f-note' && one('note', {text: v})) {
    keep.set(`note:${sel}`, null);
  }
  if (i === 'f-name' && v) {
    one('name', {title: v});
  }
  if (i === 'f-type') {
    one('type', {kind: v, who: $('f-who').value.trim()});
  }
  if (i === 'f-who' && C.find(S, sel).kind === 'wait') {
    one('type', {kind: 'wait', who: v});
  }
  const join = (d, t) => (d ? d + (t && `T${t}`) : '');
  const of = (i) => $(i).value.trim();
  if (i === 'f-by' || (i === 'f-byt' && of('f-by'))) {
    one('by', {day: join(of('f-by'), of('f-byt'))});
  }
  if (i === 'f-on' || (i === 'f-ont' && of('f-on'))) {
    one('on', {days: of('f-on') ? [join(of('f-on'), of('f-ont'))] : []});
  }
  if (i === 'f-ud' || i === 'f-ut') {
    one('until', {day: of('f-ud'), then: of('f-ut')});
  }
  if (i === 'f-wd' || (i === 'f-wt' && of('f-wd'))) {
    const [from = '', to = ''] = of('f-wt').split('-');
    one('weekly', {
      week: [...of('f-wd')].map((c) => '日月火水木金土'.indexOf(c)),
      from,
      to,
    });
  }
  if (i === 'f-owner') {
    one('owner', {who: v});
  }
  if (i === 'f-ma' || i === 'f-mb') {
    const a = $('f-ma').value;
    const b = $('f-mb').value;
    if (a && b && a > b) {
      return toast('候補のおわりが、はじめより前です。');
    }
    one('maybe', {spans: a || b ? [[a, b]] : []});
  }
  if (i === 'f-size') {
    const m = /^(\d+)\s*[-〜~]\s*(\d+)$/.exec(v);
    if (v && !m) {
      return toast('「2-5」のように書いてください。');
    }
    one('size', {days: m ? [+m[1], +m[2]] : null});
  }
});
$('body').addEventListener('focusout', () =>
  setTimeout(() => {
    if (
      stalePanel &&
      panel &&
      !(
        /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) &&
        $('side').contains(document.activeElement)
      )
    ) {
      show();
    }
  }, 0),
);

let quiet;
function toast(t, a) {
  const el = $('toast');
  el.innerHTML = `<span></span>${a ? '<button></button>' : ''}`;
  el.firstChild.textContent = t;
  if (a) {
    el.lastChild.textContent = a[0];
    el.lastChild.onclick = () => {
      el.style.display = 'none';
      a[1]();
    };
  }
  el.style.display = 'flex';
  clearTimeout(quiet);
  quiet = setTimeout(
    () => {
      el.style.display = 'none';
    },
    a ? 12000 : 6000,
  );
}

/* ---------- Acasicとつなぐ ---------- */
let wide = innerWidth;
addEventListener('resize', () => {
  if (innerWidth !== wide) {
    wide = innerWidth;
    if (!naming && tab === 'map') {
      draw();
      fit();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && V.day !== day()) {
    refresh();
  }
});
setInterval(() => {
  if (V.day !== day()) {
    refresh();
  }
}, 60000);

const book = remote({
  // 初めは手元の写しをすぐ見せ、届いた分だけを足す
  got(ev, pos) {
    sp.ev = ev;
    sp.pos = pos;
    refresh();
    if (tab === 'map' && !fitted && S.nodes.length) {
      fitted = true;
      fit();
    }
  },
  key(message) {
    if (panel !== 'key') {
      open('key');
    }
    if (message) {
      toast(message);
    }
  },
  state(text) {
    $('net').textContent = text;
  },
  refused(message) {
    toast(message);
  },
});
turn('todo');
refresh();
book.start();
