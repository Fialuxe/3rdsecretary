/**
 * @fileoverview 水路の形。状態から、水たまり、水路、水門の場所と、水がどこまで来ているかを導く。
 * 画面の部品には触らない。描くのは water.js。形を決めた理由は docs/07-river.md にある。
 */

import * as core from './core.js';
import {
  buildPath,
  findSource,
  listGoals,
  orderRows,
  sinkGoals,
} from './path.js';

/** 段と段の間。水路がゆるく曲がれるだけ空ける。 */
const ROW_PITCH = 138;
/** 水たまりの右に、名前を書く分。 */
const NAME_ROOM = 140;
const LANE_ROOM = 44;
const BASIN_GAP = 64;
/** 湖の岸から、最初の水たまりまで。 */
const SHORE_GAP = 156;
/** 滝つぼ。水はここの1か所からだけ入る。 */
const SPRING_Y = -24;
/** 1本の水が、分かれる所。 */
const FORK_Y = 30;
/** 滝から横へ離れた流れを、どれだけ低い所から始めるか。枝が必ず下り坂になる。 */
const SLOPE = 0.42;
/** 初めに見せる流れの数。急ぐ順。残りは1つにまとめる。 */
const SHOWN_FLOWS = 3;
/** 1つの流れに始まりが多い時、そのまま見せる数。残りは1つにまとめる。 */
const SHOWN_STARTS = 2;
/** まとめた流れの番号。これを開くと、どこもまとめない。 */
export const EVERY_FLOW = 'flows:more';
/** 大きな流れに入れていないものの海の名前。 */
export const UNSORTED_NAME = 'まだ分けていない';
/** 海と海の間の、岬の幅。 */
export const CAPE_WIDTH = 96;
/** 用事が少なくても、海をこれより狭くしない。 */
const LEAST_SEA = 380;
const LEAST_RADIUS = 16;
const MOST_RADIUS = 34;
/** つながりのない用事を、1段にいくつ置くか。 */
const LOOSE_COLUMNS = 3;
const LOOSE_PITCH = LEAST_RADIUS * 2 + NAME_ROOM + 10;
/** 手前にこれだけの用事がある行き先を、海として大きく見せる。引いて作ったばかりの先は、小さいまま。 */
const SEA_FEEDERS = 3;
/** 岸からの用事の並びと、その下のゴールとの間。 */
const GOAL_GAP = 60;
/** これより上は崖と海。置いた用事がここへ入ると、見えず、触れなくなる。 */
export const LEAST_PLACE_Y = 78;
/** つながりのない用事の、列の横を下りる水と、水たまりの間。 */
const RILL_GAP = 30;
/** 滝の番号の頭。滝つぼの丸から線を引く時に使う。 */
export const FALL_ID = 'fall';
/**
 * 滝の番号から、大きな流れの番号を取り出す。分けていなければ空。
 * @param {string} id
 */
export const toFallSource = (id) => id.slice(FALL_ID.length + 1);
/**
 * 用事ではなく、滝の番号かどうか。
 * @param {string} id
 */
export const isFallId = (id) => id === FALL_ID || id.startsWith(`${FALL_ID}:`);

/**
 * 水門。だれの番で閉じているか。
 * mine: 本人が動かせる。pick: 本人がどちらかを選ぶ。ask: Museの推測に答える。
 * other: 相手の番。none: まだ水が来ていない。open: 通った。
 * @typedef {'mine'|'pick'|'ask'|'other'|'none'|'open'|'off'} Gate
 * @typedef {{
 *   id: string,
 *   node: ?core.Node,
 *   more: !Array<core.Node>,
 *   flows: number,
 *   gate: Gate,
 *   fill: number,
 *   behind: number,
 *   isSea: boolean,
 *   isLoose: boolean,
 *   goal: string,
 *   x: number,
 *   y: number,
 *   r: number,
 *   origin?: number,
 *   source?: string,
 * }} Pool origin は、入っている海の左端。fill は水の量（0〜1）。behind は、ここが開くのを先で待っている用事の数。flows は、まとめた流れの数。流れをまとめた所でなければ0。
 * @typedef {{
 *   from: string,
 *   to: string,
 *   when: string,
 *   isWet: boolean,
 *   isOff: boolean,
 *   half: number,
 *   points: !Array<{x: number, y: number}>,
 *   isFall?: boolean,
 *   after?: {key: string, part: number},
 *   line?: !Array<{x: number, y: number}>,
 * }} Channel from が空なら、滝から。滝になるのは1本だけで、ほかはそこから分かれる。after は、先に水が通る所。
 * @typedef {{id: string, title: string, left: number, right: number, origin: number, count: number, items: number}} Sea 1つの大きな流れ。count は流れの数、items はつながりのない用事の数。
 * @typedef {{
 *   seas: !Array<!Sea>,
 *   capes: !Array<number>,
 *   pools: !Map<string, !Pool>,
 *   channels: !Array<!Channel>,
 *   lake: {left: number, right: number, top: number},
 *   loose: ?{x: number, y: number, count: number},
 *   flows: {all: number, shown: number},
 * }} River seas は、大きな流れに分けていなければ空。capes は、海を分ける岬の真ん中。
 */

