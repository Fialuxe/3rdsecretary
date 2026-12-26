/**
 * @fileoverview 人の地図。人を場所にして、その近くにタスクを置く。
 * だれの近くかは、本人が置いた所を最優先にし、なければ書いてあることから導く。
 */

import * as core from './core.js';

/**
 * 1人と、その近くにあるタスク。name が空の時は、だれの近くでもないもの。
 * @typedef {{name: string, items: !Array<!core.Node>, mine: number, theirs: number}} Place
 */

/** 名前の後ろに付く呼び方。付けても付けなくても、同じ人とみなす。 */
const NAME_ENDINGS = ['さん', 'さま', '様', 'くん', '君', 'ちゃん', '先生'];
const HONORIFIC = new RegExp(`(${NAME_ENDINGS.join('|')})$`);
/**
 * 同じ人かどうかを比べるための形にする。
 * @param {string} name
 * @return {string}
 */
export const toPersonKey = (name) => {
  const text = name.normalize('NFKC').trim().toLowerCase();
  return text.replace(HONORIFIC, '') || text;
};
/**
 * 項目に書いてある、本人以外の名前を返す。
 * @param {!core.State} state
 * @param {string} text
 * @return {!Array<string>}
 */
const splitOthers = (state, text) =>
  core
    .splitOwners(text)
    .filter(
      (name) => !['未定', '相手'].includes(name) && !core.isMe(state.me, name),
    );
/**
 * これまでに出てきた人を、出てきた順に返す。場所を覚えられるように、順番は変えない。
 * @param {!core.State} state
 * @return {!Array<string>}
 */
export function listNames(state) {
  const names = new Map();
  for (const node of state.nodes) {
    for (const name of splitOthers(state, `${node.who}、${node.owner}`)) {
      const key = toPersonKey(name);
      if (!names.has(key)) {
        names.set(key, name);
      }
    }
  }
  return [...names.values()];
}
/**
 * 題に、その人の名前が出てくるかどうか。
 * @param {string} title
 * @param {string} name
 * @return {boolean}
 */
function mentions(title, name) {
  const text = title.normalize('NFKC').toLowerCase();
  const key = toPersonKey(name);
  if (/^[\x20-\x7e]+$/.test(key)) {
    const escaped = key.replace(/[^\w ]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(text);
  }
  // 「さくら」が「さくらんぼ」に当たらないように、ひらがなと1文字の名前は、呼び方まで見る
  const isPlain = key.length > 1 && !/^\p{Script=Hiragana}+$/u.test(key);
  return isPlain
    ? text.includes(key)
    : NAME_ENDINGS.some((ending) => text.includes(key + ending));
}
/**
 * だれの近くに置くかを決める。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @param {!Array<string>=} names
 * @return {string} だれの近くでもなければ空。
 */
export function findPerson(state, node, names = listNames(state)) {
  const settle = (name) =>
    names.find((x) => toPersonKey(x) === toPersonKey(name)) ?? name;
  const owner = core.getAssignee(state, node);
  for (const item of [node, ...core.getAncestors(state, node.id)]) {
    if (item.who) {
      return settle(splitOthers(state, item.who)[0] ?? '');
    }
    if (item === node && owner.side === 'theirs') {
      return settle(splitOthers(state, owner.text)[0] ?? '');
    }
    const named = names.find((name) => mentions(item.title, name));
    if (named) {
      return named;
    }
  }
  return '';
}
/**
 * 人ごとに、近くにあるタスクを集める。日付の近い順に並べる。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!Array<string>=} added まだタスクのない、足したばかりの人。
 * @return {{places: !Array<!Place>, mine: !Place, idle: !Array<string>}}
 *     mine は、だれの近くでもないもの。idle は、今はタスクのない人。
 */
export function groupByPerson(state, view, added = []) {
  const names = listNames(state);
  const fresh = added.filter(
    (name) => !names.some((x) => toPersonKey(x) === toPersonKey(name)),
  );
  const open = state.nodes.filter(
    (n) =>
      !['habit', 'wish', 'block'].includes(n.kind) &&
      !core.isClosed(state, n) &&
      !core.getChildren(state, n.id).some((k) => !core.isClosed(state, k)),
  );
  const leftOf = new Map(
    open.map((n) => [
      n.id,
      core.findNearestDue(state, n, view.day)?.left ?? Infinity,
    ]),
  );
  const near = Map.groupBy(open, (n) => findPerson(state, n, names));
  const toPlace = (name) => {
    const items = (near.get(name) ?? []).toSorted((a, b) => {
      const [first, second] = [leftOf.get(a.id), leftOf.get(b.id)];
      return first === second ? 0 : first - second;
    });
    const theirs = items.filter((n) =>
      ['wait', 'theirs'].includes(view.statuses.get(n.id)),
    ).length;
    return {name, items, theirs, mine: items.length - theirs};
  };
  return {
    places: [...names.filter((name) => near.has(name)), ...fresh].map(toPlace),
    mine: toPlace(''),
    idle: names.filter((name) => !near.has(name)),
  };
}
