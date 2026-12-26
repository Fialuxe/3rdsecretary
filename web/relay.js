/**
 * @fileoverview 人の画面の水。用事の前後のつながりを、だれの手にあるかで描く。
 * 水は、今その用事を持っている人の池から出て、用事の水門で止まる。その先の川底は、開いた後に水が行く所。
 * つながりのない所には、何も描かない。決めた理由は docs/06-people.md にある。
 */

import * as core from './core.js';
import {round} from './ground.js';
import {findPerson, isReceiving, isTheirs, listNames} from './people.js';
import {getGate, isYours} from './river.js';
import {CLIFF} from './surface.js';

/** 札の中の水たまり。真ん中までの幅は、style.css の札の余白と合わせる。 */
const POOL_INSET = 17;
const LEAST_POOL = 7;
const MOST_POOL = 13;
/** 通り道を探す升目の大きさと、札から空ける幅。 */
const PITCH = 8;
const CLEAR = 3;
const MOST_CELLS = 40000;
/** 滝の番号と、滝の縮尺。いちばん上の池へ、じかに落とす。 */
const FALL = '~';
const TALL = 0.5;
const toFallTop = (highest) => highest - 2 - CLIFF.foot * TALL;

/**
 * @typedef {{x: number, y: number, w: number, h: number}} Box
 * @typedef {{id: string, box: !Box, gate: string, behind: number, isRight: boolean, isUp: boolean}} Stop
 * @typedef {{name: string, items: !Array<!core.Node>}} Place
 */

/**
 * 今それを持っている人。空はわたし。null は、まだだれの番でもないか、だれか分からない。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!core.Node} node
 * @return {?string}
 */
function findHolder(state, view, node) {
  const gate = getGate(state, view, node);
  if (isYours(gate)) {
    return '';
  }
  const person = gate === 'other' && findPerson(state, node, listNames(state));
  return person && person !== core.UNSET ? person : null;
}

/**
 * わたしの用事のうち、だれかとの受け渡しに直につながるものを、その人の列に入れる。
 * 相手の返事で動けるようになるものは返事の次に、相手に渡す前にわたしがやるものは渡すものの次に置く。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!Array<!Place>} places 最後は、わたしだけのもの。
 * @param {function(string): boolean} isPlaced 本人が置いた用事か。置いたものは、動かさない。
 * @return {{places: !Array<!Place>, pairs: !Map<string, string>}} pairs は、人のそばの用事から、その相手になる用事へ。
 */
export function arrangeHandovers(state, view, places, isPlaced) {
  const mine = places.at(-1);
  const free = new Map(mine.items.map((node) => [node.id, node]));
  const pairs = new Map();
  /**
   * 今わたしがやれば、これに近づくもの。
   * @param {!core.Node} node
   * @return {?core.Node}
   */
  const findLead = (node) => {
    const seen = new Set();
    const queue = [...core.getBlockers(state, node)];
    while (queue.length) {
      const before = queue.shift();
      if (!before || seen.has(before.id)) {
        continue;
      }
      seen.add(before.id);
      if (findHolder(state, view, before) === '') {
        return before;
      }
      queue.push(...core.getBlockers(state, before));
    }
    return null;
  };
  const findFollower = (node) =>
    state.links
      .filter((link) => link.from === node.id)
      .map((link) => core.findItem(state, link.to))
      .find((next) => next && !core.isClosed(state, next));
  const columns = places.slice(0, -1).map((place) => {
    const {items} = place;
    if (place.name === core.UNSET) {
      return place;
    }
    const own = new Set(items.map((node) => node.id));
    const out = [];
    const add = (node) => {
      if (!out.includes(node)) {
        out.push(node);
      }
    };
    for (const node of items) {
      if (out.includes(node)) {
        continue;
      }
      add(node);
      const holder = findHolder(state, view, node);
      if (holder === '' || isReceiving(state, node, place.name)) {
        continue;
      }
      const partner = holder === null ? findLead(node) : findFollower(node);
      if (!partner) {
        continue;
      }
      if (own.has(partner.id)) {
        pairs.set(node.id, partner.id);
        add(partner);
      } else if (free.has(partner.id)) {
        pairs.set(node.id, partner.id);
        if (!isPlaced(partner.id)) {
          free.delete(partner.id);
          add(partner);
        }
      }
    }
    return {...place, items: out};
  });
  // 今できるものを先に。まだ先のものは、しまった数に入る
  const isNow = (node) => findHolder(state, view, node) !== null;
  const left = [...free.values()];
  return {
    places: [
      ...columns,
      {
        ...mine,
        items: [...left.filter(isNow), ...left.filter((node) => !isNow(node))],
        nowCount: left.filter(isNow).length,
      },
    ],
    pairs,
  };
}

