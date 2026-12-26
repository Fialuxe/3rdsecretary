/**
 * @fileoverview 道すじ。縦がいつ、横がだれの有向グラフにする。上が今日で、下へ行くほど先。
 * 形を決めた理由は docs/05-path.md にある。画面の部品には触らず、状態から位置と線だけを導く。
 */

import * as core from './core.js';

/** 同じ所から来て同じ所へ行く項目を、いくつまで並べるか。残りは1つにまとめる。 */
const SHOWN_ALIKE = 3;
const ROW_GAP = 40;
const BAND_HEIGHT = 58;
const LANE_GAP = 6;
const COLUMN_GAP = 14;
const LANE_WIDTH = 14;
/**
 * @typedef {{
 *   id: string,
 *   node: ?core.Node,
 *   more: !Array<core.Node>,
 *   status: string,
 *   isGoal: boolean,
 *   people: !Array<string>,
 *   isMine: boolean,
 *   band: number,
 * }} Stop 道すじの1つの点。more は、1つにまとめた項目。
 * @typedef {{from: string, to: string, when: string, isMain: boolean}} Step
 * @typedef {{stops: !Map<string, !Stop>, steps: !Array<!Step>, done: number}} Path
 */
/**
 * 道すじに出す項目かどうか。習慣、いつか、使えない時間は、終わって先へ進むものではない。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @return {boolean}
 */
const isOnPath = (state, node) =>
  !['habit', 'wish', 'block'].includes(node.kind) &&
  !core.isClosed(state, node);
/**
 * つながっているものを1組にして、行き先ごとに分ける。
 * @param {!core.State} state
 * @param {!core.View} view
 * @return {{goals: !Array<{id: string, title: string, roots: !Array<string>, left: ?number}>, alone: !Array<core.Node>}}
 *     alone は、どこにもつながっていない項目。
 */
export function listGoals(state, view) {
  const roots = state.nodes.filter((n) => !n.in && isOnPath(state, n));
  const group = new Map(roots.map((n) => [n.id, n.id]));
  const top = (id) => core.getAncestors(state, id).at(-1)?.id ?? id;
  const find = (id) => (group.get(id) === id ? id : find(group.get(id)));
  const leaving = new Set();
  const linked = new Set();
  for (const link of state.links) {
    const from = top(link.from);
    const to = top(link.to);
    if (from !== to && group.has(from) && group.has(to)) {
      group.set(find(from), find(to));
      leaving.add(from);
      linked.add(from).add(to);
    }
  }
  const members = new Map();
  for (const root of roots) {
    const key = find(root.id);
    members.set(key, [...(members.get(key) ?? []), root]);
  }
  const goals = [];
  const alone = [];
  for (const linkedRoots of members.values()) {
    if (
      linkedRoots.length === 1 &&
      !linked.has(linkedRoots[0].id) &&
      !core
        .getChildren(state, linkedRoots[0].id)
        .some((n) => isOnPath(state, n))
    ) {
      alone.push(linkedRoots[0]);
      continue;
    }
    const end =
      linkedRoots.find((n) => !leaving.has(n.id)) ?? linkedRoots.at(-1);
    const lefts = linkedRoots
      .map((n) => core.findNearestDue(state, n, view.day)?.left)
      .filter((x) => x !== undefined);
    goals.push({
      id: end.id,
      title: end.title,
      roots: linkedRoots.map((n) => n.id),
      left: lefts.length ? Math.min(...lefts) : null,
    });
  }
  goals.sort((a, b) => (a.left ?? 1e6) - (b.left ?? 1e6));
  return {goals, alone};
}
/**
 * 項目の順番と、入れ物の中と外を、1つの有向グラフにする。
 * 中のものが全部終わると入れ物が終わるので、中から入れ物へも線を引く。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!Array<string>} roots
 * @param {!Set<string>=} opened まとめずに全部見せる点の番号。
 * @return {!Path}
 */
