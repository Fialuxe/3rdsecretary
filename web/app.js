/**
 * @fileoverview 画面。出来事を積み、状態を描く。
 * 状態の導き方は core.js、送受信は remote.js にある。
 */

import {
  createCare,
  DAY_LABELS,
  isUnusual,
  linkPhones,
  PLAN_FIELDS,
} from './care.js';
import * as core from './core.js';
import {createDig} from './dig.js';
import {
  CARD,
  PERSON,
  SKY,
  findFreeShift,
  findPerson,
  findSamePerson,
  groupByPerson,
  isReceiving,
  layoutPeople,
  listNames,
  listLikely,
  listOtherPeople,
  notPeople,
  toPersonKey,
  toSpotId,
} from './people.js';
import {readLine} from './quick.js';
import {CLIFF} from './surface.js';
import {startWires} from './wire.js';
import {connectServer} from './remote.js';
import {
  buildRiver,
  getGate,
  isYours,
  UNSORTED_NAME,
  countGates,
  EVERY_FLOW,
  findSeaAt,
  isFallId,
  LEAST_PLACE_Y,
  toFallSource,
  listGates,
  listOpenedBy,
} from './river.js';
import {findSource, listGoals} from './path.js';
import {buildGround} from './ground.js';
import {arrangeHandovers, buildRelay} from './relay.js';
import {createWater} from './water.js';
import {createWelcome} from './welcome.js';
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
};
let state = core.buildState([]);
let view = core.buildView(state);
let positions = new Map();
let camera = {x: 0, y: 0, z: 1};
let selectedId = null;
let panel = null;
let currentTab = 'todo';
let isNaming = false;
let needsRedraw = false;
let hasFitted = false;
const openFolds = new Set();
/** 1行から読み取ったうち、本人が外したもの。 */
const ignoredReads = new Set();
localStore.get('not-people')?.forEach((name) => notPeople.add(name));
/** @type {!Array<!core.News>} 本人がまだ見ていない、Museの変更。 */
let news = [];
/** @type {!Set<string>} Museが足し、本人がまだ開いていない項目。 */
let added = new Set();
/** 「1つずつ見る」で、何番目を見せているか。 */
let oneOffset = 0;
/** 終えた行をその場に残しておく間の、行の並び。 */
let held = null;
/** 終えた時に、日付の近い「次にやること」を出していたか。 */
let heldFromNext = false;
let lastFromNext = false;
let lastListed = [];
let lastFinish = {id: '', at: 0};
/** 「小さく分ける」で、中に足す先の項目。 */
let insideId = null;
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
  const result = core.addEvents(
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
  if (!result.ok) {
    showToast(result.message);
    return false;
  }
  // 地図を見る前に足しただけなら、初めて開いた時に全体が入るように合わせる
  hasFitted ||= currentTab === 'map';
  store.events = [...store.events, ...result.events];
  server.add({batch, ops, happened, events: result.events});
  refresh();
  keepBand();
  clearMessage();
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
  server.place(id, null);
};
/**
 * 本人の直前の変更を打ち消す。
 */
function undoLast() {
  const target = core.findUndoTarget(state, 'me');
  if (!target.ok) {
    return showToast(target.message);
  }
  const title = core.getTitle(state, target.last.item);
  if (record([{kind: 'void', data: {ids: target.ids}}])) {
    showToast(
      `戻しました: ${title ? `「${title}」 ` : ''}${core.describeEvent(state, target.last)}`,
    );
  }
}

/* ---------- 並べる ---------- */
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
 * 担当を入れ物から受け継いでいる時に、どの入れ物からかを書く。
 * @param {!core.Node} node
 * @return {string}
 */
const formatOwnerFrom = (node) => {
  const {from} = core.getAssignee(state, node);
  return from ? `（担当は「${from.title}」から）` : '';
};
/**
 * 項目に添える短い説明を作る。
 * @param {!core.Node} node
 * @return {string}
 */
function describeItem(node) {
  const {status: status, old} = getAppearance(node);
  if (core.isGoal(node)) {
    return status === 'done'
      ? core.describeStatus(node, status)
      : `${core.STATUS_LABELS.goal}・${describeGoalDay(node)}`;
  }
  const kids = core.getChildren(state, node.id);
  const out = [];
  if (kids.length) {
    const all = core.listOpenInside(state, node.id);
    return `中に${all.length}件、今できる${all.filter((k) => view.statuses.get(k.id) === 'ready').length}件`;
  }
  out.push(
    status === 'wait'
      ? `${node.who || '相手'} ${core.countWaitingDays(state, node, view.day) || '今'}日${core.countWaitingDays(state, node, view.day) ? '' : 'から'}`
      : status === 'habit'
        ? node.did === view.day
          ? '今日やった'
          : '習慣'
        : status === 'block'
          ? [
              node.on.length && core.formatDates(node.on),
              node.weekly && core.formatWeekly(node.weekly),
            ]
              .filter(Boolean)
              .join('、') || core.STATUS_LABELS.block
          : status === 'done' && node.result
            ? `${node.result}に決まった`
            : status === 'theirs'
              ? `${core.getAssignee(state, node).text}の番${formatOwnerFrom(node)}`
              : status === 'unset'
                ? core.UNSET
                : core.STATUS_LABELS[status],
  );
  if (node.on.length && status !== 'done' && status !== 'block') {
    out.push(core.formatDates(node.on));
  } else if (node.by && status !== 'done') {
    out.push(`${core.formatDateTime(node.by)}まで`);
  } else if (node.maybe.length && status !== 'done') {
    out.push('候補あり');
  }
  if (old) {
    out.push(`${core.countIdleDays(node, view.day)}日前`);
  }
  return out.join('・');
}
/** 地図の見せ方。river は川、people は人ごと。 */
let mapMode = localStore.get('map-view') === 'people' ? 'people' : 'river';
/** 人から、この距離までに置いたタスクは、その人の近くとみなす。 */
const NEAR_DISTANCE = 200;
/** これより引くと、札は題を2行と日付だけにする。 */
const FAR_ZOOM = 0.8;
/** これより引くと、題は読めないので、人だけにする。 */
const CARD_ZOOM = 0.46;
/** これより寄ると、しまっていた札も出す。 */
const CLOSE_ZOOM = 0.95;
const MIN_ZOOM = 0.15;
/** 開いている人の番号。null は、これから足す人。 */
let personId = null;
/** 全部見せている人と、＋を押した人。 */
const openedPlaces = new Set();
let addNear = '';
/** その人が抱えていることとして足すかどうか。 */
let isAddingTheirs = false;
/** 見せ方ごとの、地図の位置と大きさ。 */
const cameras = {};
/** 川で、まとめずに開いた水たまり。 */
const openedStops = new Set();
/**
 * 川と人の地図を切り替える。
 * @param {string} mode
 */
function setMapMode(mode) {
  if (mode === mapMode && currentTab === 'map') {
    // 今いる地図をもう一度押したら、いちばん引いた所へ戻る
    fitMap();
    return;
  }
  leaveDig();
  cameras[mapMode] = {camera, hasFitted};
  mapMode = mode;
  ({camera, hasFitted} = cameras[mode] ?? {camera, hasFitted: false});
  isArriving = true;
  localStore.set('map-view', mode);
  showMapMode();
  drawMap();
  // ほかの画面から来る時は、地図が出てから合わせる
  if (currentTab === 'map') {
    openMapSpot();
  }
}
/** 下敷きを、送る分だけ先まで広く描いておく高さ。 */
const GROUND_SPARE = 180;
/** 滝から流して見せ終えた画面。 */
const flowedPages = new Set();
/** 今日と予定の文字の下に、土と水を敷く。 */
function drawGround() {
  const page = getElement('page');
  if (currentTab === 'map' || !page.clientHeight) {
    return;
  }
  ground = buildGround(page, {
    look: (id) => {
      const node = core.findItem(state, id);
      return {
        gate: getGate(state, view, node),
        behind: countWaitingBehind(id),
      };
    },
    today: view.day,
  });
  // 重ねた枠が、送れる長さを伸ばさないように、文字の高さまでにする
  const whole = Math.max(
    page.clientHeight,
    getElement('page-body').offsetHeight,
  );
  const sheet = getElement('page-ground');
  sheet.style.height = `${Math.min(whole, page.clientHeight + GROUND_SPARE * 2)}px`;
  groundTop = -1;
  slideGround();
  const place = `${currentTab} ${planDays}${planOffset}`;
  const canFlow = currentTab === 'todo' && ground.pools.size > 0;
  water.show(ground, {
    selectedId: null,
    isFirst: canFlow && !flowedPages.has(currentTab),
    place,
    host: sheet,
  });
  if (canFlow) {
    flowedPages.add(currentTab);
  }
}
/** @type {?import('./river.js').River} */
let ground = null;
let groundTop = -1;
/** 下敷きは文字と一緒に送られる。端が近づいた時だけ、置き直して描く。 */
function slideGround() {
  const page = getElement('page');
  const sheet = getElement('page-ground');
  if (!ground || currentTab === 'map') {
    return;
  }
  const room = sheet.offsetHeight - page.clientHeight;
  const last = Math.max(
    0,
    Math.max(page.clientHeight, getElement('page-body').offsetHeight) -
      sheet.offsetHeight,
  );
  const isNear =
    page.scrollTop < groundTop + Math.min(40, groundTop) ||
    page.scrollTop > groundTop + room - Math.min(40, last - groundTop);
  if (groundTop < 0 || isNear) {
    groundTop = Math.max(
      0,
      Math.min(last, Math.round(page.scrollTop - room / 2)),
    );
  }
  sheet.style.transform = `translateY(${groundTop}px)`;
  water.move({x: 0, y: ground.base - groundTop, z: ground.scale});
}
getElement('page').addEventListener('scroll', () => {
  const before = groundTop;
  const page = getElement('page');
  const room = getElement('page-ground').offsetHeight - page.clientHeight;
  if (page.scrollTop < before || page.scrollTop > before + room - 40) {
    slideGround();
  }
});
new ResizeObserver(() => drawGround()).observe(getElement('page-body'));
/** 今の見せ方を、画面とボタンの言葉に反映する。 */
function showMapMode() {
  document.body.dataset.map = mapMode;
  markTab();
  renderMapBar();
}
/** 下の並びに、今いる画面の印を付ける。「川」と「人」は、同じ地図の2つの見せ方。 */
function markTab() {
  const here =
    currentTab === 'map'
      ? {river: 'map', people: 'people'}[mapMode]
      : currentTab;
  for (const button of document.querySelectorAll('nav [data-tab]')) {
    button.toggleAttribute('aria-current', button.dataset.tab === here);
  }
}
/**
 * 地図を描く。描き直しても、キーボードで選んでいた所を保つ。
 */
function drawMap() {
  if (currentTab !== 'map') {
    return;
  }
  const chosen = getElement('world').contains(document.activeElement)
    ? document.activeElement.dataset.nodeId
    : null;
  drawMapMode();
  if (chosen) {
    document
      .querySelector(`#world [data-node-id="${CSS.escape(chosen)}"]`)
      ?.focus({preventScroll: true});
  }
}
/**
 * 今の見かたで、地図を描く。
 */
function drawMapMode() {
  if (mapMode === 'river') {
    drawRiver();
    return;
  }
  drawPeople();
}
/* ---------- 水路。上の滝が今、下の海が行き先。水は、終わった所まで流れている ---------- */
/** @type {import('./river.js').River} */
let river = {
  pools: new Map(),
  channels: [],
  lake: {left: 0, right: 0, top: 0},
  loose: null,
  flows: {all: 0, shown: 0},
  seas: [],
  capes: [],
};
/** 開いてから1度だけ、滝から水を流して見せる。 */
let hasFlowed = false;
let flight = 0;
/** 作ったばかりか、選んだだけの水たまり。紙を開かずに、つなぐ丸を出しておく。 */
let riverFocus = '';
/** これより上へ運んで離したら、海に入れたことにする。崖の足元の高さ。 */
const SEA_REACH_Y = -20;
const RIVER_ZOOM = {least: 0.09, most: 1.8, open: 0.72};
const toRiverSpot = (id) => toSpotId('river', id);
/**
 * 水たまりに出す言葉を作る。
 * @param {import('./river.js').Pool} pool
 * @return {{title: string, sub: string, label: string}}
 */
function describePool(pool) {
  if (!pool.node) {
    const mine = pool.more.filter((n) =>
      isYours(getGate(state, view, n)),
    ).length;
    const title = pool.flows
      ? `ほか${pool.flows}つの流れ`
      : `ほか${pool.more.length}件`;
    const sub = pool.flows && mine ? `あなたの番 ${mine}` : '';
    return {
      title,
      sub,
      label: `${title}。${sub && `${sub}。`}押すと、分かれて出ます`,
    };
  }
  const {node} = pool;
  if (core.isGoal(node)) {
    const sub = {open: 'たどり着いた', ask: 'Museが聞いている', off: ''};
    const text = sub[pool.gate] ?? describeGoalDay(node);
    return {
      title: node.title,
      sub: text,
      label: `${node.title}。ゴール。${text || '通らない'}`,
    };
  }
  const due = core.findNearestDue(state, node, view.day);
  const when = due?.node === node ? core.formatMonthDay(due.date) : '';
  const who =
    node.kind === 'wait'
      ? node.who || '相手は未記入'
      : core.getAssignee(state, node).text || '担当が未定';
  const days =
    node.kind === 'wait' ? core.countWaitingDays(state, node, view.day) : 0;
  const sub = {
    mine: when,
    pick: 'どちらにするか',
    ask: 'Museが聞いている',
    other: `${who}${days ? ` ${days}日` : ''}`,
    none: when,
    open: '',
    off: '',
  }[pool.gate];
  const turn = {
    mine: 'あなたの番',
    pick: 'あなたの番。どちらにするかを決める',
    ask: 'あなたの番。Museの推測に答える',
    other: `${who}の番`,
    none: 'まだ水が来ていない',
    open: '水が通った',
    off: '通らない',
  }[pool.gate];
  return {
    title: node.title,
    sub,
    label: [
      node.title,
      turn,
      when && `締切か決まった日は${when}`,
      pool.behind && `先で${pool.behind}件が待っている`,
    ]
      .filter(Boolean)
      .join('。'),
  };
}
const water = createWater({
  area: getElement('board'),
  water: /** @type {!HTMLCanvasElement} */ (getElement('water')),
  gates: /** @type {!HTMLCanvasElement} */ (getElement('gates')),
  names: getElement('river-names'),
  note: getElement('flow-note'),
  describe: describePool,
  escapeHtml,
});
/** 水路を作り直して、描く。 */
function drawRiver() {
  river = buildRiver(
    state,
    view,
    openedStops,
    (id) => store.places[toRiverSpot(id)] ?? null,
  );
  positions = new Map(
    [...river.pools.values()].map((p) => [
      p.id,
      {
        x: p.x - p.r * (p.isSea ? 1.6 : 1),
        y: p.y - p.r,
        w: p.r * (p.isSea ? 3.2 : 2),
        h: p.r * 2,
        d: 0,
      },
    ]),
  );
  getElement('world').innerHTML = '';
  const hint = getElement('map-hint');
  hint.hidden = river.pools.size > 0 || river.seas.length > 0 || !hasFitted;
  hint.innerHTML =
    '川はまだありません<small>土を2回続けて押すと、穴が掘れて、用事を1つ置けます。</small>';
  const hasPools = river.pools.size > 0;
  water.show(river, {
    selectedId: panel ? selectedId : riverFocus || null,
    isFirst: hasPools && !hasFlowed,
    place: 'river',
    host: getElement('board'),
  });
  hasFlowed ||= hasPools;
  renderFlowNote();
  renderMapBar();
  applyCamera();
}
/** 並行している流れの数を、滝の上で静かに言う。全部を見ている時は、初めの形に戻せる。 */
function renderFlowNote() {
  const {all, shown} = river.flows;
  const less = '<button data-flows="less">急ぐものだけ</button>';
  const isWide = openedStops.has(EVERY_FLOW) && all > 0;
  const html = river.seas.length
    ? river.seas
        .map(
          ({id, title, count, items}) =>
            `<span class="sea-name" data-at="${escapeHtml(id)}"><button data-sea="${escapeHtml(id)}">${escapeHtml(title)}${count || items ? '' : '<small>まだ空</small>'}</button>${openedStops.has(`${EVERY_FLOW}:${id}`) ? less : ''}</span>`,
        )
        .join('') +
      '<button class="sea-side is-left"></button><button class="sea-side is-right"></button>'
    : all || river.loose
      ? `${all ? `<span>${all}つの流れ${shown < all ? `<small>うち急ぐ${shown}つ</small>` : ''}</span>` : ''}${isWide ? less : '<button data-sea="" aria-label="大きな流れを、用途で分ける">用途で分ける</button>'}`
      : '';
  const note = getElement('flow-note');
  if (noteHtml !== html) {
    noteHtml = html;
    note.innerHTML = html;
    note.classList.toggle('has-seas', river.seas.length > 0);
  }
}
let noteHtml = '';
/** 今見ている大きな流れ。次に開いた時も、ここから見せる。 */
let seaId = localStore.get('sea') ?? null;
/** 海の名前を、見えている所に留める。画面の外の海は、端のボタンにする。 */
function placeSeaNames() {
  const {seas} = river;
  if (!seas.length || mapMode !== 'river' || currentTab !== 'map') {
    return;
  }
  const wide = getElement('board').clientWidth;
  const toScreen = (x) => x * camera.z + camera.x;
  const note = getElement('flow-note');
  note.querySelectorAll('.sea-name').forEach((element, index) => {
    const sea = seas[index];
    // 引いて見ると海が狭くなる。先に件数をしまい、名前は残す
    const room = (sea.right - sea.left) * camera.z - 12;
    element.classList.toggle('is-tight', room < 270);
    element.style.maxWidth = `${Math.max(44, room)}px`;
    const end = toScreen(sea.right) - element.offsetWidth - 6;
    const x = Math.min(Math.max(toScreen(sea.left) + 12, 14), end);
    element.style.transform = `translateX(${Math.round(x)}px)`;
    // 画面の端から出かけた名前は、隣の名前に重なるので、しまう
    element.classList.toggle(
      'is-away',
      x < 8 || x + Math.min(60, element.offsetWidth) > wide,
    );
  });
  const middle = findSeaAt(river, (wide / 2 - camera.x) / camera.z);
  const now = seas.indexOf(middle);
  const isHidden = (sea) =>
    toScreen(sea.left) > wide - 90 || toScreen(sea.right) < 40;
  for (const [side, sea] of [
    ['left', seas[now - 1]],
    ['right', seas[now + 1]],
  ]) {
    const button = note.querySelector(`.sea-side.is-${side}`);
    button.hidden = !sea || !isHidden(sea);
    if (!button.hidden && button.dataset.go !== sea.id) {
      button.dataset.go = sea.id;
      button.textContent =
        side === 'left' ? `‹ ${sea.title}` : `${sea.title} ›`;
      button.setAttribute('aria-label', `「${sea.title}」へ動く`);
    }
  }
  if (hasFitted && middle.id !== seaId) {
    seaId = middle.id;
    localStore.set('sea', seaId);
  }
}
/**
 * 用事の入っている流れを丸ごと、別の大きな流れへ移す。
 * @param {string} id
 * @param {string} to 空なら、分けていない所へ戻す。
 */
function assignFlow(id, to) {
  const root =
    [core.findItem(state, id), ...core.getAncestors(state, id)]
      .filter((n) => !core.isSource(n))
      .at(-1)?.id ?? id;
  const {goals} = listGoals(state, view);
  const roots = goals.find((goal) => goal.roots.includes(root))?.roots ?? [
    root,
  ];
  const moved = roots.filter((x) => (core.findItem(state, x).in ?? '') !== to);
  // 前の海での置き場所は、次の海では意味がない
  for (const x of roots.flatMap((r) => [
    r,
    ...core.getDescendants(state, r).map((n) => n.id),
  ])) {
    if (store.places[toRiverSpot(x)]) {
      clearPlace(toRiverSpot(x));
    }
  }
  if (
    moved.length &&
    record(moved.map((item) => ({kind: 'move', item, data: {in: to || null}})))
  ) {
    showToast(
      `「${core.getTitle(state, id)}」${roots.length > 1 ? 'の流れ' : ''}を「${to ? core.getTitle(state, to) : UNSORTED_NAME}」に入れました`,
      ['戻す', undoLast],
    );
  } else {
    drawMap();
  }
}
/** 地図の見える範囲。下の紙が開いている時は、その上だけ。 */
function getOpenArea() {
  const board = getElement('board');
  const paper = getElement('panel');
  const isOpen = paper.classList.contains('is-open');
  const isLow = innerWidth < 860;
  return {
    w: board.clientWidth - (isOpen && !isLow ? paper.offsetWidth : 0),
    h: board.clientHeight - (isOpen && isLow ? paper.offsetHeight : 0),
  };
}
/**
 * なめらかに、その場所へ動く。どこから来たかが分かるように、途中を見せる。
 * @param {{x: number, y: number, z: number}} goal
 */
function flyTo(goal) {
  cancelAnimationFrame(flight);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    camera = goal;
    applyCamera();
    return;
  }
  const from = camera;
  const started = performance.now();
  const step = (now) => {
    const progress = Math.min(1, Math.max(0, (now - started) / 480));
    const eased = 1 - (1 - progress) ** 3;
    camera = {
      x: from.x + (goal.x - from.x) * eased,
      y: from.y + (goal.y - from.y) * eased,
      z: from.z + (goal.z - from.z) * eased,
    };
    applyCamera();
    if (progress < 1) {
      flight = requestAnimationFrame(step);
    }
  };
  flight = requestAnimationFrame(step);
}
/**
 * 水たまりが見える所へ動く。先に続く水路も一緒に見えるように、少し上に置く。
 * @param {string} id
 */
function flyToPool(id) {
  const pool = river.pools.get(id);
  if (!pool) {
    return;
  }
  const {w: wide, h: high} = getOpenArea();
  const z = Math.max(camera.z, Math.min(1, RIVER_ZOOM.open + 0.13));
  // 名前は右に出るので、その分だけ左へ寄せる
  flyTo({
    z,
    x: wide / 2 - (pool.x + (pool.isSea ? 0 : 50)) * z,
    y: high * 0.4 - pool.y * z,
  });
}
/**
 * 全体が入る大きさにする。入りきらない時は、滝と、いちばん急ぐ流れから見せる。
 * @param {boolean=} wantsWhole 小さくなっても、全体を入れるかどうか。
 */
function fitRiver(wantsWhole = false) {
  camera = findRiverView(wantsWhole);
  applyCamera();
}
/**
 * 大きな流れに分けてある時は、全体でなければ、今見ている海だけを入れる。
 * @param {boolean} wantsWhole
 * @return {{x: number, y: number, z: number}}
 */