/**
 * 用事の受け渡しを、水路の一覧にする。from と to は、用事の番号か、@ で始まる人の名前。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {{people: !Map<string, *>, tasks: !Map<string, {name: string}>, pairs: !Map<string, string>}} shown
 *     tasks の name は、列の人。
 * @return {!Array<{from: string, to: string, isWet: boolean}>}
 */
export function listHandovers(state, view, {people, tasks, pairs}) {
  /** @type {!Map<string, {from: string, to: string, isWet: boolean}>} */
  const edges = new Map();
  const add = (from, to, isWet = false) => {
    const key = `${from}\n${to}`;
    if (from !== to && !edges.has(key)) {
      edges.set(key, {from, to, isWet});
    }
  };
  const partners = new Set(pairs.values());
  for (const [id, {name}] of tasks) {
    const node = core.findItem(state, id);
    const holder = findHolder(state, view, node);
    if (name === core.UNSET) {
      // だれの番でもないので、水は来ない
      add(`@${name}`, id);
      continue;
    }
    const isTheirOwn = holder === null && !pairs.has(id) && !partners.has(id);
    if (
      isReceiving(state, node, name) ||
      (name && isTheirOwn && isTheirs(state, node))
    ) {
      // 相手から、わたしへ。相手の手の中だけで進むものも同じ。前の用事から続くなら、池からは引かない
      if (!partners.has(id)) {
        add(`@${name}`, id, holder === '');
      }
      add(id, '@');
      continue;
    }
    const partner = pairs.get(id);
    const hasPartner = !!partner && tasks.has(partner);
    if (holder) {
      // 相手の番。返事が来ると、次の用事かわたしへ流れる
      if (people.has(holder)) {
        add(`@${holder}`, id, true);
      }
      add(id, hasPartner ? partner : '@');
      if (
        hasPartner &&
        findHolder(state, view, core.findItem(state, partner)) === null
      ) {
        add(partner, '@');
      }
    } else if (holder === '') {
      add('@', id, true);
      if (name && !partners.has(id)) {
        add(id, `@${name}`);
      }
    } else if (!partners.has(id)) {
      // まだ先。わたしの手を通って、相手に渡る
      add(hasPartner ? partner : '@', id);
      if (name) {
        add(id, `@${name}`);
      }
    }
  }
  return [...edges.values()];
}

/**
 * 角のある道を、水が流れたような、なめらかな線にする。
 * @param {!Array<{x: number, y: number}>} points
 * @return {!Array<{x: number, y: number}>}
 */
function soften(points) {
  const corners = round(points, 22);
  const even = [corners[0]];
  let rest = 9;
  for (let index = 1; index < corners.length; index++) {
    const [from, to] = [corners[index - 1], corners[index]];
    const long = Math.hypot(to.x - from.x, to.y - from.y);
    let along = rest;
    for (; along < long; along += 9) {
      even.push({
        x: from.x + ((to.x - from.x) * along) / long,
        y: from.y + ((to.y - from.y) * along) / long,
      });
    }
    rest = along - long;
  }
  even.push(corners.at(-1));
  let line = even;
  for (let turn = 0; turn < 3; turn++) {
    line = line.map((point, index) =>
      index && index < line.length - 1
        ? {
            x: (line[index - 1].x + point.x * 2 + line[index + 1].x) / 4,
            y: (line[index - 1].y + point.y * 2 + line[index + 1].y) / 4,
          }
        : point,
    );
  }
  return line;
}

