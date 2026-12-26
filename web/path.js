/**
 * @fileoverview 道すじ。今できることから行き先までを、上から下へ流れる有向グラフにする。
 * 形を決めた理由は docs/05-path.md にある。画面の部品には触らず、状態から位置と線だけを導く。
 */

import * as core from './core.js';

/** 同じ所から来て同じ所へ行く項目を、いくつまで並べるか。残りは1つにまとめる。 */
const SHOWN_ALIKE = 3;
const ROW_GAP = 46;
const COLUMN_GAP = 14;
const LANE_WIDTH = 14;
/**
 * @typedef {{
 *   id: string,
 *   node: ?core.Node,
 *   more: !Array<core.Node>,
 *   status: string,
 *   isGoal: boolean,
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
        isGoal: !raw.some((e) => e.from === n.id),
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
      `${describe(inputs.get(s.id), 'from')}>${describe(outputs.get(s.id), 'to')}`,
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
/**
 * 点の置き場所と、線の形を決める。横幅に必ず収め、縦にだけ伸ばす。
 * @param {!Path} path
 * @param {number} width
 * @param {function(!Stop, number): number} measure 点と幅から、高さを返す。
 * @return {{
 *   spots: !Map<string, {x: number, y: number, w: number, h: number}>,
 *   lines: !Array<*>,
 *   height: number,
 *   crossings: number,
 * }}
 */
