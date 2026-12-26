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
 * 近くの人のほかに、待つ相手、担当者、題に出てくる人を返す。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @param {string} person 近くの人。
 * @return {!Array<string>}
 */
export function listOtherPeople(state, node, person) {
  const written = splitOthers(state, `${node.who}、${node.owner}`).map(
    toPersonKey,
  );
  return listNames(state).filter(
    (name) =>
      toPersonKey(name) !== toPersonKey(person) &&
      (written.includes(toPersonKey(name)) || mentions(node.title, name)),
  );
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
  const isAdded = (name) =>
    added.some((x) => toPersonKey(x) === toPersonKey(name));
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
    places: [
      ...names.filter((name) => near.has(name) || isAdded(name)),
      ...fresh,
    ].map(toPlace),
    mine: toPlace(''),
    idle: names.filter((name) => !near.has(name) && !isAdded(name)),
  };
}

/** 札と人の大きさ。札は style.css の .node、人は .person と同じ。 */
export const CARD = {w: 168, h: 76};
export const PERSON = {w: 140, h: 88};
const GAP = 14;
const ROW = CARD.h + GAP;
const COLUMN = 2 * CARD.w + GAP;
/** 自分で置いていない札を、1人の近くにいくつまで出すか。 */
const SHOWN_NEAR = 8;
/**
 * 置き場所を保存する時の番号を作る。名前は保存先の番号に使えないので、数字に直す。
 * @param {string} kind near は人、at は項目。
 * @param {string} text
 * @return {string}
 */
export function toSpotId(kind, text) {
  let [first, second] = [0x811c9dc5, 0x1000193];
  for (const char of text) {
    first = Math.imul(first ^ char.codePointAt(0), 0x01000193);
    second =
      Math.imul(second + char.codePointAt(0), 0x5bd1e995) ^ (first >>> 9);
  }
  return `${kind}-${(first >>> 0).toString(36)}${(second >>> 0).toString(36)}`;
}
/**
 * 人のまわりの、札を置く候補を、近い順に出す。
 * @param {boolean} isBelow 下にだけ置くかどうか。
 * @param {boolean} isAlone 札が1枚だけかどうか。
 */
function* listSlots(isBelow, isAlone) {
  const low = PERSON.h / 2 + GAP;
  if (isAlone) {
    yield {x: -CARD.w / 2, y: low};
  }
  for (let row = 0; ; row++) {
    const rows = [low + row * ROW];
    if (!isBelow) {
      rows.push(-low - CARD.h - row * ROW);
    }
    for (const y of rows) {
      yield {x: -CARD.w - GAP / 2, y};
      yield {x: GAP / 2, y};
    }
  }
}
/**
 * 人と札の置き場所を決める。本人が置いた所は動かさない。まだのものだけ、空いている所に入れる。
 * @param {!Array<!Place>} places 最後は、だれの近くでもないもの。
 * @param {{
 *   width: number,
 *   findPersonSpot: function(string): ?{x: number, y: number},
 *   findTaskSpot: function(string, string): ?{x: number, y: number},
 *   isPlaced: function(string): boolean,
 *   opened: !Set<string>,
 * }} options 札の位置は、人の真ん中からの差。
 * @return {{
 *   people: !Map<string, {x: number, y: number}>,
 *   tasks: !Map<string, {x: number, y: number, name: string}>,
 *   folds: !Map<string, {x: number, y: number, count: number}>,
 * }}
 */
