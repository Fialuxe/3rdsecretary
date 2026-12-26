/**
 * @fileoverview 画面。出来事を積み、状態を描く。
 * 状態の導き方は core.js、送受信は remote.js にある。
 */

import * as core from './core.js';
import {connectServer} from './remote.js';
/**
 * 番号から画面の部品を取る。
 * @param {string} id
 * @return {*}
 */
const getElement = (id) => document.getElementById(id);
/**
 * HTMLに埋め込める文字にする。
 * @param {*} v
 * @return {string}
 */
const escapeHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CARD_WIDTH = 168;
const CARD_HEIGHT = 76;
const GAP = 46;
const PADDING = 14;
const BOX_HEADER_HEIGHT = 44;
/**
 * この端末だけに残す控え。使えない端末でも、画面は動く。
 */
const localStore = {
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
const store = {
  events: [],
  places: {},
  shut: localStore.get('shut') ?? {},
  auto: {},
};
let state = core.buildState([]);
let view = core.buildView(state);
let positions = new Map();
let camera = {x: 0, y: 0, z: 1};
let selectedId = null;
let panel = null;
let currentTab = 'todo';
let projectId = null;
let isNaming = false;
let needsRedraw = false;
let hasFitted = false;
const openFolds = new Set();
const getCurrentDay = () => core.getToday();

/* ---------- 積む ---------- */
/**
 * 本人の操作を出来事として積み、Acasicへ送る。
 * 画面の操作は、それ自体が出典になる。先に手元へ積んで見せる。
 * @param {!Array<*>} ops
 * @return {boolean} 積めたかどうか。
 */
function record(ops) {
  const batch = core.createId('p');
  const happened = core.getTimestamp();
  const r = core.addEvents(
    store.events,
    ops,
    {
      by: '本人',
      certainty: 'said',
      source: {type: 'screen', ref: '画面操作'},
      happened,
    },
    {batch, start: state},
  );
  if (!r.ok) {
    showToast(r.message);
    return false;
  }
  hasFitted = true;
  store.events = [...store.events, ...r.events];
  server.add({batch, ops, happened, events: r.events});
  refresh();
  // 何をしたかを毎回言い、その場で戻せるようにする
  const e = r.events.at(-1);
  const n = core.findItem(state, e.item);
  if (ops[0].kind !== 'void') {
    showToast(`${n ? `「${n.title}」 ` : ''}${core.describeEvent(state, e)}`, [
      '戻す',
      undoLast,
    ]);
  }
  return true;
}
/**
 * 地図の上の置き場所を決める。
 * @param {string} id
 * @param {number} x
 * @param {number} y
 */
function place(id, x, y) {
  store.places[id] = {x: Math.round(x), y: Math.round(y)};
  server.place(id, store.places[id]);
}
/**
 * 置き場所を忘れて、自動の並びに戻す。
 * @param {string} id
 */
const clearPlace = (id) => {
  delete store.places[id];
  delete store.auto[id];
  server.place(id, null);
};
/**
 * 本人の直前の変更を打ち消す。
 */
function undoLast() {
  const u = core.findUndoTarget(state, 'me');
  if (!u.ok) {
    return showToast(u.message);
  }
  if (record([{kind: 'void', data: {ids: u.ids}}])) {
    showToast(`「${core.describeEvent(state, u.last)}」を打ち消しました。`);
  }
}

/* ---------- 並べる ---------- */
/**
 * 地図の、全部の項目の置き場所を決める。
 * @return {!Map<string, *>} 項目の番号から、位置と大きさ。
 */
function computeLayout() {
  const at = new Map();
  const cols = Math.max(1, Math.floor(getElement('board').clientWidth / 410));
  const leaf = (n) => !core.getChildren(state, n.id).length || store.shut[n.id];
  function size(n) {
    if (leaf(n)) {
      return {w: CARD_WIDTH, h: CARD_HEIGHT};
    }
    const kids = core.getChildren(state, n.id);
    const r = flow(kids, n.id);
    return {
      w: Math.max(CARD_WIDTH * 2 + 16 + PADDING * 2, r.w + PADDING),
      h: r.h + PADDING,
    };
  }
  function flow(kids, parent) {
    const sz = new Map(kids.map((k) => [k.id, size(k)]));
    const xy = new Map();
    const root = !parent;
    const x0 = root ? 0 : PADDING;
    const y0 = root ? 0 : BOX_HEADER_HEIGHT + 6;
    const fixed = kids.filter(
      (k) =>
        store.places[k.id] ||
        (leaf(k) && store.auto[k.id]?.in === parent && !root),
    );
    const rest = kids.filter((k) => !fixed.includes(k));
    for (const k of fixed) {
      const p = store.places[k.id] ?? store.auto[k.id];
      xy.set(
        k.id,
        root
          ? {x: p.x, y: p.y}
          : {x: Math.max(PADDING, p.x), y: Math.max(y0, p.y)},
      );
    }
    const bottom = fixed.length
      ? Math.max(...fixed.map((k) => xy.get(k.id).y + sz.get(k.id).h)) + GAP
      : y0;
    if (root) {
      const col = Array(cols).fill(rest.length && fixed.length ? bottom : 0);
      const wide = 2 * CARD_WIDTH + 16 + 2 * PADDING + 22;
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
            ...state.links
              .filter((l) => l.to === k.id && kids.some((m) => m.id === l.from))
              .map((l) => rank(core.findItem(state, l.from), [...trail, k.id])),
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
          if (x > x0 && x + z.w > x0 + 2 * CARD_WIDTH + 16) {
            x = x0;
            y += tall + GAP;
            tall = 0;
          }
          xy.set(k.id, {x, y});
          if (leaf(k)) {
            store.auto[k.id] = {in: parent, x, y};
          }
          x += z.w + 16;
          tall = Math.max(tall, z.h);
        }
        y += tall + GAP;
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
    state.nodes.filter((n) => !n.in),
    null,
  );
  const abs = new Map();
  const go = (n, x, y, d) => {
    const p = at.get(n.id);
    const q = {...p, x: x + p.x, y: y + p.y, d};
    abs.set(n.id, q);
    if (!p.leaf) {
      core.getChildren(state, n.id).forEach((k) => go(k, q.x, q.y, d + 1));
    }
  };
  state.nodes.filter((n) => !n.in).forEach((n) => go(n, 0, 0, 0));
  return abs;
}
/**
 * 地図に出ている項目の番号を返す。たたんだ中にあれば、外側の入れ物の番号。
 * @param {string} id
 * @return {string|undefined}
 */
const findVisibleId = (id) => {
  let n = core.findItem(state, id);
  while (n && !positions.has(n.id)) {
    n = core.findItem(state, n.in);
  }
  return n?.id;
};
/**
 * 項目の色を決める材料を返す。
 * @param {!core.Node} n
 * @return {{status: string, old: boolean}}
 */
const getAppearance = (n) => {
  const st = view.statuses.get(n.id);
  const old =
    ['ready', 'theirs', 'unset', 'wait'].includes(st) &&
    core.countIdleDays(n, view.day) >= core.LIMIT_DAYS.stale;
  return {status: st, old};
};
/**
 * 項目に添える短い説明を作る。
 * @param {!core.Node} n
 * @return {string}
 */
function describeItem(n) {
  const {status: st, old} = getAppearance(n);
  const kids = core.getChildren(state, n.id);
  const out = [];
  if (kids.length) {
    const all = core.getDescendants(state, n.id);
    return `中に${all.length}件、今できる${all.filter((k) => view.statuses.get(k.id) === 'ready').length}件`;
  }
  out.push(
    st === 'wait'
      ? `${n.who || '相手'} ${core.countWaitingDays(state, n, view.day)}日`
      : st === 'habit'
        ? n.did === view.day
          ? '今日やった'
          : '習慣'
        : st === 'block'
          ? [
              n.on.length && core.formatDates(n.on),
              n.weekly && core.formatWeekly(n.weekly),
            ]
              .filter(Boolean)
              .join('、') || core.STATUS_LABELS.block
          : st === 'done' && n.result
            ? `${n.result}に決まった`
            : st === 'theirs'
              ? `${core.getAssignee(state, n).text}の番`
              : st === 'unset'
                ? '担当未定'
                : core.STATUS_LABELS[st],
  );
  if (n.on.length && st !== 'done' && st !== 'block') {
    out.push(core.formatDates(n.on));
  } else if (n.by && st !== 'done') {
    out.push(`${core.formatDateTime(n.by)}まで`);
  } else if (n.maybe.length && st !== 'done') {
    out.push('候補あり');
  }
  if (old) {
    out.push(`${core.countIdleDays(n, view.day)}日前`);
  }
  return out.join('・');
}
/**
 * 地図を描く。
 */
function drawMap() {
  if (currentTab !== 'map') {
    return;
  }
  positions = computeLayout();
  let boxes = '';
  let ns = '';
  let ps = '';
  let tags = '';
  let dots = '';
  for (const [id, p] of positions) {
    const n = core.findItem(state, id);
    const {status: st, old} = getAppearance(n);
    const css = `left:${p.x}px;top:${p.y}px`;
    if (p.leaf) {
      ns += `<div class="n ${st} ${old ? 'old' : ''} ${n.top ? 'top' : ''} ${selectedId === id ? 'sel' : ''}" data-id="${escapeHtml(id)}" tabindex="0" role="button" style="${css}"><b>${escapeHtml(n.title)}</b><small>${escapeHtml(describeItem(n))}</small></div>`;
      dots += `<div class="dot" data-dot="${escapeHtml(id)}" style="left:${p.x + CARD_WIDTH / 2 - 22}px;top:${p.y + CARD_HEIGHT - 16}px"></div>`;
    } else {
      boxes += `<div class="box ${p.d % 2 ? 'deep' : ''} ${selectedId === id ? 'sel' : ''}" data-box="${escapeHtml(id)}" style="${css};width:${p.w}px;height:${p.h}px"><div data-id="${escapeHtml(id)}"><b>${escapeHtml(n.title)}</b><small>${n.top ? '最優先' : ''}</small><button data-shut="${escapeHtml(id)}">たたむ</button></div></div>`;
    }
  }
  const done = new Set();
  for (const l of state.links) {
    const a = findVisibleId(l.from);
    const b = findVisibleId(l.to);
    if (!a || !b || a === b || done.has(a + b + l.when)) {
      continue;
    }
    done.add(a + b + l.when);
    const p = positions.get(a);
    const q = positions.get(b);
    const x1 = p.x + p.w / 2;
    const y1 = p.y + p.h;
    const x2 = q.x + q.w / 2;
    const y2 = q.y - 3;
    const k = Math.max(20, Math.abs(y2 - y1) / 2);
    const d = `M${x1} ${y1}C${x1} ${y1 + k} ${x2} ${y2 - k} ${x2} ${y2}`;
    const off = core.isSkipped(state, core.findItem(state, l.to));
    ps += `<path class="l ${off ? 'off' : ''}" d="${d}" marker-end="url(#ar)"/><path class="hit" data-link="${escapeHtml(l.from)}|${escapeHtml(l.to)}" d="${d}"/>`;
    if (l.when) {
      tags += `<div class="tag" style="left:${(x1 + x2) / 2}px;top:${(y1 + y2) / 2}px">${escapeHtml(l.when)}</div>`;
    }
  }
  getElement('world').innerHTML =
    `${boxes}<svg width="1" height="1"><defs><marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8Z" fill="var(--line)"/></marker></defs>${ps}<path id="pull" class="l"/></svg>${ns}${dots}${tags}`;
  getElement('hint').hidden = state.nodes.length > 0;
  getElement('hint').innerHTML =
    `まだ何もありません<small>下の「＋ 追加」で入れるか、空いている所を2回続けて押します。</small>`;
  applyCamera();
}
/**
 * 地図の位置と大きさを画面に反映する。
 * 引いた時は、文字の方を大きくして読めるようにする。
 */
const applyCamera = () => {
  const k = Math.min(1.9, Math.max(1, 0.8 / camera.z));
  getElement('world').style.setProperty('--k', k);
  getElement('world').classList.toggle('far', k > 1.25);
  getElement('world').style.transform =
    `translate(${camera.x}px,${camera.y}px) scale(${camera.z})`;
};
/**
 * 項目が収まるように、地図の位置と大きさを合わせる。
 * @param {boolean=} whole 縦にも全部を収めるかどうか。
 */
function fitMap(whole = false) {
  const b = getElement('board');
  const v = [...positions.values()];
  if (!v.length) {
    camera = {x: 0, y: 0, z: 1};
    return applyCamera();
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
  camera = {
    z,
    x: Math.max(10, (b.clientWidth - w * z) / 2) - x0 * z,
    y: 12 - y0 * z,
  };
  applyCamera();
}
/**
 * 項目が見える所へ地図を動かす。
 * @param {string} id
 */
function centerOn(id) {
  let open = false;
  for (const p of core.getAncestors(state, id)) {
    if (store.shut[p.id]) {
      delete store.shut[p.id];
      open = true;
    }
  }
  if (open) {
    drawMap();
  }
  if (currentTab !== 'map') {
    return;
  }
  const p = positions.get(id);
  const b = getElement('board');
  const low = innerWidth < 860 && panel ? 0.16 : 0.45;
  if (!p) {
    return;
  }
  camera.z = Math.max(camera.z, 0.8);
  camera.x = b.clientWidth / 2 - (p.x + Math.min(p.w, 340) / 2) * camera.z;
  camera.y = b.clientHeight * low - (p.y + 38) * camera.z;
  applyCamera();
}
/**
 * 出来事から状態を導き直し、画面に反映する。
 */
function refresh() {
  state = core.buildState(store.events);
  view = core.buildView(state, getCurrentDay());
  if (
    selectedId &&
    !selectedId.includes('|') &&
    !core.findItem(state, selectedId)
  ) {
    selectedId = null;
    if (panel === 'item') {
      closePanel();
    }
  }
  if (!gesture && !isNaming) {
    drawMap();
  } else {
    needsRedraw = true;
  }
  if (!isNaming) {
    renderPage();
  }
  if (panel) {
    if (
      getElement('side').contains(document.activeElement) &&
      /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
    ) {
      isPanelStale = true;
    } else {
      renderPanel();
    }
  }
}
let isPanelStale = false;
let gesture = null;

/* ---------- 触る ---------- */
const pointers = new Map();
let lastTap = null;
/**
 * 画面の座標を、地図の座標に直す。
 * @param {number} x
 * @param {number} y
 * @return {{x: number, y: number}}
 */
const toMapPoint = (x, y) => {
  const r = getElement('board').getBoundingClientRect();
  return {
    x: (x - r.left - camera.x) / camera.z,
    y: (y - r.top - camera.y) / camera.z,
  };
};
/**
 * その場所にある、いちばん内側の項目を返す。
 * @param {number} x
 * @param {number} y
 * @param {string=} skip この項目と、その中は除く。
 * @return {?string}
 */
function findItemAt(x, y, skip) {
  const w = toMapPoint(x, y);
  let hit = null;
  const no = skip
    ? new Set([skip, ...core.getDescendants(state, skip).map((n) => n.id)])
    : new Set();
  for (const [id, p] of positions) {
    if (
      !no.has(id) &&
      w.x >= p.x &&
      w.x <= p.x + p.w &&
      w.y >= p.y &&
      w.y <= p.y + p.h &&
      (!hit || p.d >= positions.get(hit).d)
    ) {
      hit = id;
    }
  }
  return hit;
}
/**
 * 重ねる先の項目に印を付ける。
 * @param {?string} id なければ印を消す。
 */
const highlightTarget = (id) => {
  document.querySelectorAll('.over').forEach((e) => e.classList.remove('over'));
  if (id) {
    document
      .querySelector(
        `.n[data-id="${CSS.escape(id)}"],.box[data-box="${CSS.escape(id)}"]`,
      )
      ?.classList.add('over');
  }
};
getElement('board').addEventListener('pointerdown', (e) => {
  if (e.button || e.target.closest('#tools,#naming,[data-shut]')) {
    return;
  }
  if (naming) {
    finishNaming(true);
  }
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  try {
    getElement('board').setPointerCapture(e.pointerId);
  } catch {
    /* 合図だけの試験 */
  }
  if (pointers.size === 2) {
    clearTimeout(gesture?.hold);
    const [a, b] = [...pointers.values()];
    resetDrag();
    gesture = {
      type: 'pinch',
      d: Math.hypot(a.x - b.x, a.y - b.y),
      z: camera.z,
      w: toMapPoint((a.x + b.x) / 2, (a.y + b.y) / 2),
    };
    return;
  }
  if (pointers.size > 2) {
    return;
  }
  const dot = e.target.closest('[data-dot]')?.dataset.dot;
  const id = e.target.closest('[data-id]')?.dataset.id;
  const link = e.target.closest('[data-link]')?.dataset.link;
  gesture = {
    type: dot ? 'link' : 'press',
    id: dot ?? id,
    link,
    x: e.clientX,
    y: e.clientY,
    cx: camera.x,
    cy: camera.y,
    moved: false,
  };
  // 指では、長押しで持ち上げる。すぐ動かした時は地図を動かす
  if (!dot && id) {
    if (e.pointerType === 'mouse') {
      gesture.grab = true;
    } else {
      gesture.hold = setTimeout(() => {
        if (gesture?.type === 'press' && !gesture.moved) {
          liftItem();
          navigator.vibrate?.(12);
        }
      }, 380);
    }
  }
});
/**
 * 項目を持ち上げて、動かせるようにする。
 */
function liftItem() {
  gesture.type = 'carry';
  gesture.el = [
    ...document.querySelectorAll(
      `.n[data-id="${CSS.escape(gesture.id)}"],.box[data-box="${CSS.escape(gesture.id)}"]`,
    ),
  ];
  gesture.el.forEach((x) => x.classList.add('held'));
}
/**
 * 持ち上げた項目と、引きかけの線を元に戻す。
 */
function resetDrag() {
  gesture?.el?.forEach((x) => {
    x.classList.remove('held');
    x.style.transform = '';
  });
  highlightTarget(null);
  getElement('pull')?.setAttribute('d', '');
}
getElement('board').addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) {
    return;
  }
  pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (gesture.type === 'pinch') {
    const [a, b] = [...pointers.values()];
    if (!b) {
      return;
    }
    const r = getElement('board').getBoundingClientRect();
    camera.z = Math.min(
      2.5,
      Math.max(
        0.25,
        (gesture.z * Math.hypot(a.x - b.x, a.y - b.y)) / gesture.d,
      ),
    );
    camera.x = (a.x + b.x) / 2 - r.left - gesture.w.x * camera.z;
    camera.y = (a.y + b.y) / 2 - r.top - gesture.w.y * camera.z;
    return applyCamera();
  }
  const dx = e.clientX - gesture.x;
  const dy = e.clientY - gesture.y;
  if (!gesture.moved && Math.hypot(dx, dy) < 9) {
    return;
  }
  if (!gesture.moved) {
    gesture.moved = true;
    clearTimeout(gesture.hold);
    if (gesture.type === 'press' && gesture.grab) {
      liftItem();
    }
  }
  if (gesture.type === 'press') {
    camera.x = gesture.cx + dx;
    camera.y = gesture.cy + dy;
    applyCamera();
  }
  if (gesture.type === 'carry') {
    gesture.el.forEach((x) => {
      x.style.transform = `translate(${dx / camera.z}px,${dy / camera.z}px)`;
    });
    gesture.over = findItemAt(e.clientX, e.clientY, gesture.id);
    highlightTarget(
      gesture.over !== core.findItem(state, gesture.id).in
        ? gesture.over
        : null,
    );
  }
  if (gesture.type === 'link') {
    const p = positions.get(gesture.id);
    const w = toMapPoint(e.clientX, e.clientY);
    getElement('pull').setAttribute(
      'd',
      `M${p.x + p.w / 2} ${p.y + p.h}L${w.x} ${w.y}`,
    );
    gesture.over = findItemAt(e.clientX, e.clientY, gesture.id);
    highlightTarget(gesture.over);
  }
});
/**
 * 指を離した時に、移す、つなぐ、開く、追加のどれかを決める。
 * @param {!PointerEvent} e
 */