/**
 * 今日の朝の形に戻した状態を作る。今日終えたものを、その日のうちは同じ場所に残すため。
 * 次の日の朝、終わったものは湖に入る。
 * @param {!core.State} state
 * @param {string} day
 * @return {!core.State}
 */
function toMorning(state, day) {
  const nodes = state.nodes.map((n) =>
    n.done && n.doneAt === day ? {...n, done: false, result: ''} : n,
  );
  return {
    ...state,
    nodes,
    byId: new Map(nodes.map((n) => [n.id, n])),
    offs: undefined,
    arrivals: undefined,
  };
}

/**
 * だれの番で閉じている水門か。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!core.Node} node
 * @return {Gate}
 */
export function getGate(state, view, node) {
  const status = view.statuses.get(node.id);
  if (status === 'done') {
    return 'open';
  }
  if (status === 'off') {
    return 'off';
  }
  if (status === 'rest' || status === 'open' || status === 'goal') {
    return 'none';
  }
  if (view.asks.some((e) => e.item === node.id && e.kind !== 'make')) {
    return 'ask';
  }
  if (status === 'wait' || status === 'theirs' || status === 'unset') {
    return 'other';
  }
  return core.getDecisionOptions(state, node).length ? 'pick' : 'mine';
}

/**
 * 本人が今、動かせる水門かどうか。
 * @param gate
 */
export const isYours = (gate) =>
  gate === 'mine' || gate === 'pick' || gate === 'ask';

/**
 * 水路の全体を作る。大きな流れがあれば、それぞれに海と滝を1つずつ置き、横に並べる。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!Set<string>} opened まとめずに見せる水たまり。
 * @param {function(string): ?{x: number, y: number}} findPlace 本人が置いた場所。その海の左端から測る。
 * @return {!River}
 */
export function buildRiver(state, view, opened, findPlace) {
  const morning = toMorning(state, view.day);
  const morningView = core.buildView(morning, view.day);
  const {goals, alone} = listGoals(morning, morningView);
  const days = {state, view, morning, morningView};
  const sources = state.nodes.filter(core.isSource);
  if (!sources.length) {
    const basin = buildBasin(
      days,
      {goals, alone, foldId: EVERY_FLOW, tag: ''},
      opened,
      findPlace,
    );
    return {...basin, seas: [], capes: [], lake: toLake(basin.pools)};
  }
  /** @type {!Map<string, !Pool>} */
  const pools = new Map();
  /** @type {!Array<!Channel>} */
  const channels = [];
  /** @type {!Array<!Sea>} */
  const seas = [];
  const capes = [];
  const flows = {all: 0, shown: 0};
  let left = 0;
  for (const {id, title} of [...sources, {id: '', title: UNSORTED_NAME}]) {
    const mine = goals.filter((goal) => goal.source === id);
    const loners = alone.filter((n) => findSource(morning, n.id) === id);
    // まだ分けていないものがなければ、その海は要らない
    if (!id && !mine.length && !loners.length) {
      continue;
    }
    const basin = buildBasin(
      days,
      {
        goals: mine,
        alone: loners,
        foldId: `${EVERY_FLOW}:${id}`,
        tag: `:${id}`,
      },
      opened,
      findPlace,
    );
    const list = [...basin.pools.values()];
    const falls = basin.channels.filter((c) => c.isFall);
    const lefts = [
      ...list.map((p) => p.x - p.r - 24),
      ...falls.map((c) => c.points[0].x - 60),
    ];
    const rights = [
      ...list.map((p) => p.x + p.r + NAME_ROOM - 20),
      ...falls.map((c) => c.points[0].x + 60),
    ];
    // 用事の少ない海では、滝と用事を真ん中に寄せる
    const wide = Math.max(...rights) - Math.min(...lefts);
    const spare = Math.max(0, LEAST_SEA - wide) / 2;
    const start = Math.min(...lefts) - spare;
    const end = Math.max(...rights) + spare;
    if (seas.length) {
      capes.push(left - CAPE_WIDTH / 2);
    }
    const shift = left - start;
    const slide = (p) => ({...p, x: p.x + shift});
    for (const pool of list) {
      pools.set(pool.id, {...slide(pool), origin: shift, source: id});
    }
    for (const channel of basin.channels) {
      channels.push({
        ...channel,
        points: channel.points.map(slide),
        ...(channel.line ? {line: channel.line.map(slide)} : {}),
      });
    }
    seas.push({
      id,
      title,
      left,
      right: end + shift,
      origin: shift,
      count: mine.length,
      items: loners.length,
    });
    flows.all += basin.flows.all;
    flows.shown += basin.flows.shown;
    left = end + shift + CAPE_WIDTH;
  }
  return {
    pools,
    channels,
    seas,
    capes,
    loose: null,
    flows,
    lake: toLake(pools),
  };
}
/**
 * その横の位置にある海。岬の上なら、近い方。
 * @param {!River} river
 * @param {number} x
 * @return {?Sea}
 */