function findRiverView(wantsWhole) {
  const {w: wide, h: high} = getOpenArea();
  const {seas} = river;
  const sea = wantsWhole
    ? null
    : (seas.find((s) => s.id === seaId) ?? seas[0] ?? null);
  const boxes = [...positions]
    .filter(([id]) => !sea || river.pools.get(id).source === sea.id)
    .map(([, box]) => box);
  if (!boxes.length && !seas.length) {
    return {x: wide / 2, y: high * 0.3, z: 1};
  }
  const [left, right] = seas.length
    ? sea
      ? [sea.left, sea.right]
      : [seas[0].left - 30, seas.at(-1).right + 30]
    : [
        Math.min(...boxes.map((b) => b.x)) - 40,
        Math.max(...boxes.map((b) => b.x + b.w)) + 130,
      ];
  const bottom = Math.max(300, ...boxes.map((b) => b.y + b.h)) + 40;
  // 海の名前と、隣の海へのボタンの分を、上に空ける
  const top = seas.length ? -292 : -248;
  const whole = Math.min(1, wide / (right - left), high / (bottom - top));
  const isWhole = wantsWhole || whole >= 0.5;
  const z = isWhole
    ? Math.max(RIVER_ZOOM.least, whole)
    : Math.min(RIVER_ZOOM.open, wide / 520);
  // 滝と、その真下のいちばん急ぐ流れを、真ん中に置く
  const start = river.channels.find(
    (c) => c.isFall && (!sea || c.when === `fall:${sea.id}`),
  )?.points[0];
  return {
    z,
    // 左端より外の、何もない土は見せない
    x:
      isWhole || !start
        ? (wide - (right - left) * z) / 2 - left * z
        : Math.max(
            Math.min(-(left - 40) * z, wide / 2 - (start.x + 40) * z),
            wide - (right + 40) * z,
          ),
    // 縦が余っても滝の上を広げず、上から始める
    y:
      (isWhole ? Math.min(60, Math.max(0, high - (bottom - top) * z) / 2) : 0) +
      (seas.length ? Math.max(-top * z, 96 - CLIFF.shore * z) : -top * z),
  };
}
/** 答える前の水門の様子。答えて変わった時だけ、水を追いかける。 */
let lastGate = '';
/** 答えたら、水が次に着く所まで一緒に見えるように動く。 */
function followWater() {
  const node = core.findItem(state, selectedId);
  const gate = `${node.id} ${getGate(state, view, node)}`;
  const hasOpened =
    gate !== lastGate &&
    lastGate.startsWith(`${node.id} `) &&
    gate.endsWith(' open');
  lastGate = gate;
  const from = river.pools.get(selectedId);
  const [to] = hasOpened ? listOpenedBy(river, selectedId) : [];
  if (!from || !to) {
    return;
  }
  const {w: wide, h: high} = getOpenArea();
  const z = Math.min(camera.z, (high - 90) / Math.max(80, to.y - from.y + 40));
  flyTo({
    z,
    x: wide / 2 - ((from.x + to.x) / 2 + 50) * z,
    y: high * 0.5 - ((from.y + to.y) / 2) * z,
  });
}
/** 上の帯に、だれの番の水門がいくつあるかを出す。押すと、順に回る。 */
function renderRiverBar() {
  const mine = countGates(river, state, view);
  const theirs = countGates(river, state, view, (g) => g === 'other');
  const button = (kind, text, count) =>
    `<button data-river="${kind}" class="is-${kind}" ${count ? '' : 'disabled'}><i></i>${text}<b>${count}</b></button>`;
  return `<div class="river-bar">${button('mine', 'あなたの番', mine)}${theirs ? button('other', '相手の番', theirs) : ''}<button data-river="all">全体</button></div>`;
}
/**
 * 次の水門へ動いて、開く。
 * @param {string} kind mine か other。
 */
function visitGate(kind) {
  const list = listGates(
    river,
    state,
    view.day,
    kind === 'mine' ? isYours : (g) => g === 'other',
  );
  const now = list.findIndex((p) => p.id === selectedId);
  const next = list[(now + 1) % list.length];
  if (next) {
    openPool(next.id);
  }
}
/**
 * 水門の前に立つ。まとめた水たまりなら、分ける。
 * @param {string} id
 */
function openPool(id) {
  const pool = river.pools.get(id);
  if (pool && !pool.node) {
    openedStops.add(id);
    closePanel();
    if (pool.flows) {
      fitRiver();
      return;
    }
    flyToPool(pool.more[0].id);
    return;
  }
  // 触った流れは、急ぐ順から外れても、まとめずに見せ続ける
  openedStops.add(id);
  riverFocus = '';
  openPanel('gate', id);
  flyToPool(id);
}
/**
 * 水門の紙。聞くことは、いつも1つだけ。
 * @return {!Array<string>} 題とHTML。
 */
function renderGate() {
  const node = core.findItem(state, selectedId);
  const pool = river.pools.get(selectedId);
  const gate = getGate(state, view, node);
  const goal =
    pool?.goal && pool.goal !== node.id && core.findItem(state, pool.goal);
  const listNames = (list) =>
    list
      .slice(0, 2)
      .map((p) => (p.node ? `「${escapeHtml(p.node.title)}」` : 'まとめた所'))
      .join('と') + (list.length > 2 ? `、ほか${list.length - 2}か所` : '');
  const opened = pool ? listOpenedBy(river, node.id) : [];
  const waiting = core.getBlockers(state, node);
  const guess = view.asks.find((e) => e.item === node.id && e.kind !== 'make');
  const after = opened.length
    ? `<p class="gate-after">次は${listNames(opened)}${pool.behind > opened.length ? `。先で${pool.behind}件が待っている` : ''}</p>`
    : '';
  const who =
    node.kind === 'wait'
      ? node.who || '相手は未記入'
      : core.getAssignee(state, node).text;
  const [text, buttons, more] = {
    mine: () => [
      view.statuses.get(node.id) === 'check'
        ? '中は全部終わっています。これも終わりにしますか？'
        : '終わりましたか？',
      renderButton('done', '終わった', 'primary'),
      after,
    ],
    pick: () => [
      'どちらへ流しますか？',
      core
        .getDecisionOptions(state, node)
        .map((x) => renderButton(`decide:${x}`, escapeHtml(x), 'primary'))
        .join(''),
      after,
    ],
    ask: () => [
      `${escapeHtml(core.describeEvent(state, guess))}。合っていますか？`,
      `${renderButton(`yes:${guess.id}`, 'そう', 'primary')}${renderButton(`no:${guess.id}`, '違う')}`,
      `<p class="muted">Museの推測。まだ反映していません。</p>${renderSource(guess)}`,
    ],
    other: () =>
      node.kind === 'wait'
        ? [
            `${escapeHtml(who)}から、返事は来ましたか？`,
            renderButton('reply', '来た', 'primary'),
            `<p class="gate-after">待って${core.countWaitingDays(state, node, view.day)}日。</p>${after}`,
          ]
        : [
            who ? `${escapeHtml(who)}の番です` : '担当が決まっていません',
            renderButton('done', '終わったと聞いた'),
            `${formatOwnerFrom(node) && `<p class="muted">${escapeHtml(formatOwnerFrom(node).slice(1, -1))}</p>`}${after}`,
          ],
    none: () => {
      if (core.isGoal(node)) {
        const before = listOpenBefore(node);
        return [
          before.length
            ? '手前の用事が全部終わると、たどり着きます'
            : 'まだ、手前の用事がつながっていません',
          before[0]
            ? renderButton(`gate-go:${before[0].id}`, '手前の用事へ')
            : '',
          before.length
            ? `<p class="gate-after">手前にあるのは、${listNames(before.map((n) => ({node: n})))}。</p>`
            : '<p class="gate-after">用事の丸からここまで引くと、つながります。</p>',
        ];
      }
      return [
        waiting.length
          ? `先に${waiting
              .slice(0, 3)
              .map((b) => `「${escapeHtml(b.title)}」`)
              .join('')}が開くと、水が来ます`
          : view.statuses.get(node.id) === 'open'
            ? '中の用事が終わると、水がたまります'
            : '決まった日になると、水が来ます',
        waiting[0]
          ? renderButton(`gate-go:${waiting[0].id}`, '止まっている所へ')
          : '',
        '',
      ];
    },
    open: () => [
      core.isGoal(node) ? 'たどり着きました' : '水が通りました',
      listGates(river, state, view.day).length
        ? renderButton('gate-next', '次の水門へ', 'primary')
        : '',
      opened.length
        ? `<p class="gate-after">${listNames(opened)}が動けます。</p>`
        : '',
    ],
    off: () => ['この道には、水を流さないと決めました', '', ''],
  }[gate]();
  return [
    node.title,
    `<div class="gate-card is-${gate}"><p class="gate-ask">${text}</p>${more}${goal && gate !== 'open' ? `<p class="gate-goal">行き先 ${renderButton(`gate-go:${goal.id}`, goal.title)}</p>` : ''}</div><div class="button-row">${buttons}${renderButton('gate-more', '詳細')}${renderButton('drop', 'いらない')}</div>${renderDrop(node)}`,
  ];
}

/** 地図を開いた時に、前に見ていた所を出す。初めてなら全部が入るように合わせる。 */
function openMapSpot() {
  if (hasFitted || !state.nodes.length) {
    return;
  }
  hasFitted = true;
  if (mapMode === 'river') {
    fitRiver();
  } else {
    fitMap();
  }
}
/** 川の上に、番の件数と「全体」を出す。 */
function renderMapBar() {
  const bar = getElement('map-bar');
  const html = mapMode === 'river' ? renderRiverBar() : '';
  if (bar.innerHTML !== html) {
    bar.innerHTML = html;
  }
}
/** @type {{state: ?core.State, day: string, behind: !Map<string, number>, river: *}} */
let flow = {state: null, day: '', behind: new Map(), river: null};
/**
 * ここが終わるのを、先で待っている件数。川の水たまりと同じ計算から出す。
 * @param {string} id
 * @return {number}
 */
function countWaitingBehind(id) {
  if (flow.state !== state || flow.day !== view.day) {
    const whole = buildRiver(state, view, new Set([EVERY_FLOW]), () => null);
    const {pools} = whole;
    flow = {
      river: whole,
      state,
      day: view.day,
      behind: new Map(
        [...pools.values()].flatMap((pool) =>
          (pool.node ? [pool.node] : pool.more).map((n) => [n.id, pool.behind]),
        ),
      ),
    };
  }
  return flow.behind.get(id) ?? 0;
}
/**
 * ゴールの、いつまでか。決まっていない時は、責めずに聞く。
 * @param {!core.Node} node
 * @return {string}
 */
const describeGoalDay = (node) =>
  node.by
    ? `${core.formatDateTime(node.by)}まで`
    : node.on.length
      ? core.formatDates(node.on)
      : 'いつまで？';
/**
 * ゴールのすぐ手前で、まだ終わっていないもの。
 * @param {!core.Node} node
 * @return {!Array<!core.Node>}
 */
const listOpenBefore = (node) =>
  core.listBefore(state, node).filter((n) => !core.isClosed(state, n));
/**
 * 終えたことで、動けるようになったもの。
 * @param {string} id
 * @return {string}
 */
function describeOpened(id) {
  countWaitingBehind(id);
  const [next] = flow.river.pools.has(id) ? listOpenedBy(flow.river, id) : [];
  if (next?.node && core.isGoal(next.node) && next.gate === 'open') {
    return `終わった。「${next.node.title}」にたどり着いた`;
  }
  return next?.node && next.gate !== 'none' && !core.isGoal(next.node)
    ? `終わった。「${next.node.title}」が動ける`
    : '終わった';
}
/** 今どこを見ているかの小さい地図を描く。 */
function drawMinimap() {
  const button = getElement('minimap');
  const boxes = [...positions];
  button.hidden = currentTab !== 'map' || !boxes.length;
  if (button.hidden) {
    return;
  }
  const board = getElement('board');
  const seen = {
    x: -camera.x / camera.z,
    y: -camera.y / camera.z,
    w: board.clientWidth / camera.z,
    h: board.clientHeight / camera.z,
  };
  // 全部が見えている時は、今いる場所を示すまでもない
  button.hidden = boxes.every(
    ([, b]) =>
      b.x >= seen.x - 1 &&
      b.y >= seen.y - 1 &&
      b.x + b.w <= seen.x + seen.w + 1 &&
      b.y + b.h <= seen.y + seen.h + 1,
  );
  if (button.hidden) {
    return;
  }
  const all = [...boxes.map(([, b]) => b), seen];
  const left = Math.min(...all.map((b) => b.x));
  const top = Math.min(...all.map((b) => b.y));
  const width = Math.max(...all.map((b) => b.x + b.w)) - left;
  const height = Math.max(...all.map((b) => b.y + b.h)) - top;
  button.innerHTML = `<svg viewBox="${left} ${top} ${width} ${height}" aria-hidden="true">${boxes
    .map(
      ([id, b]) =>
        `<rect class="${mapMode === 'people' && personNames.has(id) ? 'is-person' : ''}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"/>`,
    )
    .join(
      '',
    )}<rect class="here" x="${seen.x}" y="${seen.y}" width="${seen.w}" height="${seen.h}"/></svg>`;
}
/**
 * 小さい地図の、押した所へ動かす。
 * @param {!PointerEvent} event
 */
function moveByMinimap(event) {
  const svg = getElement('minimap').firstChild;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
    svg.getScreenCTM().inverse(),
  );
  const board = getElement('board');
  camera.x = board.clientWidth / 2 - point.x * camera.z;
  camera.y = board.clientHeight / 2 - point.y * camera.z;
  applyCamera();
}
getElement('minimap').addEventListener('pointerdown', moveByMinimap);
getElement('minimap').addEventListener('keydown', (event) => {
  const step = {
    ArrowLeft: [90, 0],
    ArrowRight: [-90, 0],
    ArrowUp: [0, 90],
    ArrowDown: [0, -90],
  }[event.key];
  if (step) {
    event.preventDefault();
    camera.x += step[0];
    camera.y += step[1];
    applyCamera();
  }
});
/**
 * 地図の外まで動かして、何も見えなくなるのを防ぐ。
 */
function clampCamera() {
  // 用事がまだない海へも、動いて行ける
  const boxes = [
    ...positions.values(),
    ...(mapMode === 'river'
      ? river.seas.map((s) => ({x: s.left, y: 0, w: s.right - s.left, h: 0}))
      : []),
  ];
  if (!boxes.length || isNaming) {
    return;
  }
  const board = getElement('board');
  const keep = 70;
  const left = Math.min(...boxes.map((b) => b.x)) * camera.z;
  const top = Math.min(...boxes.map((b) => b.y)) * camera.z;
  const right = Math.max(...boxes.map((b) => b.x + b.w)) * camera.z;
  const bottom = Math.max(...boxes.map((b) => b.y + b.h)) * camera.z;
  camera.x = Math.min(
    board.clientWidth - keep - left,
    Math.max(keep - right, camera.x),
  );
  camera.y = Math.min(
    board.clientHeight - keep - top,
    Math.max(keep - bottom, camera.y),
  );
}
/** 人の地図で、外側の名前を伸ばせる幅。style.css の .is-outer と合わせる。 */
const SIDE_ROOM = 110;
/** 人の地図で、寄って見ているか。寄ると、札を多く出す。 */
let isClose = false;
/**
 * 地図の位置と大きさを画面に反映する。
 */
const applyCamera = () => {
  clampCamera();
  water.move(camera);
  placeSeaNames();
  const world = getElement('world');
  world.style.setProperty('--k', Math.max(1, 1 / camera.z));
  if (mapMode === 'people') {
    // 全体が見えている時は、外側の名前を、画面の端まで伸ばす
    const all = [...positions.values()];
    const left = (4 - camera.x) / camera.z;
    const right = (getElement('board').clientWidth - 4 - camera.x) / camera.z;
    world.classList.toggle(
      'has-room',
      all.every((box) => box.x >= left && box.x + box.w <= right),
    );
    world.style.setProperty('--left', `${left}px`);
    world.style.setProperty('--right', `${right}px`);
  }
  // 引いた時も、文字は画面の上で同じ大きさを保つ
  const keep = (size, least, most) =>
    `${Math.min(most, Math.max(size, least / camera.z))}px`;
  world.style.setProperty('--name', keep(24, 15, 42));
  world.style.setProperty('--when', keep(14, 12, 24));
  const isPeople = mapMode === 'people';
  world.classList.toggle('is-far', isPeople && camera.z < FAR_ZOOM);
  world.classList.toggle('is-farther', isPeople && camera.z < CARD_ZOOM);
  world.style.transform = `translate(${camera.x}px,${camera.y}px) scale(${camera.z})`;
  drawMinimap();
};
/**
 * 項目が収まるように、地図の位置と大きさを合わせる。
 */
function fitMap() {
  if (mapMode === 'people' && isClose) {
    isClose = false;
    drawMap();
  }
  if (mapMode === 'river') {
    fitRiver(true);
    return;
  }
  const board = getElement('board');
  const boxes = [...positions.values()];
  if (!boxes.length) {
    camera = {x: 0, y: 0, z: 1};
    return applyCamera();
  }
  const left = Math.min(...boxes.map((p) => p.x));
  const top = Math.min(...boxes.map((p) => p.y)) - SKY;
  const width = Math.max(...boxes.map((p) => p.x + p.w)) - left;
  const height = Math.max(...boxes.map((p) => p.y + p.h)) - top;
  const scale = Math.max(
    MIN_ZOOM,
    Math.min(
      1,
      (board.clientWidth - 20) / width,
      (board.clientHeight - 24) / height,
    ),
  );
  const space = board.clientHeight - height * scale;
  camera = {
    z: scale,
    x: Math.max(10, (board.clientWidth - width * scale) / 2) - left * scale,
    y: Math.min(20, space / 2) - top * scale,
  };
  applyCamera();
}
/**
 * 項目が見える所へ地図を動かす。
 * @param {string} id
 */
function centerOn(id) {
  if (currentTab !== 'map') {
    return;
  }
  if (mapMode === 'river') {
    flyToPool(id);
    return;
  }
  const found = core.findItem(state, id);
  if (!positions.has(id) && found) {
    openedPlaces.add(findPerson(state, core.findItem(state, id)));
    drawMap();
  }
  const box = positions.get(id);
  const board = getElement('board');
  const low = innerWidth < 860 && panel ? 0.16 : 0.45;
  if (!box) {
    return;
  }
  camera.z = Math.max(camera.z, 0.8);
  camera.x =
    board.clientWidth / 2 - (box.x + Math.min(box.w, 340) / 2) * camera.z;
  camera.y = board.clientHeight * low - (box.y + 38) * camera.z;
  applyCamera();
}
/**
 * 出来事から状態を導き直し、画面に反映する。
 */