function handlePointerUp(e) {
  if (!pointers.delete(e.pointerId) || !gesture) {
    return;
  }
  clearTimeout(gesture.hold);
  if (gesture.type === 'pinch') {
    if (!pointers.size) {
      gesture = null;
    }
    lastTap = null;
    return;
  }
  const a = gesture;
  resetDrag();
  gesture = null;
  if (e.type === 'pointercancel') {
    if (needsRedraw) {
      drawMap();
    }
    needsRedraw = false;
    return;
  }
  if (a.type === 'carry' && a.moved) {
    const n = core.findItem(state, a.id);
    const p = positions.get(a.id);
    const x = p.x + (e.clientX - a.x) / camera.z;
    const y = p.y + (e.clientY - a.y) / camera.z;
    const into = a.over ?? null;
    const q = into && positions.get(into);
    const same = into === n.in;
    if (same || record([{kind: 'move', item: n.id, data: {in: into}}])) {
      if (q?.leaf) {
        place(n.id, PADDING, BOX_HEADER_HEIGHT + 6);
      } else {
        place(n.id, x - (q?.x ?? 0), y - (q?.y ?? 0));
      }
      if (!same) {
        showToast(
          into
            ? `「${core.findItem(state, into).title}」の中に入れました。`
            : '外に出しました。',
          ['戻す', undoLast],
        );
      }
    }
    return drawMap();
  }
  if (a.type === 'link') {
    if (a.moved && a.over) {
      const key = `${a.id}|${a.over}`;
      if (record([{kind: 'link', item: a.id, data: {to: a.over}}])) {
        showToast(
          `「${core.findItem(state, a.id).title}」の次に「${core.findItem(state, a.over).title}」`,
          ['条件を書く', () => openPanel('link', key)],
        );
      }
    } else if (!a.moved) {
      showToast('この丸から次の項目まで線を引くと、順番になります。');
    }
    return drawMap();
  }
  if (needsRedraw) {
    drawMap();
    needsRedraw = false;
  }
  if (a.moved || a.type === 'carry') {
    lastTap = null;
    return;
  }
  if (a.link) {
    return openPanel('link', a.link);
  }
  if (a.id) {
    lastTap = null;
    return openPanel('item', a.id);
  }
  // 空いている所の2回目で、その場所に生やす。ここで焦点を当てないと、スマホのキーボードが開かない
  const now = performance.now();
  if (
    lastTap &&
    now - lastTap.t < 380 &&
    Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30
  ) {
    lastTap = null;
    startNaming(e.clientX, e.clientY);
  } else {
    lastTap = {t: now, x: e.clientX, y: e.clientY};
  }
}
for (const t of ['pointerup', 'pointercancel']) {
  getElement('board').addEventListener(t, handlePointerUp);
}
/**
 * 地図が受け取る操作かどうか。
 * @param {*} e
 * @return {boolean}
 */