export const findSeaAt = (river, x) =>
  river.seas.toSorted(
    (a, b) =>
      Math.max(a.left - x, x - a.right) - Math.max(b.left - x, x - b.right),
  )[0] ?? null;
const toLake = (pools) => {
  const list = [...pools.values()];
  return {
    left: Math.min(0, ...list.map((p) => p.x - p.r)) - 6000,
    right: Math.max(360, ...list.map((p) => p.x + p.r + NAME_ROOM)) + 6000,
    top: -250,
  };
};
/**
 * 1つの海と滝から流れる水路を作る。左端を0とする。
 * @param {{state: !core.State, view: !core.View, morning: !core.State, morningView: !core.View}} days morning は、今日の朝の形。
 * @param {{goals: !Array<*>, alone: !Array<core.Node>, foldId: string, tag: string}} part foldId は、急がない流れをまとめた所の番号。tag は、ほかの滝と見分ける印。
 * @param {!Set<string>} opened
 * @param {function(string): ?{x: number, y: number}} findSaved
 */
function buildBasin(
  {state, view, morning, morningView},
  {goals, alone, foldId, tag},
  opened,
  findSaved,
) {
  // 前に海の上へ置いて触れなくなった用事も、土の上へ戻る
  const findPlace = (id) => {
    const placed = findSaved(id);
    return placed && {x: placed.x, y: Math.max(LEAST_PLACE_Y, placed.y)};
  };
  const isEvery = opened.has(EVERY_FLOW) || opened.has(foldId);
  const isTouched = (goal) =>
    goal.roots.some((id) =>
      [id, ...core.getDescendants(morning, id).map((n) => n.id)].some((x) =>
        opened.has(x),
      ),
    );
  // 今さわっている流れは、急がなくてもまとめない
  const isAll = isEvery || goals.length <= SHOWN_FLOWS + 1;
  const seenFlows = goals.filter(
    (goal, order) => isAll || order < SHOWN_FLOWS || isTouched(goal),
  );
  const folded = goals.filter((goal) => !seenFlows.includes(goal));
  // いちばん急ぐ流れを滝の真下に置き、続きを左右へ交互に並べる
  const inOrder = seenFlows.reduce(
    (list, goal, order) => (order % 2 ? [goal, ...list] : [...list, goal]),
    [],
  );
  /** @type {!Array<{key: string, heads: !Array<!Pool>, isMain: boolean, isRill?: boolean}>} */
  const inlets = [];
  /** 流れごとの並び。滝の場所が決まってから、高さを決める。 */
  const laid = [];
  /** @type {!Map<string, !Pool>} */
  const pools = new Map();
  /** @type {!Array<!Channel>} */
  const channels = [];
  let left = 0;
  const live = (node) => core.findItem(state, node.id) ?? node;
  const toPool = (stop, goal, behind, isSea = false) => {
    const node = stop.node && live(stop.node);
    const more = stop.more.map(live);
    const gates = (node ? [node] : more).map((n) => getGate(state, view, n));
    // まとめた水たまりは、本人の番のものが1つでもあれば、本人の番として見せる
    const gate =
      gates.find(isYours) ??
      gates.find((g) => g === 'other') ??
      (gates.every((g) => g === 'open' || g === 'off') ? gates[0] : 'none');
    return {
      id: stop.id,
      node,
      more,
      flows: 0,
      gate,
      fill: 0,
      behind,
      isSea,
      isLoose: false,
      goal,
      x: 0,
      y: 0,
      r: isSea
        ? 62
        : Math.min(MOST_RADIUS, LEAST_RADIUS + 5 * Math.sqrt(behind)),
    };
  };

  for (const goal of inOrder) {
    const path = buildPath(morning, morningView, goal.roots, opened);
    if (!isEvery && !opened.has(`starts:${goal.id}`)) {
      foldStarts(path, `starts:${goal.id}`, morning, morningView);
    }
    const next = Map.groupBy(path.steps, (e) => e.from);
    const before = Map.groupBy(path.steps, (e) => e.to);
    const feeders = new Set();
    const collect = (id) => {
      for (const {from} of before.get(id) ?? []) {
        if (!feeders.has(from)) {
          feeders.add(from);
          collect(from);
        }
      }
    };
    collect(goal.id);
    // ゴールが先にあれば、入れ物ではなく、それを行き先とする
    const findGoal = (id) => {
      const ahead = [id];
      for (const step of ahead) {
        const {node} = path.stops.get(step);
        if (node && core.isGoal(node)) {
          return step;
        }
        ahead.push(
          ...(next.get(step) ?? [])
            .map((e) => e.to)
            .filter((to) => !ahead.includes(to)),
        );
      }
      return goal.id;
    };
    const isFedGoal = (stop) =>
      !!stop.node && core.isGoal(stop.node) && before.has(stop.id);
    const hasGoal = [...path.stops.values()].some(isFedGoal);
    // 大きく見せるのは1種類だけ。ゴールがあれば、入れ物は小さいままにする
    const isSea = (stop) =>
      stop.isGoal && (hasGoal ? isFedGoal(stop) : feeders.size >= SEA_FEEDERS);
    const mine = [...path.stops.values()].map((stop) =>
      toPool(
        stop,
        findGoal(stop.id),
        countBehind(stop.id, next, path.stops, state, view),
        isSea(stop),
      ),
    );
    mine.forEach((p) => pools.set(p.id, p));
    const {rows, chains} = arrangeRows(path, before);
    const spots = spreadRows(rows, chains, pools);
    const all = [...spots.values()];
    const leftmost = Math.min(...all.map((s) => s.x - s.before));
    const rightmost = Math.max(...all.map((s) => s.x + s.after));
    for (const spot of all) {
      spot.x += left - leftmost;
    }
    left += rightmost - leftmost + BASIN_GAP;
    const heads = mine.filter(
      (p) => !before.has(p.id) && !(p.node && core.isGoal(p.node)),
    );
    laid.push({
      goal,
      mine,
      spots,
      chains,
      heads,
      middle: toMiddle(
        (heads.length ? heads : mine).map((p) => spots.get(p.id).x),
      ),
    });
  }

  const fallX = laid.find((x) => x.goal === seenFlows[0])?.middle ?? 0;
  // 横を通る枝が、どの始まりの上も越えられる高さまで下げる
  const toDrop = (xs) =>
    Math.max(0, Math.max(...xs.map((x) => Math.abs(x - fallX))) * SLOPE - 40);
  for (const {goal, mine, spots, chains, heads, middle} of laid) {
    const drop = toDrop([middle, ...heads.map((p) => spots.get(p.id).x)]);
    spots.forEach((spot) => {
      spot.y += drop;
    });
    for (const pool of mine) {
      const placed = findPlace(pool.id);
      const spot = spots.get(pool.id);
      pool.x = placed?.x ?? spot.x;
      pool.y = placed?.y ?? spot.y;
    }
    if (heads.length) {
      inlets.push({key: goal.id, heads, isMain: goal === seenFlows[0]});
    }
    for (const {step, chain} of chains) {
      const from = pools.get(step.from);
      const to = pools.get(step.to);
      const isChosen = !step.when || from.node?.result === step.when;
      channels.push({
        from: step.from,
        to: step.to,
        when: step.when,
        isWet: from.gate === 'open' && isChosen,
        isOff:
          to.gate === 'off' ||
          (from.gate === 'open' && !isChosen) ||
          from.gate === 'off',
        half: toHalf(to.behind),
        points: chain.map((id) => {
          const {x, y} = pools.get(id) ?? spots.get(id);
          return {x, y};
        }),
      });
    }
  }

  if (folded.length) {
    const inside = folded
      .flatMap((goal) => [
        ...buildPath(morning, morningView, goal.roots, opened).stops.values(),
      ])
      .flatMap((stop) => (stop.node ? [stop.node] : stop.more));
    const pool = {
      ...toPool({id: foldId, node: null, more: inside}, '', 0),
      flows: folded.length,
      r: MOST_RADIUS,
    };
    const placed = findPlace(pool.id);
    pool.x = placed?.x ?? left + pool.r + 8;
    pool.y = placed?.y ?? SHORE_GAP + toDrop([pool.x]);
    left += pool.r * 2 + NAME_ROOM;
    pools.set(pool.id, pool);
    inlets.push({key: pool.id, heads: [pool], isMain: false});
  }
  const loose = alone.length ? {x: left, y: 0, count: alone.length} : null;
  // つながりのないゴールも、用事の下に置く
  const loners = alone.filter((n) => !core.isGoal(n));
  const lonelyGoals = alone.filter(core.isGoal);
  const goalRow = Math.ceil(loners.length / LOOSE_COLUMNS);
  [...loners, ...lonelyGoals].forEach((node, order) => {
    const isEnd = core.isGoal(node);
    const index = isEnd
      ? order - loners.length + goalRow * LOOSE_COLUMNS
      : order;
    const stop = {id: node.id, node, more: [], isGoal: false};
    const pool = {...toPool(stop, '', 0), isLoose: true};
    const placed = findPlace(node.id);
    pool.x =
      placed?.x ??
      left + LEAST_RADIUS + RILL_GAP + (index % LOOSE_COLUMNS) * LOOSE_PITCH;
    pool.y =
      placed?.y ??
      SHORE_GAP +
        Math.floor(index / LOOSE_COLUMNS) * (ROW_PITCH * 0.82) +
        (isEnd ? GOAL_GAP : 0);
    pools.set(pool.id, pool);
    // ゴールへは、滝からでなく、手前の用事から水が行く
    if (!isEnd) {
      // 自分で置いた用事は、列から外れて、じかに水をもらう
      const key = placed ? `rill:${node.id}` : `rill:${index % LOOSE_COLUMNS}`;
      const rill = inlets.find((inlet) => inlet.key === key);
      if (rill) {
        rill.heads.push(pool);
      } else {
        inlets.push({key, heads: [pool], isMain: false, isRill: true});
      }
    }
  });
  if (!laid.length) {
    // 順番のある流れがなければ、真ん中の列を滝の真下に置く
    const rills = inlets.filter((inlet) => inlet.isRill);
    const middle = rills[Math.floor((rills.length - 1) / 2)];
    if (middle) {
      middle.isMain = true;
    }
  }
  channels.unshift(...joinInlets(inlets, tag));
  if (tag && !inlets.length) {
    // 名前を付けた流れは、用事がまだなくても、滝がある
    const x = LEAST_SEA / 2;
    channels.push({
      from: '',
      to: '',
      when: `${FALL_ID}${tag}`,
      isWet: true,
      isOff: false,
      isFall: true,
      half: 9,
      points: [
        {x, y: SPRING_Y},
        {x, y: FORK_Y + 6},
      ],
    });
  }

  const inputs = Map.groupBy(channels, (c) => c.to);
  for (const pool of pools.values()) {
    const into = inputs.get(pool.id) ?? [];
    const kids = pool.node
      ? core
          .getChildren(state, pool.id)
          .filter((n) => !['habit', 'wish', 'block', 'source'].includes(n.kind))
      : [];
    const came = into.length
      ? into.filter((c) => c.isWet).length / into.length
      : 0;
    const inside = kids.length
      ? kids.filter((n) => core.isClosed(state, n)).length / kids.length
      : 0;
    pool.fill =
      pool.gate === 'open'
        ? pool.isSea
          ? 1
          : 0.72
        : pool.gate === 'off'
          ? 0
          : pool.gate === 'none'
            ? Math.max(came, inside) * 0.7
            : 1;
  }
  return {
    pools,
    channels,
    loose,
    flows: {all: goals.length, shown: seenFlows.length},
  };
}
const toMiddle = (list) => list.reduce((t, x) => t + x, 0) / list.length;
/**
 * 1本の滝から、水を分ける。急ぐ流れへはまっすぐ、ほかへは左右1本ずつの枝から下ろす。どこも上から下へ向ける。
 * 滝は、流れが多いほど太い。並行している量は、本数ではなく太さと言葉で伝える。
 * @param {!Array<{key: string, heads: !Array<!Pool>, isMain: boolean, isRill?: boolean}>} inlets isRill は、つながりのない用事の1列。
 * @param {string} tag ほかの滝と見分ける印。
 * @return {!Array<!Channel>}
 */
