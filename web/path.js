/**
 * @fileoverview 道すじ。今できることから行き先までを、上から下へ流れる有向グラフにする。
 * 形を決めた理由は docs/05-path.md にある。画面の部品には触らず、状態から位置と線だけを導く。
 */

import * as core from './core.js';

/** 同じ所から来て同じ所へ行く項目を、いくつまで並べるか。残りは1つにまとめる。 */
const SHOWN_ALIKE = 3;
/**
 * @typedef {{
 *   id: string,
 *   node: ?core.Node,
 *   more: !Array<core.Node>,
 *   status: string,
 *   isGoal: boolean,
 * }} Stop 道すじの1つの点。more は、1つにまとめた項目。
 * @typedef {{from: string, to: string, when: string}} Step
 * @typedef {{stops: !Map<string, !Stop>, steps: !Array<!Step>, done: number}} Path
 */
/**
 * 道すじに出す項目かどうか。習慣、いつか、使えない時間、大きな流れは、終わって先へ進むものではない。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @return {boolean}
 */
const isOnPath = (state, node) =>
  !['habit', 'wish', 'block', 'source'].includes(node.kind) &&
  !core.isClosed(state, node);
/**
 * 入っている大きな流れ。分けていなければ空。
 * @param {!core.State} state
 * @param {string} id
 * @return {string}
 */
export function findSource(state, id) {
  const box = core.getAncestors(state, id).at(-1);
  return box && core.isSource(box) ? box.id : '';
}
/**
 * つながっているものを1組にして、行き先ごとに分ける。
 * @param {!core.State} state
 * @param {!core.View} view
 * @return {{goals: !Array<{id: string, title: string, roots: !Array<string>, left: ?number, source: string}>, alone: !Array<core.Node>}}
 *     alone は、どこにもつながっていない項目。
 */
export function listGoals(state, view) {
  const roots = state.nodes.filter(
    (n) => (!n.in || n.in === findSource(state, n.id)) && isOnPath(state, n),
  );
  const group = new Map(roots.map((n) => [n.id, n.id]));
  const top = (id) =>
    core
      .getAncestors(state, id)
      .filter((n) => !core.isSource(n))
      .at(-1)?.id ?? id;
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
      linkedRoots.find((n) => core.isGoal(n) && !leaving.has(n.id)) ??
      linkedRoots.find((n) => !leaving.has(n.id)) ??
      linkedRoots.at(-1);
    const lefts = linkedRoots
      .map((n) => core.findNearestDue(state, n, view.day)?.left)
      .filter((x) => x !== undefined);
    goals.push({
      id: end.id,
      title: end.title,
      roots: linkedRoots.map((n) => n.id),
      left: lefts.length ? Math.min(...lefts) : null,
      // 別の大きな流れとつながったら、行き先のある方に置く
      source:
        findSource(state, end.id) ||
        (linkedRoots.map((n) => findSource(state, n.id)).find(Boolean) ?? ''),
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
      core
        .getAncestors(state, n.id)
        .every((p) => core.isSource(p) || isOnPath(state, p)),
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
    // ゴールは入れ物の中にあっても、流れのいちばん先
    if (n.in && has.has(n.in) && !core.isGoal(n)) {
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
  return {
    stops,
    steps: raw,
    done: all.filter(
      (n) =>
        n.done &&
        !core.isGoal(n) &&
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
 * その先へ進まないゴールを、どの用事よりも下の段へ送る。
 * @param {!Map<string, number>} depth 番号ごとの段。書き換える。
 * @param {!Map<string, !Stop>} stops
 */
export function sinkGoals(depth, stops) {
  const isEnd = (id) => {
    const {node, isGoal} = stops.get(id);
    return isGoal && !!node && core.isGoal(node);
  };
  const ids = [...depth.keys()];
  const bottom =
    Math.max(-1, ...ids.filter((id) => !isEnd(id)).map((id) => depth.get(id))) +
    1;
  for (const id of ids.filter(isEnd)) {
    depth.set(id, Math.max(bottom, depth.get(id)));
  }
}
/**
 * 線の交差が少なくなるように、段の中の並びを決める。
 * @param {!Array<!Array<string>>} rows 並べ替えて返す。
 * @param {!Array<!Array<string>>} pairs
 * @return {number} 残った交差の数。
 */
export function orderRows(rows, pairs) {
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