const isMapEvent = (e) => !e.target.closest('#tools,#naming,[data-shut]');
getElement('board').addEventListener(
  'touchend',
  (e) => {
    if (isMapEvent(e) && e.cancelable) {
      e.preventDefault();
    }
  },
  {passive: false},
);
getElement('board').addEventListener('mousedown', (e) => {
  if (isMapEvent(e)) {
    e.preventDefault();
  }
});
getElement('board').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const r = getElement('board').getBoundingClientRect();
    const u = e.deltaMode ? 30 : 1;
    // 2本指の移動は地図の移動。つまむ動きと、Ctrl（⌘）を押しながらの回転は拡大
    if (e.ctrlKey || e.metaKey) {
      zoomBy(
        Math.exp(-e.deltaY * u * (Math.abs(e.deltaY) < 50 ? 0.01 : 0.0015)),
        e.clientX - r.left,
        e.clientY - r.top,
      );
    } else {
      camera.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * u;
      camera.y -= e.shiftKey && !e.deltaX ? 0 : e.deltaY * u;
      applyCamera();
    }
  },
  {passive: false},
);
let gestureStartZoom = 1;
for (const t of ['gesturestart', 'gesturechange']) {
  getElement('board').addEventListener(t, (e) => {
    e.preventDefault();
    if (t === 'gesturestart') {
      gestureStartZoom = camera.z;
    } else {
      const r = getElement('board').getBoundingClientRect();
      zoomBy(
        (gestureStartZoom * e.scale) / camera.z,
        e.clientX - r.left,
        e.clientY - r.top,
      );
    }
  });
}
getElement('board').addEventListener('contextmenu', (e) => e.preventDefault());
/**
 * 決めた点を動かさずに、地図の大きさを変える。
 * @param {number} k 倍率。
 * @param {number=} x
 * @param {number=} y
 */
function zoomBy(
  k,
  x = getElement('board').clientWidth / 2,
  y = getElement('board').clientHeight / 2,
) {
  const z = Math.min(2.5, Math.max(0.25, camera.z * k));
  camera.x = x - ((x - camera.x) * z) / camera.z;
  camera.y = y - ((y - camera.y) * z) / camera.z;
  camera.z = z;
  applyCamera();
}
getElement('world').addEventListener('click', (e) => {
  const id = e.target.closest('[data-shut]')?.dataset.shut;
  if (id) {
    store.shut[id] = true;
    localStore.set('shut', store.shut);
    drawMap();
  }
});
getElement('world').addEventListener('keydown', (e) => {
  const id = e.target.closest('.n')?.dataset.id;
  if (id && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openPanel('item', id);
  }
});
getElement('fit').onclick = () => fitMap(true);
getElement('legend').onclick = () => openPanel('help');

let naming = null;
/**
 * 押した場所に、新しい項目の名前の欄を出す。
 * @param {number} cx
 * @param {number} cy
 */
function startNaming(cx, cy) {
  const w = toMapPoint(cx, cy);
  const r = getElement('board').getBoundingClientRect();
  let into = findItemAt(cx, cy);
  while (into && positions.get(into).leaf) {
    into = core.findItem(state, into).in;
  }
  const p = into ? positions.get(into) : {x: 0, y: 0};
  naming = {
    into,
    x: w.x - CARD_WIDTH / 2 - p.x,
    y: w.y - CARD_HEIGHT / 2 - p.y,
  };
  isNaming = true;
  const f = getElement('naming');
  const i = getElement('newname');
  f.style.display = 'flex';
  i.value = '';
  const sx = cx - r.left - 105;
  let sy = cy - r.top - 22;
  const lim = r.height * 0.4;
  if (sy > lim && matchMedia('(pointer:coarse)').matches) {
    naming.up = sy - lim;
    camera.y -= sy - lim;
    sy = lim;
    applyCamera();
  } // キーボードに隠れない所まで、地図ごと上げる。書き終えたら戻す
  f.style.left = `${Math.max(8, Math.min(r.width - 218, sx))}px`;
  f.style.top = `${Math.max(8, sy)}px`;
  i.focus({preventScroll: true});
}
/**
 * 名前の欄を閉じる。
 * @param {boolean} ok 書いた名前で項目を作るかどうか。
 */