export function layoutPath(path, width, measure) {
  const columns = Math.max(2, Math.min(4, Math.floor(width / 230)));
  const rowOf = assignRows(path, columns);
  const last = Math.max(0, ...rowOf.values());
  // 段をまたぐ線は、行き先が同じなら1本の通り道にまとめる
  /** @type {!Array<!Array<string>>} */
  const rows = Array.from({length: last + 1}, () => []);
  for (const [id, row] of rowOf) {
    rows[row].push(id);
  }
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
  const crossings = orderRows(rows, pairs);
  const spots = placeRows(path, rows, pairs, width, columns, measure);
  // いちばん長い道は、同じ縦の線の上に通す
  const mainSpots = path.steps
    .filter((e) => e.isMain)
    .flatMap((e) => [spots.get(e.from), spots.get(e.to)]);
  const mainX = mainSpots.length
    ? Math.min(...mainSpots.map((spot) => spot.x + spot.w / 2))
    : null;
  const lines = [];
  const drawn = new Set();
  for (const {step, chain} of chains) {
    chain.slice(1).forEach((to, index) => {
      const from = chain[index];
      const key = `${from}\n${to}`;
      const isMain = chains.some(
        (c) =>
          c.step.isMain &&
          c.chain.some((x, k) => x === from && c.chain[k + 1] === to),
      );
      const isEnd = index === chain.length - 2;
      if (drawn.has(key) && !step.when) {
        return;
      }
      drawn.add(key);
      const source = spots.get(from);
      const target = spots.get(to);
      const [startX, endX] = findPorts(source, target, isMain ? mainX : null);
      const endY = target.y - (isEnd ? 9 : 0);
      lines.push({
        step: {...step, isMain},
        from,
        to,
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
  const bottom = Math.max(0, ...[...spots.values()].map((s) => s.y + s.h));
  return {
    spots,
    lines,
    height: bottom,
    crossings,
  };
}
/**
 * 何段目に置くかを決める。今、手を付けられるものを上にそろえ、行き先を一番下にする。
 * 1段に入る数を限り、入らない分は次の段へ送る。
 * @param {!Path} path
 * @param {number} columns
 * @return {!Map<string, number>}
 */
function assignRows(path, columns) {
  const before = Map.groupBy(path.steps, (e) => e.to);
  const after = Map.groupBy(path.steps, (e) => e.from);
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
  const rowOf = new Map();
  let row = 0;
  const deepest = Math.max(0, ...depth.values());
  for (let level = 0; level <= deepest; level++) {
    const here = [...path.stops.values()].filter(
      (s) => depth.get(s.id) === level,
    );
    // 行き先が同じものを隣に置く。手を付ける順に、近い先へ進むものを後の段にして線を短くする
    const nearest = (s) =>
      Math.min(99, ...(after.get(s.id) ?? []).map((e) => depth.get(e.to)));
    here.sort(
      (a, b) =>
        +a.isGoal - +b.isGoal ||
        nearest(b) - nearest(a) ||
        (after.get(a.id)?.[0].to ?? '').localeCompare(
          after.get(b.id)?.[0].to ?? '',
        ) ||
        +!!a.more.length - +!!b.more.length,
    );
    for (let i = 0; i < here.length; i += columns) {
      here.slice(i, i + columns).forEach((s) => rowOf.set(s.id, row));
      row++;
    }
  }
  return rowOf;
}
/**
 * 線の交差が少なくなるように、段の中の並びを決める。
 * @param {!Array<!Array<string>>} rows 並べ替えて返す。
 * @param {!Array<!Array<string>>} pairs
 * @return {number} 残った交差の数。
 */
function orderRows(rows, pairs) {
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
      rows[rowIndex].sort((a, b) => weights.get(a) - weights.get(b));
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
 * 段ごとに、横の位置と高さを決める。前後の点の真上か真下に寄せて、道をまっすぐにする。
 * @param {!Path} path
 * @param {!Array<!Array<string>>} rows
 * @param {!Array<!Array<string>>} pairs
 * @param {number} width
 * @param {number} columns
 * @param {function(!Stop, number): number} measure
 * @return {!Map<string, {x: number, y: number, w: number, h: number}>}
 */
function placeRows(path, rows, pairs, width, columns, measure) {
  const spots = new Map();
  const isLane = (id) => !path.stops.has(id);
  for (const row of rows) {
    const lanes = row.filter(isLane).length;
    const cards = row.length - lanes;
    const room = width - lanes * LANE_WIDTH - (row.length - 1) * COLUMN_GAP;
    const cardWidth = Math.min(260, room / Math.max(1, cards));
    let x = 0;
    for (const id of row) {
      const isWide = path.stops.get(id)?.isGoal;
      const own = isLane(id)
        ? LANE_WIDTH
        : isWide
          ? Math.min(420, room / cards)
          : cardWidth;
      spots.set(id, {x, y: 0, w: own, h: 0});
      x += own + COLUMN_GAP;
    }
    const spare = (width - x + COLUMN_GAP) / 2;
    row.forEach((id) => (spots.get(id).x += spare));
  }
  for (let turn = 0; turn < 8; turn++) {
    const order = turn % 2 ? rows : rows.toReversed();
    for (const row of order) {
      const wanted = row.map((id) => {
        const near = pairs.flatMap(([a, b]) =>
          a === id ? [b] : b === id ? [a] : [],
        );
        const spot = spots.get(id);
        return near.length
          ? near.reduce((t, k) => t + spots.get(k).x + spots.get(k).w / 2, 0) /
              near.length -
              spot.w / 2
          : spot.x;
      });
      // 重ならない所まで左から押し、はみ出す分を右から戻す
      let edge = 0;
      row.forEach((id, i) => {
        const spot = spots.get(id);
        spot.x = Math.max(edge, wanted[i]);
        edge = spot.x + spot.w + COLUMN_GAP;
      });
      edge = width;
      row.toReversed().forEach((id) => {
        const spot = spots.get(id);
        spot.x = Math.min(spot.x, edge - spot.w);
        edge = spot.x - COLUMN_GAP;
      });
    }
  }
  // いちばん長い道の札は、空いている限り同じ縦の線にそろえる
  const onMain = new Set(
    path.steps.filter((e) => e.isMain).flatMap((e) => [e.from, e.to]),
  );
  const middles = [...onMain].map(
    (id) => spots.get(id).x + spots.get(id).w / 2,
  );
  for (const row of rows) {
    row.forEach((id, place) => {
      if (!onMain.has(id)) {
        return;
      }
      const spot = spots.get(id);
      const before = spots.get(row[place - 1]);
      const after = spots.get(row[place + 1]);
      const low = before ? before.x + before.w + COLUMN_GAP : 0;
      const high = (after ? after.x - COLUMN_GAP : width) - spot.w;
      spot.x = Math.max(low, Math.min(high, Math.min(...middles) - spot.w / 2));
    });
  }
  // 同じ行き先へ向かう通り道は、間が空いている限り同じ縦の線にそろえる
  const runs = Map.groupBy(
    rows.flatMap((row) =>
      row.filter(isLane).map((id) => ({id, row, place: row.indexOf(id)})),
    ),
    (lane) => lane.id.split(':').slice(2).join(':'),
  );
  for (const run of runs.values()) {
    const low = Math.max(
      0,
      ...run.map(({row, place}) => {
        const near = spots.get(row[place - 1]);
        return near ? near.x + near.w + COLUMN_GAP / 2 : 0;
      }),
    );
    const high = Math.min(
      width - LANE_WIDTH,
      ...run.map(({row, place}) => {
        const near = spots.get(row[place + 1]);
        return near ? near.x - LANE_WIDTH - COLUMN_GAP / 2 : width;
      }),
    );
    if (low <= high) {
      const middle =
        run.reduce((sum, {id}) => sum + spots.get(id).x, 0) / run.length;
      run.forEach(({id}) => {
        spots.get(id).x = Math.max(low, Math.min(high, middle));
      });
    }
  }
  // 見出しの左端とそろえる
  const edge = Math.min(...[...spots.values()].map((spot) => spot.x));
  spots.forEach((spot) => {
    spot.x -= edge;
  });
  let y = 0;
  for (const row of rows) {
    const tall = Math.max(
      ...row.map((id) =>
        isLane(id) ? 0 : measure(path.stops.get(id), spots.get(id).w),
      ),
    );
    for (const id of row) {
      Object.assign(spots.get(id), {y, h: tall});
    }
    y += tall + ROW_GAP;
  }
  return spots;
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