function joinInlets(inlets, tag) {
  if (!inlets.length) {
    return [];
  }
  const isWet = (pool) => pool.gate !== 'none' && pool.gate !== 'off';
  const spots = inlets.map(({key, heads, isMain, isRill}) => ({
    key,
    heads,
    isMain,
    isRow: !!isRill && heads.length > 1,
    x:
      isRill && heads.length > 1
        ? heads[0].x - RILL_GAP
        : toMiddle(heads.map((p) => p.x)),
    top: Math.min(...heads.map((p) => p.y - p.r)) - 26,
    isWet: heads.some(isWet),
  }));
  const main = spots.find((spot) => spot.isMain) ?? spots[0];
  // 本人が岸の近くに置いた用事にも、水は上から入る
  const fork = {x: main.x, y: Math.min(FORK_Y, main.top)};
  const toChannel = (to, when, points, half, wet, more = {}) => ({
    from: '',
    to,
    when,
    isWet: wet,
    isOff: false,
    isFall: false,
    half,
    points,
    ...more,
  });
  // 縦に並んだ用事へは、列の横を下りる1本から、順に水を分ける
  const pourRow = ({key, heads, x}, start, after) => {
    const name = `${key}${tag}`;
    const last = Math.max(...heads.map((p) => p.y)) - RILL_GAP;
    const long = Math.max(1, last - start.y);
    const isAnyWet = heads.some(isWet);
    return [
      toChannel(
        '',
        name,
        [start, {x, y: last}],
        5 + Math.min(3, heads.length / 3),
        isAnyWet,
        {after},
      ),
      ...heads.map((pool) => {
        const y = pool.y - RILL_GAP;
        return toChannel(
          pool.id,
          '',
          [
            {x, y},
            {x: pool.x, y: pool.y},
          ],
          4,
          isWet(pool),
          {
            after: {
              key: `||${name}`,
              part: Math.min(0.96, Math.max(0.05, (y - start.y) / long)),
            },
          },
        );
      }),
    ];
  };
  const pour = (spot, start, after) =>
    spot.isRow
      ? pourRow(spot, start, after)
      : pourEach(spot.heads, start, after);
  const pourEach = (heads, start, after) =>
    heads.map((pool) =>
      toChannel(
        pool.id,
        '',
        [start, {x: pool.x, y: pool.y}],
        toHalf(pool.behind),
        isWet(pool),
        {after},
      ),
    );
  const wetCount = spots.filter((spot) => spot.isWet).length;
  const out = [
    toChannel(
      '',
      `${FALL_ID}${tag}`,
      [
        {x: fork.x, y: SPRING_Y},
        {x: fork.x, y: fork.y + 6},
      ],
      9 + Math.min(9, 1.6 * wetCount),
      wetCount > 0,
      {isFall: true},
    ),
    ...pour(main, fork, {key: `||${FALL_ID}${tag}`, part: 0.92}),
  ];
  for (const side of [-1, 1]) {
    const along = spots
      .filter((spot) => spot !== main && (spot.x < fork.x ? -1 : 1) === side)
      .map((spot) => ({...spot, far: Math.max(1, Math.abs(spot.x - fork.x))}))
      .toSorted((a, b) => a.far - b.far);
    if (!along.length) {
      continue;
    }
    const slope = Math.max(
      0.02,
      Math.min(SLOPE, ...along.map(({top, far}) => (top - fork.y) / far)),
    );
    const longest = along.at(-1).far;
    const toPoint = (far) => ({
      x: fork.x + side * far,
      y: fork.y + slope * far,
    });
    const count = Math.max(2, Math.ceil(longest / 16));
    const wet = along.filter((spot) => spot.isWet);
    const name = `${side < 0 ? 'left' : 'right'}${tag}`;
    out.push(
      toChannel(
        '',
        name,
        [fork, toPoint(longest)],
        5 + Math.min(6, 1.4 * wet.length),
        wet.length > 0,
        {
          after: {key: `||${FALL_ID}${tag}`, part: 0.92},
          line: Array.from({length: count + 1}, (_, index) => {
            const {x, y} = toPoint((longest * index) / count);
            // 定規で引いた線に見えないように、少しだけうねらせる
            return {x, y: y + Math.sin(x / 41) * 3.4};
          }),
        },
      ),
      ...along.flatMap((spot) =>
        pour(spot, toPoint(spot.far), {
          key: `||${name}`,
          part: Math.min(0.96, spot.far / longest),
        }),
      ),
    );
  }
  return out;
}
/**
 * 1つの流れに始まりが多い時、急ぐ順の初めだけを残し、残りを1つにまとめる。先への線は残す。
 * 道を選ぶ所は、選ぶと先が変わるので、まとめない。
 * @param {!import('./path.js').Path} path 書き換える。
 * @param {string} id まとめた所の番号。
 * @param {!core.State} state
 * @param {!core.View} view
 */