/** 小さい順に取り出せる入れ物。 */
class Queue {
  constructor() {
    /** @type {!Array<!Array<number>>} */
    this.items = [];
  }
  /**
   * @param {number} cost
   * @param {number} cell
   */
  add(cost, cell) {
    const {items} = this;
    let spot = items.push([cost, cell]) - 1;
    while (spot) {
      const parent = (spot - 1) >> 1;
      if (items[parent][0] <= items[spot][0]) {
        break;
      }
      [items[parent], items[spot]] = [items[spot], items[parent]];
      spot = parent;
    }
  }
  /** @return {!Array<number>|undefined} */
  take() {
    const {items} = this;
    const [first] = items;
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      let spot = 0;
      for (;;) {
        const left = spot * 2 + 1;
        const right = left + 1;
        let least = spot;
        if (left < items.length && items[left][0] < items[least][0]) {
          least = left;
        }
        if (right < items.length && items[right][0] < items[least][0]) {
          least = right;
        }
        if (least === spot) {
          break;
        }
        [items[least], items[spot]] = [items[spot], items[least]];
        spot = least;
      }
    }
    return first;
  }
}

/**
 * 札の中の、水たまりの真ん中。
 * @param {{box: !Box, isRight: boolean}} stop
 * @return {{x: number, y: number}}
 */
const toPool = ({box, isRight}) => ({
  x: isRight ? box.x + box.w - POOL_INSET : box.x + POOL_INSET,
  y: box.y + box.h / 2,
});

/**
 * 文字の上を通らない道を探す。同じ所から出る水は、1本にまとまってから分かれる。
 * @param {!Array<{id: string, box: !Box}>} ponds
 * @param {!Array<!Stop>} stops
 * @param {!Array<{from: string, to: string}>} edges
 * @return {!Map<string, !Array<{x: number, y: number}>>} 鍵は from と to を改行でつないだもの。
 */