function finishNaming(ok) {
  if (!naming) {
    return;
  }
  if (naming.up) {
    camera.y += naming.up;
    applyCamera();
  }
  const t = getElement('newname').value.replace(/\s+/g, ' ').trim();
  const at = naming;
  naming = null;
  isNaming = false;
  getElement('naming').style.display = 'none';
  getElement('newname').blur();
  if (ok && t) {
    const id = core.createId('k');
    store.places[id] = {x: Math.round(at.x), y: Math.round(at.y)};
    if (
      record([
        {kind: 'make', item: id, data: {title: t, in: at.into, kind: 'task'}},
      ])
    ) {
      place(id, at.x, at.y);
    }
  } else if (needsRedraw) {
    needsRedraw = false;
    drawMap();
  }
}
getElement('naming').onsubmit = (e) => {
  e.preventDefault();
  finishNaming(true);
};
getElement('newname').onblur = () => finishNaming(true);
getElement('newname').onkeydown = (e) => {
  if (e.key === 'Escape') {
    finishNaming(false);
  }
};

/* ---------- 横の紙 ---------- */
/**
 * 横の紙（スマホでは下の紙）を開く。
 * @param {string} p
 * @param {string=} id
 */
function openPanel(p, id) {
  getElement('toast').style.display = 'none';
  if (p === 'item' || p === 'link') {
    selectedId = id;
  }
  panel = p;
  drawMap();
  renderPanel();
  getElement('body').scrollTop = 0;
  if (p === 'item') {
    const q = positions.get(id);
    const y = q && q.y * camera.z + camera.y;
    if (innerWidth < 860 && y > getElement('board').clientHeight * 0.22) {
      camera.y -= y - getElement('board').clientHeight * 0.08;
      applyCamera();
    }
  }
}
/**
 * 横の紙を閉じる。
 */
function closePanel() {
  panel = null;
  selectedId = null;
  getElement('side').classList.remove('on');
  drawMap();
}
getElement('close').onclick = closePanel;
let planDays = 7;
let planOffset = 0;
/**
 * 画面を切り替える。
 * @param {string} t
 * @param {?string=} id プロジェクトの画面で、中を見る入れ物。
 */
function switchTab(t, id = null) {
  currentTab = t;
  projectId = id;
  planOffset = 0;
  if (panel) {
    closePanel();
  }
  document.body.dataset.tab = t;
  for (const b of document.querySelectorAll('nav [data-tab]')) {
    b.toggleAttribute('aria-current', b.dataset.tab === t);
  }
  drawMap();
  renderPage();
  getElement('page').scrollTop = 0;
  if (t === 'map' && !hasFitted && state.nodes.length) {
    hasFitted = true;
    fitMap();
  }
}
for (const b of document.querySelectorAll('nav [data-tab]')) {
  b.onclick = () => switchTab(b.dataset.tab);
}
getElement('b-add').onclick = () => {
  openPanel('add');
  getElement('a-name').focus();
};
getElement('b-set').onclick = () => openPanel('set');
/**
 * 誰が、どのくらい確かに、どこで言ったかを1行にする。
 * @param {!core.LedgerEvent} e
 * @return {string}
 */
const formatSource = (e) =>
  `${escapeHtml(e.by)}・${core.CERTAINTY_LABELS[e.certainty]}・${e.source.type === 'screen' ? '画面操作' : `${core.SOURCE_LABELS[e.source.type] ?? ''} ${escapeHtml(e.source.ref)}`}`;
/**
 * 起きた日を「今日」か「12/28」の形にする。
 * @param {!core.LedgerEvent} e
 * @return {string}
 */
const formatHappened = (e) =>
  e.happened.slice(0, 10) === view.day
    ? '今日'
    : core.formatMonthDay(e.happened);
/**
 * 押すと操作 a をするボタンを作る。
 * @param {string} a
 * @param {string} t
 * @param {string=} cls
 * @return {string}
 */
const renderButton = (a, t, cls = '') =>
  `<button data-a="${escapeHtml(a)}" class="${cls}">${escapeHtml(t)}</button>`;
/**
 * 押すと項目が開く行を作る。
 * @param {!core.Node} n
 * @param {string} sub
 * @return {string}
 */
const renderItemRow = (n, sub) =>
  `<button class="pick" data-go="${escapeHtml(n.id)}"><span>${escapeHtml(n.title)}</span><small>${escapeHtml(sub)}</small></button>`;
/**
 * 横の紙の中身を描く。
 */