export function buildPath(state, view, roots, opened = new Set()) {
  const all = roots.flatMap((id) => [
    core.findItem(state, id),
    ...core.getDescendants(state, id),
  ]);
  const nodes = all.filter(
    (n) =>
      isOnPath(state, n) &&
      core.getAncestors(state, n.id).every((p) => isOnPath(state, p)),
  );
  const has = new Set(nodes.map((n) => n.id));
  const kidsOf = (id) => nodes.filter((n) => n.in === id);
  const isInside = (id, box) =>
    id === box || core.getAncestors(state, id).some((p) => p.id === box);
  /** @type {!Array<{from: string, to: string, when: string}>} */
  let raw = [];
  // 入れ物に入る線は、その中で最初に手を付けるものへ届ける
  const deliver = (from, to, when) => {
    const kids = kidsOf(to);
    const first = kids.filter(
      (k) =>
        !state.links.some(
          (l) =>
            isInside(l.to, k.id) &&
            has.has(l.from) &&
            !isInside(l.from, k.id) &&
            isInside(l.from, to),
        ),
    );
    if (!first.length) {
      raw.push({from, to, when});
    } else {
      first.forEach((k) => deliver(from, k.id, when));
    }
  };
  for (const l of state.links) {
    if (has.has(l.from) && has.has(l.to)) {
      deliver(l.from, l.to, l.when ?? '');
    }
  }
  for (const n of nodes) {
    if (n.in && has.has(n.in)) {
      raw.push({from: n.id, to: n.in, when: ''});
    }
  }
  raw = dropCycles(nodes, raw);
  raw = dropShortcuts(raw);
  const stops = new Map(
    nodes.map((n) => [
      n.id,
      {
        id: n.id,
        node: n,
        more: [],
        status: view.statuses.get(n.id),
        isGoal:
          raw.some((e) => e.to === n.id) && !raw.some((e) => e.from === n.id),
        ...locate(state, view, n),
      },
    ]),
  );
  raw = foldAlike(state, view, stops, raw, opened);
  const main = findLongest([...stops.keys()], raw);
  return {
    stops,
    steps: raw.map((e) => ({...e, isMain: main.has(`${e.from}|${e.to}`)})),
    done: all.filter(
      (n) =>
        n.done &&
        !core.getChildren(state, n.id).length &&
        !['habit', 'wish', 'block'].includes(n.kind),
    ).length,
  };
}
/**
 * 回って戻る線を外す。
 * @param {!Array<core.Node>} nodes
 * @param {!Array<*>} edges
 * @return {!Array<*>}
 */
function dropCycles(nodes, edges) {
  const kept = [];
  const marks = new Map();
  const visit = (id) => {
    marks.set(id, 'open');
    for (const e of edges.filter((x) => x.from === id)) {
      if (marks.get(e.to) === 'open') {
        continue;
      }
      kept.push(e);
      if (!marks.has(e.to)) {
        visit(e.to);
      }
    }
    marks.set(id, 'shut');
  };
  nodes.forEach((n) => marks.has(n.id) || visit(n.id));
  return kept;
}
/**
 * ほかの道で分かる線と、同じ線の2本目を外す。線が減るほど交差も減る。
 * @param {!Array<*>} edges
 * @return {!Array<*>}
 */