function foldStarts(path, id, state, view) {
  const {stops, steps} = path;
  const reached = new Set(steps.map((e) => e.to));
  const forks = new Set(steps.filter((e) => e.when).map((e) => e.from));
  const starts = [...stops.values()].filter(
    (s) => !reached.has(s.id) && !(s.node && core.isGoal(s.node)),
  );
  const plain = starts.filter((s) => s.node && !forks.has(s.id));
  const kept = Math.max(0, SHOWN_STARTS - (starts.length - plain.length));
  if (starts.length <= SHOWN_STARTS + 1 || plain.length - kept < 2) {
    return;
  }
  const weigh = ({node}) =>
    (node.top ? -1e6 : 0) +
    (isYours(getGate(state, view, node)) ? 0 : 1e5) +
    (core.findNearestDue(state, node, view.day)?.left ?? 1e4);
  const rest = plain.toSorted((a, b) => weigh(a) - weigh(b)).slice(kept);
  const gone = new Set(rest.map((s) => s.id));
  stops.set(id, {
    id,
    node: null,
    more: rest.map((s) => s.node),
    status: 'more',
    isGoal: false,
  });
  gone.forEach((x) => stops.delete(x));
  const drawn = new Set();
  path.steps = steps
    .map((e) => (gone.has(e.from) ? {...e, from: id} : e))
    .filter((e) => {
      const key = `${e.from}|${e.to}|${e.when}`;
      return !drawn.has(key) && drawn.add(key);
    });
}
const toHalf = (behind) => 4 + Math.min(7, 1.5 * Math.sqrt(behind));

