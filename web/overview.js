/**
 * @fileoverview 全体の地図の、締切の山と、次にやること。
 * 引くほど文字を縮めるのではなく、出すものの種類を変える。
 */

import * as core from './core.js';

/** 見る距離。遠い順。 */
export const LEVELS = ['far', 'middle', 'near'];

/**
 * プロジェクト1つ分。node が null の時は、どのプロジェクトにも入っていないもの。
 * @typedef {{
 *   node: ?core.Node,
 *   next: !Array<{node: !core.Node, date: string, isWait: boolean}>,
 *   rest: number,
 *   peaks: !Array<{left: number, count: number}>,
 *   nearest: ?{date: string, title: string, left: number},
 * }} Group
 */

/**
 * 1つの場所の中を、プロジェクトごとに分ける。締切の近い順。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {?string} scope 今いる場所。いちばん外なら null。
 * @return {!Array<!Group>}
 */
export function listGroups(state, view, scope) {
  const isOpen = (n) => n.kind !== 'block' && !core.isClosed(state, n);
  const inside = state.nodes.filter(
    (n) => (n.in ?? null) === scope && isOpen(n),
  );
  const isBox = (n) => core.getChildren(state, n.id).some(isOpen);
  const toGroup = (node, items) => {
    const leaves = items.filter(
      (n) => !isBox(n) && !['goal', 'wish'].includes(n.kind),
    );
    const rank = {ready: 0, unset: 1, wait: 2, theirs: 3};
    const all = leaves
      .map((n) => ({
        node: n,
        status: view.statuses.get(n.id),
        due: core.findNearestDue(state, n, view.day),
      }))
      .toSorted(
        (a, b) =>
          (rank[a.status] ?? 4) - (rank[b.status] ?? 4) ||
          (a.due?.date ?? '9').localeCompare(b.due?.date ?? '9'),
      );
    const next = all.filter((x) => x.status in rank).slice(0, 3);
    const dates = [...(node ? [node] : []), ...items]
      .flatMap((item) => {
        const date =
          item.by ||
          (item.on.find((d) => d >= view.day) ?? item.on.at(-1) ?? '');
        return date
          ? [
              {
                date,
                title: item.title,
                left: core.countDaysBetween(view.day, date),
              },
            ]
          : [];
      })
      .toSorted((a, b) => a.date.localeCompare(b.date));
    const counts = Map.groupBy(dates, (x) => Math.max(0, x.left));
    return {
      node,
      next: next.map((x) => ({
        node: x.node,
        date: x.due?.date ?? '',
        isWait: x.status === 'wait' || x.status === 'theirs',
      })),
      rest: leaves.length - next.length,
      peaks: [...counts].map(([left, xs]) => ({left, count: xs.length})),
      nearest: dates[0] ?? null,
    };
  };
  const loose = inside.filter((n) => !isBox(n));
  return [
    ...inside
      .filter(isBox)
      .map((n) => toGroup(n, core.getDescendants(state, n.id).filter(isOpen)))
      .toSorted((a, b) =>
        (a.nearest?.date ?? '9').localeCompare(b.nearest?.date ?? '9'),
      ),
    ...(loose.length ? [toGroup(null, loose)] : []),
  ];
}

/**
 * 山の横軸を、何日先までにするか。
 * @param {!Array<!Group>} groups
 * @return {number}
 */
export const getHorizon = (groups) =>
  Math.max(14, ...groups.flatMap((g) => g.peaks.map((p) => p.left)));

/**
 * 横の位置。近い日ほど広く取る。
 * @param {number} left あと何日か。
 * @param {number} horizon
 * @param {number} width
 * @return {number}
 */
export const toRidgeX = (left, horizon, width) =>
  12 + (width - 24) * Math.sqrt(Math.min(1, Math.max(0, left) / horizon));

/**
 * 締切の山の輪郭を作る。同じ日に重なるほど高い。
 * @param {!Array<{left: number, count: number}>} peaks
 * @param {number} horizon
 * @param {number} width
 * @param {number} height
 * @return {string} SVG の path の d。
 */
export function drawRidge(peaks, horizon, width, height) {
  const points = [];
  for (let x = 0; x <= width; x += 3) {
    const rise = Math.max(
      0,
      ...peaks.map(({left, count}) => {
        const away = x - toRidgeX(left, horizon, width);
        const top = (height - 2) * Math.min(1, 0.45 + 0.2 * count);
        return top * Math.exp(-(away * away) / 160);
      }),
    );
    points.push(`${x} ${(height - rise).toFixed(1)}`);
  }
  return `M0 ${height}L${points.join('L')}L${width} ${height}Z`;
}

/** 遠景の1段と、中景の見出しと1行の高さ。文字の大きさから決めた。 */
export const ROW = {far: 76, head: 48, line: 52, gap: 10, axis: 26};

/**
 * 遠景と中景の置き場所を決める。
 * @param {!Array<!Group>} groups
 * @param {string} level far か middle。
 * @param {number} width 見えている幅。
 * @return {!Array<{x: number, y: number, w: number, h: number}>}
 */
export function layoutGroups(groups, level, width) {
  const columns =
    level === 'far' ? 1 : Math.max(1, Math.floor((width - 12) / 340));
  const wide = Math.min(
    level === 'far' ? 900 : 460,
    (width - 12) / columns - 12,
  );
  const ends = Array(columns).fill(level === 'far' ? ROW.axis : 8);
  return groups.map((g) => {
    const column = ends.indexOf(Math.min(...ends));
    const h =
      level === 'far'
        ? ROW.far
        : ROW.head + Math.max(1, g.next.length) * ROW.line + 8;
    const box = {x: 12 + column * (wide + 12), y: ends[column], w: wide, h};
    ends[column] += h + ROW.gap;
    return box;
  });
}