function renderPanel() {
  isPanelStale = false;
  getElement('side').classList.add('on');
  const [t, h] = {
    item: renderItem,
    link: renderLink,
    add: renderAddForm,
    set: renderSettings,
    help: renderHelp,
    key: renderKeyForm,
  }[panel]();
  getElement('title').textContent = t;
  getElement('body').innerHTML = h;
  rememberFolds(getElement('body'));
}
/**
 * 項目の詳しい画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderItem() {
  const n = core.findItem(state, selectedId);
  const st = view.statuses.get(selectedId);
  const l = n.last;
  const o = core.getDecisionOptions(state, n);
  const hist = state.all.filter((e) => e.item === selectedId).reverse();
  const idle = core.countIdleDays(n, view.day);
  const d = core.findNearestDue(state, n, view.day);
  const acts =
    st === 'done'
      ? [renderButton('reopen', 'まだ終わっていない')]
      : n.kind === 'habit'
        ? [n.did === view.day ? '' : renderButton('did', '今日やった', 'main')]
        : n.kind === 'wish' || n.kind === 'block'
          ? []
          : o.length
            ? o.map((x) =>
                renderButton(`decide:${x}`, `「${x}」に決まった`, 'main'),
              )
            : n.kind === 'wait'
              ? [
                  renderButton('reply', '返事が来た', 'main'),
                  renderButton('done', 'もう待たない'),
                ]
              : [
                  renderButton('done', '終わった', 'main'),
                  renderButton('ask', '相手に渡した'),
                ];
  const g = view.asks.filter((e) => e.item === selectedId);
  const [m] = n.maybe;
  return [
    n.title,
    `${g.map((e) => `<div class="last"><span class="soft">Museの推測。まだ反映していません</span><b>${escapeHtml(core.describeEvent(state, e))}</b>${escapeHtml(e.source.ref)}<div class="row">${renderButton(`yes:${e.id}`, 'そう', 'main')}${renderButton(`no:${e.id}`, '違う')}</div></div>`).join('')}
  <div class="row">${acts.join('')}</div>
  <p>${core.STATUS_LABELS[st]}${n.kind === 'block' ? `。効く範囲は${escapeHtml(core.getBlockScope(state, n).name)}` : `。担当は${escapeHtml(core.getAssignee(state, n).text || '未定')}${core.getAssignee(state, n).from ? `（「${escapeHtml(core.getAssignee(state, n).from.title)}」から）` : ''}`}${st === 'wait' ? `。${escapeHtml(n.who || '相手は未記入')}を${core.countWaitingDays(state, n, view.day)}日${n.until ? `。${n.until.day ? `${core.formatDateTime(n.until.day)}まで待つ` : ''}${n.until.then ? `。来なければ「${escapeHtml(n.until.then)}」` : ''}` : ''}` : ''}${
    st === 'rest'
      ? core.getBlockers(state, n).length
        ? `。先に${core
            .getBlockers(state, n)
            .map((b) => `「${escapeHtml(b.title)}」`)
            .join('')}`
        : '。決まった日はまだ来ていない'
      : ''
  }${d && d.node !== n ? `。この先に「${escapeHtml(d.node.title)}」（${core.formatDateTime(d.date)}）` : ''}${n.checked && n.checked !== l ? `。最後に確かめたのは${core.formatMonthDay(n.checked.happened)}（${formatSource(n.checked)}）` : ''}</p>
  <label>メモ<textarea id="f-note" rows="3" maxlength="5000" placeholder="考えたこと、気をつけること">${escapeHtml(localStore.get(`note:${n.id}`) ?? n.note)}</textarea></label>
  <div class="last"><span class="soft">最後の出来事</span><b>${escapeHtml(core.describeEvent(state, l))}</b>${escapeHtml(formatHappened(l))}${idle ? `（${idle}日前）` : ''}・${formatSource(l)}${l.source.quote ? `<p class="soft">「${escapeHtml(l.source.quote)}」</p>` : ''}</div>
  ${renderFold(
    'edit',
    '名前、日付、担当を変える',
    `<label>名前<input id="f-name" value="${escapeHtml(n.title)}" maxlength="80"></label>
  <div class="two"><label>種類<select id="f-type">${Object.entries(
    core.ITEM_TYPE_LABELS,
  )
    .map(
      ([k, v]) =>
        `<option value="${k}" ${k === n.kind ? 'selected' : ''}>${v}</option>`,
    )
    .join(
      '',
    )}</select></label><label>待つ相手<input id="f-who" value="${escapeHtml(n.who)}"></label>
  <label>締切<input id="f-by" type="date" value="${n.by.slice(0, 10)}"></label><label>締切の時刻<input id="f-byt" type="time" value="${n.by.slice(11)}"></label>
  <label>${n.kind === 'block' ? '使えない日' : '決まった日'}<input id="f-on" type="date" value="${n.on[0]?.slice(0, 10) ?? ''}"></label><label>その時刻<input id="f-ont" value="${n.on[0]?.slice(11) ?? ''}" placeholder="16:00-17:00"></label>
  ${n.kind === 'wait' ? `<label>いつまで待つか<input id="f-ud" type="date" value="${n.until?.day.slice(0, 10) ?? ''}"></label><label>来なければ<input id="f-ut" value="${escapeHtml(n.until?.then)}" maxlength="80"></label>` : ''}${n.kind === 'block' ? `<label>毎週の曜日<input id="f-wd" value="${n.weekly ? n.weekly.week.map((i) => '日月火水木金土'[i]).join('') : ''}" placeholder="土"></label><label>毎週の時刻<input id="f-wt" value="${n.weekly?.from ? n.weekly.from + (n.weekly.to && `-${n.weekly.to}`) : ''}" placeholder="10:00-12:00"></label>` : ''}
  <label>候補のはじめ<input id="f-ma" type="date" value="${m?.[0] ?? ''}"></label><label>候補のおわり<input id="f-mb" type="date" value="${m?.[1] ?? ''}"></label>
  <label>担当者<input id="f-owner" value="${escapeHtml(n.owner)}" placeholder="${escapeHtml(core.getAssignee(state, n).text || '本人、未定、名前')}"></label><label>所要の幅（日）<input id="f-size" placeholder="2-5" value="${n.size ? n.size.join('-') : ''}"></label></div>
  ${n.on.length > 1 ? `<p class="soft">日は${escapeHtml(core.formatDates(n.on))}。上の欄で書き換えると1つになります。</p>` : ''}${n.maybe.length > 1 ? `<p class="soft">候補は${escapeHtml(n.maybe.map(core.formatDateRange).join('か'))}。上の欄で書き換えると1つになります。</p>` : ''}`,
  )}
  ${renderFold('past', `これまでの出来事 ${hist.length}件`, `<p class="soft">出典はMuseが書いたもので、照合はしていません。</p><div class="book">${hist.map((e) => `<div class="${state.dead.has(e.id) ? 'dead' : ''}"><time>${core.formatMonthDay(e.happened)}</time><span>${escapeHtml(core.describeEvent(state, e))}<small>${formatSource(e)}${state.dead.has(e.id) ? '・打ち消した' : state.late.has(e.id) ? '・後から届いた古い出来事なので、今の状態は変えていない' : ''}</small></span>${state.dead.has(e.id) || e.kind === 'make' ? '' : `<button data-a="void:${escapeHtml(e.id)}">打ち消す</button>`}</div>`).join('')}</div>`)}
  ${renderFold('more', 'ほかの操作', `<div class="row">${renderButton('check', '今もこのままと確かめた')}${currentTab === 'map' ? '' : renderButton('onmap', '地図で見る')}${renderButton('top', n.top ? '最優先の印を外す' : '最優先の印を付ける')}${store.shut[n.id] ? renderButton('unfold', '中を開く') : ''}${n.in ? renderButton('outside', '外に出す') : ''}${renderButton('drop', 'やめる')}</div>`)}`,
  ];
}
/**
 * 順番の線の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderLink() {
  const [a, b] = selectedId.split('|');
  const l = state.links.find((x) => x.from === a && x.to === b);
  if (!l) {
    return ['線', '<p>この線は外れています。</p>'];
  }
  return [
    '順番',
    `<p>「${escapeHtml(core.findItem(state, a).title)}」が終わったら「${escapeHtml(core.findItem(state, b).title)}」</p><label>この道に進む条件<input id="f-cond" value="${escapeHtml(l.when)}" placeholder="続ける" maxlength="40"></label><div class="row">${renderButton('cond:続ける', '続ける')}${renderButton('cond:抜ける', '抜ける')}${renderButton('cond:', '条件なし')}${renderButton('unlink', '線を外す')}</div><p class="soft">同じ項目から、条件の違う線を2本引くと分かれ道になります。</p>`,
  ];
}
/**
 * Museの推測に「そう」「違う」で答える欄を作る。
 * @param {!core.LedgerEvent} e
 * @return {string}
 */
const renderGuess = (e) =>
  e.kind === 'make'
    ? `<div class="last"><span class="soft">Museの推測。まだ項目になっていません</span><b>${escapeHtml(e.data.title)}</b>${escapeHtml(e.source.ref)}<div class="row">${renderButton(`yes:${e.id}`, 'そう', 'main')}${renderButton(`no:${e.id}`, '違う')}</div></div>`
    : renderItemRow(
        core.findItem(state, e.item),
        `推測: ${core.describeEvent(state, e)}`,
      );
/**
 * 開け閉めできる欄を作る。開いたかどうかは、描き直しても残る。
 * @param {string} id
 * @param {string} t
 * @param {string} h
 * @return {string}
 */
const renderFold = (id, t, h) =>
  `<details data-f="${id}" ${openFolds.has(id) ? 'open' : ''}><summary>${t}</summary>${h}</details>`;
/**
 * 開け閉めを覚えるようにする。
 * @param {!Element} el
 */
function rememberFolds(el) {
  for (const d of el.querySelectorAll('details')) {
    d.ontoggle = () => {
      if (d.open) {
        openFolds.add(d.dataset.f);
      } else {
        openFolds.delete(d.dataset.f);
      }
    };
  }
}
/**
 * 今の画面（地図のほか）を描く。
 */
function renderPage() {
  if (currentTab === 'map') {
    return;
  }
  const [t, h] = {todo: renderTodo, project: renderProject, plan: renderPlan}[
    currentTab
  ]();
  getElement('page').innerHTML = `${t && `<h2>${t}</h2>`}${h}`;
  rememberFolds(getElement('page'));
}
/**
 * 初めの n 件だけを見せ、残りはたたむ。
 * @param {string} id
 * @param {!Array<string>} xs
 * @param {number} n
 * @param {string} none 0件の時の文。
 * @return {string}
 */
const renderShortList = (id, xs, n, none) =>
  xs.length
    ? `${xs.slice(0, n).join('')}${xs.length > n ? renderFold(id, `ほか${xs.length - n}件を見る`, xs.slice(n).join('')) : ''}`
    : `<p class="soft">${none}</p>`;
/**
 * 本人が決めることを集める。
 * @param {!core.View} v
 * @return {!Array<string>}
 */
function collectDecisions(v) {
  const seen = new Set();
  const once = (n, h) => (seen.has(n.id) ? [] : (seen.add(n.id), [h]));
  const week = projectId
    ? {decide: []}
    : core.buildFrame(state, view.day, 7, view);
  const out = projectId ? [] : [renderNameQuestion()].filter(Boolean);
  for (const f of v.forks) {
    out.push(
      ...once(
        f.node,
        renderItemRow(
          f.node,
          `どちらにするか: ${f.options.map((o) => o.name).join('、')}`,
        ),
      ),
    );
  }
  for (const x of week.decide) {
    out.push(...once(x.node, renderItemRow(x.node, x.text)));
  }
  for (const e of v.asks) {
    out.push(renderGuess(e));
  }
  for (const c of v.clash) {
    out.push(
      `<p><b>${core.formatMonthDay(c.date)}に予定が${c.items.length}つ</b>${c.items.map((n) => renderItemRow(n, core.formatDates(n.on))).join('')}</p>`,
    );
  }
  return out;
}
/**
 * 「今日やること」「待っていること」「決めること」の3つの欄を作る。
 * どのまとまりの中でも、同じ形で見せる。
 * @param {!core.View} v
 * @return {string}
 */