function findWays(ponds, stops, edges) {
  const boxes = [...ponds, ...stops].map((place) => place.box);
  const left = Math.min(...boxes.map((box) => box.x)) - 48;
  const top = Math.min(...boxes.map((box) => box.y)) - 48;
  const wide = Math.max(...boxes.map((box) => box.x + box.w)) + 48 - left;
  const high = Math.max(...boxes.map((box) => box.y + box.h)) + 48 - top;
  const pitch = Math.max(PITCH, Math.sqrt((wide * high) / MOST_CELLS));
  const columns = Math.ceil(wide / pitch);
  const rows = Math.ceil(high / pitch);
  const toCell = ({x, y}) =>
    Math.min(rows - 1, Math.max(0, Math.floor((y - top) / pitch))) * columns +
    Math.min(columns - 1, Math.max(0, Math.floor((x - left) / pitch)));
  const toPoint = (cell) => ({
    x: left + ((cell % columns) + 0.5) * pitch,
    y: top + (Math.floor(cell / columns) + 0.5) * pitch,
  });
  // 0 は土。-1 は文字。ほかは、入れるが通り抜けられない所の番号
  const zones = new Int16Array(columns * rows);
  const paint = (box, choose) => {
    const low = toCell({x: box.x - CLEAR, y: box.y - CLEAR});
    const far = toCell({x: box.x + box.w + CLEAR, y: box.y + box.h + CLEAR});
    for (let y = Math.floor(low / columns); y <= far / columns; y++) {
      for (let x = low % columns; x <= far % columns; x++) {
        const cell = y * columns + x;
        const point = toPoint(cell);
        if (
          point.x > box.x - CLEAR &&
          point.x < box.x + box.w + CLEAR &&
          point.y > box.y - CLEAR &&
          point.y < box.y + box.h + CLEAR
        ) {
          zones[cell] = choose(point);
        }
      }
    }
  };
  const numbers = new Map();
  for (const {id, box} of ponds) {
    numbers.set(id, numbers.size + 1);
    paint(box, () => numbers.get(id));
  }
  for (const stop of stops) {
    numbers.set(stop.id, numbers.size + 1);
    const pool = toPool(stop);
    paint(stop.box, ({x, y}) => {
      const isGateSide = stop.isUp ? y < pool.y - pitch : y > pool.y + pitch;
      return Math.abs(x - pool.x) < POOL_INSET + CLEAR && !isGateSide
        ? numbers.get(stop.id)
        : -1;
    });
  }
  const used = new Map();
  const ways = new Map();
  const sources = Map.groupBy(edges, (edge) => edge.from);
  for (const [from, list] of sources) {
    const stop = stops.find((other) => other.id === from);
    const pond = ponds.find((other) => other.id === from);
    const isFall = from === FALL;
    const middle = stop
      ? toPool(stop)
      : pond && {
          x: pond.box.x + pond.box.w / 2,
          y: pond.box.y + pond.box.h / 2,
        };
    // 用事から出る水は、必ず水門を通る
    const mouth = stop
      ? {
          x: middle.x,
          y: stop.isUp ? stop.box.y - 7 : stop.box.y + stop.box.h + 7,
        }
      : middle;
    // 滝は、行き先にいちばん近い所へ落ちる
    const starts = isFall
      ? Array.from(
          {length: columns},
          (_, column) => toCell({x: left, y: top + 40}) + column,
        )
      : [toCell(mouth)];
    const own = pond ? numbers.get(from) : 0;
    const costs = new Float64Array(zones.length).fill(Infinity);
    const before = new Int32Array(zones.length).fill(-1);
    const queue = new Queue();
    for (const start of starts) {
      costs[start] = 0;
      queue.add(0, start);
    }
    for (let next = queue.take(); next; next = queue.take()) {
      const [cost, cell] = next;
      if (cost > costs[cell]) {
        continue;
      }
      const zone = zones[cell] === own ? 0 : zones[cell];
      const column = cell % columns;
      for (let down = -1; down <= 1; down++) {
        for (let side = -1; side <= 1; side++) {
          const other = cell + down * columns + side;
          if (
            (!down && !side) ||
            column + side < 0 ||
            column + side >= columns ||
            other < 0 ||
            other >= zones.length
          ) {
            continue;
          }
          const ahead = zones[other] === own ? 0 : zones[other];
          // 池や札の中へ入ったら、外へは出ない
          if (ahead < 0 || (zone && ahead !== zone)) {
            continue;
          }
          const step = down && side ? 1.45 : 1;
          const isTaken = used.has(other) && used.get(other) !== from;
          const total = cost + step * (isTaken ? 3 : 1);
          if (total < costs[other] - 0.001) {
            costs[other] = total;
            before[other] = cell;
            queue.add(total, other);
          }
        }
      }
    }
    for (const {to} of list) {
      const goal = stops.find((other) => other.id === to);
      const lake = ponds.find((other) => other.id === to);
      const end = goal
        ? toPool(goal)
        : {x: lake.box.x + lake.box.w / 2, y: lake.box.y + lake.box.h / 2};
      const cells = [];
      for (let cell = toCell(end); cell >= 0; cell = before[cell]) {
        cells.push(cell);
      }
      cells.reverse();
      const key = `${from}\n${to}`;
      if (!starts.includes(cells[0])) {
        // 囲まれていて道がなければ、まっすぐ結ぶ。滝は結ばない
        if (!isFall) {
          ways.set(key, [middle, end]);
        }
        continue;
      }
      const corners = cells.filter((cell, index) => {
        const [last, next] = [cells[index - 1], cells[index + 1]];
        return (
          index > 0 && index < cells.length - 1 && next - cell !== cell - last
        );
      });
      ways.set(key, [
        isFall ? toPoint(cells[0]) : middle,
        ...(stop ? [mouth] : []),
        ...corners.map(toPoint),
        end,
      ]);
      for (const cell of cells) {
        if (!zones[cell]) {
          for (const near of [cell, cell - 1, cell + 1]) {
            used.set(near, from);
          }
        }
      }
    }
  }
  return ways;
}

let lastKey = '';
/** @type {!Map<string, !Array<{x: number, y: number}>>} */
let lastWays = new Map();