function refresh() {
  state = core.buildState(store.events);
  view = core.buildView(state, getCurrentDay());
  news = core.listNews(state, isSeen);
  added = core.listAdded(state, isSeen);
  renderNewsButton();
  renderAskButton();
  if (!toastTimer) {
    renderBand();
  }
  if (
    selectedId &&
    !selectedId.includes('|') &&
    !core.findItem(state, selectedId)
  ) {
    selectedId = null;
    if (panel === 'item' || panel === 'gate') {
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
      getElement('panel').contains(document.activeElement) &&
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
 * 重ねる先の項目に印を付ける。
 * @param {?string} id なければ印を消す。
 */
const highlightTarget = (id) => {
  document
    .querySelectorAll('.is-drop-target')
    .forEach((e) => e.classList.remove('is-drop-target'));
  if (id) {
    document
      .querySelector(`:is(.node, .person)[data-node-id="${CSS.escape(id)}"]`)
      ?.classList.add('is-drop-target');
  }
};
getElement('board').addEventListener('pointerdown', (event) => {
  if (event.button || !isMapEvent(event)) {
    return;
  }
  if (naming) {
    finishNaming(true);
  }
  if (dig.isOpen()) {
    // 紙の外を押したのは、書き終えた合図。続けて2回押しても、次の穴は掘らない
    dig.leave();
    return;
  }
  pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
  try {
    getElement('board').setPointerCapture(event.pointerId);
  } catch {
    /* 合図だけの試験 */
  }
  cancelAnimationFrame(flight);
  water.ripple(event.clientX, event.clientY);
  if (pointers.size === 2) {
    clearTimeout(gesture?.hold);
    const [first, second] = [...pointers.values()];
    resetDrag();
    gesture = {
      type: 'pinch',
      d: Math.hypot(first.x - second.x, first.y - second.y),
      z: camera.z,
      w: toMapPoint((first.x + second.x) / 2, (first.y + second.y) / 2),
    };
    return;
  }
  if (pointers.size > 2) {
    return;
  }
  const id = event.target.closest('[data-node-id]')?.dataset.nodeId;
  gesture = {
    type: 'press',
    id,
    x: event.clientX,
    y: event.clientY,
    cx: camera.x,
    cy: camera.y,
    moved: false,
  };
  // 指では、長押しで持ち上げる。すぐ動かした時は地図を動かす
  if (id) {
    if (event.pointerType === 'mouse') {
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
      `.node[data-node-id="${CSS.escape(gesture.id)}"]`,
    ),
  ];
  if (personNames.has(gesture.id)) {
    // 人を動かすと、近くのタスクと線も一緒に動く
    const near = CSS.escape(personNames.get(gesture.id));
    gesture.el = [
      ...document.querySelectorAll(
        `#world .person[data-near="${near}"], #world [data-column="${near}"], #world g[data-near="${near}"], #world .is-more[data-near="${near}"]`,
      ),
    ];
  }
  gesture.el.forEach((x) => x.classList.add('is-dragging'));
}
/**
 * 持ち上げた項目と、引きかけの線を元に戻す。
 */
function resetDrag() {
  water.hold(null);
  markSea(null);
  gesture?.el?.forEach((x) => {
    x.classList.remove('is-dragging');
    x.style.transform = '';
  });
  highlightTarget(null);
  getElement('pull')?.setAttribute('d', '');
}
getElement('board').addEventListener('pointermove', (event) => {
  if (!pointers.has(event.pointerId) || !gesture) {
    return;
  }
  pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
  if (gesture.type === 'pinch') {
    const [first, second] = [...pointers.values()];
    if (!second) {
      return;
    }
    const rect = getElement('board').getBoundingClientRect();
    const middleX = (first.x + second.x) / 2;
    const middleY = (first.y + second.y) / 2;
    const wanted =
      (gesture.z * Math.hypot(first.x - second.x, first.y - second.y)) /
      gesture.d;
    zoomTo(wanted, middleX, middleY);
    camera.x = middleX - rect.left - gesture.w.x * camera.z;
    camera.y = middleY - rect.top - gesture.w.y * camera.z;
    return applyCamera();
  }
  const moveX = event.clientX - gesture.x;
  const moveY = event.clientY - gesture.y;
  if (!gesture.moved && Math.hypot(moveX, moveY) < 9) {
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
    camera.x = gesture.cx + moveX;
    camera.y = gesture.cy + moveY;
    applyCamera();
  }
  if (gesture.type === 'carry' && mapMode === 'river') {
    water.hold(gesture.id, moveX / camera.z, moveY / camera.z);
    markSea(findSeaUnder(event));
    return;
  }
  if (gesture.type === 'carry') {
    gesture.el.forEach((x) => {
      x.style.transform = `translate(${moveX / camera.z}px,${moveY / camera.z}px)`;
    });
    carryNear(moveX, moveY);
  }
});
/**
 * 指の下にある海。海そのものと、隣の海へのボタンの上だけ。土の上なら null。
 * @param {{clientX: number, clientY: number}} spot
 * @return {?import('./river.js').Sea}
 */
function findSeaUnder({clientX, clientY}) {
  const button = document
    .elementsFromPoint(clientX, clientY)
    .find((e) => e.matches('.sea-side'));
  if (button) {
    const {go} = /** @type {!HTMLElement} */ (button).dataset;
    return river.seas.find((s) => s.id === go) ?? null;
  }
  const {x, y} = toMapPoint(clientX, clientY);
  return y < SEA_REACH_Y ? findSeaAt(river, x) : null;
}
/**
 * 離すと入る海の名前に、印を付ける。
 * @param {?import('./river.js').Sea} sea
 */
function markSea(sea) {
  for (const element of getElement('flow-note').querySelectorAll(
    '.sea-name, .sea-side',
  )) {
    const {at, go} = /** @type {!HTMLElement} */ (element).dataset;
    element.classList.toggle('is-landing', !!sea && (at ?? go) === sea.id);
  }
}
/**
 * 水たまりを、置いた所に残す。水路は付いてくる。
 * @param {string} id
 * @param {number} moveX
 * @param {number} moveY
 * @param {?import('./river.js').Sea} toSea 海の名前か、隣の海のボタンの上で離した時の、その海。
 */
function movePool(id, moveX, moveY, toSea) {
  const pool = river.pools.get(id);
  const spotId = toRiverSpot(id);
  const before = store.places[spotId];
  if (!pool?.node) {
    return;
  }
  const sea = toSea ?? findSeaAt(river, pool.x + moveX);
  if (sea && sea.id !== pool.source) {
    assignFlow(id, sea.id);
    return;
  }
  if (toSea || pool.y + moveY < SEA_REACH_Y) {
    // もう入っている海へ運んだ時は、滝の下の、水の来る所へ戻る
    if (before) {
      clearPlace(spotId);
      noteMove(`「${pool.node.title}」 滝の下へ戻した`, () =>
        place(spotId, before.x, before.y),
      );
    }
    drawMap();
    return;
  }
  place(
    spotId,
    pool.x + moveX - (pool.origin ?? 0),
    Math.max(LEAST_PLACE_Y, pool.y + moveY),
  );
  noteMove(`「${pool.node.title}」 動かした`, () =>
    before ? place(spotId, before.x, before.y) : clearPlace(spotId),
  );
  drawMap();
}
/**
 * 指を離した時に、移す、つなぐ、開く、追加のどれかを決める。
 * @param {!PointerEvent} event
 */
function handlePointerUp(event) {
  if (!pointers.delete(event.pointerId) || !gesture) {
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
  const ended = gesture;
  resetDrag();
  gesture = null;
  if (event.type === 'pointercancel') {
    if (needsRedraw) {
      drawMap();
    }
    needsRedraw = false;
    return;
  }
  if (ended.type === 'carry' && ended.moved && mapMode === 'people') {
    return dropNear(ended, event.clientX - ended.x, event.clientY - ended.y);
  }
  if (ended.type === 'carry' && ended.moved && mapMode === 'river') {
    const sea = findSeaUnder(event);
    movePool(
      ended.id,
      (event.clientX - ended.x) / camera.z,
      (event.clientY - ended.y) / camera.z,
      sea,
    );
    return;
  }
  if (needsRedraw) {
    drawMap();
    needsRedraw = false;
  }
  if (ended.moved || ended.type === 'carry') {
    lastTap = null;
    return;
  }
  if (ended.id && mapMode === 'river') {
    lastTap = null;
    openPool(ended.id);
    return;
  }
  if (ended.id) {
    lastTap = null;
    openPanel(personNames.has(ended.id) ? 'person' : 'item', ended.id);
    return;
  }
  // 空いている所の2回目で、その場所に生やす。ここで焦点を当てないと、スマホのキーボードが開かない
  const now = performance.now();
  if (
    lastTap &&
    now - lastTap.t < 380 &&
    Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 30
  ) {
    lastTap = null;
    if (mapMode === 'river') {
      startDig(event.clientX, event.clientY);
    } else {
      startNaming(event.clientX, event.clientY);
    }
  } else {
    if (mapMode === 'river' && riverFocus) {
      riverFocus = '';
      drawMap();
    }
    lastTap = {t: now, x: event.clientX, y: event.clientY};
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
const isMapEvent = (e) =>
  !e.target.closest('#dig,#naming-form,[data-open-place],.flow-note button');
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
  (event) => {
    event.preventDefault();
    const rect = getElement('board').getBoundingClientRect();
    const unit = event.deltaMode ? 30 : 1;
    // 2本指の移動は地図の移動。つまむ動きと、Ctrl（⌘）を押しながらの回転は拡大
    if (event.ctrlKey || event.metaKey) {
      zoomBy(
        Math.exp(
          -event.deltaY * unit * (Math.abs(event.deltaY) < 50 ? 0.01 : 0.0015),
        ),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    } else {
      camera.x -=
        (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit;
      camera.y -= event.shiftKey && !event.deltaX ? 0 : event.deltaY * unit;
      applyCamera();
    }
  },
  {passive: false},
);
let gestureStartZoom = 1;
for (const type of ['gesturestart', 'gesturechange']) {
  getElement('board').addEventListener(type, (event) => {
    event.preventDefault();
    if (type === 'gesturestart') {
      gestureStartZoom = camera.z;
    } else {
      const r = getElement('board').getBoundingClientRect();
      zoomBy(
        (gestureStartZoom * event.scale) / camera.z,
        event.clientX - r.left,
        event.clientY - r.top,
      );
    }
  });
}
getElement('board').addEventListener('contextmenu', (e) => e.preventDefault());
/**
 * 決めた点を動かさずに、地図の大きさを変える。
 * @param {number} factor 倍率。
 * @param {number=} x
 * @param {number=} y
 */
function zoomBy(
  factor,
  x = getElement('board').clientWidth / 2,
  y = getElement('board').clientHeight / 2,
) {
  const now = performance.now();
  // 続けて回した分だけを足していく
  if (now - wheel.at > 350) {
    wheel = {at: now, zoom: camera.z};
  }
  wheel.at = now;
  wheel.zoom *= factor;
  const before = camera.z;
  const rect = getElement('board').getBoundingClientRect();
  zoomTo(wheel.zoom, rect.left + x, rect.top + y);
  camera.x = x - ((x - camera.x) * camera.z) / before;
  camera.y = y - ((y - camera.y) * camera.z) / before;
  applyCamera();
}
let wheel = {at: 0, zoom: 1};
/**
 * 大きさを決める。人の地図では、寄った時に、しまっていた札も出す。
 * @param {number} wanted
 * @param {number} clientX
 * @param {number} clientY
 */
function zoomTo(wanted, clientX, clientY) {
  if (mapMode === 'river') {
    camera.z = Math.min(RIVER_ZOOM.most, Math.max(RIVER_ZOOM.least, wanted));
    return;
  }
  camera.z = Math.min(1.3, Math.max(MIN_ZOOM, wanted));
  // 本人が寄った時だけ、しまっていた札も出す
  if (camera.z >= CLOSE_ZOOM !== isClose) {
    const point = toMapPoint(clientX, clientY);
    const reach = (id) => {
      const box = positions.get(id);
      return Math.hypot(
        box.x + box.w / 2 - point.x,
        box.y + box.h / 2 - point.y,
      );
    };
    const [id] = [...personNames.keys()].toSorted(
      (first, second) => reach(first) - reach(second),
    );
    const before = positions.get(id);
    isClose = !isClose;
    drawMap();
    // 指の下にいた人が、並べ直しても指の下に残るようにする
    const after = positions.get(id);
    if (gesture?.type === 'pinch') {
      gesture.w.x += after.x - before.x;
      gesture.w.y += after.y - before.y;
    } else {
      camera.x -= (after.x - before.x) * camera.z;
      camera.y -= (after.y - before.y) * camera.z;
    }
  }
}
getElement('map-bar').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (button?.dataset.river === 'all') {
    closePanel();
    fitRiver(true);
  } else if (button?.dataset.river) {
    visitGate(button.dataset.river);
  }
});
getElement('flow-note').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (button?.dataset.sea !== undefined) {
    openPanel('sources');
  } else if (button?.dataset.go !== undefined) {
    closePanel();
    seaId = button.dataset.go;
    flyTo(findRiverView(false));
  } else if (button) {
    openedStops.clear();
    closePanel();
    drawMap();
    fitRiver();
  }
});
getElement('river-names').addEventListener('click', (event) => {
  // 指とマウスは、地図の操作として受け取り済み。キーボードと読み上げの分だけを受ける
  const id = event.target.closest('.pool')?.dataset.nodeId;
  if (id && !event.detail) {
    openPool(id);
  }
});
getElement('person-button').onclick = () => {
  openPanel('person');
  getElement('person-name').focus();
};
getElement('world').addEventListener('click', (event) => {
  const name = event.target.closest('[data-open-place]')?.dataset.openPlace;
  if (name !== undefined) {
    openedPlaces.add(name);
    drawMap();
  }
});
getElement('world').addEventListener('keydown', (event) => {
  const id = event.target.closest('[data-node-id]')?.dataset.nodeId;
  if (id && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    openPanel(personNames.has(id) ? 'person' : 'item', id);
  }
});
/**
 * 人の地図の札に書く日付。だれの番かは、場所と枠で分かるので書かない。
 * @param {!core.Node} node
 * @return {{day: string, left: string}}
 */
function describeWhen(node) {
  const due = core.findNearestDue(state, node, view.day);
  if (!due) {
    return {day: '', left: ''};
  }
  const time = due.date.slice(11, 16);
  return {
    day: core.formatMonthDay(due.date),
    left:
      due.left > 0 ? `あと${due.left}日` : due.left < 0 ? '' : `今日${time}`,
  };
}
/** 人の地図に出ている人の番号と名前。だれの近くでもない所の名前は空。 */
let personNames = new Map();
/** まだ自分で置いていないものの置き場所。開き直しても同じ所に出す。 */
let autoSpots = localStore.get('near-spots') ?? {};
/** 人の画面を開いたところか。番が変わっていたら、この時だけ並べ直す。 */
let isArriving = true;
/** 開いてからこの間は、後から届いた変更も、開いた時のものとして並べ直す。触ったら、もう動かさない。 */
const ARRIVAL_MS = 3000;
let arrivalTimer = 0;
getElement('board').addEventListener(
  'pointerdown',
  () => {
    isArriving = false;
  },
  true,
);
const toAutoId = (id) => (isClose ? `close-${id}` : id);
/**
 * タスクがなくても地図に残す人。足した人と、置き場所を決めた人。
 * @return {!Array<string>}
 */
const listKept = () => [
  // 名前を揃えた後も、前の書き方で残さない
  ...(localStore.get('people') ?? []).map((name) =>
    core.unifyNames(state.names, name),
  ),
  ...listNames(state).filter(
    (name) => store.places[toSpotId('near', toPersonKey(name))],
  ),
];
/**
 * 札の置き場所の番号。人ごとに分けて持つので、付け替えを戻すと、元の場所に戻る。
 * @param {string} id
 * @param {string} name
 * @return {string}
 */
const toTaskSpotId = (id, name) => toSpotId('at', `${id} ${toPersonKey(name)}`);
/**
 * 人の地図の置き場所を決める。
 * @return {*}
 */
function computePeople() {
  // 引いた時と寄った時では、札の数が違う。自動の置き場所は別々に覚える
  const {places, mine} = groupByPerson(state, view, listKept());
  const all = [...places, mine];
  const holding = new Map(
    all.map((place) => [
      place.name,
      place.name !== core.UNSET &&
        place.items.some((node) => {
          const gate = getGate(state, view, node);
          return (
            gate === 'other' ||
            (isYours(gate) && isReceiving(state, node, place.name))
          );
        }),
    ]),
  );
  holding.set(
    '',
    all.some(({items}) =>
      items.some((node) => isYours(getGate(state, view, node))),
    ),
  );
  // 番が変わっていたら、開いた時だけ並べ直す。見ている間と、本人が置いた後は動かさない
  const turn = all
    .filter(({name}) => name && holding.get(name))
    .map(({name}) => name)
    .toSorted()
    .join('\n');
  // 中身が届く前の空の画面では、まだ開いたことにしない
  if (isArriving && state.nodes.length) {
    arrivalTimer ||= setTimeout(() => {
      isArriving = false;
      arrivalTimer = 0;
    }, ARRIVAL_MS);
    const isOwn = all.some(
      ({name}) => store.places[toSpotId('near', toPersonKey(name))],
    );
    if (!isOwn && localStore.get('near-turn') !== turn) {
      autoSpots = {};
      hasFitted = false;
      localStore.set('near-turn', turn);
    }
  }
  const handovers = arrangeHandovers(
    state,
    view,
    all.map((place) => ({...place, isUp: !!holding.get(place.name)})),
    (id) => !!store.places[toTaskSpotId(id, '')],
  );
  const shape = layoutPeople(handovers.places, {
    width: getElement('board').clientWidth - 20,
    height: getElement('board').clientHeight - 24,
    isClose,
    opened: openedPlaces,
    isPlaced: (id, name) => !!store.places[toTaskSpotId(id, name)],
    findPersonSpot: (name) => {
      const id = toSpotId('near', toPersonKey(name));
      return store.places[id] ?? autoSpots[toAutoId(id)];
    },
    findTaskSpot: (id, name) => {
      const spotId = toTaskSpotId(id, name);
      return store.places[spotId] ?? autoSpots[toAutoId(spotId)];
    },
  });
  personNames = new Map(
    all.map((p) => [toSpotId('near', toPersonKey(p.name)), p.name]),
  );
  positions = new Map();
  for (const [name, spot] of shape.people) {
    const id = toSpotId('near', toPersonKey(name));
    autoSpots[toAutoId(id)] = spot;
    positions.set(id, {
      x: spot.x - PERSON.w / 2,
      y: spot.y - PERSON.h / 2,
      ...PERSON,
      leaf: true,
      d: 0,
    });
  }
  for (const [id, {x, y, name}] of shape.tasks) {
    const center = shape.people.get(name);
    autoSpots[toAutoId(toTaskSpotId(id, name))] = {
      x: x - center.x,
      y: y - center.y,
    };
    positions.set(id, {x, y, ...CARD, leaf: true, d: 1});
  }
  localStore.set('near-spots', autoSpots);
  // わたしの用事を、だれかの列に出していても、わたしのもののまま
  const owners = new Map(
    all.flatMap(({name, items}) => items.map((node) => [node.id, name])),
  );
  return {all, owners, holding, pairs: handovers.pairs, ...shape};
}
/**
 * 人の真ん中から札の真ん中までの線を返す。
 * @param {{x: number, y: number}} center
 * @param {{x: number, y: number}} spot 札の左上。
 * @return {string}
 */
const toNearLine = (center, spot) =>
  `M${center.x} ${center.y}L${spot.x + CARD.w / 2} ${spot.y + CARD.h / 2}`;
/**
 * すぐ近くに並んでいて、線がなくてもだれのものか分かるかどうか。
 * @param {{x: number, y: number}} center
 * @param {{x: number, y: number}} spot 札の左上。
 * @param {string} name
 * @return {boolean}
 */
function isBeside(center, spot, name) {
  const x = spot.x + CARD.w / 2;
  const y = spot.y + CARD.h / 2;
  if (!name) {
    return Math.abs(x - center.x) < 420 && Math.abs(y - center.y) < 300;
  }
  // 間に、ほかの人が挟まっていれば、線がないと取り違える
  const isBetween = [...personNames].some(([id, other]) => {
    const box = positions.get(id);
    const middle = box.y + box.h / 2;
    return (
      other !== name &&
      Math.abs(box.x + box.w / 2 - x) < CARD.w &&
      (middle - y) * (middle - center.y) < 0
    );
  });
  return (
    !isBetween &&
    Math.abs(x - center.x) < CARD.w / 2 &&
    Math.abs(y - center.y) < 560
  );
}
/**
 * 人の見せる名前。わたしは、設定で決めた名前で、どの画面でも同じに出す。
 * @param {string|undefined} name
 * @return {string}
 */
const showPerson = (name) => (!name || name === '本人' ? state.me.show : name);
/**
 * 人の地図を描く。人もタスクも、好きな所に動かせる。
 */
function drawPeople() {
  const {all, owners, holding, pairs, people, tasks, folds, counts} =
    computePeople();
  const relay = buildRelay(state, view, {
    people: new Map(
      all.map(({name}) => [
        name,
        positions.get(toSpotId('near', toPersonKey(name))),
      ]),
    ),
    tasks: new Map(
      [...tasks].map(([id, {name}]) => [id, {...positions.get(id), name}]),
    ),
    pairs,
    toPondId: (name) => toSpotId('near', toPersonKey(name)),
    countBehind: countWaitingBehind,
    isHolding: (name) => !!holding.get(name),
  });
  // わたしの用事は、いつも水でつながっているので、線を足さない
  const lines = all
    .map(({name}) => {
      const paths = [...tasks]
        .filter(([, task]) => task.name === name)
        .map(
          ([id, task]) =>
            `${listOtherPeople(state, core.findItem(state, id), name)
              .filter((other) => people.has(other))
              .map(
                (other) =>
                  `<path class="near-line is-other ${id === selectedId ? 'is-shown' : ''}" d="${toNearLine(people.get(other), task)}"/>`,
              )
              .join(
                '',
              )}<path class="near-line ${!name || isBeside(people.get(name), task, name) ? 'is-quiet' : ''}" data-line="${escapeHtml(id)}" d="${toNearLine(people.get(name), task)}"/>`,
        );
      return `<g data-near="${escapeHtml(name)}">${paths.join('')}</g>`;
    })
    .join('');
  const cards = [...tasks]
    .map(([id, {x, y, name: column}]) => {
      const node = core.findItem(state, id);
      const name = owners.get(id);
      const {status, old} = getAppearance(node);
      const {day, left} = describeWhen(node);
      // 目で分かることは書かず、読み上げにだけ残す
      const isLeaning = relay.leaning.has(id);
      const isOuter = [...positions].every(
        ([other, box]) =>
          other === id ||
          box.y >= y + 76 ||
          box.y + box.h <= y ||
          (isLeaning
            ? box.x >= x || box.x + box.w <= x - SIDE_ROOM
            : box.x + box.w <= x + 168 || box.x >= x + 168 + SIDE_ROOM),
      );
      const spoken = [node.title, name, core.STATUS_LABELS[status], day, left];
      return `<div class="node ${status} ${old ? 'is-stale' : ''} ${node.top ? 'is-top' : ''} ${id === selectedId ? 'is-selected' : ''} ${day ? '' : 'is-undated'} ${isLeaning ? 'is-leaning' : ''} ${isOuter ? 'is-outer' : ''}" data-node-id="${escapeHtml(id)}" data-near="${escapeHtml(name)}" data-column="${escapeHtml(column)}" tabindex="0" role="button" aria-label="${escapeHtml(spoken.filter(Boolean).join('。'))}" style="--x:${x}px;left:${x}px;top:${y}px"><b>${escapeHtml(node.title)}</b><small><span>${left.startsWith('今日') ? '' : day}</span> <i>${left}</i></small></div>`;
    })
    .join('');
  const more = [...folds]
    .map(
      ([name, {x, y, count}]) =>
        `<button class="node is-more" data-open-place="${escapeHtml(name)}" data-near="${escapeHtml(name)}" style="left:${x}px;top:${y}px"><b>ほか${count}件</b></button>`,
    )
    .join('');
  const circles = all
    .map(({name}) => {
      const id = toSpotId('near', toPersonKey(name));
      const box = positions.get(id);
      return `<div class="person ${name ? '' : 'is-me'} ${holding.get(name) ? '' : 'is-dry'} ${counts.get(name) || name === core.UNSET ? 'has-more' : ''}" data-node-id="${id}" data-near="${escapeHtml(name)}" tabindex="0" role="button" style="left:${box.x}px;top:${box.y}px"><b style="--length:${showPerson(name).length}">${escapeHtml(showPerson(name))}</b>${name === core.UNSET ? `<small>${view.unset.length}件</small>` : counts.get(name) ? `<small>${tasks.size ? 'ほか' : ''}${counts.get(name)}件</small>` : ''}</div>`;
    })
    .join('');
  getElement('world').innerHTML =
    `<svg width="1" height="1">${lines}<path id="pull"/></svg>${cards}${more}${circles}`;
  getElement('map-hint').hidden = true;
  water.show(relay.river, {
    selectedId: null,
    isFirst: false,
    place: 'people',
    host: getElement('board'),
  });
  applyCamera();
}
/**
 * その場所が、だれの近くかを返す。遠すぎる時は、今の人のまま。
 * @param {{x: number, y: number}} point 地図の座標。
 * @param {string} now 今の人の番号。
 * @param {{x: number, y: number}=} start 動かし始めた所。
 * @return {string}
 */
function findNearestPerson(point, now, start) {
  const mineId = toSpotId('near', '');
  // 人の丸だけでなく、その人の札の並びの近くも、その人の近く
  const clusters = new Map([...personNames.keys()].map((id) => [id, [id]]));
  for (const card of document.querySelectorAll(
    '#world .node[data-near]:not(.is-dragging):not(.is-more)',
  )) {
    const {near, nodeId} = card.dataset;
    if (near) {
      clusters.get(toSpotId('near', toPersonKey(near)))?.push(nodeId);
    }
  }
  const measure = (id, spot = point) =>
    Math.min(
      ...clusters.get(id).map((x) => {
        const box = positions.get(x);
        return Math.hypot(
          box.x + box.w / 2 - spot.x,
          box.y + box.h / 2 - spot.y,
        );
      }),
    );
  // わたしの番の札は、初めからわたしの近くにある。丸に重ねた時だけ、その人から外す
  const nearest = [...personNames.keys()]
    .filter((id) => id !== mineId || measure(mineId) < 100)
    .reduce((a, b) => (measure(b) < measure(a) ? b : a), now);
  if (measure(nearest) > NEAR_DISTANCE) {
    return now;
  }
  // 少し並べ直しただけで付け替わらないように、その人へ寄せて、はっきり近くなった時だけ替える
  return start &&
    (measure(nearest) > measure(now) * 0.7 ||
      measure(nearest) >= measure(nearest, start))
    ? now
    : nearest;
}
/**
 * 人の地図で、持ち上げたものを動かす。どの人の近くになるかを、線で見せる。
 * @param {number} moveX 画面で動いた幅。
 * @param {number} moveY
 */
function carryNear(moveX, moveY) {
  if (personNames.has(gesture.id)) {
    // 人を動かすと、池ごと動く
    water.hold(
      gesture.el.map((element) => element.dataset.nodeId).filter(Boolean),
      moveX / camera.z,
      moveY / camera.z,
    );
    return;
  }
  water.hold(gesture.id, moveX / camera.z, moveY / camera.z);
  const box = positions.get(gesture.id);
  const spot = {x: box.x + moveX / camera.z, y: box.y + moveY / camera.z};
  const {near} = gesture.el[0].dataset;
  const now = toSpotId('near', toPersonKey(near));
  gesture.over = findNearestPerson(
    {x: spot.x + box.w / 2, y: spot.y + box.h / 2},
    now,
    {x: box.x + box.w / 2, y: box.y + box.h / 2},
  );
  highlightTarget(gesture.over === now ? null : gesture.over);
  const target = positions.get(gesture.over);
  const line = document.querySelector(
    `[data-line="${CSS.escape(gesture.id)}"]`,
  );
  line.setAttribute(
    'd',
    toNearLine({x: target.x + target.w / 2, y: target.y + target.h / 2}, spot),
  );
  line.classList.toggle('is-target', gesture.over !== now);
}
/**
 * 人の地図で、持ち上げたものを置く。
 * @param {*} ended 終わった動き。
 * @param {number} moveX 画面で動いた幅。
 * @param {number} moveY
 */
function dropNear(ended, moveX, moveY) {
  const box = positions.get(ended.id);
  // 一緒に動いたもの。人なら、近くのタスクも含む
  const carried = new Set(
    [ended.id, ...ended.el.map((e) => e.dataset.nodeId)].filter(Boolean),
  );
  const shift = findFreeShift(
    [...carried].map((id) => {
      const from = positions.get(id);
      return {
        ...from,
        x: from.x + moveX / camera.z,
        y: from.y + moveY / camera.z,
      };
    }),
    [...positions].filter(([id]) => !carried.has(id)).map(([, b]) => b),
  );
  const x = box.x + moveX / camera.z + shift.x;
  const y = box.y + moveY / camera.z + shift.y;
  // 1つでも置いたら、ほかの人の所も決める。ほかの端末でも同じ地図になる
  for (const id of personNames.keys()) {
    if (!store.places[id]) {
      const {x: autoX, y: autoY} = autoSpots[toAutoId(id)];
      place(id, autoX, autoY);
    }
  }
  localStore.set(
    'people',
    [...personNames.values()].filter((name) => name && name !== core.UNSET),
  );
  localStore.set('has-moved', true);
  renderMapBar();
  if (personNames.has(ended.id)) {
    const before = store.places[ended.id];
    place(ended.id, x + box.w / 2, y + box.h / 2);
    noteMove(`「${showPerson(personNames.get(ended.id))}」 動かした`, () =>
      place(ended.id, before.x, before.y),
    );
    return drawMap();
  }
  const {near} = ended.el[0].dataset;
  const now = toSpotId('near', toPersonKey(near));
  const isMoved =
    ended.over &&
    ended.over !== now &&
    putNear(ended.id, personNames.get(ended.over) || '本人');
  const person = isMoved ? ended.over : now;
  const center = store.places[person];
  const spotId = toTaskSpotId(ended.id, personNames.get(person));
  const before = store.places[spotId] ?? autoSpots[toAutoId(spotId)];
  place(spotId, x - center.x, y - center.y);
  if (!isMoved && ended.over === now) {
    noteMove(`「${core.findItem(state, ended.id).title}」 動かした`, () =>
      place(spotId, before.x, before.y),
    );
  }
  drawMap();
}
/**
 * 人の画面を作る。名前がまだの時は、名前を聞く。
 * @return {!Array<string>} 題とHTML。
 */
function renderPerson() {
  if (personId === null) {
    return [
      '人を足す',
      '<form id="person-form"><label>名前<input id="person-name" maxlength="40" autocomplete="off" enterkeyhint="done" required></label><div class="button-row"><button class="primary">地図に置く</button></div></form>',
    ];
  }
  const {places, mine} = groupByPerson(state, view, listKept());
  const name = personNames.get(personId) ?? '';
  const place = places.find((p) => p.name === name) ?? mine;
  const {next, guesses} = listLikely(state, place);
  const list = (title, nodes) =>
    nodes.length
      ? `<h3>${title} ${nodes.length}件</h3>${nodes.map((n) => renderItemRow(n, Object.values(describeWhen(n)).filter(Boolean).join(' '))).join('')}`
      : '';
  const isNext = new Set(next);
  const myName = escapeHtml(state.me.show);
  if (name === core.UNSET) {
    return [
      name,
      `${list('だれがやるか、まだ決まっていない', place.items)}<p class="muted">まだ動けないものも入れた全部です。長く押して人の近くへ動かすと、その人の担当になります。</p>`,
    ];
  }
  const own = place.items.filter((n) => !place.theirs.includes(n));
  const ready = own.filter((n) => view.statuses.get(n.id) === 'ready').length;
  return [
    showPerson(name),
    `${guesses.length ? `<div class="button-row">${renderButton('ask-open', `確かめること${guesses.length}件`)}</div>` : ''}${list(
      `${myName}のタスク`,
      own,
    )}${own.length > ready ? `<p class="muted">今できるのは${ready}件。残りは、前のものか、日を待っています。</p>` : ''}${list(
      `${escapeHtml(name)}のタスク`,
      place.theirs.filter((n) => !isNext.has(n)),
    )}${next.length ? `<h3>${escapeHtml(name)}に次に回るタスク ${next.length}件</h3>${next.map((n) => renderItemRow(n, `「${core.getBlockers(state, n)[0].title}」の後`)).join('')}` : ''}<div class="button-row">${renderButton(`add-near:${name || '本人'}`, name ? `${name}とのタスクを足す` : 'タスクを足す')}${name ? renderButton(`add-theirs:${name}`, `${name}に任せたタスクを足す`) : ''}${place.items.length || !name ? '' : renderButton(`forget-person:${name}`, '地図から外す')}</div>${
      name
        ? renderFold(
            'same',
            '名前の書き方、同じ人が2人いる時',
            `<div class="two-columns"><label>見せる名前<input id="person-show" value="${escapeHtml(name)}" maxlength="40"></label><label>別の書き方<input id="person-aliases" value="${escapeHtml(listAliases(name).join('、'))}" placeholder="、で区切る"></label></div><p class="muted">別の書き方で書いてあっても、どの画面でも見せる名前で出ます。元の記録は変わりません。</p><label>同じ人にまとめる<select id="merge-person"><option value="">選ぶ</option>${listNames(
              state,
            )
              .filter((x) => x !== name)
              .map((x) => `<option>${escapeHtml(x)}</option>`)
              .join(
                '',
              )}</select></label><div class="button-row">${renderButton(`not-person:${name}`, '人ではない')}</div>`,
          )
        : ''
    }`,
  ];
}
/**
 * その人の、別の書き方を返す。
 * @param {string} name
 * @return {!Array<string>}
 */
const listAliases = (name) =>
  state.names.slice(1).find((person) => person.show === name)?.names ?? [];
/**
 * 人の見せる名前と、別の書き方を決める。置いた場所は、そのまま引き継ぐ。
 */
function renamePerson() {
  const old = personNames.get(personId);
  const show = getElement('person-show').value.trim() || old;
  const names = core
    .splitOwners(getElement('person-aliases').value)
    .filter((x) => x !== show && x !== old);
  const all = show === old ? names : [...names, old];
  if (!record([{kind: 'person', data: {show, names: all}}])) {
    return;
  }
  const move = (from, to) => {
    const spot = store.places[from];
    if (spot && from !== to) {
      place(to, spot.x, spot.y);
    }
  };
  const next = toSpotId('near', toPersonKey(show));
  move(personId, next);
  for (const {id} of state.nodes) {
    move(toTaskSpotId(id, old), toTaskSpotId(id, show));
  }
  personId = next;
  drawMap();
}
/**
 * 2人に分かれた同じ人を、1人にまとめる。1度の「戻す」で元に戻る。
 * @param {string} from なくなる方の名前。
 * @param {string} to 残す方の名前。
 */
function mergePeople(from, to) {
  const isFrom = (name) => findSamePerson([from], name) === from;
  const ops = state.nodes.flatMap((node) => {
    const owners = core.splitOwners(node.owner);
    return [
      ...(findPerson(state, node) === from
        ? [{kind: 'type', item: node.id, data: {kind: node.kind, who: to}}]
        : []),
      ...(owners.some(isFrom)
        ? [
            {
              kind: 'owner',
              item: node.id,
              data: {who: owners.map((x) => (isFrom(x) ? to : x)).join('、')},
            },
          ]
        : []),
    ];
  });
  // 題名や履歴に残る前の書き方も、一緒に揃える。1文字の名前は、ほかの言葉に当たるので揃えない
  if (from.length > 1) {
    ops.unshift({
      kind: 'person',
      data: {show: to, names: [from, ...listAliases(to)]},
    });
  }
  if (ops.length && record(ops)) {
    localStore.set(
      'people',
      (localStore.get('people') ?? []).filter((x) => x !== from),
    );
    clearPlace(toSpotId('near', toPersonKey(from)));
    closePanel();
    showToast(`「${from}」を「${to}」にまとめました。`, ['戻す', undoLast]);
  }
}
/**
 * 新しい人を、今見えている所の真ん中に近い、空いた所に置く。
 * @param {string} name
 */
function addPerson(name) {
  const board = getElement('board');
  const middle = {
    x: (board.clientWidth / 2 - camera.x) / camera.z,
    y: (board.clientHeight / 2 - camera.y) / camera.z,
  };
  // これから置くタスクの分も、わたしの側に空けておく
  const mine = positions.get(toSpotId('near', ''));
  const isAbove = !mine || middle.y <= mine.y;
  const tall = PERSON.h + 2 * CARD.h;
  const shift = findFreeShift(
    [
      {
        x: middle.x - CARD.w / 2,
        y: middle.y - (isAbove ? PERSON.h / 2 : tall - PERSON.h / 2),
        w: CARD.w,
        h: tall,
      },
    ],
    [...positions.values()],
  );
  localStore.set('people', [
    ...new Set([...(localStore.get('people') ?? []), name]),
  ]);
  place(
    toSpotId('near', toPersonKey(name)),
    middle.x + shift.x,
    middle.y + shift.y,
  );
}
/**
 * 項目を、人の近くに置く。返事待ちは、待つ相手が変わる。
 * @param {string} id
 * @param {string} name 本人なら、だれの近くでもない所。
 * @return {boolean} 移したかどうか。
 */
function putNear(id, name) {
  const node = core.findItem(state, id);
  const now = findPerson(state, node) || '本人';
  if (now === name) {
    return false;
  }
  if ((name === '本人' || name === core.UNSET) && node.kind === 'wait') {
    showToast('返事待ちは、待つ相手の近くに置きます。');
    return false;
  }
  // 移したものが「ほか」にしまわれて、消えたように見えないようにする
  openedPlaces.add(name === '本人' ? '' : name);
  if (name === core.UNSET) {
    return record([{kind: 'owner', item: id, data: {who: '未定'}}]);
  }
  if (now === core.UNSET) {
    // 決まっていなかった担当が、ここで決まる
    return record([
      {kind: 'owner', item: id, data: {who: name}},
      ...(node.who
        ? [{kind: 'type', item: id, data: {kind: node.kind, who: name}}]
        : []),
    ]);
  }
  return record([{kind: 'type', item: id, data: {kind: node.kind, who: name}}]);
}
/**
 * 項目の画面に出す、だれの近くに置くかの欄を作る。
 * @param {!core.Node} node
 * @return {string}
 */
function renderNearChoice(node) {
  if (currentTab !== 'map' || mapMode !== 'people') {
    return '';
  }
  const {places, idle} = groupByPerson(state, view, listKept());
  const now = findPerson(state, node) || '本人';
  return `<b>だれとのタスク？</b><div class="button-row">${[
    ...places.map((p) => p.name),
    ...idle,
    '本人',
  ]
    .map(
      (name) =>
        `<button data-put-near="${escapeHtml(name)}" aria-pressed="${name === now}" class="${name === now ? 'primary' : ''}">${escapeHtml(showPerson(name))}</button>`,
    )
    .join('')}</div>`;
}
showMapMode();
getElement('legend-button').onclick = () => openPanel('help');

let naming = null;
const wires = startWires(
  getElement('board').parentElement,
  document.querySelector('#wire path'),
  {
    // 滝からは、別の海にある用事へだけ引ける。同じ海の用事には、もう水が来ている
    canLink: (from, to) =>
      isFallId(from)
        ? river.seas.length > 0 &&
          !isFallId(to) &&
          river.pools.get(to)?.source !== toFallSource(from)
        : !isFallId(to) &&
          !state.links.some((link) => link.from === from && link.to === to) &&
          !core.findCycle(state, {kind: 'link', item: from, data: {to}}),
    connect: ({from, to}, cut) => {
      if (isFallId(from)) {
        assignFlow(to, toFallSource(from));
        return;
      }
      const isDone = record([
        ...(cut ? [{kind: 'unlink', item: cut.from, data: {to: cut.to}}] : []),
        {kind: 'link', item: from, data: {to}},
      ]);
      if (isDone) {
        drawMap();
        const names = [from, to].map((id) => core.findItem(state, id).title);
        showToast(`「${names[0]}」の次に「${names[1]}」`, [
          '条件を書く',
          () => openPanel('link', `${from}|${to}`),
        ]);
      }
    },
    cut: ({from, to}) => record([{kind: 'unlink', item: from, data: {to}}]),
    create: (id, isAfter, x, y) => {
      startDig(
        x,
        y,
        isFallId(id)
          ? {near: '', isAfter, source: toFallSource(id)}
          : {near: id, isAfter},
      );
    },
    pan: (x, y) => {
      camera.x += x;
      camera.y += y;
      applyCamera();
    },
    setBusy: (isBusy) => {
      if (isBusy && dig.isOpen()) {
        dig.leave();
      }
      gesture = isBusy ? {type: 'wire'} : null;
      if (!isBusy && needsRedraw) {
        needsRedraw = false;
        drawMap();
      }
    },
    say: showToast,
  },
);
const dig = createDig({
  form: /** @type {!HTMLFormElement} */ (getElement('dig')),
  getState: () => state,
  getDay: () => view.day,
  listNames: () => listNames(state),
  escapeHtml,
  say: showToast,
  finish: finishDig,
});
/** ほかへ移る前に、書きかけの穴を決める。 */
function leaveDig() {
  if (dig.isOpen()) {
    dig.leave(true);
  }
}
/**
 * 土に穴を掘り、その場で中身を決める紙を出す。
 * @param {number} clientX
 * @param {number} clientY
 * @param {{near: string, isAfter: boolean, source?: string}=} link 水を引き伸ばして作る時の、つなぐ相手。source は、滝から引いた時の大きな流れ。
 */
function startDig(clientX, clientY, link = {near: '', isAfter: true}) {
  if (panel) {
    closePanel();
  }
  const board = getElement('board');
  const rect = board.getBoundingClientRect();
  const point = toMapPoint(clientX, clientY);
  // 崖より上には掘れない
  const hole = {...link, x: point.x, y: Math.max(LEAST_PLACE_Y, point.y)};
  isNaming = true;
  riverFocus = '';
  water.dig(hole);
  dig.open(
    hole,
    {x: hole.x * camera.z + camera.x, y: hole.y * camera.z + camera.y},
    {wide: rect.width, high: rect.height},
  );
}
/**
 * 掘った穴を、用事にするか、埋める。
 * @param {?import('./dig.js').Found} found
 */
function finishDig(found) {
  isNaming = false;
  water.dig(null);
  applyCamera();
  const partner = found?.hole.near && core.findItem(state, found.hole.near);
  if (!found) {
    needsRedraw = false;
    drawMap();
    return;
  }
  const {title, day, isWait, isGoal, who, hole} = found;
  const id = core.createId('k');
  const names = listNames(state);
  // ほかの水たまりに重ねて離しても、隠れない所へずらす
  const room = {x: hole.x - 24, y: hole.y - 24, w: 48, h: 48};
  const shift = findFreeShift([room], [...positions.values()]);
  const sea = partner
    ? river.seas.find((s) => s.id === river.pools.get(partner.id)?.source)
    : (river.seas.find((s) => s.id === hole.source) ??
      findSeaAt(river, hole.x));
  store.places[toRiverSpot(id)] = {
    x: Math.round(hole.x + shift.x - (sea?.origin ?? 0)),
    y: Math.round(hole.y + shift.y),
  };
  riverFocus = id;
  openedStops.add(id);
  const isMade = record([
    {
      kind: 'make',
      item: id,
      data: {
        title,
        in: (partner ? partner.in : sea?.id) || null,
        kind: isGoal ? 'goal' : isWait ? 'wait' : 'task',
        ...(who && !isGoal ? {who: findSamePerson(names, who) ?? who} : {}),
      },
    },
    ...(day ? [{kind: 'by', item: id, data: {day}}] : []),
    ...(partner
      ? [
          hole.isAfter
            ? {kind: 'link', item: partner.id, data: {to: id}}
            : {kind: 'link', item: id, data: {to: partner.id}},
        ]
      : []),
  ]);
  if (isMade) {
    server.place(toRiverSpot(id), store.places[toRiverSpot(id)]);
  } else {
    delete store.places[toRiverSpot(id)];
    riverFocus = '';
  }
  needsRedraw = false;
  drawMap();
}
/**
 * 押した場所に、新しい項目の名前の欄を出す。
 * @param {number} clientX
 * @param {number} clientY
 */
function startNaming(clientX, clientY) {
  const point = toMapPoint(clientX, clientY);
  const rect = getElement('board').getBoundingClientRect();
  naming = {
    x: point.x - CARD_WIDTH / 2,
    y: point.y - CARD_HEIGHT / 2,
  };
  isNaming = true;
  const form = getElement('naming-form');
  const input = getElement('naming-input');
  form.style.display = 'flex';
  input.value = '';
  const formX = clientX - rect.left - 105;
  let formY = clientY - rect.top - 22;
  const lim = rect.height * 0.4;
  if (formY > lim && matchMedia('(pointer:coarse)').matches) {
    naming.up = formY - lim;
    camera.y -= formY - lim;
    formY = lim;
    applyCamera();
  } // キーボードに隠れない所まで、地図ごと上げる。書き終えたら戻す
  form.style.left = `${Math.max(8, Math.min(rect.width - 218, formX))}px`;
  form.style.top = `${Math.max(8, formY)}px`;
  input.focus({preventScroll: true});
}
/**
 * 名前の欄を閉じる。
 * @param {boolean} isAccepted 書いた名前で項目を作るかどうか。
 */
function finishNaming(isAccepted) {
  if (!naming) {
    return;
  }
  if (naming.up) {
    camera.y += naming.up;
    applyCamera();
  }
  const title = getElement('naming-input').value.replace(/\s+/g, ' ').trim();
  const named = naming;
  naming = null;
  isNaming = false;
  getElement('naming-form').style.display = 'none';
  getElement('naming-input').blur();
  if (isAccepted && title) {
    const near = findNearestPerson(
      {x: named.x + CARD.w / 2, y: named.y + CARD.h / 2},
      toSpotId('near', ''),
    );
    const center = store.places[near] ?? autoSpots[toAutoId(near)];
    const id = core.createId('k');
    place(
      toTaskSpotId(id, personNames.get(near)),
      named.x - center.x,
      named.y - center.y,
    );
    record([
      {
        kind: 'make',
        item: id,
        data: {
          title,
          in: null,
          kind: 'task',
          ...(personNames.get(near) === core.UNSET
            ? {owner: '未定'}
            : {who: personNames.get(near) || '本人'}),
        },
      },
    ]);
  } else if (needsRedraw) {
    needsRedraw = false;
    drawMap();
  }
}
getElement('naming-form').onsubmit = (e) => {
  e.preventDefault();
  finishNaming(true);
};
getElement('naming-input').onblur = () => finishNaming(true);
getElement('naming-input').onkeydown = (e) => {
  if (e.key === 'Escape') {
    finishNaming(false);
  }
};

/* ---------- 横の紙 ---------- */
/** 紙に隠れないように、地図をずらした分。自分で動かしていなければ、閉じる時に戻す。 */
let peeked = null;
/**
 * 横の紙（スマホでは下の紙）を開く。
 * @param {string} name
 * @param {string=} id
 */
function openPanel(name, id) {
  const wanted = name === 'item' && core.findItem(state, id);
  if (wanted && core.isSource(wanted)) {
    openPanel('sources');
    return;
  }
  const start = panel ? null : {...camera};
  leaveDig();
  clearMessage();
  clearFind();
  if (name === 'item' || name === 'link' || name === 'gate') {
    selectedId = id;
  }
  droppingId = '';
  addNear = name === 'add' ? (id ?? '') : '';
  isAddingTheirs = false;
  ignoredReads.clear();
  if (name === 'person') {
    personId = id ?? null;
  }
  panel = name;
  keepGuard();
  drawMap();
  renderPanel();
  getElement('panel-body').scrollTop = 0;
  if (name === 'item' && mapMode !== 'river') {
    const card = positions.get(id);
    const y = card && card.y * camera.z + camera.y;
    if (innerWidth < 860 && y > getElement('board').clientHeight * 0.22) {
      camera.y -= y - getElement('board').clientHeight * 0.08;
      applyCamera();
      if (start && mapMode === 'people') {
        peeked = {from: start, to: {...camera}};
      }
    }
  }
}
/**
 * 横の紙を閉じる。
 */
function closePanel() {
  wires.cancel();
  const wasAdding = panel === 'add';
  panel = null;
  insideId = null;
  addNear = '';
  selectedId = null;
  getElement('panel').classList.remove('is-open');
  if (
    peeked &&
    ['x', 'y', 'z'].every((key) => camera[key] === peeked.to[key])
  ) {
    camera = peeked.from;
  }
  peeked = null;
  markShown();
  drawMap();
  if (wasAdding) {
    renderPage();
  }
}
getElement('panel-close').onclick = closePanel;
getElement('news-slot').onclick = (e) =>
  e.target.closest('button') && openPanel('news');
/* 戻るボタン。深さは数えない。見張りの履歴を1つだけ置き、戻されるたびに1段だけ上がって、見張りへ帰る */
let isGoingBack = false;
const isHome = () => !panel && currentTab === 'todo';
/** 「わたし」から離れたら、見張りを1つ置く。 */
function keepGuard() {
  if (!isGoingBack && !isHome() && !history.state?.guard) {
    history.pushState({guard: true}, '');
  }
}
/** 1段だけ上がる。 */
function goUp() {
  if (panel) {
    closePanel();
  } else {
    switchTab('todo');
  }
}
addEventListener('popstate', (event) => {
  if (event.state?.guard) {
    return;
  }
  if (isHome()) {
    history.back();
    return;
  }
  isGoingBack = true;
  goUp();
  isGoingBack = false;
  if (!isHome()) {
    history.forward();
  }
});

/** 画面ごとの、離れた時の場所。ほかを見て戻った時に、続きから見せる。 */
const leftAt = {};
let planDays = 7;
let planOffset = 0;
/**
 * 画面を切り替える。
 * @param {string} nextTab
 */
function switchTab(nextTab) {
  leaveDig();
  clearFind();
  leftAt[currentTab] = getElement('page').scrollTop;
  currentTab = nextTab;
  sessionStorage.setItem('tab', nextTab);
  if (nextTab !== 'todo') {
    keepGuard();
  }
  held = null;
  heldPlan = null;
  isArriving = true;
  planOffset = 0;
  if (panel) {
    closePanel();
  }
  document.body.dataset.tab = nextTab;
  markTab();
  drawMap();
  renderPage();
  getElement('page').scrollTop = 0;
  if (nextTab === 'map') {
    openMapSpot();
    // 直前の操作と「戻す」が出ている時は、上書きしない
    if (
      mapMode === 'people' &&
      !localStore.get('has-moved') &&
      !getElement('toast').querySelector('button')
    ) {
      showToast('長く押すと、動かせます');
    }
  }
}
for (const button of document.querySelectorAll('nav [data-tab]')) {
  button.onclick = () => {
    const {tab} = button.dataset;
    const mode = {map: 'river', people: 'people'}[tab];
    if (mode) {
      const isHere = currentTab === 'map';
      if (isHere && panel) {
        closePanel();
      }
      if (isHere || mapMode !== mode) {
        setMapMode(mode);
      }
      if (!isHere) {
        switchTab('map');
      }
      return;
    }
    // 今いる画面をもう一度押した時は、初めの場所へ戻る
    const top = tab === currentTab ? 0 : (leftAt[tab] ?? 0);
    switchTab(tab);
    getElement('page').scrollTop = top;
  };
}
getElement('add-button').onclick = () => {
  openPanel('add');
  getElement('add-name').focus();
};
getElement('settings-button').onclick = () => openPanel('set');
/**
 * 誰が、どのくらい確かに、どこで言ったかを1行にする。
 * @param {!core.LedgerEvent} e
 * @return {string}
 */
const formatSource = (e) =>
  `${escapeHtml(core.unifyNames(state.names, e.by))}・${core.CERTAINTY_LABELS[e.certainty]}・${e.source.type === 'screen' ? '画面操作' : (core.SOURCE_LABELS[e.source.type] ?? '')}`;
/**
 * Museが書いた出典を、開いた時だけ、文ごとに分けて出す。長いまま1行に並べると読めない。
 * @param {!core.LedgerEvent} event
 * @return {string}
 */
function renderSource(event) {
  if (event.source.type === 'screen') {
    return '';
  }
  const {ref} = event.source;
  const quote = event.source.quote ?? '';
  const lines = ref
    .split(/(?<=。)|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return renderFold(
    `source-${event.id}`,
    'Museの記録',
    `<div class="source">${quote && !ref.includes(quote) ? `<p>「${escapeHtml(quote)}」</p>` : ''}${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}</div>`,
  );
}
/**
 * 背景を、起きた日の順に並べる。書いた人は、文の終わりに名前だけ出す。
 * @param {string} item
 * @return {string} なければ空。
 */
const renderBackground = (item) => {
  const lines = core.listBackground(state, item);
  return lines.length
    ? `<ol class="background">${lines.map((x) => `<li><time>${x.date}</time><p>${escapeHtml(x.text)}<small>（${escapeHtml(x.author)}）</small></p></li>`).join('')}</ol>`
    : '';
};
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
  `<button data-action="${escapeHtml(a)}" class="${cls}">${escapeHtml(t)}</button>`;
const DOUBLE_TAP_MS = 700;
const ROW_SLOTS = ['by', 'when', 'state', 'owner', 'until', 'title'];
/**
 * 押すと項目が開く行を作る。
 * @param {!core.Node} node
 * @param {string} sub
 * @return {string}
 */
const renderItemRow = (node, sub) => {
  const newest = news.find(
    (y) => y.item === node.id && ROW_SLOTS.includes(y.slot) && !y.quiet,
  );
  const note = !newest
    ? added.has(node.id)
      ? '<em>Museが足した</em>'
      : ''
    : `<em>${escapeHtml(newest.from === 'なし' ? `Museが${newest.label}を付けた` : newest.slot === 'title' ? 'Museが名前を変えた' : `Museが「${newest.from}」から変えた`)}</em>`;
  return `<button class="item-row" data-item="${escapeHtml(node.id)}" data-flow="${escapeHtml(node.id)}"><span>${escapeHtml(node.title)}</span><small>${escapeHtml(sub)}${note}</small></button>`;
};
// 見たものは、番号でなく出来事そのもので覚える。送る前の仮の番号と混ざらない
const seen = localStore.get('seen') ?? {base: null, ids: []};
const isSeen = (e) =>
  seen.base === null || e.seq <= seen.base || seen.ids.includes(e.id);
const shown = new Set();
/** 目に入ったものだけを、見たことにする。 */
function markShown() {
  if (!shown.size) {
    return;
  }
  seen.ids = [...new Set([...seen.ids, ...shown])];
  shown.clear();
  localStore.set('seen', seen);
  news = core.listNews(state, isSeen);
  added = core.listAdded(state, isSeen);
  renderNewsButton();
  renderPage();
}
/** 全部送れて届いた時にだけ、番号で区切り直す。覚えるものが増え続けない。 */
function settleSeen() {
  const isAllSeen = !shown.size && !added.size && !news.some((x) => !x.quiet);
  if (seen.base === null || (isAllSeen && seen.ids.length)) {
    seen.base = state.seq;
    seen.ids = [];
    localStore.set('seen', seen);
  }
}
/**
 * Museが終わりにしたか、消したもの。一覧から消えて、行に印を付けられないもの。
 * @return {!Array<!core.News>}
 */
const getVanished = () =>
  news.filter(
    (x) =>
      !x.quiet &&
      (x.slot === 'gone' || (x.slot === 'state' && x.to.startsWith('終わり'))),
  );
/** 消えたものがある時だけ、上の帯に件数を出す。 */
function renderNewsButton() {
  const n = getVanished().length;
  const html = n
    ? `<button id="news-button">Museが${n}件片付けた</button>`
    : '';
  if (getElement('news-slot').innerHTML !== html) {
    getElement('news-slot').innerHTML = html;
  }
}
/**
 * Museが片付けたものの画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderVanished() {
  const vanished = getVanished();
  return [
    'Museが片付けたもの',
    vanished.length
      ? vanished
          .map((x) => {
            x.ids.forEach((id) => shown.add(id));
            return `<div class="highlight"><b>${escapeHtml(x.title)}</b>${escapeHtml(x.to)}${x.last.source.quote ? `<p class="muted">「${escapeHtml(x.last.source.quote)}」</p>` : ''}<div class="button-row">${renderButton(`back:${x.ids.join(',')}`, 'まだ残す')}</div></div>`;
          })
          .join('')
      : '<p class="muted">ありません</p>',
  ];
}
/**
 * 確かめることを、1件ずつ見ている時の並びと、今の位置。中断しても、この端末に残る。
 * last は直前の答え、group はまとめて答える画面かどうか。
 */
let asking = {ids: [], at: 0, last: null, group: false};
const findQuestion = (id) => view.asks.find((e) => e.id === id);
const keepAsking = () =>
  localStore.set('asking', {ids: asking.ids, at: asking.at});
/** 確かめることの件数を、どの画面でも上に出す。 */
function renderAskButton() {
  const count = view.asks.length;
  const html = count
    ? `<button id="ask-button">確かめること<b>${count}件</b></button>`
    : '';
  if (getElement('ask-slot').innerHTML !== html) {
    getElement('ask-slot').innerHTML = html;
  }
}
/**
 * 問いに出てくる項目と日付を集める。
 * @param {!core.LedgerEvent} event
 */
function readAsk(event) {
  const question = core.readQuestion(state, event);
  const all = [event, ...question.parts];
  const ids = new Set(
    [...all, question.goal].flatMap((e) => (e ? [e.item, e.data.to] : [])),
  );
  const dates = all
    .flatMap((e) =>
      e.kind === 'by' ? [e.data.day] : e.kind === 'on' ? e.data.days : [],
    )
    .filter(Boolean)
    .sort();
  const node = core.findItem(state, event.item);
  const due = node && core.findNearestDue(state, node, view.day);
  return {...question, ids, date: dates[0] ?? due?.date ?? ''};
}
/**
 * 今日の画面の入口。件数と、今日やることに関わるかを1行で言う。
 * @return {string} 確かめることがなければ空。
 */
function renderAskEntry() {
  if (!view.asks.length) {
    return '';
  }
  const today = new Set(sortByUrgency(view).today.map((x) => x.node.id));
  const near = view.asks.filter((event) => {
    const {ids, date} = readAsk(event);
    return (
      [...ids].some((id) => today.has(id)) ||
      (date && date.slice(0, 10) === view.day)
    );
  }).length;
  return `<button class="ask-entry" data-action="ask-open"><b>確かめること ${view.asks.length}件</b><small>${near ? `今日に関わるのは${near}件` : '今日には関わらない'}</small></button>`;
}
/** 確かめることを、前にやめた続きから出す。続きがなければ、初めの1件から。 */
function startAsking() {
  const open = view.asks.map((e) => e.id);
  const kept = localStore.get('asking');
  const goesOn = kept?.ids?.slice(kept.at).some((id) => open.includes(id));
  asking = {
    ids: goesOn
      ? [...kept.ids, ...open.filter((id) => !kept.ids.includes(id))]
      : open,
    at: goesOn ? kept.at : 0,
    last: null,
    group: false,
  };
  openPanel('ask');
}
/**
 * まだ答えていない問いを、今の所から前か先へ探す。
 * @param {number} step 1 か -1。
 * @return {number} なければ -1。
 */
function findAskBeside(step) {
  let at = asking.at + step;
  while (at >= 0 && at < asking.ids.length && !findQuestion(asking.ids[at])) {
    at += step;
  }
  return at < asking.ids.length ? at : -1;
}
/**
 * 同じ記録から出た、同じ種類の問い。
 * @param {!core.LedgerEvent} event
 * @return {!Array<!core.LedgerEvent>}
 */
const listSameAsks = (event) =>
  view.asks.filter(
    (e) =>
      e.kind === event.kind &&
      e.source.type === event.source.type &&
      e.source.ref === event.source.ref,
  );
const getAskTitle = (e) =>
  e.kind === 'make'
    ? core.unifyNames(state.names, e.data.title)
    : core.getTitle(state, e.item);
/**
 * 「そう」と答えた時に、川のどこへ入るか。上が先にやること、下が行き先。
 * @param {!core.LedgerEvent} event
 * @return {{before: !Array<string>, after: string, goal: string}}
 */
function findAskSpot(event) {
  const {goal, parts, link} = readAsk(event);
  const {item} = event;
  const wires = [
    ...state.links,
    ...parts
      .filter((e) => e.kind === 'link')
      .map((e) => ({from: e.item, to: e.data.to})),
    ...(link ? [link] : []),
    ...(event.kind === 'link' ? [{from: item, to: event.data.to}] : []),
  ];
  const nameOf = (id) =>
    core.getTitle(state, id) ||
    (core.findGuessedItem(state, id)?.data.title ?? '');
  const into =
    wires.find((l) => l.from === item && l.to !== goal?.item)?.to ??
    (event.kind === 'make' ? event.data.in : null);
  const lastId = goal?.item ?? river.pools.get(into ?? item)?.goal;
  return {
    before: [
      ...new Set(wires.filter((l) => l.to === item).map((l) => nameOf(l.from))),
    ].filter(Boolean),
    after: into && into !== lastId ? nameOf(into) : '',
    goal: lastId && lastId !== item ? nameOf(lastId) : '',
  };
}
/**
 * 川のどこへ入るかを、上から下への小さな流れで描く。
 * @param {!core.LedgerEvent} event
 * @return {string}
 */
function renderAskSpot(event) {
  const {before, after, goal} = findAskSpot(event);
  const row = (kind, text) =>
    text ? `<li class="is-${kind}">${escapeHtml(text)}</li>` : '';
  const isAlone = !before.length && !after && !goal;
  const first =
    before.length > 1
      ? `${before[0]}、ほか${before.length - 1}件`
      : (before[0] ?? '');
  return `<ol class="ask-spot" aria-label="川のどこに入るか。上が先、下が行き先">${row('before', first)}${row('self', getAskTitle(event))}${row('after', after)}${row('goal', goal)}</ol>${isAlone && event.kind === 'make' ? `<p class="muted">${event.data.kind === 'goal' ? 'まだ、手前の用事がつながっていません。' : 'ほかとつながらない、1つの水たまりとして入ります。'}</p>` : ''}`;
}
/**
 * 答えた結果を1行にする。
 * @param {!core.LedgerEvent} event
 * @param {boolean} isYes
 * @return {string}
 */
function describeAnswer(event, isYes) {
  const title = `「${getAskTitle(event)}」`;
  if (event.kind !== 'make') {
    return isYes
      ? `${title}を直しました: ${core.describeEvent(state, event)}`
      : `${title}は、今のままにしました。`;
  }
  const {goal} = core.readQuestion(state, event);
  return isYes
    ? `${title}を${goal ? `、行き先「${goal.data.title}」と一緒に` : ''}入れました。`
    : `${title}${goal ? `と行き先「${goal.data.title}」` : ''}は入れません。`;
}
/** 直前の答え。何が起きたかを言い、理由を残すか、戻せる。 */
function renderLastAnswer() {
  const {last} = asking;
  if (!last) {
    return '';
  }
  return `<div class="ask-last" role="status"><p>${escapeHtml(last.text)}</p>${last.of ? '<form id="ask-why-form"><input id="ask-why" maxlength="200" autocomplete="off" enterkeyhint="done" aria-label="違う理由" placeholder="理由を残す（書かなくてもよい）"><button>残す</button></form>' : ''}${renderButton('ask-undo', '戻す')}</div>`;
}
/**
 * 同じ記録から出たものを、1つの答えで済ませる画面。
 * @param {!core.LedgerEvent} event
 * @return {!Array<string>} 題とHTML。
 */
function renderAskGroup(event) {
  const same = listSameAsks(event);
  return [
    `同じ記録の${same.length}件`,
    `<div class="ask"><ul class="ask-list">${same
      .map((e) => {
        const {goal} = core.readQuestion(state, e);
        const why = core.listBackground(state, e.item).at(-1)?.text;
        return `<li><b>${escapeHtml(getAskTitle(e))}</b>${e.kind === 'make' ? '' : `<p>${escapeHtml(core.describeEvent(state, e))}</p>`}${goal ? `<p>行き先 ${escapeHtml(goal.data.title)}</p>` : ''}${why ? `<small>${escapeHtml(why)}</small>` : ''}</li>`;
      })
      .join(
        '',
      )}</ul>${renderSource(event)}</div><div class="ask-buttons">${renderButton('ask-all:1', '全部、そう', 'primary')}${renderButton('ask-all:', '全部違う')}${renderButton('ask-group:', '1件ずつ')}</div>`,
  ];
}
/**
 * 確かめることを1件だけ出す画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderAsk() {
  let event = findQuestion(asking.ids[asking.at]);
  if (!event && asking.at < asking.ids.length) {
    // ほかの所で答えが済んだもの
    const next = findAskBeside(1);
    asking.at = next < 0 ? asking.ids.length : next;
    event = findQuestion(asking.ids[asking.at]);
  }
  keepAsking();
  if (!event) {
    const left = view.asks.length;
    return [
      left ? 'ひと回りしました' : '全部終わりました',
      `${renderLastAnswer()}${left ? `<p>あとで見るもの ${left}件</p>` : ''}<div class="ask-buttons">${left ? renderButton('ask-open', 'もう一度見る') : ''}${renderButton('ask-close', '閉じる', 'primary')}</div>`,
    ];
  }
  if (asking.group) {
    return renderAskGroup(event);
  }
  const {goal, parts, date} = readAsk(event);
  const isMake = event.kind === 'make';
  const days = date ? core.countDaysBetween(view.day, date.slice(0, 10)) : null;
  const age = core.countDaysBetween(event.happened.slice(0, 10), view.day);
  const same = listSameAsks(event).length;
  const facts = [
    `${formatHappened(event)}の推測${age >= 7 ? `（${age}日前）` : ''}`,
    ...parts
      .filter((e) => e.kind !== 'link' && e.item === event.item)
      .map((e) =>
        e.kind === 'by'
          ? `${core.formatDateTime(e.data.day)}まで`
          : core.formatDates(e.data.days),
      ),
    days !== null && days >= 0 && days <= 7
      ? days
        ? `あと${days}日`
        : '今日'
      : '',
  ].filter(Boolean);
  const what = !isMake
    ? `${core.describeEvent(state, event)}。合っていますか？`
    : goal
      ? 'この用事と、その行き先は合っていますか？'
      : event.data.kind === 'goal'
        ? 'この行き先は合っていますか？'
        : 'これはありますか？';
  return [
    `${asking.at + 1} / ${asking.ids.length}`,
    `${renderLastAnswer()}<div class="ask"><p class="ask-when">${escapeHtml(facts.join('・'))}</p><h3>${escapeHtml(getAskTitle(event))}</h3>${goal ? `<p class="ask-goal">行き先 <b>${escapeHtml(goal.data.title)}</b></p>` : ''}<p class="ask-what">${escapeHtml(what)}</p><section class="why"><h4>なぜ聞くのか</h4>${renderBackground(event.item) || '<p class="muted">背景は、まだ書かれていません。</p>'}${renderSource(event)}</section><h4>「そう」なら、川のここに入る</h4>${renderAskSpot(event)}</div><div class="ask-buttons">${renderButton(`ask-yes:${event.id}`, 'そう', 'primary')}${renderButton(`ask-no:${event.id}`, '違う')}${renderButton('ask-later', 'あとで')}</div><div class="ask-more"><button data-action="ask-back" ${findAskBeside(-1) < 0 ? 'disabled' : ''}>前へ</button>${goal ? renderButton(`ask-part:${event.id}`, '用事だけ、そう') : ''}${same > 1 ? renderButton('ask-group:1', `同じ記録の${same}件`) : ''}</div>`,
  ];
}
/**
 * 問いに答え、次の1件へ進む。
 * @param {!Array<!core.LedgerEvent>} events
 * @param {boolean} isYes
 * @param {string=} text 結果の言い方。なければ1件目から作る。
 * @param {!Array<*>=} first 先に積む出来事。
 */
function answerAsks(events, isYes, text = '', first = []) {
  const said = text || describeAnswer(events[0], isYes);
  const from = asking.at;
  const done = record([
    ...first,
    ...events.map((e) => ({
      kind: 'settle',
      item: e.item,
      data: {of: e.id, ok: isYes},
    })),
  ]);
  if (done) {
    asking = {
      ...asking,
      group: false,
      last: {
        text: said,
        ids: events.map((e) => e.id),
        from,
        of: !isYes && events.length === 1 ? events[0].id : '',
      },
    };
  }
  renderPanel();
}
/** 直前の答えを、理由ごと戻して、その問いへ帰る。 */
function undoAnswer() {
  const {ids, from} = asking.last;
  const batches = new Set(
    state.all
      .filter(
        (e) =>
          e.kind === 'settle' &&
          ids.includes(e.data.of) &&
          !state.dead.has(e.id),
      )
      .map((e) => e.batch),
  );
  const events = state.all.filter(
    (e) => batches.has(e.batch) && !state.dead.has(e.id),
  );
  if (record([{kind: 'void', data: {ids: events.map((e) => e.id)}}])) {
    asking = {...asking, at: from, last: null};
  }
  renderPanel();
}
// 開いた記録が、下に留めたボタンの陰に隠れないようにする
getElement('panel-body').addEventListener(
  'toggle',
  (event) => {
    if (panel === 'ask' && event.target.open) {
      event.target.scrollIntoView({block: 'start'});
    }
  },
  true,
);
getElement('ask-slot').onclick = (e) =>
  e.target.closest('button') && startAsking();
/**
 * 日付の言い方。今日の時刻つきの予定は、あとどれだけかを言う。過ぎた日付は、責めずに日付だけ言う。
 * @param {*} x
 * @return {string}
 */
function describeDue(x) {
  const own = x.due?.node === x.node;
  if (x.due?.left < 0 && own) {
    return `${core.formatMonthDay(x.due.date)}の分${x.node.top ? '、最優先の印' : ''}`;
  }
  const time = x.due?.left === 0 && own && x.due.date.slice(11, 16);
  if (!time) {
    return x.why;
  }
  const [hour, minute] = time.split(':').map(Number);
  const now = core.getTimestamp().slice(11, 16).split(':').map(Number);
  const rest = hour * 60 + minute - now[0] * 60 - now[1];
  return `今日 ${x.due.date.slice(11)}${rest > 0 ? `　あと${rest >= 60 ? `${Math.floor(rest / 60)}時間` : ''}${rest % 60 ? `${rest % 60}分` : ''}` : ''}`;
}
setInterval(() => {
  if (
    !document.hidden &&
    !panel &&
    !naming &&
    !document.activeElement?.matches('input')
  ) {
    renderPage();
  }
}, 60000);
/**
 * 終えた行。もう一度丸を押すと戻る。
 * @param {!core.Node} n
 * @return {string}
 */
const renderDoneRow = (n) =>
  `<div class="check-row is-done"><button class="check" data-action="unfinish:${escapeHtml(n.id)}" aria-label="「${escapeHtml(n.title)}」をまだ終わっていないに戻す"><i>✓</i></button><button class="item-row" data-item="${escapeHtml(n.id)}" data-flow="${escapeHtml(n.id)}"><span>${escapeHtml(n.title)}</span><small>${escapeHtml(describeOpened(n.id))}</small></button></div>`;
/**
 * 左の丸を1度押すと終わる行。分かれ目や待ちは「終わった」の意味が違うので、丸を付けない。
 * @param {!core.Node} n
 * @param {string} sub
 * @return {string}
 */
const renderCheckRow = (n, sub) =>
  n.kind === 'task' && !core.getDecisionOptions(state, n).length
    ? `<div class="check-row"><button class="check" data-action="finish:${escapeHtml(n.id)}" aria-label="「${escapeHtml(n.title)}」を終わりにする"><i></i></button>${renderItemRow(n, sub)}</div>`
    : renderItemRow(n, sub);
/**
 * Museが変えた所を、前と今で見せる。
 * @param {!core.News} x
 * @return {string}
 */
const renderChange = (x) => {
  x.ids.forEach((id) => shown.add(id));
  return `<div class="highlight"><span class="muted">Museが変えた・${x.label}</span><b>${escapeHtml(x.from)} → ${escapeHtml(x.to)}</b>${x.last.source.quote ? `「${escapeHtml(x.last.source.quote)}」` : ''}<div class="button-row">${renderButton(`back:${x.ids.join(',')}`, '前に戻す')}</div></div>`;
};
/**
 * 横の紙の中身を描く。
 */
function renderPanel() {
  isPanelStale = false;
  getElement('panel').classList.add('is-open');
  const [type, height] = {
    item: renderItem,
    gate: renderGate,
    link: renderLink,
    add: renderAddForm,
    person: renderPerson,
    sources: renderSources,
    tidy: renderTidy,
    ask: renderAsk,
    set: renderSettings,
    help: renderHelp,
    news: renderVanished,
    care: renderCare,
  }[panel]();
  getElement('panel').dataset.kind = panel;
  getElement('panel-title').textContent = type;
  getElement('panel-body').innerHTML = height;
  rememberFolds(getElement('panel-body'));
  if (panel === 'gate') {
    followWater();
  }
}
/**
 * 項目の詳しい画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderItem() {
  const node = core.findItem(state, selectedId);
  const status = view.statuses.get(selectedId);
  const event = node.last;
  const decisionOptions = core.getDecisionOptions(state, node);
  const hist = state.all.filter((e) => e.item === selectedId).reverse();
  const idle = core.countIdleDays(node, view.day);
  const due = core.findNearestDue(state, node, view.day);
  const isGoal = core.isGoal(node);
  const before = isGoal ? listOpenBefore(node) : [];
  const acts =
    status === 'done'
      ? // 手前が終わって着いたゴールは、手前を開き直せば戻る
        [
          isGoal && !node.done
            ? ''
            : renderButton('reopen', 'まだ終わっていない'),
        ]
      : node.kind === 'habit'
        ? [
            node.did === view.day
              ? ''
              : renderButton('did', '今日やった', 'primary'),
          ]
        : node.kind === 'wish' || node.kind === 'block' || isGoal
          ? []
          : decisionOptions.length
            ? decisionOptions.map((x) =>
                renderButton(`decide:${x}`, `「${x}」に決まった`, 'primary'),
              )
            : node.kind === 'wait'
              ? [
                  renderButton('reply', '返事が来た', 'primary'),
                  renderButton('done', 'もう待たない'),
                ]
              : [
                  renderButton('done', '終わった', 'primary'),
                  renderButton('ask', '相手に渡した'),
                  ...(node.by && node.by.slice(0, 10) <= view.day
                    ? [renderButton('tomorrow', '明日にする')]
                    : []),
                ];
  const inner = core
    .getChildren(state, node.id)
    .filter((n) => !core.isClosed(state, n));
  // 決めることも、待っていることも、中に小さいものを持てる
  if (status !== 'done' && node.kind !== 'block') {
    acts.push(renderButton('add-inside', '中に足す'));
  }
  acts.push(renderButton('drop', 'いらない'));
  const way = [...core.getAncestors(state, node.id)].reverse();
  const owner = core.getAssignee(state, node);
  const isPlain = status === 'ready' && owner.side === 'me' && !owner.from;
  const guesses = view.asks.filter((e) => e.item === selectedId);
  const [firstMaybe] = node.maybe;
  const nexts = state.links.filter((l) => l.from === node.id);
  if (added.has(node.id)) {
    shown.add(node.made.id);
  }
  return [
    node.title,
    `${way.length ? `<div class="breadcrumbs">${way.map((p) => `<button data-item="${escapeHtml(p.id)}">${escapeHtml(p.title)}</button><span>›</span>`).join('')}</div>` : ''}${news
      .filter((x) => x.item === node.id)
      .map(renderChange)
      .join(
        '',
      )}${guesses.map((e) => `<div class="highlight"><span class="muted">Museの推測。まだ反映していません</span><b>${escapeHtml(core.describeEvent(state, e))}</b>${renderSource(e)}<div class="button-row">${renderButton(`yes:${e.id}`, 'そう', 'primary')}${renderButton(`no:${e.id}`, '違う')}</div></div>`).join('')}
  <section class="why"><h3>背景</h3>${renderBackground(node.id) || '<p class="muted">まだ書かれていません。</p>'}${renderFold('add-why', '背景を足す', `<form id="why-form"><label>いつ<input id="why-day" type="date" value="${view.day}" max="${view.day}" required></label><label>何が起きた<input id="why-text" maxlength="200" value="${escapeHtml(localStore.get(`why:${node.id}`) ?? '')}" placeholder="〇〇が起きた。対処のために〇〇する" autocomplete="off" required></label><button class="primary">足す</button></form>`)}</section>
  <div class="button-row">${acts.join('')}</div>${renderDrop(node)}
  ${isGoal && status !== 'done' ? `<p>${before.length ? '手前の用事が全部終わると、たどり着きます。' : 'まだ、手前の用事がつながっていません。用事を開いて「この次にやること」に、これを選ぶとつながります。'}</p>${before.length ? `<h3>手前の用事</h3>${before.map((n) => renderItemRow(n, describeItem(n))).join('')}` : ''}` : ''}
  ${inner.length && !isGoal ? `<h3>中 ${inner.length}件</h3>${inner.map((n) => renderItemRow(n, describeItem(n))).join('')}` : ''}
  <p>${isPlain ? '' : core.describeStatus(node, status)}${isPlain ? '' : isGoal ? (status === 'goal' ? `。${describeGoalDay(node)}` : '') : node.kind === 'block' ? `。効く範囲は${escapeHtml(core.getBlockScope(state, node).name)}` : `。担当は${escapeHtml(core.getAssignee(state, node).text || '未定')}${core.getAssignee(state, node).from ? `（「${escapeHtml(core.getAssignee(state, node).from.title)}」から）` : ''}`}${status === 'wait' ? `。${escapeHtml(node.who || '相手は未記入')}を${core.countWaitingDays(state, node, view.day)}日${node.until ? `。${node.until.day ? `${core.formatDateTime(node.until.day)}まで待つ` : ''}${node.until.then ? `。来なければ「${escapeHtml(node.until.then)}」` : ''}` : ''}` : ''}${
    status === 'rest'
      ? core.getBlockers(state, node).length
        ? `。先に${core
            .getBlockers(state, node)
            .map((b) => `「${escapeHtml(b.title)}」`)
            .join('')}`
        : '。決まった日はまだ来ていない'
      : ''
  }${due && due.node !== node ? `。この先に「${escapeHtml(due.node.title)}」（${core.formatDateTime(due.date)}）` : ''}</p>${renderNearChoice(node)}
  <label>メモ<textarea id="item-note" rows="3" maxlength="5000" placeholder="考えたこと、気をつけること">${escapeHtml(localStore.get(`note:${node.id}`) ?? node.note)}</textarea></label><p id="note-state" class="muted" role="status">${localStore.get(`note:${node.id}`) !== null ? 'まだ保存していません。欄の外を押すと保存します。' : node.note ? '保存してあります。' : '欄の外を押すと保存します。'}</p>
  <div class="origin"><b>出どころ</b>${escapeHtml(core.describeOrigin(state, node))}${node.made.source.type === 'screen' ? '' : `<small>原文と同じかは、確かめていません。</small>${node.made === event ? '' : renderSource(node.made)}`}</div>
  ${renderFold(
    'edit',
    '名前、日付、担当を変える',
    `<label>名前<input id="item-name" value="${escapeHtml(node.title)}" maxlength="80"></label>
  <div class="two-columns"><label>種類<select id="item-type">${Object.entries(
    core.ITEM_TYPE_LABELS,
  )
    .filter(([k]) => k !== 'source')
    .map(
      ([k, v]) =>
        `<option value="${k}" ${k === node.kind ? 'selected' : ''}>${v}</option>`,
    )
    .join(
      '',
    )}</select></label><label>待つ相手<input id="item-counterpart" value="${escapeHtml(node.who)}"></label>
  <label>中に入れる先<select id="item-parent"><option value="">（外）</option>${state.nodes
    .filter(
      (n) =>
        n.id !== node.id &&
        !core.getDescendants(state, node.id).some((k) => k.id === n.id),
    )
    .map(
      (n) =>
        `<option value="${escapeHtml(n.id)}" ${n.id === node.in ? 'selected' : ''}>${escapeHtml(n.title)}</option>`,
    )
    .join('')}</select></label>
  <label>この次にやること<select id="item-next"><option value="">選ぶ</option>${state.nodes
    .filter(
      (n) =>
        n.id !== node.id &&
        !core.isSource(n) &&
        !state.links.some((l) => l.from === node.id && l.to === n.id) &&
        !core.findCycle(state, {kind: 'link', item: node.id, data: {to: n.id}}),
    )
    .map(
      (n) =>
        `<option value="${escapeHtml(n.id)}">${escapeHtml(n.title)}</option>`,
    )
    .join('')}</select></label>
  ${nexts.length ? `<div class="links"><b>この次の用事</b>${nexts.map((l) => renderButton(`link:${l.from}|${l.to}`, `${core.findItem(state, l.to).title}${l.when ? `（${l.when}場合）` : ''}`)).join('')}</div>` : ''}
  <label>${isGoal ? 'いつまでに' : '締切'}<input id="due-date" type="date" value="${node.by.slice(0, 10)}"></label><label>締切の時刻<input id="due-time" type="time" value="${node.by.slice(11)}"></label>
  <label>${node.kind === 'block' ? '使えない日' : '決まった日'}<input id="fixed-date" type="date" value="${node.on[0]?.slice(0, 10) ?? ''}"></label><label>その時刻<input id="fixed-time" value="${node.on[0]?.slice(11) ?? ''}" placeholder="16:00-17:00"></label>
  ${node.kind === 'wait' ? `<label>いつまで待つか<input id="wait-until" type="date" value="${node.until?.day.slice(0, 10) ?? ''}"></label><label>来なければ<input id="wait-fallback" value="${escapeHtml(node.until?.then)}" maxlength="80"></label>` : ''}${node.kind === 'block' ? `<label>毎週の曜日<input id="weekly-days" value="${node.weekly ? node.weekly.week.map((i) => '日月火水木金土'[i]).join('') : ''}" placeholder="土"></label><label>毎週の時刻<input id="weekly-time" value="${node.weekly?.from ? node.weekly.from + (node.weekly.to && `-${node.weekly.to}`) : ''}" placeholder="10:00-12:00"></label>` : ''}
  <label>候補のはじめ<input id="candidate-start" type="date" value="${firstMaybe?.[0] ?? ''}"></label><label>候補のおわり<input id="candidate-end" type="date" value="${firstMaybe?.[1] ?? ''}"></label>
  <label>担当者<input id="item-owner" value="${escapeHtml(node.owner)}" placeholder="${escapeHtml(core.getAssignee(state, node).text || '本人、未定、名前')}"></label><label>所要の幅（日）<input id="item-size" placeholder="2-5" value="${node.size ? node.size.join('-') : ''}"></label></div>
  ${node.on.length > 1 ? `<p class="muted">日は${escapeHtml(core.formatDates(node.on))}。上の欄で書き換えると1つになります。</p>` : ''}${node.maybe.length > 1 ? `<p class="muted">候補は${escapeHtml(node.maybe.map(core.formatDateRange).join('か'))}。上の欄で書き換えると1つになります。</p>` : ''}`,
  )}
  ${renderFold('past', `これまでの出来事 ${hist.length}件`, `<div class="highlight"><span class="muted">最後の出来事</span><b>${escapeHtml(core.describeEvent(state, event))}</b>${escapeHtml(formatHappened(event))}${idle ? `（${idle}日前）` : ''}・${formatSource(event)}${renderSource(event)}</div>${node.checked && node.checked !== event ? `<p>最後に確かめたのは${core.formatMonthDay(node.checked.happened)}（${formatSource(node.checked)}）。</p>` : ''}<p class="muted">出典はMuseが書いたもので、照合はしていません。</p><div class="history">${hist.map((e) => `<div class="${state.dead.has(e.id) ? 'is-voided' : ''}"><time>${core.formatMonthDay(e.happened)}</time><span>${escapeHtml(core.describeEvent(state, e))}<small>${formatSource(e)}${state.dead.has(e.id) ? '・打ち消した' : state.late.has(e.id) ? '・後から届いた古い出来事なので、今の状態は変えていない' : ''}</small></span>${state.dead.has(e.id) || e.kind === 'make' ? '' : `<button data-action="void:${escapeHtml(e.id)}">打ち消す</button>`}</div>`).join('')}</div>`)}
  ${renderFold('more', 'ほかの操作', `<div class="button-row">${isGoal && status !== 'done' ? renderButton('done', 'もうたどり着いた') : ''}${renderButton('check', '今もこのままと確かめた')}${currentTab === 'map' ? '' : renderButton('show-on-map', '地図で見る')}${renderButton('top', node.top ? '最優先の印を外す' : '最優先の印を付ける')}${node.in ? renderButton('outside', '外に出す') : ''}</div>`)}`,
  ];
}
/** 中身をどうするか聞いている、消しかけの項目。 */
let droppingId = '';
/**
 * 項目を消す所。中に何かある時だけ、中身をどうするかを聞く。
 * @param {!core.Node} node
 * @return {string}
 */
function renderDrop(node) {
  const {inside} = core.describeDrop(state, node.id);
  return droppingId === node.id && inside
    ? `<div class="highlight drop" role="group" aria-label="消し方"><b>中に${inside}件あります</b><div class="button-row">${renderButton('drop-all', '中身も一緒に消す')}${renderButton('drop-only', '中身は残して外に出す')}${renderButton('drop-stop', '消さない')}</div></div>`
    : '';
}
/**
 * 開いている項目を消し、戻し方と一緒に知らせる。
 * @param {boolean} deep 中身も消すか。
 */
function dropSelected(deep) {
  const title = core.getTitle(state, selectedId);
  const {inside} = core.describeDrop(state, selectedId);
  if (record([{kind: 'drop', item: selectedId, data: deep ? {deep} : {}}])) {
    droppingId = '';
    closePanel();
    showToast(
      `「${title}」${deep && inside ? `と中の${inside}件` : ''}を消しました。終わった扱いにはしていません。`,
      ['戻す', undoLast],
    );
  }
}
/**
 * 順番の線の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderLink() {
  const [fromId, toId] = selectedId.split('|');
  const link = state.links.find((x) => x.from === fromId && x.to === toId);
  if (!link) {
    return ['線', '<p>この線は外れています。</p>'];
  }
  return [
    '順番',
    `<p>「${escapeHtml(core.findItem(state, fromId).title)}」が終わったら「${escapeHtml(core.findItem(state, toId).title)}」</p><label>この道に進む条件<input id="link-condition" value="${escapeHtml(link.when)}" placeholder="続ける" maxlength="40"></label><div class="button-row">${renderButton('condition:続ける', '続ける')}${renderButton('condition:抜ける', '抜ける')}${renderButton('condition:', '条件なし')}${renderButton('unlink', '線を外す')}</div><p class="muted">同じ項目から、条件の違う線を2本引くと分かれ道になります。</p>`,
  ];
}
/**
 * 開け閉めできる欄を作る。開いたかどうかは、描き直しても残る。
 * @param {string} id
 * @param {string} t
 * @param {string} h
 * @return {string}
 */
const renderFold = (id, t, h) =>
  `<details data-fold="${id}" ${openFolds.has(id) ? 'open' : ''}><summary>${t}</summary>${h}</details>`;
/**
 * 開け閉めを覚えるようにする。
 * @param {!Element} element
 */
function rememberFolds(element) {
  for (const d of element.querySelectorAll('details')) {
    d.ontoggle = () => {
      if (d.open) {
        openFolds.add(d.dataset.fold);
      } else {
        openFolds.delete(d.dataset.fold);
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
  getElement('map-bar').innerHTML =
    currentTab === 'plan' ? renderSpanBar() : '';
  const [title, body] = {
    todo: renderTodo,
    plan: renderPlan,
  }[currentTab]();
  getElement('page-body').innerHTML = `${title && `<h2>${title}</h2>`}${body}`;
  rememberFolds(getElement('page'));
  drawGround();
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
    : `<p class="muted">${none}</p>`;
/**
 * 本人が決めることを集める。
 * @param {!core.View} summary
 * @return {!Array<string>}
 */
function collectDecisions(summary) {
  const seen = new Set();
  const once = (n, h) => (seen.has(n.id) ? [] : (seen.add(n.id), [h]));
  const week = core.buildFrame(state, view.day, 7, view);
  const out = [];
  for (const fork of summary.forks) {
    out.push(
      ...once(
        fork.node,
        renderItemRow(
          fork.node,
          `どちらにするか: ${fork.options.map((o) => o.name).join('、')}`,
        ),
      ),
    );
  }
  // 分けたものが全部終わっても、元のものは勝手に終わらせない。見えなくもしない
  for (const node of summary.check) {
    out.push(...once(node, renderItemRow(node, '中は全部終わった')));
  }
  for (const x of week.decide) {
    out.push(...once(x.node, renderItemRow(x.node, x.text)));
  }
  for (const c of summary.clash) {
    out.push(
      `<p><b>${core.formatMonthDay(c.date)}に予定が${c.items.length}つ</b>${c.items.map((n) => renderItemRow(n, core.formatDates(n.on))).join('')}</p>`,
    );
  }
  return out;
}
/**
 * 今できることを、今日のもの、その前のもの、この先のものに分ける。
 * 今日のことを先に出す。過ぎたものは新しい順で、空いた所にだけ入れる。溜まっても、今日の約束が隠れない。
 * @param {!core.View} summary
 */
function sortByUrgency(summary) {
  const past = summary.now
    .filter((x) => x.due?.left < 0)
    .sort((x, y) => !!y.node.top - !!x.node.top || y.due.left - x.due.left);
  const today = [
    ...summary.now
      .filter((x) => x.due?.left === 0)
      .sort((x, y) =>
        (x.due.date.slice(11) || '99').localeCompare(
          y.due.date.slice(11) || '99',
        ),
      ),
    ...past,
  ];
  const next = summary.now.filter((x) => !(x.due?.left <= 0));
  return {today, past, next};
}
/**
 * 「今日やること」「待っていること」「決めること」の3つの欄を作る。
 * どのまとまりの中でも、同じ形で見せる。
 * @param {!core.View} summary
 * @return {string}
 */
function renderThreeColumns(summary) {
  const {today, past, next} = sortByUrgency(summary);
  // どれを動かすと先が開くかを、行の中で比べられるようにする
  const addBehind = (node, text) => {
    const count = countWaitingBehind(node.id);
    return [text, count && `先で${count}件が待つ`].filter(Boolean).join('・');
  };
  const describeWhy = (x) =>
    addBehind(x.node, x.why === '日付も印もない' ? '' : x.why);
  const row = (x) => renderItemRow(x.node, describeWhy(x));
  // 終えた行は動かさず、次のやることを下に足す。押す所がずれて、別の項目を終わらせないため
  const kept = held ? held.filter((id) => core.findItem(state, id)) : [];
  // 今日の分がなければ、次にやることを同じ形で出す。終えている途中で、題を入れ替えない
  const usesNext = held ? heldFromNext : !today.length;
  const queue = usesNext ? [...today, ...next] : today;
  const openKept = kept.filter((id) =>
    queue.some((x) => x.node.id === id),
  ).length;
  const more = queue
    .filter((x) => !kept.includes(x.node.id))
    .slice(0, Math.max(0, 3 - openKept))
    .map((x) => x.node.id);
  const listed = [...kept, ...more];
  if (held) {
    held = listed;
  }
  lastListed = listed;
  lastFromNext = usesNext;
  const mainRows = listed
    .map((id) => {
      const node = core.findItem(state, id);
      const dated = today.find((y) => y.node.id === id);
      const later = next.find((y) => y.node.id === id);
      if (node.done) {
        return renderDoneRow(node);
      }
      if (dated || later) {
        return renderCheckRow(
          node,
          dated ? addBehind(node, describeDue(dated)) : describeWhy(later),
        );
      }
      return renderItemRow(node, '今日ではなくなった');
    })
    .join('');
  const rest = [...today.filter((x) => !(x.due.left < 0)), ...next].filter(
    (x) => !listed.includes(x.node.id),
  );
  const older = past.filter((x) => !listed.includes(x.node.id));
  const heading = usesNext ? '次にやること' : '今日やること';
  const what = collectDecisions(summary);
  const late = summary.waits.map((x) =>
    renderItemRow(
      x.node,
      `${x.who} ${x.days ? `${x.days}日` : '今日から'}${x.node.until?.day ? `。${core.formatDateTime(x.node.until.day)}まで待つ` : ''}`,
    ),
  );
  return `<div class="three-columns"><section><h3 class="is-mine">${heading}</h3>${mainRows || (summary.now.length ? '' : '<p class="muted">ありません</p>')}${rest.length + older.length ? renderFold('now', `ほかに今できること ${rest.length + older.length}件`, renderByTime(rest, row) + (older.length ? `<h4>前の日付</h4>${older.map((x) => renderItemRow(x.node, describeDue(x))).join('')}` : '')) : ''}</section>
  <section><h3 class="is-theirs">待っていること</h3>${renderShortList('wait', late, 2, 'ありません')}</section>
  ${what.length ? `<section><h3>決めること</h3>${renderShortList('decide', what, 2, '')}</section>` : ''}</div>`;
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
/**
 * 今日終わったものの欄を作る。
 * @return {string}
 */
function renderFinished() {
  const finished = state.nodes.filter(
    (n) => n.done && n.doneAt === view.day && !core.isGoal(n),
  );
  const arrived = state.nodes.filter(
    (n) => core.isGoal(n) && core.getArrivedDay(state, n) === view.day,
  );
  const goals = arrived
    .map(
      (n) =>
        `<button class="arrived" data-item="${escapeHtml(n.id)}"><small>たどり着いた</small><b>${escapeHtml(n.title)}</b></button>`,
    )
    .join('');
  const list = finished.length
    ? renderFold(
        'finished',
        `今日終わったもの ${finished.length}件`,
        finished.map((n) => renderItemRow(n, '終わった')).join(''),
      )
    : '';
  return goals + list;
}
/**
 * 今日の日付と、見え方を変えるボタン。溢れた時に探さずに済むよう、いつも同じ一番上に置く。
 * @param {string=} entry 下の段に置く、確かめることの入口。
 * @return {string}
 */
const renderToday = (entry = '') =>
  `<div class="falls"><b>今日は ${core.formatMonthDay(view.day)}（${'日月火水木金土'[new Date(view.day).getUTCDay()]}）</b>${renderButton(`ease:${state.ease.on ? '' : 1}`, state.ease.on ? '全部見る' : '1つずつ見る')}${entry}</div>`;
/**
 * 1件だけを見せる画面を作る。隠したものの数を言い、消えていないと分かるようにする。
 * @return {string}
 */
function renderOne() {
  const {today, next} = sortByUrgency(view);
  // もう終わった時刻の約束を、「今は、これだけ」と言わない
  const now = core.getTimestamp();
  const isOver = (y) => {
    const [from, end = ''] =
      y.due?.date.split('-').length > 3
        ? [y.due.date.slice(0, 16), y.due.date.slice(17)]
        : [y.due?.date ?? ''];
    return !!end && y.due.left === 0 && from.slice(0, 11) + end < now;
  };
  const all = [...today, ...next].sort((a, b) => +isOver(a) - +isOver(b));
  const place = ((oneOffset % all.length) + all.length) % all.length;
  const x = all[place];
  const id = x?.node.id;
  const canFinish =
    x?.node.kind === 'task' && !core.getDecisionOptions(state, x.node).length;
  const isToday = (y) => y !== x && y.due?.left === 0;
  const rest = [
    [all.filter(isToday).length, '今日の分'],
    [all.filter((y) => y !== x && !isToday(y)).length, 'ほかにできること'],
    [view.waits.length, '待っていること'],
    [collectDecisions(view).length, '決めること'],
  ].filter(([n]) => n);
  return `<section class="one">${id ? `<i class="one-pool" data-flow-one="${escapeHtml(id)}"></i>` : ''}<div class="one-text">${
    x
      ? `<p class="muted">今は、これだけ${all.length > 1 ? `（${all.length}件中の${place + 1}件目）` : ''}</p><h2>${escapeHtml(x.node.title)}</h2><p>${escapeHtml(x.why === '日付も印もない' ? '日付なし' : describeDue(x))}</p></div><div class="button-stack">${canFinish ? renderButton(`one-done:${id}`, '終わった', 'primary') : ''}${x.node.by && x.node.by.slice(0, 10) <= view.day ? renderButton(`one-later:${id}`, '明日にする') : ''}${all.length > 1 ? `<div class="two-columns">${renderButton('one-back', '前のものへ')}${renderButton('one-next', 'ほかのものを見る')}</div>` : ''}<button data-item="${escapeHtml(id)}">詳細見る</button></div>`
      : '<h2>今できることは、ありません</h2></div>'
  }</section>${rest.length ? `<p class="muted">ほかに: ${rest.map(([n, t]) => `${t} ${n}件`).join('、')}。消えていません。</p>` : ''}<div class="button-row">${renderButton('care', '調子のメモを開く')}</div>`;
}
/**
 * 追加の書きかけがあれば、続きを書く所を出す。
 * @return {string}
 */
const renderDraft = () => {
  const name = localStore.get('add')?.name?.trim();
  return name
    ? `<div class="highlight">書きかけ「${escapeHtml(name)}」<div class="button-row">${renderButton('resume', '続きを書く')}</div></div>`
    : '';
};
function renderTodo() {
  if (state.ease.on) {
    return ['', renderToday() + renderDraft() + renderOne()];
  }
  return [
    '',
    `${renderToday(renderAskEntry())}${renderDraft()}${renderThreeColumns(view)}${view.theirs.length ? renderFold('theirs', `ほかの人の番 ${view.theirs.length}件`, view.theirs.map(renderTheirs).join('')) : ''}${view.unset.length ? renderFold('unset', `担当が決まっていない ${view.unset.length}件`, view.unset.map((x) => renderItemRow(x.node, x.why)).join('')) : ''}${renderFinished()}${listTidy().length ? `<div class="button-row tidy-entry">${renderButton('tidy', 'いらないものを選んで消す')}</div>` : ''}`,
  ];
}
let query = '';
/**
 * 名前、人、メモで探した結果を作る。
 * @return {string}
 */
const renderFound = () => {
  const unify = (text) =>
    core.unifyNames(state.names, text).normalize('NFKC').toLowerCase();
  const wanted = unify(query);
  const found = state.nodes.filter((n) =>
    unify(`${n.title} ${n.who} ${n.owner} ${n.note}`).includes(wanted),
  );
  const dropped = core
    .listDropped(state)
    .filter(({node}) => unify(node.title).includes(wanted));
  const gone = dropped.length
    ? `<h3>消したもの</h3>${renderDropped(dropped.slice(0, 10))}`
    : '';
  return found.length
    ? found
        .slice(0, 30)
        .map((n) =>
          renderItemRow(
            n,
            [
              core.findItem(state, n.in)?.title,
              core.describeStatus(n, view.statuses.get(n.id)),
            ]
              .filter(Boolean)
              .join('・'),
          ),
        )
        .join('') + gone
    : gone || '<p class="muted">ありません</p>';
};
/**
 * 消したものを、元に戻すボタンと一緒に並べる。
 * @param {!Array<*>} dropped
 * @return {string}
 */
const renderDropped = (dropped) =>
  `<div class="history">${dropped.map(({node, event, ids, inside}) => `<div><time>${core.formatMonthDay(event.happened)}</time><span>${escapeHtml(node.title)}<small>${inside ? `中の${inside}件も。` : ''}${formatSource(event)}</small></span><button data-action="restore:${escapeHtml(ids.join(','))}">元に戻す</button></div>`).join('')}</div>`;
getElement('find').addEventListener('input', () => {
  query = getElement('find').value.trim();
  const found = getElement('found');
  found.innerHTML = query ? renderFound() : '';
  found.hidden = !query;
});
/** 探すのをやめて、元の画面に戻る。 */
function clearFind() {
  query = '';
  getElement('find').value = '';
  getElement('found').innerHTML = '';
  getElement('found').hidden = true;
}
/** 予定に今出ている行。日ごとに持つ。 */
let lastPlan = new Map();
/** 終えた時に予定に出ていた行。終えたものも、画面を移るまで同じ所に残す。 */
let heldPlan = null;
/** 終える前に、予定の並びを覚える。 */
function holdPlan() {
  if (currentTab === 'plan') {
    heldPlan ??= lastPlan;
  }
}
/**
 * その日の行に、今終えたばかりのものを、元の場所へ戻す。
 * @param {{date: string, rows: !Array<*>}} day
 * @return {*}
 */
function keepFinished(day) {
  const rows = [...day.rows];
  const findRow = ({node, what}) =>
    rows.findIndex((row) => row.node.id === node.id && row.what === what);
  const before = heldPlan?.get(day.date) ?? [];
  before.forEach((row, index) => {
    const node = core.findItem(state, row.node.id);
    if (node?.done && findRow(row) < 0) {
      const last = before.slice(0, index).findLast((x) => findRow(x) >= 0);
      rows.splice(last ? findRow(last) + 1 : 0, 0, {...row, node});
    }
  });
  return {...day, rows};
}
/** 予定で見る長さを選ぶ帯。川の画面の帯と同じ所に出す。 */
function renderSpanBar() {
  return `<div class="span-switch">${[
    [1, '1日'],
    [7, '1週間'],
    [30, '1か月'],
    [0, '締切まで'],
  ]
    .map(
      ([n, t]) =>
        `<button data-action="span:${n}" class="${n === planDays ? 'primary' : ''}" aria-pressed="${n === planDays}">${t}</button>`,
    )
    .join('')}</div>`;
}
/**
 * 「予定」の画面を作る。1日、1週間、1か月、いちばん遠い締切までを見る。
 * @return {!Array<string>} 題とHTML。
 */
function renderPlan() {
  const wide = planDays || core.getHorizonDays(state, view.day);
  const start = core.addDays(view.day, planOffset * wide);
  const frame = core.buildFrame(state, start, wide, view);
  const sec = (t, xs, more = '') =>
    xs.length ? `<section ${more}><h3>${t}</h3>${xs.join('')}</section>` : '';
  const what = {on: '予定', by: '締切', block: '使えない時間', goal: 'ゴール'};
  const name = (d) =>
    `${d === view.day ? '今日 ' : ''}${core.formatMonthDay(d)}（${'日月火水木金土'[new Date(d).getUTCDay()]}）`;
  const who = (node) => {
    if (core.isGoal(node)) {
      return '';
    }
    const owner = core.getAssignee(state, node);
    return owner.side === 'theirs'
      ? `・${owner.text}`
      : owner.side === 'unset' && node.kind !== 'block'
        ? '・担当未定'
        : '';
  };
  const renderDayRows = (plannedDay) => {
    const rows = plannedDay.rows.map(({node, time, what: kind}) => {
      const row = node.done
        ? renderDoneRow(node)
        : renderCheckRow(node, what[kind] + who(node));
      return `<div class="schedule-row" data-time="${escapeHtml(time || '')}"><time>${escapeHtml(time || '')}</time>${row.replace(/ data-flow="[^"]*"/, '')}</div>`;
    });
    // 今がどこかを、予定の間に線で見せる
    if (plannedDay.date === view.day && plannedDay.rows.some((r) => r.time)) {
      const now = core.getTimestamp().slice(11);
      const nextIndex = plannedDay.rows.findIndex(
        (r) => r.time && r.time.slice(0, 5) > now,
      );
      rows.splice(
        nextIndex < 0 ? rows.length : nextIndex,
        0,
        `<p class="now-line">今 ${now}</p>`,
      );
    }
    return rows;
  };
  const all = Array.from(
    {length: wide > 14 ? 0 : wide},
    (_, i) =>
      frame.days.find((d) => d.date === core.addDays(start, i)) ?? {
        date: core.addDays(start, i),
        rows: [],
        over: [],
        mins: 0,
      },
  ).map(keepFinished);
  lastPlan = new Map(all.map(({date, rows}) => [date, rows]));
  // 空いている日は、続く分を1行にまとめる
  const renderDays = () => {
    const out = [];
    let empty = [];
    const flush = () => {
      if (empty.length) {
        const [first] = empty;
        const last = empty.at(-1);
        out.push(
          `<p class="empty-days" data-day="${first}" data-count="0"><b>${name(first)}${last === first ? '' : `〜${name(last)}`}</b>${empty.includes(view.day) && view.now.length ? `なし・今できる ${view.now.length}件` : 'なし'}</p>`,
        );
        empty = [];
      }
    };
    for (const one of all) {
      if (!one.rows.length && !one.over.length) {
        empty.push(one.date);
        continue;
      }
      flush();
      out.push(
        sec(
          name(one.date),
          [
            ...renderDayRows(one),
            ...(one.mins
              ? [
                  `<p class="muted">予定は合わせて${Math.floor(one.mins / 60) ? `${Math.floor(one.mins / 60)}時間` : ''}${one.mins % 60 ? `${one.mins % 60}分` : ''}</p>`,
                ]
              : []),
            ...one.over.map(
              ([a, b]) =>
                `<p class="overlap-note">重なり: ${escapeHtml(a.title)}と${escapeHtml(b.title)}</p>`,
            ),
          ],
          `data-day="${one.date}" data-count="${one.rows.filter((r) => r.what !== 'goal').length}"`,
        ),
      );
    }
    flush();
    return out.join('');
  };
  const body = `${wide > 14 ? renderTimeline(frame, start, wide) : `<div class="days">${renderDays()}</div>`}
  ${sec('使えない時間が効くところ', view.limits.filter((l) => l.hits.some((h) => core.getDatePart(h.to) >= frame.day && core.getDatePart(h.to) <= frame.last)).map(renderLimit))}`;
  const range = `${core.formatMonthDay(start)}${wide > 1 ? `〜${wide > 300 ? `${frame.last.slice(0, 4)}/` : ''}${core.formatMonthDay(frame.last)}` : ''}`;
  const moves = planDays
    ? `${renderButton('shift:-1', '前へ')}${renderButton('shift:1', '次へ')}${planOffset ? renderButton('shift:0', '今日へ') : ''}`
    : '';
  // 滝は「今」の印。今日が入っていない期間には出さない
  return [
    '',
    `<div class="${planOffset ? 'page-top' : 'falls'}"><h2>予定</h2><b>${range}</b>${moves}</div>${body.trim() || '<p>この間に、日付のあるものはありません。</p>'}`,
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
 * @param {!core.Frame} frame
 * @param {string} start
 * @param {number} wide
 * @return {string}
 */
function renderTimeline(frame, start, wide) {
  const toPercent = (d) =>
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
  const blockedDays = Array.from({length: wide}, (_, i) =>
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
  if (!frame.bars.length) {
    return '';
  }
  return `<h3>日付のあるもの ${frame.bars.filter((x) => !core.isGoal(x.node)).length}件</h3><div class="timeline">${ticks.map((d) => `<span class="timeline-tick" style="left:${toPercent(d)}%">${core.formatMonthDay(d)}</span>`).join('')}${blockedDays.map((d) => `<span class="blocked-day" style="left:${toPercent(d)}%;width:${100 / wide}%"></span>`).join('')}${frame.bars.map((x) => `<button class="timeline-bar ${x.soft ? 'muted' : ''} ${x.who.side === 'theirs' ? 'is-theirs' : ''} ${core.isGoal(x.node) ? 'is-goal' : ''}" data-item="${escapeHtml(x.node.id)}">${escapeHtml(x.node.title)}<small>${core.isGoal(x.node) ? 'ゴール。' : ''}${x.left > 300 ? `${x.to.slice(0, 4)}/` : ''}${core.formatDateTime(x.to)}${x.soft ? 'の候補' : x.node.by ? 'まで' : ''}${x.left < 0 ? '' : x.left ? `。あと${x.left}日` : '。今日'}${x.by.size ? `、使える日${x.free}日` : ''}${x.who.side === 'theirs' ? `。${escapeHtml(x.who.text)}` : x.who.side === 'unset' ? '。担当未定' : ''}</small><i style="--a:${toPercent(x.from)}%;--b:${Math.min(100, toPercent(x.to) + 100 / wide)}%"></i></button>`).join('')}</div>${frame.beyond ? `<p class="muted">この先の締切が、ほかに${frame.beyond}件。</p>` : ''}`;
}
/**
 * 大きな流れを決める画面を作る。名前と数は本人が決め、流れを1つずつ振り分ける。
 * @return {!Array<string>} 題とHTML。
 */
function renderSources() {
  const sources = state.nodes.filter(core.isSource);
  const {goals, alone} = listGoals(state, view);
  const flows = [
    ...goals.map((goal) => ({
      id: goal.id,
      title: goal.title,
      source: goal.source,
      count: goal.roots.length,
    })),
    ...alone.map((n) => ({
      id: n.id,
      title: n.title,
      source: findSource(state, n.id),
      count: 1,
    })),
  ];
  const row = (x) =>
    `<div class="sort-row"><span>${escapeHtml(x.title)}${x.count > 1 ? `<small>つながった${x.count}件</small>` : ''}</span><div class="button-row">${sources.map((s) => `<button data-action="to-source:${escapeHtml(s.id === x.source ? '' : s.id)}|${escapeHtml(x.id)}" aria-pressed="${s.id === x.source}" class="${s.id === x.source ? 'primary' : ''}">${escapeHtml(s.title)}</button>`).join('')}</div></div>`;
  const unsorted = flows.filter((x) => !x.source).map(row);
  const sorted = flows.filter((x) => x.source).map(row);
  return [
    '大きな流れ',
    `<p>頭の使い方が違うものを、別の海と滝に分けます。名前も数も、いつでも変えられます。</p>
  ${sources.map((s) => `<div class="source-row"><input data-source-name="${escapeHtml(s.id)}" value="${escapeHtml(s.title)}" maxlength="80" aria-label="大きな流れの名前">${renderButton(`drop-source:${s.id}`, '消す')}</div>`).join('')}
  <form id="source-form" class="source-row"><input id="source-new" maxlength="80" autocomplete="off" enterkeyhint="done" aria-label="新しい大きな流れの名前" placeholder="${sources.length ? 'もう1つ足す' : '例: 大学'}" required><button class="primary">足す</button></form>
  ${sources.length && unsorted.length ? `<h3>${UNSORTED_NAME} ${unsorted.length}件</h3><p class="muted">入れる先を押します。つながった用事は、まとめて動きます。</p>${renderShortList('unsorted', unsorted, 8, '')}` : ''}
  ${sorted.length ? renderFold('sorted', `分けたもの ${sorted.length}件`, sorted.join('')) : ''}`,
  ];
}
/** 「いらないものを選んで消す」で、選んだもの。 */
const tidyIds = new Set();
/**
 * 消すかどうかを選べるもの。長く動きのないものから並べる。
 * @return {!Array<!core.Node>}
 */
const listTidy = () =>
  state.nodes
    .filter((n) => !core.isSource(n) && !core.isClosed(state, n))
    .map((node) => ({node, idle: core.countIdleDays(node, view.day)}))
    .toSorted((a, b) => b.idle - a.idle)
    .map(({node}) => node);
const renderTidyBar = () =>
  tidyIds.size
    ? renderButton('tidy-drop', `選んだ${tidyIds.size}件を消す`, 'primary')
    : '<p class="muted">いらないものに印を付けます。消しても、いつでも戻せます。</p>';
/**
 * いらないものを、まとめて選んで消す画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderTidy() {
  const list = listTidy();
  return [
    'いらないものを選ぶ',
    `<div class="tidy-bar">${renderTidyBar()}</div>${list
      .map((n) => {
        const {inside} = core.describeDrop(state, n.id);
        const box = core.findItem(state, n.in);
        const about = [
          box && box.title,
          inside && `中の${inside}件も一緒に消える`,
          `最後に動いたのは${core.formatMonthDay(n.last.happened)}`,
        ];
        return `<label class="tick tidy-row"><input type="checkbox" data-tidy="${escapeHtml(n.id)}" ${tidyIds.has(n.id) ? 'checked' : ''}><span>${escapeHtml(n.title)}<small>${escapeHtml(about.filter(Boolean).join('・'))}</small></span></label>`;
      })
      .join('')}`,
  ];
}
/** 選んだものを消す。中にあるものは、入れ物と一緒に消える。 */
function dropTidied() {
  const ids = [...tidyIds].filter(
    (id) =>
      core.findItem(state, id) &&
      !core.getAncestors(state, id).some((p) => tidyIds.has(p.id)),
  );
  if (
    ids.length &&
    record(
      ids.map((item) => ({
        kind: 'drop',
        item,
        data: core.describeDrop(state, item).inside ? {deep: true} : {},
      })),
    )
  ) {
    const {size} = tidyIds;
    tidyIds.clear();
    renderPanel();
    showToast(`${size}件を消しました。終わった扱いにはしていません。`, [
      '戻す',
      undoLast,
    ]);
  }
}
/**
 * 追加の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderAddForm() {
  const inside = insideId && core.findItem(state, insideId);
  const draft = localStore.get('add') ?? {};
  const spots = state.nodes.filter(
    (n) =>
      core.isSource(n) ||
      (core.getChildren(state, n.id).length && !core.isClosed(state, n)),
  );
  if (inside && !spots.includes(inside)) {
    spots.push(inside);
  }
  const placeId =
    inside?.id ??
    draft.into ??
    (currentTab === 'map' && mapMode === 'river' && core.findItem(state, seaId)
      ? seaId
      : '');
  const about = inside
    ? `「${inside.title}」の中`
    : addNear && addNear !== '本人'
      ? isAddingTheirs
        ? `${addNear}に任せたこと`
        : `${addNear}とのこと`
      : '';
  const reads = `<div id="add-read" class="chips" role="status">${renderReads(draft.name ?? '')}</div>`;
  return [
    inside ? '中に足す' : '追加',
    `<form id="add-form">${about ? `<p>${escapeHtml(about)}</p>` : ''}${
      inside
        ? `<label>1行に1つ<textarea id="add-name" rows="3" maxlength="2000" placeholder="材料を集める&#10;図を作る 金曜まで" required>${escapeHtml(draft.name)}</textarea></label>`
        : `<label>何をする？<input id="add-name" value="${escapeHtml(draft.name)}" maxlength="120" placeholder="甲さんに図を送る 金曜まで" autocomplete="off" enterkeyhint="done" required></label>`
    }${inside ? '' : `${reads}<div id="add-into" class="chips" role="status">${renderInto(placeId)}</div>`}<div class="button-row"><button class="primary">追加する</button><button name="more" value="1">続けて追加</button>${draft.name ? '<button type="button" data-action="clear-draft">書きかけを消す</button>' : ''}</div>${inside ? reads : ''}
  ${renderFold(
    'add-more',
    '自分で選ぶ',
    `<label>いつまで<input id="add-due" type="date" value="${escapeHtml(draft.by)}"></label><label>だれとのこと<input id="add-who" list="people-list" value="${escapeHtml(draft.who)}" autocomplete="off"></label><datalist id="people-list">${listNames(
      state,
    )
      .map((name) => `<option value="${escapeHtml(name)}">`)
      .join(
        '',
      )}</datalist><label class="tick"><input id="add-wait" type="checkbox" ${draft.isWait ? 'checked' : ''}>返事を待っている</label><label class="tick"><input id="add-goal" type="checkbox" ${draft.isGoal ? 'checked' : ''}>ゴール（終わった時に、どうなっているか）</label><label>どの流れ、どのプロジェクト<select id="add-place"><option value="">入れない</option>${spots
      .map(
        (n) =>
          `<option value="${escapeHtml(n.id)}" ${n.id === placeId ? 'selected' : ''}>${escapeHtml(
            [...core.getAncestors(state, n.id)]
              .reverse()
              .map((p) => `${p.title} › `)
              .join('') + n.title,
          )}</option>`,
      )
      .join('')}</select></label>`,
  )}</form>`,
  ];
}
/**
 * 1行から読み取ったもの。本人が外したものは入れない。
 * @param {string} line
 */
function readAdd(line) {
  const read = readLine(line, state, view.day);
  const hasDate = read.by && !ignoredReads.has('by');
  return {
    title: hasDate ? read.title : line.replace(/\s+/g, ' ').trim(),
    by: hasDate ? read.by : '',
    who: ignoredReads.has('who') || addNear ? '' : read.who,
    isWait: read.isWait && !ignoredReads.has('who'),
  };
}
/**
 * 読み取ったものを、外せる形で出す。
 * @param {string} line
 * @return {string}
 */
function renderReads(line) {
  const lines = line.split('\n').filter((x) => x.trim());
  if (lines.length > 1) {
    return lines
      .map(readAdd)
      .map(
        (x) =>
          `<p>${escapeHtml(x.title)}${x.by ? `<small> ${core.formatDateTime(x.by)}まで</small>` : ''}</p>`,
      )
      .join('');
  }
  const read = readAdd(line);
  const chip = (key, text) =>
    `<button type="button" data-action="forget-read:${key}" aria-label="${escapeHtml(text)}を外す">${escapeHtml(text)}<span aria-hidden="true">×</span></button>`;
  return [
    read.by && chip('by', `${core.formatDateTime(read.by)}まで`),
    read.who && chip('who', read.isWait ? `${read.who}を待つ` : read.who),
  ]
    .filter(Boolean)
    .join('');
}
/**
 * 入れる先が選ばれている時は、閉じた欄の中に隠さず、外せる形で見せる。
 * @param {string} id
 * @return {string}
 */
function renderInto(id) {
  const into = id && core.findItem(state, id);
  return into
    ? `<button type="button" data-action="no-place" aria-label="${escapeHtml(into.title)}に入れるのをやめる">「${escapeHtml(into.title)}」に入れる<span aria-hidden="true">×</span></button>`
    : '';
}
/** 書いている途中で、読み取ったものを出し直す。 */
function renderRead() {
  getElement('add-read').innerHTML = renderReads(getElement('add-name').value);
}
/**
 * 使い方の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderHelp() {
  const renderLegendRow = (c, t) =>
    `<div class="legend-row"><span class="node ${c}"></span><p>${t}</p></div>`;
  return [
    '使い方',
    `${mapMode === 'river' ? '<p>上の滝が今。水はここから入り、下の大きい水たまり、つまり行き先へ向かいます。いちばん急ぐ流れが滝の真下です。流れが多い時は、急ぐ3つだけを出し、残りは「ほか〇つの流れ」にまとめます。終わった所まで水が流れています。黄色い水門はあなたの番、赤紫の水門は相手の番。乾いた川底は、まだ先です。</p><p>大学と個人のように頭の使い方が違うものは、「用途で分ける」か海の名前を押すと、別の海と滝に分けられます。名前も数も自由です。水たまりを長く押して別の海へ運ぶか、滝つぼの丸から用事まで引くと、流れごと移ります。</p><p>大きい水たまりほど、先で多くの用事が待っています。押すと、聞くことが1つ出ます。答えると、水が進みます。</p><p>土を2回続けて押すと、穴が掘れて、新しい用事になります。滝つぼと水たまりの丸を引くと、水が伸びます。土の上で離すと次の用事ができ、別の水たまりで離すとつながります。長く押すと動かせます。</p>' : ''}${mapMode === 'people' ? '<p>上の滝が今、下が先。水は、今その用事を持っている人へ落ち、水門で止まっています。乾いた川底は、水門が開いた後に行く所です。黄色い水門はあなたの番、赤紫は相手の番。</p><p>待っているタスクは相手の近く、自分の番のタスクは自分の近くにあります。人を押すと、その人のタスクが出ます。</p><p>長く押すと動かせます。別の人の近くに置くと、その人とのタスクになります。</p>' : ''}<p>2本の指で移動、つまんで拡大。${mapMode === 'river' ? '' : '空いている所を2回続けて押すと、そこに作れます。'}</p>${mapMode === 'river' ? '' : `<h3>札の色</h3>${renderLegendRow('ready', '下が黄色: 今できる')}${renderLegendRow('wait', '下が赤紫: 返事を待っている')}${renderLegendRow('theirs', '点線: ほかの人の番か、担当が決まっていない')}${renderLegendRow('rest', '細い枠: まだ先。前のものが終わると始められる')}${renderLegendRow('block', '破線: 使えない時間')}${renderLegendRow('is-stale ready', `灰色: ${core.LIMIT_DAYS.stale}日以上、動きがない`)}${renderLegendRow('rest is-top', '黄色い印: 最優先')}`}`,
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
      `${e.happened} ${core.unifyNames(state.names, `${e.by} ${state.all.find((x) => x.kind === 'make' && x.item === e.item)?.data.title ?? ''}`)} ${core.describeEvent(state, e)}［${core.CERTAINTY_LABELS[e.certainty]}、${core.SOURCE_LABELS[e.source.type] ?? ''} ${e.source.ref}］${state.dead.has(e.id) ? '（打ち消した）' : ''}`,
    ),
  );
  return out.join('\n');
}
/**
 * 設定の画面を作る。
 * @return {!Array<string>} 題とHTML。
 */
function renderSettings() {
  const dropped = core.listDropped(state);
  const undo = core.findUndoTarget(state, 'me');
  return [
    '設定',
    `${undo.ok ? `<h3>最後にしたこと</h3><p>${escapeHtml(describeLast(undo.last))}</p>` : ''}<div class="button-row">${undo.ok ? renderButton('undo-last', '戻す') : ''}${renderButton('guide-help', '使い方')}</div><h3>調子が悪い時</h3><div class="button-row">${renderButton('care', '調子のメモを開く')}</div>
  ${renderFold(
    'log',
    'これまでの出来事',
    `<div class="history">${[...state.all]
      .filter((e) => !core.isLook(e))
      .reverse()
      .slice(0, 60)
      .map(
        (e) =>
          `<div class="${state.dead.has(e.id) ? 'is-voided' : ''}"><time>${core.formatMonthDay(e.happened)}</time><span>${escapeHtml(core.getTitle(state, e.item))} ${escapeHtml(core.describeEvent(state, e))}<small>${formatSource(e)}</small></span></div>`,
      )
      .join(
        '',
      )}</div>${state.all.length > 60 ? `<p class="muted">ほか${state.all.length - 60}件は、保存したファイルに入ります。</p>` : ''}`,
  )}
  ${dropped.length ? renderFold('dropped', `消したもの ${dropped.length}件`, `${renderDropped(dropped.slice(0, 60))}${dropped.length > 60 ? `<p class="muted">ほか${dropped.length - 60}件は、上の「探す」で名前から見つかります。</p>` : ''}`) : ''}
  ${renderFold('name', '自分の名前', `<div class="two-columns"><label>見せる名前<input id="my-name" value="${escapeHtml(state.me.show)}" maxlength="20"></label><label>別の書き方<input id="my-aliases" value="${escapeHtml(state.me.names.join('、'))}" placeholder="、で区切る"></label></div><p class="muted">担当と題名に出る自分の名前が、見せる名前に揃います。</p>`)}
  ${renderFold('files', '全部をファイルに保存', `<div class="button-row">${renderButton('export-text', '文章で保存', 'primary')}${renderButton('export-json', 'JSONで保存')}${renderButton('export-copy', '文章を写す')}</div><p class="muted">調子のメモは入りません。控えの画面から写せます。</p>`)}
  ${renderFold('links', 'ほかの端末とMuse', `<p class="muted">リンクを知っている人は、中身を読んで変えられます。</p><div class="button-row">${renderButton('copy-screen-link', '別の端末で開くリンクを写す')}${renderButton('copy-muse-link', 'Museに渡すリンクを写す')}</div>`)}
  ${renderFold('guide', 'はじめの案内', `<div class="button-row">${renderButton('welcome', 'もう一度見る')}</div>`)}
  ${renderFold('bye', 'この端末で使うのをやめる', `<p>この端末からだけ消えます。中身はなくなりません。もう一度使うには、リンクが要ります。</p><div class="button-row">${renderButton('forget', 'この端末から消す')}</div>`)}`,
  ];
}
/**
 * 調子のメモの画面を作る。読む時に要るものを上に、書く欄を下に置く。
 * @return {!Array<string>} 題とHTML。
 */
function renderCare() {
  const plan = care.getPlan();
  const today = care.getDay(view.day);
  const written = PLAN_FIELDS.filter(([k]) => plan[k]?.trim());
  const days = Array.from({length: 14}, (_, i) =>
    core.addDays(view.day, i - 13),
  ).filter(care.getDay);
  const isOff = isUnusual(care.getDay, view.day);
  return [
    '調子のメモ',
    `${isOff ? `<div class="highlight"><b>いつもと違うと、あなたが付けています</b>${written.length ? '前に自分で書いた控えです。1つだけ選べば十分です。' : '今日は減らしてかまいません。誰かに一言伝えるのも手です。'}${state.ease.on ? '' : `<div class="button-row">${renderButton('ease:1', '1つずつ見る')}</div>`}</div>` : ''}
  ${written.map(([k, label]) => `<h3>${label}</h3><p class="care-text">${linkPhones(escapeHtml(plan[k].trim()))}</p>`).join('')}
  <h3>今日のようす</h3><p class="muted">付けたい日だけ。もう一度押すと消えます。</p><div class="button-row">${Object.entries(
    DAY_LABELS,
  )
    .map(
      ([k, label]) =>
        `<button data-action="mark:${k}" class="${k === today ? 'primary' : ''}" aria-pressed="${k === today}">${label}</button>`,
    )
    .join('')}</div>
  ${days.length ? renderFold('care-days', `この2週間に付けた日 ${days.length}日`, `<div class="history">${days.map((d) => `<div><time>${core.formatMonthDay(d)}</time><span>${DAY_LABELS[care.getDay(d)]}</span></div>`).join('')}</div>`) : ''}
  <details data-fold="care-edit" ${written.length && !openFolds.has('care-edit') ? '' : 'open'}><summary>控えを書く</summary><p class="muted">調子のよい時に、自分の言葉で書いておきます。空の欄があってもかまいません。</p>${PLAN_FIELDS.map(([k, label, example]) => `<label>${label}<textarea data-care="${k}" rows="2" maxlength="1000" placeholder="${example}">${escapeHtml(plan[k])}</textarea></label>`).join('')}<div class="button-row">${renderButton('care-written', '書き終わった', 'primary')}</div></details>
  ${written.length || days.length ? `<div class="button-row">${renderButton('copy-care', '家族や主治医に見せる文を写す')}</div>` : ''}
  <p class="muted">病気かどうかを調べるものではありません。Museの道具には出ません。あなたのリンクを持つ人は読めます。</p>`,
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
 * 文字を写して、結果を知らせる。
 * @param {string} t
 */
const copyText = (t) =>
  navigator.clipboard.writeText(t).then(
    () => showToast('写しました。'),
    () => showToast('写せませんでした。'),
  );

for (const id of ['panel-body', 'page', 'found', 'map-bar']) {
  getElement(id).addEventListener('click', (event) => {
    const nearButton = event.target.closest('[data-put-near]');
    if (nearButton) {
      return putNear(selectedId, nearButton.dataset.putNear);
    }
    const itemButton = event.target.closest('[data-item]');
    if (itemButton) {
      const itemId = itemButton.dataset.item;
      openPanel('item', itemId);
      centerOn(itemId);
      return;
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action) {
      return;
    }
    const colon = action.indexOf(':');
    const actionName = colon < 0 ? action : action.slice(0, colon);
    const argument = colon < 0 ? '' : action.slice(colon + 1);
    const recordSelected = (kind, data) =>
      record([{kind, item: selectedId, data}]);
    const node = core.findItem(state, selectedId);
    if (panel === 'item' && document.activeElement?.blur) {
      document.activeElement.blur();
    }
    if (['done', 'did', 'reply'].includes(actionName)) {
      holdPlan();
      // 用が済んだら、自分で閉じなくても元の画面へ戻る
      if (recordSelected(actionName) && panel === 'item') {
        closePanel();
      }
    } else if (['reopen', 'check'].includes(actionName)) {
      recordSelected(actionName);
    } else if (actionName === 'tomorrow') {
      recordSelected('by', {
        day: core.addDays(view.day, 1) + node.by.slice(10),
      });
      closePanel();
    } else if (actionName === 'gate-more') {
      openPanel('item', selectedId);
    } else if (actionName === 'gate-next') {
      visitGate('mine');
    } else if (actionName === 'gate-go') {
      openPool(argument);
    } else if (actionName === 'add-inside') {
      insideId = selectedId;
      openPanel('add');
      getElement('add-name').focus();
    } else if (actionName === 'ease') {
      held = null;
      oneOffset = 0;
      if (record([{kind: 'ease', data: {on: !!argument}}]) && argument) {
        switchTab('todo');
      }
    } else if (actionName === 'one-next' || actionName === 'one-back') {
      oneOffset += actionName === 'one-next' ? 1 : -1;
      renderPage();
    } else if (actionName === 'one-done') {
      oneOffset = 0;
      record([{kind: 'done', item: argument, data: {}}]);
    } else if (actionName === 'one-later') {
      oneOffset = 0;
      const due = core.findItem(state, argument).by;
      record([
        {
          kind: 'by',
          item: argument,
          data: {day: core.addDays(view.day, 1) + due.slice(10)},
        },
      ]);
    } else if (actionName === 'ask-open') {
      startAsking();
    } else if (actionName === 'ask-close') {
      closePanel();
    } else if (actionName === 'ask-later') {
      asking.at++;
      asking.last = null;
      renderPanel();
    } else if (actionName === 'ask-back') {
      asking.at = Math.max(0, findAskBeside(-1));
      asking.last = null;
      renderPanel();
    } else if (actionName === 'ask-yes' || actionName === 'ask-no') {
      const guess = findQuestion(argument);
      if (guess) {
        answerAsks([guess], actionName === 'ask-yes');
      }
    } else if (actionName === 'ask-part') {
      const guess = findQuestion(argument);
      const goal = guess && core.readQuestion(state, guess).goal;
      if (goal) {
        answerAsks(
          [guess],
          true,
          `「${getAskTitle(guess)}」だけを入れました。行き先は入れません。`,
          [{kind: 'settle', item: goal.item, data: {of: goal.id, ok: false}}],
        );
      }
    } else if (actionName === 'ask-group') {
      asking.group = !!argument;
      asking.last = null;
      renderPanel();
    } else if (actionName === 'ask-all') {
      const same = listSameAsks(findQuestion(asking.ids[asking.at]));
      answerAsks(
        same,
        !!argument,
        argument
          ? `${same.length}件を入れました。`
          : `${same.length}件とも、入れません。`,
      );
    } else if (actionName === 'ask-undo') {
      undoAnswer();
    } else if (actionName === 'not-person') {
      notPeople.add(toPersonKey(argument));
      localStore.set('not-people', [...notPeople]);
      closePanel();
    } else if (actionName === 'forget-read') {
      ignoredReads.add(argument);
      renderRead();
    } else if (actionName === 'add-near') {
      openPanel('add', argument);
    } else if (actionName === 'add-theirs') {
      openPanel('add', argument);
      isAddingTheirs = true;
      renderPanel();
    } else if (actionName === 'forget-person') {
      clearPlace(toSpotId('near', toPersonKey(argument)));
      localStore.set(
        'people',
        (localStore.get('people') ?? []).filter((x) => x !== argument),
      );
      closePanel();
    } else if (actionName === 'resume') {
      openPanel('add');
    } else if (actionName === 'no-place') {
      getElement('add-place').value = '';
      getElement('add-place').dispatchEvent(
        new Event('input', {bubbles: true}),
      );
    } else if (actionName === 'clear-draft') {
      localStore.set('add', null);
      renderPanel();
    } else if (actionName === 'undo-last') {
      undoLast();
      renderPanel();
    } else if (actionName === 'guide-help') {
      openPanel('help');
    } else if (actionName === 'care') {
      openPanel('care');
      care.sync();
    } else if (actionName === 'mark') {
      care.setDay(view.day, argument);
      care.sync();
      renderPanel();
      getElement('panel-body').scrollTop = 0;
    } else if (actionName === 'care-written') {
      openFolds.delete('care-edit');
      renderPanel();
      getElement('panel-body').scrollTop = 0;
      showToast('控えを残しました。');
    } else if (actionName === 'copy-care') {
      copyText(care.toText(view.day));
    } else if (actionName === 'finish') {
      if (!held) {
        heldFromNext = lastFromNext;
      }
      held = [...lastListed];
      holdPlan();
      water.ripple(event.clientX, event.clientY);
      lastFinish = {id: argument, at: performance.now()};
      record([{kind: 'done', item: argument, data: {}}]);
    } else if (actionName === 'unfinish') {
      // 続けて2度押しただけなら、取り消さない
      if (
        lastFinish.id === argument &&
        performance.now() - lastFinish.at < DOUBLE_TAP_MS
      ) {
        return;
      }
      record([{kind: 'reopen', item: argument, data: {}}]);
    } else if (actionName === 'back') {
      const id = state.all.find((e) => e.id === argument.split(',')[0]).item;
      if (
        record([{kind: 'void', item: id, data: {ids: argument.split(',')}}])
      ) {
        const v = store.events.at(-1).id;
        showToast('前の形に戻しました。', [
          '取り消す',
          () => record([{kind: 'void', item: id, data: {ids: [v]}}]),
        ]);
      }
    } else if (actionName === 'ask') {
      if (!getElement('item-counterpart').value.trim()) {
        // たたんだ中にある欄なので、開いてから指す
        openFolds.add('edit');
        renderPanel();
        getElement('item-counterpart').focus();
        showToast('待つ相手を書いてから、もう一度押してください。');
      } else {
        recordSelected('ask', {
          who: getElement('item-counterpart').value.trim(),
        });
      }
    } else if (actionName === 'decide') {
      if (recordSelected('decide', {result: argument}) && panel === 'item') {
        closePanel();
      }
    } else if (actionName === 'void') {
      record([{kind: 'void', item: selectedId, data: {ids: [argument]}}]);
    } else if (actionName === 'span') {
      planDays = +argument;
      planOffset = 0;
      heldPlan = null;
      renderPage();
    } else if (actionName === 'shift') {
      planOffset = +argument ? planOffset + +argument : 0;
      heldPlan = null;
      renderPage();
    } else if (actionName === 'yes') {
      record([
        {
          kind: 'settle',
          item:
            state.guesses.find((g) => g.id === argument)?.item ?? selectedId,
          data: {of: argument, ok: true},
        },
      ]);
    } else if (actionName === 'no') {
      record([
        {
          kind: 'settle',
          item:
            state.guesses.find((g) => g.id === argument)?.item ?? selectedId,
          data: {of: argument, ok: false},
        },
      ]);
    } else if (actionName === 'top') {
      recordSelected('top', {yes: !node.top});
    } else if (actionName === 'drop') {
      if (core.describeDrop(state, selectedId).inside) {
        droppingId = selectedId;
        renderPanel();
        const choice = getElement('panel-body').querySelector('.drop');
        choice.scrollIntoView({block: 'center'});
        choice.querySelector('button').focus({preventScroll: true});
      } else {
        dropSelected(false);
      }
    } else if (actionName === 'drop-all' || actionName === 'drop-only') {
      dropSelected(actionName === 'drop-all');
    } else if (actionName === 'tidy') {
      tidyIds.clear();
      openPanel('tidy');
    } else if (actionName === 'tidy-drop') {
      dropTidied();
    } else if (actionName === 'to-source') {
      const [to, id] = argument.split('|');
      assignFlow(id, to);
    } else if (actionName === 'drop-source') {
      const title = core.getTitle(state, argument);
      if (record([{kind: 'drop', item: argument, data: {}}])) {
        showToast(`「${title}」を消しました。中の用事は残っています。`, [
          '戻す',
          undoLast,
        ]);
      }
    } else if (actionName === 'drop-stop') {
      droppingId = '';
      renderPanel();
    } else if (actionName === 'restore') {
      const ids = argument.split(',');
      const {item} = state.all.find((e) => ids.includes(e.id));
      const title = core.getTitle(state, item);
      if (record([{kind: 'void', item, data: {ids}}])) {
        clearFind();
        showToast(`「${title}」を元の場所に戻しました。`);
      }
    } else if (actionName === 'show-on-map') {
      const id = selectedId;
      switchTab('map');
      openPanel('item', id);
      centerOn(id);
    } else if (actionName === 'link') {
      openPanel('link', argument);
    } else if (actionName === 'outside') {
      clearPlace(selectedId);
      recordSelected('move', {in: core.findItem(state, node.in)?.in ?? null});
    } else if (actionName === 'condition' || actionName === 'unlink') {
      const [fromId, to] = selectedId.split('|');
      record([
        {
          kind: actionName === 'condition' ? 'link' : 'unlink',
          item: fromId,
          data: actionName === 'condition' ? {to, when: argument} : {to},
        },
      ]);
      if (actionName === 'unlink') {
        closePanel();
      }
    } else if (actionName === 'export-copy') {
      copyText(exportText());
    } else if (actionName === 'export-text') {
      downloadFile(
        `acasic-${view.day}.txt`,
        exportText(),
        'text/plain;charset=utf-8',
      );
    } else if (actionName === 'export-json') {
      downloadFile(
        `acasic-${view.day}.json`,
        JSON.stringify(
          {v: 1, events: store.events, layout: store.places},
          null,
          1,
        ),
        'application/json',
      );
    } else if (actionName === 'copy-muse-link') {
      copyText(server.links().muse);
    } else if (actionName === 'copy-screen-link') {
      copyText(server.links().screen);
    } else if (actionName === 'welcome') {
      closePanel();
      welcome.start();
    } else if (actionName === 'forget') {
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
getElement('panel-body').addEventListener('input', (event) => {
  const careField = event.target.dataset.care;
  if (careField) {
    care.setPlan(careField, event.target.value);
  }
  if (event.target.id === 'why-text') {
    localStore.set(`why:${selectedId}`, event.target.value);
  }
  if (event.target.id === 'item-note') {
    localStore.set(`note:${selectedId}`, event.target.value);
    getElement('note-state').textContent =
      'まだ保存していません。欄の外を押すと保存します。';
  }
  if (event.target.closest('#add-form')) {
    localStore.set('add', {
      name: getElement('add-name').value,
      by: getElement('add-due').value,
      who: getElement('add-who').value,
      isWait: getElement('add-wait').checked,
      isGoal: getElement('add-goal').checked,
      // 本人が選んだ時だけ覚える。「中に足す」や、開いていたプロジェクトを、次の追加に持ち越さない
      into:
        event.target.id === 'add-place'
          ? event.target.value
          : localStore.get('add')?.into,
    });
    if (getElement('add-into')) {
      getElement('add-into').innerHTML = renderInto(
        getElement('add-place').value,
      );
    }
    renderRead();
  }
});
getElement('panel-body').addEventListener('submit', (event) => {
  event.preventDefault();
  if (event.target.id === 'person-form') {
    const name = getElement('person-name').value.replace(/\s+/g, ' ').trim();
    if (name && !core.isMe(state.me, name)) {
      addPerson(name);
      closePanel();
      centerOn(toSpotId('near', toPersonKey(name)));
    }
    return;
  }
  if (event.target.id === 'ask-why-form') {
    const why = getElement('ask-why').value.trim();
    const askedId = asking.last.of;
    const item = state.all.find((e) => e.id === askedId)?.item;
    if (
      why &&
      record([{kind: 'settle', item, data: {of: askedId, ok: false, why}}])
    ) {
      asking.last = {
        ...asking.last,
        text: `理由を残しました: ${why}`,
        of: '',
      };
    }
    renderPanel();
    return;
  }
  if (event.target.id === 'why-form') {
    const text = getElement('why-text').value.trim();
    const day = getElement('why-day').value;
    const now = core.getTimestamp();
    // 開いたまま描き直すと、足した行が欄の上に隠れる
    openFolds.delete('add-why');
    const isAdded = record([
      {
        kind: 'why',
        item: selectedId,
        data: {text},
        happened: day === now.slice(0, 10) ? now : day,
      },
    ]);
    if (isAdded) {
      localStore.set(`why:${selectedId}`, null);
    } else {
      openFolds.add('add-why');
    }
    renderPanel();
    if (isAdded) {
      getElement('panel-body')
        .querySelector('.background')
        .scrollIntoView({block: 'center'});
    }
    return;
  }
  if (event.target.id === 'source-form') {
    const input = getElement('source-new');
    const title = input.value.replace(/\s+/g, ' ').trim();
    if (
      title &&
      record([
        {
          kind: 'make',
          item: core.createId('k'),
          data: {title, in: null, kind: 'source'},
        },
      ])
    ) {
      // 続けて足せるように、一覧を出し直して、欄に戻る
      renderPanel();
      getElement('source-new').focus();
      showToast(`大きな流れ「${title}」を作りました`, ['戻す', undoLast]);
    }
    return;
  }
  if (event.target.id === 'add-form') {
    const reads = getElement('add-name')
      .value.split('\n')
      .map(readAdd)
      .filter((read) => read.title);
    const written = getElement('add-who').value.trim() || addNear;
    const names = listNames(state);
    const isGoal = getElement('add-goal').checked;
    const made = reads.map((read) => {
      const near = written || (read.isWait ? read.who : '');
      return {
        id: core.createId('k'),
        title: read.title,
        day: getElement('add-due').value || read.by,
        who: findSamePerson(names, near) ?? near,
        isWait: !isGoal && (getElement('add-wait').checked || read.isWait),
      };
    });
    if (made.some((x) => x.isWait && !x.who)) {
      showToast('だれを待っているかを書いてください。');
      return;
    }
    if (
      made.length &&
      record(
        made.flatMap(({id, title, day, who, isWait}) => [
          {
            kind: 'make',
            item: id,
            data: {
              title,
              in: getElement('add-place').value || null,
              kind: isGoal ? 'goal' : isWait ? 'wait' : 'task',
              ...(isAddingTheirs ? {owner: who} : who ? {who} : {}),
            },
          },
          ...(day ? [{kind: 'by', item: id, data: {day}}] : []),
        ]),
      )
    ) {
      localStore.set('add', null);
      ignoredReads.clear();
      if (event.submitter?.name === 'more') {
        for (const field of ['add-name', 'add-due', 'add-who']) {
          getElement(field).value = '';
        }
        getElement('add-wait').checked = false;
        getElement('add-goal').checked = false;
        renderRead();
        getElement('add-name').focus();
      } else {
        closePanel();
      }
      const [{title, day}] = made;
      showToast(
        made.length > 1
          ? `${made.length}件を追加しました`
          : `「${title}」を追加しました${day ? `。${core.formatDateTime(day)}まで` : ''}`,
        ['戻す', undoLast],
      );
    }
    return;
  }
});
getElement('panel-body').addEventListener('change', (event) => {
  const inputId = event.target.id;
  const value = event.target.value.trim();
  if (event.target.dataset.care) {
    care.sync();
    return;
  }
  if (inputId === 'merge-person' && value) {
    return mergePeople(personNames.get(personId), value);
  }
  if (inputId === 'person-show' || inputId === 'person-aliases') {
    return renamePerson();
  }
  if (inputId === 'link-condition') {
    const [f, to] = selectedId.split('|');
    return record([{kind: 'link', item: f, data: {to, when: value}}]);
  }
  if (inputId === 'my-name' || inputId === 'my-aliases') {
    return record([
      {
        kind: 'me',
        data: {
          show: getElement('my-name').value.trim() || '本人',
          names: core.splitOwners(getElement('my-aliases').value),
        },
      },
    ]);
  }
  if (event.target.dataset.sourceName && value) {
    record([
      {
        kind: 'name',
        item: event.target.dataset.sourceName,
        data: {title: value},
      },
    ]);
  }
  if (event.target.dataset.tidy) {
    tidyIds[event.target.checked ? 'add' : 'delete'](event.target.dataset.tidy);
    getElement('panel-body').querySelector('.tidy-bar').innerHTML =
      renderTidyBar();
  }
  if (panel !== 'item') {
    return;
  }
  const recordSelected = (kind, data) =>
    record([{kind, item: selectedId, data}]);
  if (inputId === 'item-note' && recordSelected('note', {text: value})) {
    localStore.set(`note:${selectedId}`, null);
    getElement('note-state').textContent =
      `保存しました（${core.getTimestamp().slice(11)}）。`;
  }
  if (inputId === 'item-parent') {
    clearPlace(selectedId);
    recordSelected('move', {in: value || null});
  }
  if (inputId === 'item-next' && value) {
    recordSelected('link', {to: value});
  }
  if (inputId === 'item-name' && value) {
    recordSelected('name', {title: value});
  }
  if (inputId === 'item-type') {
    recordSelected('type', {
      kind: value,
      who: getElement('item-counterpart').value.trim(),
    });
  }
  if (
    inputId === 'item-counterpart' &&
    core.findItem(state, selectedId).kind === 'wait'
  ) {
    recordSelected('type', {kind: 'wait', who: value});
  }
  const join = (d, t) => (d ? d + (t && `T${t}`) : '');
  const readValue = (i) => getElement(i).value.trim();
  if (
    inputId === 'due-date' ||
    (inputId === 'due-time' && readValue('due-date'))
  ) {
    recordSelected('by', {
      day: join(readValue('due-date'), readValue('due-time')),
    });
  }
  if (
    inputId === 'fixed-date' ||
    (inputId === 'fixed-time' && readValue('fixed-date'))
  ) {
    recordSelected('on', {
      days: readValue('fixed-date')
        ? [join(readValue('fixed-date'), readValue('fixed-time'))]
        : [],
    });
  }
  if (inputId === 'wait-until' || inputId === 'wait-fallback') {
    recordSelected('until', {
      day: readValue('wait-until'),
      then: readValue('wait-fallback'),
    });
  }
  if (
    inputId === 'weekly-days' ||
    (inputId === 'weekly-time' && readValue('weekly-days'))
  ) {
    const [from = '', to = ''] = readValue('weekly-time').split('-');
    recordSelected('weekly', {
      week: [...readValue('weekly-days')].map((c) =>
        '日月火水木金土'.indexOf(c),
      ),
      from,
      to,
    });
  }
  if (inputId === 'item-owner') {
    recordSelected('owner', {who: value});
  }
  if (inputId === 'candidate-start' || inputId === 'candidate-end') {
    const a = getElement('candidate-start').value;
    const b = getElement('candidate-end').value;
    if (a && b && a > b) {
      return showToast('候補のおわりが、はじめより前です。');
    }
    recordSelected('maybe', {spans: a || b ? [[a, b]] : []});
  }
  if (inputId === 'item-size') {
    const m = /^(\d+)\s*[-〜~]\s*(\d+)$/.exec(value);
    if (value && !m) {
      return showToast('「2-5」のように書いてください。');
    }
    recordSelected('size', {days: m ? [+m[1], +m[2]] : null});
  }
});
getElement('panel-body').addEventListener('focusout', () =>
  setTimeout(() => {
    if (
      isPanelStale &&
      panel &&
      !(
        /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName) &&
        getElement('panel').contains(document.activeElement)
      )
    ) {
      renderPanel();
    }
  }, 0),
);

let toastTimer;
/**
 * 配置だけを変えた時の、直前の動き。出来事には残らないので、別に覚える。
 * @type {?{text: string, at: string, seq: number, undo: function(): void}}
 */
let lastMove = null;
/**
 * 動かしたことを覚えて、戻せるようにする。
 * @param {string} text
 * @param {function(): void} undo
 */
function noteMove(text, undo) {
  lastMove = {text, at: core.getTimestamp(), seq: store.events.length, undo};
  keepBand();
  clearMessage();
}
/**
 * 最後にしたことを、項目の名前と一緒に言う。
 * @param {!core.Event} event
 * @return {string}
 */
function describeLast(event) {
  const title = core.getTitle(state, event.item);
  return `${title ? `「${title}」 ` : ''}${core.describeEvent(state, event)}`;
}
/** したことと「戻す」を出しておく長さ。手を止めている時に、前の操作を読ませ続けない。 */
const BAND_MS = 12000;
let bandUntil = 0;
let bandTimer = 0;
/** 何かした直後から、しばらくの間だけ「戻す」を出す。 */
function keepBand() {
  bandUntil = performance.now() + BAND_MS;
  clearTimeout(bandTimer);
  bandTimer = setTimeout(() => {
    if (!getElement('toast').classList.contains('is-message')) {
      renderBand();
    }
  }, BAND_MS + 50);
}
/**
 * 直前に何をしたかと「戻す」を、いつも同じ所に出す。消えた後は「設定」から戻せる。
 */
function renderBand() {
  const toast = getElement('toast');
  const target = core.findUndoTarget(state, 'me');
  if (lastMove?.seq !== store.events.length) {
    lastMove = null;
  }
  toast.classList.remove('is-message');
  if ((!lastMove && !target.ok) || performance.now() > bandUntil) {
    toast.innerHTML = '<span></span>';
    return;
  }
  const happened = lastMove?.at ?? target.last.happened;
  const when = `${happened.slice(0, 10) === view.day ? '' : `${core.formatMonthDay(happened)} `}${happened.slice(11)}`;
  toast.innerHTML = '<span><time></time><b></b></span><button>戻す</button>';
  toast.querySelector('time').textContent = when;
  toast.querySelector('b').textContent =
    lastMove?.text ?? describeLast(target.last);
  toast.lastChild.onclick = () => {
    if (!lastMove) {
      undoLast();
      return;
    }
    const {text, undo} = lastMove;
    lastMove = null;
    undo();
    drawMap();
    showToast(`戻しました: ${text}`);
  };
}
/** 短い知らせを消して、直前の操作に戻す。 */
function clearMessage() {
  clearTimeout(toastTimer);
  toastTimer = 0;
  renderBand();
}
/**
 * 直前の操作の所に、しばらく別の知らせを出す。
 * @param {string} text
 * @param {!Array<*>=} actions 付けるボタンの名前と、押した時の動き。
 */
function showToast(text, actions) {
  const toast = getElement('toast');
  toast.innerHTML = `<span></span>${actions ? '<button></button>' : ''}`;
  toast.classList.add('is-message');
  toast.firstChild.textContent = text;
  if (actions) {
    toast.lastChild.textContent = actions[0];
    toast.lastChild.onclick = () => {
      clearMessage();
      actions[1]();
    };
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(clearMessage, actions ? 12000 : 4000);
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
  if (document.hidden) {
    held = null;
    return;
  }
  renderPage();
  if (!document.hidden && view.day !== getCurrentDay()) {
    refresh();
  }
});
setInterval(() => {
  if (view.day !== getCurrentDay()) {
    refresh();
  }
}, 60000);

const welcome = createWelcome({
  localStore,
  escapeHtml,
  openLink(link) {
    clearMessage();
    server.use(link);
  },
  setName: (name) =>
    name === state.me.show ||
    record([{kind: 'me', data: {show: name, names: state.me.names}}]),
  addItem: (title) =>
    record([
      {
        kind: 'make',
        item: core.createId('k'),
        data: {title, in: null, kind: 'task'},
      },
    ]),
  copyMuseLink: () => copyText(server.links().muse),
});

/**
 * Acasicとのやりとり。初めは手元の写しをすぐ見せ、届いた分だけを足す。
 */
const server = connectServer({
  // 初めは手元の写しをすぐ見せ、届いた分だけを足す
  got(events, pos) {
    store.events = events;
    store.places = pos;
    refresh();
    if (currentTab === 'map') {
      openMapSpot();
    }
  },
  key(message) {
    if (panel) {
      closePanel();
    }
    welcome.askLink(store.events.length > 0);
    if (message) {
      showToast(message);
    }
  },
  synced: (isEmpty) => {
    settleSeen();
    care.sync();
    welcome.resume(isEmpty);
  },
  state(text) {
    getElement('connection-status').textContent = text;
  },
  refused(message) {
    showToast(message);
  },
});
const care = createCare({
  localStore,
  load: () => server.recalls(),
  send: (r) => server.recall(r),
  changed() {
    if (
      panel === 'care' &&
      !getElement('panel').contains(document.activeElement)
    ) {
      renderPanel();
    }
  },
});
// 中断して戻った時は、見ていた画面から続ける。新しく開いた時は、今日のことから
const lastTab = sessionStorage.getItem('tab');
switchTab(['map', 'plan'].includes(lastTab) ? lastTab : 'todo');
refresh();
server.start();
// 圏外でも開けるようにする。使えない端末でも、画面は動く
navigator.serviceWorker?.register('sw.js').catch(() => {});