/**
 * ここが開くのを、先で待っている用事を数える。
 * @param id
 * @param next
 * @param stops
 * @param state
 * @param view
 */
function countBehind(id, next, stops, state, view) {
  const seen = new Set();
  const walk = (at) => {
    for (const {to} of next.get(at) ?? []) {
      if (!seen.has(to)) {
        seen.add(to);
        walk(to);
      }
    }
  };
  walk(id);
  return [...seen]
    .flatMap((x) => stops.get(x).node ?? stops.get(x).more)
    .filter(
      (n) =>
        !core.isGoal(n) && !['done', 'off'].includes(view.statuses.get(n.id)),
    ).length;
}

/**
 * 段を決め、段をまたぐ水路の通り道を足して、交差が少ない並びにする。
 * @param path
 * @param before
 */
function arrangeRows(path, before) {
  const depth = new Map();
  const measure = (id) => {
    if (!depth.has(id)) {
      depth.set(
        id,
        Math.max(-1, ...(before.get(id) ?? []).map((e) => measure(e.from))) + 1,
      );
    }
    return depth.get(id);
  };
  [...path.stops.keys()].forEach(measure);
  sinkGoals(depth, path.stops);
  /** @type {!Array<!Array<string>>} */
  const rows = Array.from({length: Math.max(...depth.values()) + 1}, () => []);
  for (const [id, row] of depth) {
    rows[row].push(id);
  }
  const links = new Set();
  const chains = path.steps.map((step) => {
    const chain = [step.from];
    for (let r = depth.get(step.from) + 1; r < depth.get(step.to); r++) {
      // 同じ所へ向かう水路は、途中で1本に合わさる
      const lane = `lane:${r}:${step.to}`;
      if (!rows[r].includes(lane)) {
        rows[r].push(lane);
      }
      chain.push(lane);
    }
    chain.push(step.to);
    chain.slice(1).forEach((to, i) => links.add(`${chain[i]}\n${to}`));
    return {step, chain};
  });
  const pairs = [...links].map((x) => x.split('\n'));
  orderRows(rows, pairs);
  return {rows, chains, pairs};
}