function dropShortcuts(edges) {
  const next = Map.groupBy(edges, (e) => e.from);
  const reaches = (from, to, seen = new Set()) =>
    from === to ||
    (next.get(from) ?? []).some(
      (e) => !seen.has(e.to) && (seen.add(e.to), reaches(e.to, to, seen)),
    );
  const seen = new Set();
  return edges.filter((edge) => {
    const key = `${edge.from}|${edge.to}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return (
      !!edge.when ||
      !next
        .get(edge.from)
        .some((other) => other.to !== edge.to && reaches(other.to, edge.to))
    );
  });
}
/**
 * 同じ所から来て同じ所へ行く項目が多い時、急ぐ順の初めだけを残し、残りを1つにまとめる。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!Map<string, !Stop>} stops
 * @param {!Array<*>} edges
 * @param {!Set<string>} opened
 * @return {!Array<*>}
 */
function foldAlike(state, view, stops, edges, opened) {
  const inputs = Map.groupBy(edges, (e) => e.to);
  const outputs = Map.groupBy(edges, (e) => e.from);
  const describe = (list, side) =>
    (list ?? [])
      .map((e) => `${e[side]}:${e.when}`)
      .sort()
      .join();
  const alike = Map.groupBy(
    [...stops.values()].filter((s) => !s.isGoal),
    (s) =>
      `${s.band}|${s.isMine ? '' : s.people.join()}|${describe(inputs.get(s.id), 'from')}>${describe(outputs.get(s.id), 'to')}`,
  );
  const urgency = (s) =>
    (s.node.top ? -1e6 : 0) +
    (['ready', 'wait', 'open', 'check'].includes(s.status) ? 0 : 1e5) +
    (core.findNearestDue(state, s.node, view.day)?.left ?? 1e4);
  let left = edges;
  for (const [key, group] of alike) {
    const id = `more:${key}`;
    // 中を持つ項目は、まとめると中の線の行き先が消える
    const plain = group.filter((s) => !inputs.has(s.id) || !hasKids(state, s));
    if (plain.length <= SHOWN_ALIKE + 1 || opened.has(id)) {
      continue;
    }
    const rest = plain
      .sort((a, b) => urgency(a) - urgency(b))
      .slice(SHOWN_ALIKE);
    const gone = new Set(rest.map((s) => s.id));
    const sample = rest[0].id;
    stops.set(id, {
      id,
      node: null,
      more: rest.map((s) => s.node),
      status: 'more',
      isGoal: false,
      people: [...new Set(rest.flatMap((s) => s.people))],
      isMine: rest[0].isMine,
      band: rest[0].band,
    });
    gone.forEach((x) => stops.delete(x));
    left = left.flatMap((e) =>
      e.from === sample
        ? [{...e, from: id}]
        : e.to === sample
          ? [{...e, to: id}]
          : gone.has(e.from) || gone.has(e.to)
            ? []
            : [e],
    );
  }
  return left;
}
const hasKids = (state, stop) =>
  core.getChildren(state, stop.id).some((n) => isOnPath(state, n));
/**
 * 残りの段がいちばん多い道を選ぶ。かかる日数は記録にないので、段の数で比べる。
 * @param {!Array<string>} ids
 * @param {!Array<*>} edges
 * @return {!Set<string>} 「元|先」の集まり。
 */
function findLongest(ids, edges) {
  const next = Map.groupBy(edges, (e) => e.from);
  const depth = new Map();
  const measure = (id) => {
    if (!depth.has(id)) {
      depth.set(
        id,
        Math.max(0, ...(next.get(id) ?? []).map((e) => measure(e.to) + 1)),
      );
    }
    return depth.get(id);
  };
  let current = ids.toSorted((a, b) => measure(b) - measure(a))[0];
  const out = new Set();
  while (next.has(current)) {
    const step = next
      .get(current)
      .toSorted((a, b) => measure(b.to) - measure(a.to))[0];
    out.add(`${current}|${step.to}`);
    current = step.to;
  }
  // 1段だけの道を太くしても、選んだ意味がない
  return out.size > 1 ? out : new Set();
}
/**
 * ある点の、前と先を全部集める。
 * @param {!Path} path
 * @param {string} id
 * @return {!Set<string>}
 */
export function traceStop(path, id) {
  const out = new Set([id]);
  const walk = (at, side, other) => {
    for (const e of path.steps) {
      if (e[side] === at && !out.has(e[other])) {
        out.add(e[other]);
        walk(e[other], side, other);
      }
    }
  };
  walk(id, 'from', 'to');
  walk(id, 'to', 'from');
  return out;
}
/** 時間の帯。初めの数字は、今日から何日先までか。 */
const BANDS = [
  [0, '今日'],
  [7, '7日以内'],
  [14, '2週間以内'],
  [31, '1か月以内'],
  [1e6, 'その先'],
  [Infinity, '日付なし'],
];
/**
 * 点が、だれの番で、いつごろのものかを導く。
 * 日付のない項目は、先にある締切の帯に入れる。その締切に間に合わせるものだから。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!core.Node} node
 * @return {{people: !Array<string>, isMine: boolean, band: number}}
 */
function locate(state, view, node) {
  const owner = core.getAssignee(state, node);
  const isWait = node.kind === 'wait';
  const people = isWait
    ? core.splitOwners(node.who || '相手')
    : core
        .splitOwners(owner.text)
        .concat(core.splitOwners(node.who))
        .filter((name) => !core.isMe(state.me, name) && name !== '未定');
  const left = core.findNearestDue(state, node, view.day)?.left ?? Infinity;
  return {
    people: [...new Set(people)],
    isMine: !isWait && owner.side !== 'theirs',
    band: BANDS.findIndex(([days]) => left <= days),
  };
}
/**
 * 出ている人と、関わる項目の数を、多い順に返す。
 * @param {!Path} path
 * @return {!Array<{name: string, count: number}>}
 */
export function listPeople(path) {
  const counts = new Map();
  for (const stop of path.stops.values()) {
    for (const name of stop.people) {
      counts.set(name, (counts.get(name) ?? 0) + Math.max(1, stop.more.length));
    }
  }
  return [...counts]
    .map(([name, count]) => ({name, count}))
    .sort((a, b) => b.count - a.count);
}
/**
 * 縦の列を決める。左端はいつも自分。広い画面では、よく出る人に1列ずつ割り当てる。
 * @param {!Path} path
 * @param {number} width
 * @return {!Array<{name: string, people: ?Array<string>, x: number, w: number, slots: number}>}
 */
function assignColumns(path, width) {
  const others = [
    ...new Set(
      [...path.stops.values()]
        .filter((s) => !s.isMine)
        .flatMap((s) => s.people[0]),
    ),
  ];
  const isWide = width >= 720;
  const order = listPeople(path)
    .map((p) => p.name)
    .filter((name) => others.includes(name));
  const own = isWide ? order.slice(0, order.length > 3 ? 2 : 3) : [];
  const rest = order.filter((name) => !own.includes(name));
  const lanes = [
    ...own.map((name) => ({name, people: [name]})),
    ...(rest.length
      ? [{name: rest.length === 1 ? rest[0] : 'ほかの人', people: rest}]
      : []),
  ];
  const gap = COLUMN_GAP * 2;
  const side = lanes.length
    ? isWide
      ? Math.min(230, (width * 0.6) / lanes.length - gap)
      : width * 0.42
    : 0;
  const mine = width - lanes.length * (side + (isWide ? gap : COLUMN_GAP));
  return [
    {
      name: 'わたし',
      people: null,
      x: 0,
      w: mine,
      slots: Math.max(1, Math.min(3, Math.floor((mine + COLUMN_GAP) / 150))),
    },
    ...lanes.map((lane, index) => ({
      ...lane,
      x: width - (lanes.length - index) * (side + gap) + gap,
      w: side,
      slots: 1,
    })),
  ];
}
/**
 * 点の置き場所と、線の形を決める。横はだれ、縦はいつ。横幅に必ず収め、縦にだけ伸ばす。
 * @param {!Path} path
 * @param {number} width
 * @param {function(!Stop, number): number} measure 点と幅から、高さを返す。
 * @return {{
 *   spots: !Map<string, {x: number, y: number, w: number, h: number}>,
 *   lines: !Array<*>,
 *   bands: !Array<{index: number, name: string, days: number, y: number}>,
 *   columns: !Array<{name: string, x: number, w: number}>,
 *   height: number,
 *   crossings: number,
 * }}
 */
export function layoutPath(path, width, measure) {
  const columns = assignColumns(path, width);
  const columnOf = (id) => {
    const stop = path.stops.get(id);
    return !stop || stop.isMine
      ? 0
      : columns.findIndex((c) => c.people?.includes(stop.people[0]));
  };
  const rowOf = assignRows(path, columns, columnOf);
  const last = Math.max(0, ...rowOf.values());
  // 段をまたぐ線は、行き先が同じなら1本の通り道にまとめる
  /** @type {!Array<!Array<string>>} */
  const rows = Array.from({length: last + 1}, () => []);
  for (const [id, row] of rowOf) {
    rows[row].push(id);
  }
  const bandOf = rows.map((row) => path.stops.get(row[0]).band);
  const links = new Set();
  const chains = path.steps.map((step) => {
    const chain = [step.from];
    for (let r = rowOf.get(step.from) + 1; r < rowOf.get(step.to); r++) {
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
  // 通り道は、自分の列を通す。ほかの人の札の幅を削らない
  const crossings = orderRows(rows, pairs, columnOf);
  const {spots, bands} = placeRows(
    path,
    {rows, bandOf, columns, columnOf},
    measure,
  );
  const mainSpots = path.steps
    .filter((e) => e.isMain && !columnOf(e.from))
    .map((e) => spots.get(e.from));
  const mainX = mainSpots.length
    ? Math.min(...mainSpots.map((spot) => spot.x + spot.w / 2))
    : null;
  const lines = [];
  const drawn = new Set();
  for (const {step, chain} of chains) {
    chain.slice(1).forEach((to, index) => {
      const from = chain[index];
      const key = `${from}\n${to}`;
      if (drawn.has(key) && !step.when) {
        return;
      }
      drawn.add(key);
      const isMain = chains.some(
        (c) =>
          c.step.isMain &&
          c.chain.some((x, k) => x === from && c.chain[k + 1] === to),
      );
      const isEnd = index === chain.length - 2;
      const source = spots.get(from);
      const target = spots.get(to);
      const [startX, endX] = findPorts(source, target, isMain ? mainX : null);
      const endY = target.y - (isEnd ? 9 : 0);
      lines.push({
        step: {...step, isMain},
        isEnd,
        d: drawRibbon(
          startX,
          source.y + source.h,
          endX,
          endY,
          index ? 4 : isMain ? 13 : 9,
          isMain ? 5 : 4,
        ),
        passing: index ? `M${startX} ${source.y}V${source.y + source.h}` : '',
        tipX: endX,
        tipY: target.y - 1,
        labelX: endX,
        labelY: endY - 14,
      });
    });
  }
  return {
    spots,
    lines,
    bands,
    columns,
    height: Math.max(0, ...[...spots.values()].map((s) => s.y + s.h)),
    crossings,
  };
}
/**
 * 何段目に置くかを決める。時間の帯の順、その中では手を付ける順に並べる。
 * 前のものの日付は、先のものより遅くならないので、線はいつも下へ向かう。
 * @param {!Path} path
 * @param {!Array<*>} columns
 * @param {function(string): number} columnOf
 * @return {!Map<string, number>}
 */
function assignRows(path, columns, columnOf) {
  const before = Map.groupBy(path.steps, (e) => e.to);
  const after = Map.groupBy(path.steps, (e) => e.from);
  const depth = new Map();
  const measure = (id) => {
    if (!depth.has(id)) {
      // 帯の中だけの深さ。前の帯のものは、もう上にある
      const near = (before.get(id) ?? []).filter(
        (e) => path.stops.get(e.from).band === path.stops.get(id).band,
      );
      depth.set(id, Math.max(-1, ...near.map((e) => measure(e.from))) + 1);
    }
    return depth.get(id);
  };
  [...path.stops.keys()].forEach(measure);
  const levels = Map.groupBy(
    path.stops.values(),
    (s) => s.band * 1000 + depth.get(s.id),
  );
  const rowOf = new Map();
  let row = 0;
  for (const level of [...levels.keys()].sort((a, b) => a - b)) {
    let used = 1;
    columns.forEach((column, index) => {
      const here = levels
        .get(level)
        .filter((s) => columnOf(s.id) === index)
        .sort(
          (a, b) =>
            +a.isGoal - +b.isGoal ||
            (after.get(a.id)?.[0].to ?? '').localeCompare(
              after.get(b.id)?.[0].to ?? '',
            ) ||
            +!!a.more.length - +!!b.more.length,
        );
      let place = 0;
      for (const stop of here) {
        // 行き先は大きく見せるので、1段を1つで使う
        if (stop.isGoal && place % column.slots) {
          place += column.slots - (place % column.slots);
        }
        rowOf.set(stop.id, row + Math.floor(place / column.slots));
        used = Math.max(used, Math.floor(place / column.slots) + 1);
        place += stop.isGoal ? column.slots : 1;
      }
    });
    row += used;
  }
  return rowOf;
}
/**
 * 線の交差が少なくなるように、段の中の並びを決める。列の順は変えない。
 * @param {!Array<!Array<string>>} rows 並べ替えて返す。
 * @param {!Array<!Array<string>>} pairs
 * @param {function(string): number} columnOf
 * @return {number} 残った交差の数。
 */
function orderRows(rows, pairs, columnOf) {
  const count = () => {
    const places = new Map(rows.flatMap((r) => r.map((id, i) => [id, i])));
    const rowOf = new Map(rows.flatMap((r, i) => r.map((id) => [id, i])));
    let total = 0;
    pairs.forEach(([a, b], i) => {
      for (const [c, d] of pairs.slice(i + 1)) {
        if (
          rowOf.get(a) === rowOf.get(c) &&
          (places.get(a) - places.get(c)) * (places.get(b) - places.get(d)) < 0
        ) {
          total++;
        }
      }
    });
    return total;
  };
  rows.forEach((row) => row.sort((a, b) => columnOf(a) - columnOf(b)));
  let best = rows.map((r) => [...r]);
  let fewest = count();
  for (let turn = 0; turn < 12 && fewest; turn++) {
    const isDown = turn % 2 === 0;
    const order = rows.map((_, i) => (isDown ? i : rows.length - 1 - i));
    for (const rowIndex of order) {
      const places = new Map(
        rows.flatMap((r) => r.map((id, k) => [id, (k + 0.5) / r.length])),
      );
      const weight = (id) => {
        const near = pairs
          .filter((p) => p[isDown ? 1 : 0] === id)
          .map((p) => places.get(p[isDown ? 0 : 1]));
        return near.length
          ? near.reduce((t, x) => t + x, 0) / near.length
          : places.get(id);
      };
      const weights = new Map(rows[rowIndex].map((id) => [id, weight(id)]));
      rows[rowIndex].sort(
        (a, b) => columnOf(a) - columnOf(b) || weights.get(a) - weights.get(b),
      );
    }
    const now = count();
    if (now < fewest) {
      fewest = now;
      best = rows.map((r) => [...r]);
    }
  }
  best.forEach((r, i) => {
    rows[i] = r;
  });
  return fewest;
}
/**
 * 段ごとに、横の位置と高さを決める。自分の札は左端にそろえ、道をまっすぐにする。
 * @param {!Path} path
 * @param {*} plan 段、帯、線、列。
 * @param {function(!Stop, number): number} measure
 * @return {{spots: !Map<string, *>, bands: !Array<*>}}
 */
function placeRows(path, {rows, bandOf, columns, columnOf}, measure) {
  const spots = new Map();
  const isLane = (id) => !path.stops.has(id);
  for (const row of rows) {
    columns.forEach((column, index) => {
      const here = row.filter((id) => columnOf(id) === index);
      const lanes = here.filter(isLane);
      const cards = here.filter((id) => !isLane(id));
      const room =
        column.w -
        lanes.length * (LANE_WIDTH + LANE_GAP) -
        (cards.length - 1) * COLUMN_GAP;
      let x = column.x;
      for (const id of cards) {
        const own = Math.min(
          path.stops.get(id).isGoal ? 420 : 260,
          room / cards.length,
        );
        spots.set(id, {x, y: 0, w: own, h: 0});
        x += own + COLUMN_GAP;
      }
      // 通り道は札の右にまとめ、列の右端から並べる
      lanes.toReversed().forEach((id, i) => {
        spots.set(id, {
          x: column.x + column.w - (i + 1) * (LANE_WIDTH + LANE_GAP) + LANE_GAP,
          y: 0,
          w: LANE_WIDTH,
          h: 0,
        });
      });
    });
  }
  // 広い画面では、通り道を札の近くへ寄せて、遠回りを減らす
  const runs = Map.groupBy(
    rows.flatMap((row) =>
      row.filter(isLane).map((id) => ({id, row, place: row.indexOf(id)})),
    ),
    (lane) => lane.id.split(':').slice(2).join(':'),
  );
  for (const run of runs.values()) {
    const low = Math.max(
      0,
      ...run.map(({row}) =>
        Math.max(
          0,
          ...row
            .filter((id) => !isLane(id) && columnOf(id) === 0)
            .map((id) => spots.get(id).x + spots.get(id).w + LANE_GAP),
        ),
      ),
    );
    const now = Math.max(...run.map(({id}) => spots.get(id).x));
    const shift = Math.max(
      low,
      Math.min(...run.map(({id}) => spots.get(id).x)),
    );
    run.forEach(({id}) => {
      spots.get(id).x = Math.min(now, shift);
    });
  }
  const bands = [];
  let y = 0;
  rows.forEach((row, index) => {
    if (!index || bandOf[index] !== bandOf[index - 1]) {
      const [days, name] = BANDS[bandOf[index]];
      bands.push({index: bandOf[index], name, days, y});
      y += BAND_HEIGHT;
    }
    const tall = Math.max(
      44,
      ...row.map((id) =>
        isLane(id) ? 0 : measure(path.stops.get(id), spots.get(id).w),
      ),
    );
    for (const id of row) {
      Object.assign(spots.get(id), {y, h: tall});
    }
    y += tall + ROW_GAP;
  });
  return {spots, bands};
}
/**
 * 線を出し入れする横の位置を決める。上下の札が重なる幅があれば、まっすぐ下ろす。
 * @param {*} upper
 * @param {*} lower
 * @param {?number} wanted できればここに通す位置。
 * @return {!Array<number>} 出る位置と、入る位置。
 */
function findPorts(upper, lower, wanted) {
  const range = (spot) => {
    const inset = Math.min(26, spot.w / 2);
    return [spot.x + inset, spot.x + spot.w - inset];
  };
  const [upperLeft, upperRight] = range(upper);
  const [lowerLeft, lowerRight] = range(lower);
  const left = Math.max(upperLeft, lowerLeft);
  const right = Math.min(upperRight, lowerRight);
  if (left <= right) {
    const x = Math.max(left, Math.min(right, wanted ?? (left + right) / 2));
    return [x, x];
  }
  return upperRight < lowerLeft
    ? [upperRight, lowerLeft]
    : [upperLeft, lowerRight];
}
/**
 * 元が太く、先が細い線を描く。太さだけでも向きが分かる。
 * 曲がる所で痩せないように、線の向きに直角な幅を取る。
 * @param {number} startX
 * @param {number} startY
 * @param {number} endX
 * @param {number} endY
 * @param {number} startWidth
 * @param {number} endWidth
 * @return {string}
 */
function drawRibbon(startX, startY, endX, endY, startWidth, endWidth) {
  const middle = (startY + endY) / 2;
  const left = [];
  const right = [];
  const count = startX === endX ? 1 : 16;
  for (let index = 0; index <= count; index++) {
    const along = index / count;
    const before = 1 - along;
    const x =
      startX * (before ** 3 + 3 * before * before * along) +
      endX * (3 * before * along * along + along ** 3);
    const y =
      startY * before ** 3 +
      3 * middle * (before * before * along + before * along * along) +
      endY * along ** 3;
    const slopeX = 6 * before * along * (endX - startX);
    const slopeY =
      3 * before * before * (middle - startY) +
        3 * along * along * (endY - middle) || 1;
    const half =
      (startWidth * before + endWidth * along) / 2 / Math.hypot(slopeX, slopeY);
    const point = (side) =>
      `${(x + side * slopeY * half).toFixed(1)} ${(y - side * slopeX * half).toFixed(1)}`;
    left.push(point(-1));
    right.unshift(point(1));
  }
  return `M${[...left, ...right].join('L')}Z`;
}