export function layoutPeople(places, options) {
  const people = new Map();
  const tasks = new Map();
  const folds = new Map();
  const taken = [];
  const take = (x, y, size) =>
    taken.push({x, y, right: x + size.w, bottom: y + size.h});
  const isFree = (x, y, size) =>
    !taken.some(
      (box) =>
        x < box.right &&
        x + size.w > box.x &&
        y < box.bottom &&
        y + size.h > box.y,
    );
  const takePerson = (name, spot) => {
    people.set(name, {x: spot.x, y: spot.y});
    take(spot.x - PERSON.w / 2, spot.y - PERSON.h / 2, PERSON);
  };
  const takeTask = (name, node, spot) => {
    const {x, y} = people.get(name);
    tasks.set(node.id, {x: x + spot.x, y: y + spot.y, name});
    take(x + spot.x, y + spot.y, CARD);
  };
  const plans = places.map((place) => {
    let room =
      SHOWN_NEAR - place.items.filter((n) => options.isPlaced(n.id)).length;
    const shown = place.items.filter(
      (n) =>
        options.opened.has(place.name) || options.isPlaced(n.id) || room-- > 0,
    );
    return {place, shown, hidden: place.items.length - shown.length};
  });
  const fixed = plans.filter(({place}) => options.findPersonSpot(place.name));
  for (const {place} of fixed) {
    takePerson(place.name, options.findPersonSpot(place.name));
  }
  const fill = ({place, shown, hidden}) => {
    const {name} = place;
    const rest = shown.filter((node) => {
      const spot = options.findTaskSpot(node.id, name);
      if (spot) {
        takeTask(name, node, spot);
      }
      return !spot;
    });
    return () => {
      const center = people.get(name);
      const findSlot = () => {
        for (const slot of listSlots(!name, place.items.length === 1)) {
          if (isFree(center.x + slot.x, center.y + slot.y, CARD)) {
            return slot;
          }
        }
      };
      for (const node of rest) {
        takeTask(name, node, findSlot());
      }
      if (hidden) {
        const slot = findSlot();
        const spot = {x: center.x + slot.x, y: center.y + slot.y};
        folds.set(name, {...spot, count: hidden});
        take(spot.x, spot.y, CARD);
      }
    };
  };
  // 置いてある札を先に全部押さえてから、残りを空いた所へ入れる
  fixed.map(fill).forEach((finish) => finish());
  const columns = Math.max(1, Math.min(4, Math.floor(options.width / COLUMN)));
  for (const plan of plans.filter((p) => !fixed.includes(p))) {
    const rows = Math.ceil((plan.shown.length + (plan.hidden ? 1 : 0)) / 2);
    const above = plan.place.name ? Math.floor(rows / 2) : 0;
    const spots = Array.from({length: columns}, (_, index) => {
      const x = index * (COLUMN + 40);
      const bottom = Math.max(
        -40,
        ...taken
          .filter((box) => box.x < x + COLUMN && box.right > x)
          .map((box) => box.bottom),
      );
      return {x: x + COLUMN / 2, y: bottom + 40 + above * ROW + PERSON.h / 2};
    });
    const top = (spot) => spot.y - above * ROW;
    takePerson(
      plan.place.name,
      spots.reduce((best, spot) => (top(spot) < top(best) ? spot : best)),
    );
    fill(plan)();
  }
  return {people, tasks, folds};
}
/**
 * 重なったものは見失うので、置こうとした所にいちばん近い、空いた所までのずれを返す。
 * @param {!Array<{x: number, y: number, w: number, h: number}>} boxes 一緒に動かすもの。
 * @param {!Array<{x: number, y: number, w: number, h: number}>} others
 * @return {{x: number, y: number}}
 */
export function findFreeShift(boxes, others) {
  const space = 6;
  for (let turn = 0; turn < 6000; turn++) {
    const reach = 9 * Math.sqrt(turn);
    const shift = {
      x: reach * Math.cos(turn * 2.4),
      y: reach * Math.sin(turn * 2.4),
    };
    const isFree = boxes.every((box) =>
      others.every(
        (other) =>
          box.x + shift.x >= other.x + other.w + space ||
          other.x >= box.x + shift.x + box.w + space ||
          box.y + shift.y >= other.y + other.h + space ||
          other.y >= box.y + shift.y + box.h + space,
      ),
    );
    if (isFree) {
      return shift;
    }
  }
  return {x: 0, y: 0};
}