/**
 * 横の位置を決める。前後の真上か真下へ寄せて、水路をまっすぐに近づける。
 * @param rows
 * @param chains
 * @param pools
 */
function spreadRows(rows, chains, pools) {
  const spots = new Map();
  const near = new Map();
  const join = (a, b) => near.set(a, [...(near.get(a) ?? []), b]);
  for (const {chain} of chains) {
    chain.slice(1).forEach((to, i) => {
      join(chain[i], to);
      join(to, chain[i]);
    });
  }
  rows.forEach((row, level) => {
    let x = 0;
    for (const id of row) {
      const pool = pools.get(id);
      const before = pool ? (pool.isSea ? 112 : pool.r + 8) : LANE_ROOM / 2;
      const after = pool
        ? pool.isSea
          ? 112
          : pool.r + NAME_ROOM
        : LANE_ROOM / 2;
      x += before;
      spots.set(id, {
        x,
        // 同じ段でも高さを少しずらす。罫線の表ではなく、地形に見せる
        y:
          SHORE_GAP +
          level * ROW_PITCH +
          (pool?.isSea ? 20 : toJitter(id) * 14),
        before,
        after,
      });
      x += after;
    }
  });
  for (let turn = 0; turn < 24; turn++) {
    for (const row of turn % 2 ? rows : rows.toReversed()) {
      const wanted = row.map((id) => {
        const xs = (near.get(id) ?? []).map((k) => spots.get(k).x);
        return xs.length
          ? xs.reduce((t, v) => t + v, 0) / xs.length
          : spots.get(id).x;
      });
      settleRow(row, wanted, spots);
    }
  }
  return spots;
}
/**
 * 望む場所にできるだけ近く、重ならないように並べる。重なる組は、まとめて真ん中へ寄せる。
 * @param row
 * @param wanted
 * @param spots
 */