/**
 * 人の画面の水を作る。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {{
 *   people: !Map<string, !Box>,
 *   tasks: !Map<string, !Box & {name: string}>,
 *   pairs: !Map<string, string>,
 *   toPondId: function(string): string,
 *   countBehind: function(string): number,
 *   isHolding: function(string): boolean,
 * }} shown isHolding は、しまった用事も入れて、その人の番のものがあるか。
 * @return {{river: *, leaning: !Set<string>}} leaning は、水たまりが右に付く札。
 */
export function buildRelay(
  state,
  view,
  {people, tasks, pairs, toPondId, countBehind, isHolding},
) {
  const mine = people.get('');
  const centerOf = (box) => box.y + box.h / 2;
  // 滝は今。今その番の人と、わたしへ落ちる。下にいる人の水は、わたしから渡ったもの
  const falls = [...people]
    .filter(
      ([name, box]) =>
        isHolding(name) && (!name || centerOf(box) < centerOf(mine)),
    )
    .map(([name]) => ({from: FALL, to: `@${name}`, isWet: true}));
  const edges = [
    ...falls,
    ...listHandovers(state, view, {people, tasks, pairs}),
  ];
  const highest = Math.min(
    ...[...people.values(), ...tasks.values()].map((box) => box.y),
  );
  const top = toFallTop(highest);
  const findBox = (id) =>
    id.startsWith('@') ? people.get(id.slice(1)) : tasks.get(id);
  const stops = [...tasks].map(([id, box]) => {
    const goes = edges.filter((edge) => edge.from === id);
    const comes = edges.filter((edge) => edge.to === id);
    const toward = goes.length
      ? goes.reduce((sum, {to}) => sum + centerOf(findBox(to)), 0) / goes.length
      : centerOf(box) * 2 - centerOf(findBox(comes[0]?.from ?? '@'));
    return {
      id,
      box,
      gate: core.isUnset(state, core.findItem(state, id))
        ? 'none'
        : getGate(state, view, core.findItem(state, id)),
      behind: countBehind(id),
      // 文字は外、水たまりはわたしのいる側
      isRight: box.x + box.w / 2 < mine.x + mine.w / 2 - 10,
      isUp: toward < centerOf(box) - 1,
    };
  });
  const ponds = [...people].map(([name, box]) => ({id: `@${name}`, box}));
  const key = JSON.stringify([ponds, stops, edges]);
  if (key !== lastKey) {
    lastWays = findWays(ponds, stops, edges);
    lastKey = key;
  }
  const toId = (id) => (id.startsWith('@') ? toPondId(id.slice(1)) : id);
  const blank = {
    node: null,
    more: [],
    behind: 0,
    isSea: false,
    isLoose: false,
    goal: '',
  };
  const pools = new Map();
  for (const {id, box} of ponds) {
    pools.set(toId(id), {
      ...blank,
      id: toId(id),
      gate: 'none',
      fill: isHolding(id.slice(1)) ? 1 : 0,
      wide: 1.62,
      x: box.x + box.w / 2,
      y: box.y + box.h / 2,
      r: box.h / 2 - 1,
    });
  }
  for (const stop of stops) {
    pools.set(stop.id, {
      ...blank,
      id: stop.id,
      gate: stop.gate,
      behind: stop.behind,
      fill: stop.gate === 'none' || stop.gate === 'off' ? 0 : 1,
      ...toPool(stop),
      r: Math.min(MOST_POOL, LEAST_POOL + 2.2 * Math.sqrt(stop.behind)),
      turn: stop.isUp ? Math.PI : 0,
    });
  }
  return {
    river: {
      pools,
      channels: edges.flatMap(({from, to, isWet}) => {
        const way = lastWays.get(`${from}\n${to}`);
        const isFall = from === FALL;
        return way
          ? [
              {
                from: isFall ? '' : toId(from),
                to: toId(to),
                when: 'relay',
                isWet,
                isOff: false,
                isFall,
                isFree: from.startsWith('@'),
                half: isWet ? 4 : 3.2,
                points: [],
                line: soften(way),
              },
            ]
          : [];
      }),
      lake: {left: -4000, right: 4000, top: 0},
      loose: null,
      hasCliff: true,
      top,
      tall: TALL,
    },
    leaning: new Set(stops.filter((stop) => stop.isRight).map(({id}) => id)),
  };
}