function renderThreeColumns(v) {
  const due = (x) => x.due && x.due.left <= 0;
  const today = v.now.filter(due);
  const next = v.now.filter((x) => !due(x));
  const row = (x) =>
    renderItemRow(x.node, x.why === '日付も印もない' ? '日付なし' : x.why);
  const rest = [
    ...(today.length ? today.slice(3) : []),
    ...next.slice(today.length ? 0 : 3),
  ];
  const what = collectDecisions(v);
  const late = v.waits.map((x) =>
    renderItemRow(
      x.node,
      `${x.who} ${x.days}日${x.node.until?.day ? `。${core.formatDateTime(x.node.until.day)}まで待つ` : ''}`,
    ),
  );
  return `<div class="three"><section><h3>今日やること</h3>${today.length ? today.slice(0, 3).map(row).join('') : `<p class="soft">${v.now.length ? '今日が期限のものはありません。次に近いもの' : 'ありません'}</p>${next.slice(0, 3).map(row).join('')}`}${rest.length ? renderFold('now', `ほかに今できること ${rest.length}件`, renderByTime(rest, row)) : ''}</section>
  <section><h3>待っていること</h3>${renderShortList('wait', late, 2, 'ありません')}</section>
  <section><h3>決めること</h3>${renderShortList('decide', what, what[0]?.startsWith('<div') ? 1 : 2, 'ありません')}</section></div>`;
}
/**
 * 近い順の見出しに分けて並べる。
 * @param {!Array<*>} xs
 * @param {function(*): string} row
 * @return {string}
 */
const renderByTime = (xs, row) =>
  [
    ['7日以内', (x) => x.due && x.due.left <= 7],
    ['その先', (x) => x.due && x.due.left > 7],
    ['日付なし', (x) => !x.due],
  ]
    .map(([t, f]) => [t, xs.filter(f)])
    .filter(([, a]) => a.length)
    .map(([t, a]) => `<h4>${t}</h4>${a.map(row).join('')}`)
    .join('');
/**
 * 「わたし」の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderTodo() {
  return [
    '',
    `${renderThreeColumns(view)}${view.theirs.length ? renderFold('theirs', `ほかの人の番 ${view.theirs.length}件`, view.theirs.map(renderTheirs).join('')) : ''}${view.unset.length ? renderFold('unset', `担当が決まっていない ${view.unset.length}件`, view.unset.map((x) => renderItemRow(x.node, x.why)).join('')) : ''}`,
  ];
}
/**
 * 中に項目がある入れ物を返す。
 * @param {?string} id
 * @return {!Array<!core.Node>}
 */
const getBoxes = (id) =>
  state.nodes.filter(
    (n) => (n.in ?? null) === id && core.getChildren(state, n.id).length,
  );
/**
 * プロジェクトの札を作る。
 * @param {!core.Node} n
 * @return {string}
 */
const renderCard = (n) => {
  const v = core.buildView(state, view.day, n.id);
  const d = core.findNearestDue(state, n, view.day);
  return `<button class="card" data-in="${escapeHtml(n.id)}"><b>${escapeHtml(n.title)}</b><small>今できる ${v.now.length}・待ち ${v.waits.length}・決める ${v.forks.length + v.asks.length}${d ? `<br>${core.formatDateTime(d.date)} ${escapeHtml(d.node === n ? 'まで' : d.node.title)}` : ''}</small></button>`;
};
/**
 * 「プロジェクト」の画面を作る。中にまとまりがあれば、同じ形のまま1段ずつ入っていける。
 * @return {!Array<string>} 題とHTML。
 */
function renderProject() {
  const n = projectId && core.findItem(state, projectId);
  if (projectId && !n) {
    projectId = null;
  }
  const kids = getBoxes(projectId);
  const lone = state.nodes.filter(
    (k) =>
      (k.in ?? null) === projectId &&
      !core.getChildren(state, k.id).length &&
      k.kind !== 'block',
  );
  const done = lone.filter((k) => core.isClosed(state, k));
  const left = lone.filter((k) => !done.includes(k));
  const line = (k) => renderItemRow(k, describeItem(k));
  const way = n
    ? `<div class="way"><button data-in="">プロジェクト</button>${[
        ...core.getAncestors(state, n.id),
      ]
        .reverse()
        .map(
          (p) =>
            `<span>›</span><button data-in="${escapeHtml(p.id)}">${escapeHtml(p.title)}</button>`,
        )
        .join('')}</div>`
    : '';
  return [
    n ? escapeHtml(n.title) : 'プロジェクト',
    `${way}${n ? `${renderThreeColumns(core.buildView(state, view.day, projectId))}<div class="row">${`<button data-go="${escapeHtml(n.id)}">「${escapeHtml(n.title)}」のメモと日付</button>`}</div>` : ''}${kids.length ? `${n ? '<h3>中のまとまり</h3>' : ''}<div class="cards">${kids.map(renderCard).join('')}</div>` : n ? '' : '<p class="soft">まだありません。項目を別の項目の中に入れると、ここに出ます。</p>'}
  ${left.length ? renderFold(`lone${projectId ?? ''}`, `${n ? 'ここにある項目' : 'どこにも入っていない項目'} ${left.length}件`, left.map(line).join('')) : ''}${done.length ? renderFold(`done${projectId ?? ''}`, `終わったもの ${done.length}件`, done.map(line).join('')) : ''}`,
  ];
}
/**
 * 「予定」の画面を作る。1日、1週間、1か月、いちばん遠い締切までを見る。
 * @return {!Array<string>} 題とHTML。
 */