function settleRow(row, wanted, spots) {
  const groups = [];
  row.forEach((id, index) => {
    const {before, after} = spots.get(id);
    let group = {
      ids: [id],
      offsets: [0],
      at: wanted[index],
      sum: wanted[index],
      before,
      after,
    };
    let last = groups.at(-1);
    while (last && last.at + last.after > group.at - group.before) {
      const shift = last.after + group.before;
      const offsets = [...last.offsets, ...group.offsets.map((o) => o + shift)];
      const sum = last.sum + group.sum - shift * group.ids.length;
      const ids = [...last.ids, ...group.ids];
      group = {
        ids,
        offsets,
        sum,
        at: sum / ids.length,
        before: last.before,
        after: shift + group.after,
      };
      groups.pop();
      last = groups.at(-1);
    }
    groups.push(group);
  });
  for (const group of groups) {
    group.ids.forEach((id, i) => {
      spots.get(id).x = group.at + group.offsets[i];
    });
  }
}
/**
 * 番号から決まる、-1〜1の数。同じ用事は、いつ見ても同じ形になる。
 * @param {string} text
 * @param {number=} salt
 * @return {number}
 */
export function toJitter(text, salt = 7) {
  let hash = 2166136261 ^ salt;
  for (const char of text) {
    hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  }
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0x5bd1e995);
  return (((hash ^ (hash >>> 15)) >>> 0) / 4294967295) * 2 - 1;
}

/**
 * 本人の番の水門を、開けると先がよく動く順に並べる。締切が近いものは前に出す。
 * @param {!River} river
 * @param {!core.State} state
 * @param {string} day
 * @param {function(Gate): boolean=} isWanted
 * @return {!Array<!Pool>}
 */
export function listGates(river, state, day, isWanted = isYours) {
  const weigh = (pool) => {
    const nodes = pool.node ? [pool.node] : pool.more;
    const left = Math.min(
      99,
      ...nodes.map((n) => core.findNearestDue(state, n, day)?.left ?? 99),
    );
    return (
      (nodes.some((n) => n.top) ? 1000 : 0) +
      (left <= 1 ? 100 : left <= 7 ? 5 : 0) +
      pool.behind
    );
  };
  return [...river.pools.values()]
    .filter((p) => isWanted(p.gate))
    .toSorted((a, b) => weigh(b) - weigh(a) || a.x - b.x || a.y - b.y);
}

/**
 * だれかの番の水門が、いくつあるか。まとめた所の中も数えるので、開いても閉じても変わらない。
 * @param {!River} river
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {function(Gate): boolean=} isWanted
 * @return {number}
 */
export const countGates = (river, state, view, isWanted = isYours) =>
  [...river.pools.values()]
    .flatMap((pool) => (pool.node ? [pool.node] : pool.more))
    .filter((n) => isWanted(getGate(state, view, n))).length;

/**
 * ここが開くと、すぐ水が来る所。ほかにも待つものがある所は入れない。
 * @param {!River} river
 * @param {string} id
 * @return {!Array<!Pool>}
 */
export const listOpenedBy = (river, id) =>
  river.channels
    .filter((c) => c.from === id && !c.isOff)
    .filter((c) =>
      river.channels.every(
        (o) => o.to !== c.to || o.from === id || o.isWet || o.isOff,
      ),
    )
    .map((c) => river.pools.get(c.to));