function renderPlan() {
  const wide = planDays || core.getHorizonDays(state, view.day);
  const start = core.addDays(view.day, planOffset * wide);
  const f = core.buildFrame(state, start, wide, view);
  const sec = (t, xs) =>
    xs.length ? `<section><h3>${t}</h3>${xs.join('')}</section>` : '';
  const what = {on: '予定', by: '締切', block: '使えない時間'};
  const name = (d) =>
    `${d === view.day ? '今日 ' : ''}${core.formatMonthDay(d)}（${'日月火水木金土'[new Date(d).getUTCDay()]}）`;
  const who = (n) => {
    const c = core.getAssignee(state, n);
    return c.side === 'theirs'
      ? `・${c.text}`
      : c.side === 'unset' && n.kind !== 'block'
        ? '・担当未定'
        : '';
  };
  const all = Array.from(
    {length: wide > 14 ? 0 : wide},
    (_, i) =>
      f.days.find((d) => d.date === core.addDays(start, i)) ?? {
        date: core.addDays(start, i),
        rows: [],
        over: [],
        mins: 0,
      },
  );
  const body = `${wide > 14 ? renderTimeline(f, start, wide) : `<div class="days">${all.map((d) => sec(name(d.date), [...(d.rows.length ? [] : ['<p class="soft">なし</p>']), ...d.rows.map((r) => `<div class="slot"><time>${escapeHtml(r.time || '時刻なし')}</time>${renderItemRow(r.node, what[r.what] + who(r.node))}</div>`), ...(d.mins ? [`<p class="soft">予定は合わせて${Math.floor(d.mins / 60) ? `${Math.floor(d.mins / 60)}時間` : ''}${d.mins % 60 ? `${d.mins % 60}分` : ''}</p>`] : []), ...d.over.map(([a, b]) => `<p class="hit2">重なり: ${escapeHtml(a.title)}と${escapeHtml(b.title)}</p>`)])).join('')}</div>`}
  ${sec('使えない時間が効くところ', view.limits.filter((l) => l.hits.some((h) => core.getDatePart(h.to) >= f.day && core.getDatePart(h.to) <= f.last)).map(renderLimit))}`;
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
          `<button data-a="span:${n}" class="${n === planDays ? 'main' : ''}" aria-pressed="${n === planDays}">${t}</button>`,
      )
      .join(
        '',
      )}</div><div class="row"><b>${core.formatMonthDay(start)}〜${wide > 300 ? `${f.last.slice(0, 4)}/` : ''}${core.formatMonthDay(f.last)}</b>${planDays ? `${renderButton('shift:-1', '前へ')}${renderButton('shift:1', '次へ')}${planOffset ? renderButton('shift:0', '今日へ') : ''}` : ''}</div>${body.trim() || '<p>この間に、日付のあるものはありません。</p>'}`,
  ];
}
/**
 * ほかの人の番の行を作る。終わった先にある、本人のことも見せる。
 * @param {*} x
 * @return {string}
 */
const renderTheirs = (x) =>
  renderItemRow(
    x.node,
    `${x.who}。${x.why}${x.next.length ? `。終わると「${x.next.map((n) => n.title).join('」「')}」へ` : ''}`,
  );
/**
 * 使えない時間と、効く範囲の行を作る。
 * @param {*} l
 * @return {string}
 */
const renderLimit = (l) =>
  renderItemRow(
    l.node,
    `${describeItem(l.node)}。効く範囲は${l.scope}${l.hits.map((x) => `。「${x.node.title}」は${core.formatDateTime(x.to)}まで使える日が${x.free}/${x.all}日`).join('')}`,
  );
/**
 * 期間の長さが見える図を作る。
 * 棒は、始められる日から締切まで。斜線は、全部に効く使えない日。
 * @param {!core.Frame} f
 * @param {string} start
 * @param {number} wide
 * @return {string}
 */
function renderTimeline(f, start, wide) {
  const at = (d) =>
    Math.max(
      0,
      Math.min(
        100,
        (core.countDaysBetween(start, core.getDatePart(d)) / wide) * 100,
      ),
    );
  const ticks = [];
  let last = -99;
  for (let i = 0; i < wide; i++) {
    const d = core.addDays(start, i);
    if (
      (wide > 60 ? d.endsWith('-01') : new Date(d).getUTCDay() === 1) &&
      i - last > wide / 7
    ) {
      ticks.push(d);
      last = i;
    }
  }
  const no = Array.from({length: wide}, (_, i) =>
    core.addDays(start, i),
  ).filter((d) =>
    view.blocks.some(
      (b) =>
        core.getBlockScope(state, b).name === '全部' &&
        (b.on.includes(d) ||
          (b.weekly &&
            !b.weekly.from &&
            b.weekly.week.includes(new Date(d).getUTCDay()))),
    ),
  );
  if (!f.bars.length) {
    return '';
  }
  return `<h3>日付のあるもの ${f.bars.length}件</h3><div class="axis">${ticks.map((d) => `<span class="tick" style="left:${at(d)}%">${core.formatMonthDay(d)}</span>`).join('')}${no.map((d) => `<span class="no" style="left:${at(d)}%;width:${100 / wide}%"></span>`).join('')}${f.bars.map((x) => `<button class="bar ${x.soft ? 'soft' : ''} ${x.who.side === 'theirs' ? 'side' : ''}" data-go="${escapeHtml(x.node.id)}">${escapeHtml(x.node.title)}<small>${x.left > 300 ? `${x.to.slice(0, 4)}/` : ''}${core.formatDateTime(x.to)}${x.soft ? 'の候補' : x.node.by ? 'まで' : ''}。${x.left < 0 ? `${-x.left}日過ぎ` : `あと${x.left}日`}${x.by.size ? `、使える日${x.free}日` : ''}${x.who.side === 'theirs' ? `。${escapeHtml(x.who.text)}` : x.who.side === 'unset' ? '。担当未定' : ''}</small><i style="--a:${at(x.from)}%;--b:${Math.min(100, at(x.to) + 100 / wide)}%"></i></button>`).join('')}</div>${f.beyond ? `<p class="soft">この先の締切が、ほかに${f.beyond}件。</p>` : ''}`;
}
/**
 * 担当に出てくる名前のどれが本人かを、1度だけ押して決める欄を作る。
 * @return {string}
 */
function renderNameQuestion() {
  const xs = state.me.set
    ? []
    : [
        ...new Set(
          state.nodes
            .flatMap((n) => core.splitOwners(n.owner))
            .filter((o) => o !== '本人' && o !== '未定'),
        ),
      ];
  return xs.length
    ? `<div class="last"><b>この中に、あなたの名前はありますか</b>決めるまで、全員をほかの人として扱います。<div class="row">${xs
        .slice(0, 6)
        .map((x) => renderButton(`me:${x}`, x))
        .join('')}${renderButton('me:', 'ない')}</div></div>`
    : '';
}
/**
 * 追加の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderAddForm() {
  const d = localStore.get('add') ?? {};
  const spots = state.nodes.filter(
    (n) => core.getChildren(state, n.id).length && !core.isClosed(state, n),
  );
  const at = d.in ?? (currentTab === 'project' ? projectId : '') ?? '';
  return [
    '追加',
    `<form id="addform"><label>何をする？<input id="a-name" value="${escapeHtml(d.name)}" maxlength="80" placeholder="例: 申請書を送る" autocomplete="off" enterkeyhint="done" required></label><div class="row"><button class="main">追加する</button></div>
  <label>いつまで（なくてもよい）<input id="a-by" type="date" value="${escapeHtml(d.by)}"></label><label>どのプロジェクト（なくてもよい）<select id="a-in"><option value="">入れない</option>${spots
    .map(
      (n) =>
        `<option value="${escapeHtml(n.id)}" ${n.id === at ? 'selected' : ''}>${escapeHtml(
          [...core.getAncestors(state, n.id)]
            .reverse()
            .map((p) => `${p.title} › `)
            .join('') + n.title,
        )}</option>`,
    )
    .join('')}</select></label></form>`,
  ];
}
/**
 * 地図の見かたの画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderHelp() {
  const eg = (c, t) =>
    `<div class="eg"><span class="n ${c}"></span><p>${t}</p></div>`;
  return [
    '地図の見かた',
    `${eg('ready', '塗りつぶし: 今できる')}${eg('wait', '太い枠: 返事を待っている')}${eg('theirs', '点線: ほかの人の番か、担当が決まっていない')}${eg('rest', '細い枠: まだ先。前のものが終わると始められる')}${eg('block', '破線: 使えない時間')}${eg('old ready', `灰色: ${core.LIMIT_DAYS.stale}日以上、動きがない`)}${eg('rest top', '黄色い印: 最優先')}
  <h3>矢印</h3><p>元が終わったら、先へ進む。矢印の上の言葉は、その道に進む条件。</p><h3>動かしかた</h3><p>2本の指でつまむと、大きさが変わる。長く押してから動かすと、置き場所が変わる。別の項目に重ねると、その中に入る。下の丸から線を引くと、順番になる。</p>`,
  ];
}
/**
 * 全部の項目、順番、出来事を文章にする。
 * @return {string}
 */
function exportText() {
  const out = [`Acasic　${view.day}`, ''];
  const walk = (n, d) => {
    out.push(`${'　'.repeat(d)}・${n.title}（${describeItem(n)}）`);
    core.getChildren(state, n.id).forEach((k) => walk(k, d + 1));
  };
  state.nodes.filter((n) => !n.in).forEach((n) => walk(n, 0));
  out.push('', '順番');
  state.links.forEach((l) =>
    out.push(
      `・${core.findItem(state, l.from).title} → ${core.findItem(state, l.to).title}${l.when ? `（${l.when}場合）` : ''}`,
    ),
  );
  out.push('', '出来事');
  state.all.forEach((e) =>
    out.push(
      `${e.happened} ${e.by} ${state.all.find((x) => x.kind === 'make' && x.item === e.item)?.data.title ?? ''} ${core.describeEvent(state, e)}［${core.CERTAINTY_LABELS[e.certainty]}、${core.SOURCE_LABELS[e.source.type] ?? ''} ${e.source.ref}］${state.dead.has(e.id) ? '（打ち消した）' : ''}`,
    ),
  );
  return out.join('\n');
}
/**
 * 設定の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderSettings() {
  const u = core.findUndoTarget(state, 'me');
  return [
    '設定',
    `<h3>直前の操作</h3>${u.ok ? `<p>${escapeHtml(core.findItem(state, u.last.item)?.title ?? '')} ${escapeHtml(core.describeEvent(state, u.last))}</p><div class="row">${renderButton('undo', 'これを戻す')}</div>` : '<p class="soft">戻せるものはありません。</p>'}
  ${renderFold(
    'log',
    'これまでの出来事',
    `<div class="book">${[...state.all]
      .reverse()
      .slice(0, 60)
      .map(
        (e) =>
          `<div class="${state.dead.has(e.id) ? 'dead' : ''}"><time>${core.formatMonthDay(e.happened)}</time><span>${escapeHtml(core.findItem(state, e.item)?.title ?? '')} ${escapeHtml(core.describeEvent(state, e))}<small>${formatSource(e)}</small></span></div>`,
      )
      .join(
        '',
      )}</div>${state.all.length > 60 ? `<p class="soft">ほか${state.all.length - 60}件は、保存したファイルに入ります。</p>` : ''}`,
  )}
  ${renderFold('name', '自分の名前', `<div class="two"><label>見せる名前<input id="f-me" value="${escapeHtml(state.me.show)}" maxlength="20"></label><label>別の書き方<input id="f-names" value="${escapeHtml(state.me.names.join('、'))}" placeholder="、で区切る"></label></div><p class="soft">担当と題名に出る自分の名前が、見せる名前に揃います。</p>`)}
  ${renderFold('files', '全部をファイルに保存', `<div class="row">${renderButton('o-text', '文章で保存', 'main')}${renderButton('o-json', 'JSONで保存')}${renderButton('o-copy', '文章を写す')}</div>`)}
  ${renderFold('links', 'ほかの端末とMuse', `<p class="soft">リンクを知っている人は、中身を読んで変えられます。</p><div class="row">${renderButton('l-screen', '別の端末で開くリンクを写す')}${renderButton('l-muse', 'Museに渡すリンクを写す')}</div>`)}
  ${renderFold('bye', 'この端末で使うのをやめる', `<p>この端末からだけ消えます。中身はなくなりません。もう一度使うには、リンクが要ります。</p><div class="row">${renderButton('forget', 'この端末から消す')}</div>`)}`,
  ];
}
/**
 * ファイルとして保存する。
 * @param {string} name
 * @param {string} data
 * @param {string} type
 */
function downloadFile(name, data, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], {type}));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
/**
 * リンクを貼る画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderKeyForm() {
  return [
    'リンクで開く',
    `<p>使っている端末の「設定」の「ほかの端末とMuse」でリンクを写し、ここに貼ってください。</p><form id="keyform"><label>リンク<input id="f-key" autocomplete="off" autocapitalize="off" spellcheck="false" required></label><div class="row"><button class="main">開く</button></div></form>`,
  ];
}
/**
 * 文字を写して、結果を知らせる。
 * @param {string} t
 */
const copyText = (t) =>
  navigator.clipboard.writeText(t).then(
    () => showToast('写しました。'),
    () => showToast('写せませんでした。'),
  );

for (const box of ['body', 'page']) {
  getElement(box).addEventListener('click', (e) => {
    const b = e.target.closest('[data-in]');
    if (b) {
      return switchTab('project', b.dataset.in || null);
    }
    const g = e.target.closest('[data-go]');
    if (g) {
      const id = g.dataset.go;
      openPanel('item', id);
      centerOn(id);
      return;
    }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) {
      return;
    }
    const i = a.indexOf(':');
    const k = i < 0 ? a : a.slice(0, i);
    const x = i < 0 ? '' : a.slice(i + 1);
    const one = (kind, data) => record([{kind, item: selectedId, data}]);
    const n = core.findItem(state, selectedId);
    if (panel === 'item' && document.activeElement?.blur) {
      document.activeElement.blur();
    }
    if (['done', 'reopen', 'did', 'reply', 'check'].includes(k)) {
      one(k);
    } else if (k === 'ask') {
      if (!getElement('f-who').value.trim()) {
        getElement('f-who').focus();
        showToast('待つ相手を書いてから、もう一度押してください。');
      } else {
        one('ask', {who: getElement('f-who').value.trim()});
      }
    } else if (k === 'decide') {
      one('decide', {result: x});
    } else if (k === 'void') {
      record([{kind: 'void', item: selectedId, data: {ids: [x]}}]);
    } else if (k === 'span') {
      planDays = +x;
      planOffset = 0;
      renderPage();
    } else if (k === 'shift') {
      planOffset = +x ? planOffset + +x : 0;
      renderPage();
    } else if (k === 'me') {
      record([{kind: 'me', data: {show: '本人', names: x ? [x] : []}}]);
    } else if (k === 'yes') {
      record([
        {
          kind: 'settle',
          item: state.guesses.find((g) => g.id === x)?.item ?? selectedId,
          data: {of: x, ok: true},
        },
      ]);
    } else if (k === 'no') {
      record([
        {
          kind: 'settle',
          item: state.guesses.find((g) => g.id === x)?.item ?? selectedId,
          data: {of: x, ok: false},
        },
      ]);
    } else if (k === 'top') {
      one('top', {yes: !n.top});
    } else if (k === 'drop') {
      const t = n.title;
      if (one('drop', {})) {
        showToast(`「${t}」をやめました。`, ['戻す', undoLast]);
      }
    } else if (k === 'undo') {
      undoLast();
    } else if (k === 'onmap') {
      const id = selectedId;
      switchTab('map');
      openPanel('item', id);
      centerOn(id);
    } else if (k === 'outside') {
      clearPlace(selectedId);
      one('move', {in: core.findItem(state, n.in)?.in ?? null});
    } else if (k === 'unfold') {
      delete store.shut[selectedId];
      localStore.set('shut', store.shut);
      drawMap();
      renderPanel();
    } else if (k === 'cond' || k === 'unlink') {
      const [f, to] = selectedId.split('|');
      record([
        {
          kind: k === 'cond' ? 'link' : 'unlink',
          item: f,
          data: k === 'cond' ? {to, when: x} : {to},
        },
      ]);
      if (k === 'unlink') {
        closePanel();
      }
    } else if (k === 'o-copy') {
      copyText(exportText());
    } else if (k === 'o-text') {
      downloadFile(
        `acasic-${view.day}.txt`,
        exportText(),
        'text/plain;charset=utf-8',
      );
    } else if (k === 'o-json') {
      downloadFile(
        `acasic-${view.day}.json`,
        JSON.stringify(
          {v: 1, events: store.events, layout: store.places},
          null,
          1,
        ),
        'application/json',
      );
    } else if (k === 'l-muse') {
      copyText(server.links().muse);
    } else if (k === 'l-screen') {
      copyText(server.links().screen);
    } else if (k === 'forget') {
      if (server.waiting()) {
        showToast(
          `まだ送れていない変更が${server.waiting()}件あります。つながってから消してください。`,
        );
      } else {
        showToast('この端末から消しますか。', [
          '消す',
          () => {
            server.forget();
            location.reload();
          },
        ]);
      }
    }
  });
}
// 書きかけは、閉じられても残す
getElement('body').addEventListener('input', (e) => {
  if (e.target.id === 'f-note') {
    localStore.set(`note:${selectedId}`, e.target.value);
  }
  if (e.target.closest('#addform')) {
    localStore.set('add', {
      name: getElement('a-name').value,
      by: getElement('a-by').value,
      in: getElement('a-in').value,
    });
  }
});
getElement('body').addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'addform') {
    const title = getElement('a-name').value.replace(/\s+/g, ' ').trim();
    const day = getElement('a-by').value;
    const id = core.createId('k');
    if (
      title &&
      record([
        {
          kind: 'make',
          item: id,
          data: {title, in: getElement('a-in').value || null, kind: 'task'},
        },
        ...(day ? [{kind: 'by', item: id, data: {day}}] : []),
      ])
    ) {
      localStore.set('add', null);
      closePanel();
      showToast(`「${title}」を追加しました。`, ['戻す', undoLast]);
    }
    return;
  }
  const k = getElement('f-key').value.trim();
  if (k) {
    getElement('toast').style.display = 'none';
    panel = null;
    getElement('side').classList.remove('on');
    server.use(k);
  }
});
getElement('body').addEventListener('change', (e) => {
  const i = e.target.id;
  const v = e.target.value.trim();
  if (i === 'f-cond') {
    const [f, to] = selectedId.split('|');
    return record([{kind: 'link', item: f, data: {to, when: v}}]);
  }
  if (i === 'f-me' || i === 'f-names') {
    return record([
      {
        kind: 'me',
        data: {
          show: getElement('f-me').value.trim() || '本人',
          names: core.splitOwners(getElement('f-names').value),
        },
      },
    ]);
  }
  if (panel !== 'item') {
    return;
  }
  const one = (kind, data) => record([{kind, item: selectedId, data}]);
  if (i === 'f-note' && one('note', {text: v})) {
    localStore.set(`note:${selectedId}`, null);
  }
  if (i === 'f-name' && v) {
    one('name', {title: v});
  }
  if (i === 'f-type') {
    one('type', {kind: v, who: getElement('f-who').value.trim()});
  }
  if (i === 'f-who' && core.findItem(state, selectedId).kind === 'wait') {
    one('type', {kind: 'wait', who: v});
  }
  const join = (d, t) => (d ? d + (t && `T${t}`) : '');
  const of = (i) => getElement(i).value.trim();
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
    const a = getElement('f-ma').value;
    const b = getElement('f-mb').value;
    if (a && b && a > b) {
      return showToast('候補のおわりが、はじめより前です。');
    }
    one('maybe', {spans: a || b ? [[a, b]] : []});
  }
  if (i === 'f-size') {
    const m = /^(\d+)\s*[-〜~]\s*(\d+)$/.exec(v);
    if (v && !m) {
      return showToast('「2-5」のように書いてください。');
    }
    one('size', {days: m ? [+m[1], +m[2]] : null});
  }
});
getElement('body').addEventListener('focusout', () =>
  setTimeout(() => {
    if (
      isPanelStale &&
      panel &&
      !(
        /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) &&
        getElement('side').contains(document.activeElement)
      )
    ) {
      renderPanel();
    }
  }, 0),
);

let toastTimer;
/**
 * 下に短い知らせを出す。
 * @param {string} t
 * @param {!Array<*>=} a 付けるボタンの名前と、押した時の動き。
 */
function showToast(t, a) {
  const el = getElement('toast');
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
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      el.style.display = 'none';
    },
    a ? 12000 : 6000,
  );
}

/* ---------- Acasicとつなぐ ---------- */
let lastWidth = innerWidth;
addEventListener('resize', () => {
  if (innerWidth !== lastWidth) {
    lastWidth = innerWidth;
    if (!naming && currentTab === 'map') {
      drawMap();
      fitMap();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && view.day !== getCurrentDay()) {
    refresh();
  }
});
setInterval(() => {
  if (view.day !== getCurrentDay()) {
    refresh();
  }
}, 60000);

/**
 * Acasicとのやりとり。初めは手元の写しをすぐ見せ、届いた分だけを足す。
 */
const server = connectServer({
  // 初めは手元の写しをすぐ見せ、届いた分だけを足す
  got(ev, pos) {
    store.events = ev;
    store.places = pos;
    refresh();
    if (currentTab === 'map' && !hasFitted && state.nodes.length) {
      hasFitted = true;
      fitMap();
    }
  },
  key(message) {
    if (panel !== 'key') {
      openPanel('key');
    }
    if (message) {
      showToast(message);
    }
  },
  state(text) {
    getElement('net').textContent = text;
  },
  refused(message) {
    showToast(message);
  },
});
switchTab('todo');
refresh();
server.start();
