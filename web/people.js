/**
 * @fileoverview 人の地図。人を場所にして、その近くにタスクを置く。
 * だれの近くかは、本人が置いた所を最優先にし、なければ書いてあることから導く。
 */

import * as core from './core.js';

/**
 * 1人と、わたしとの間にあるタスク。theirs は、その人の側にあるもの全部。name が空の時は、わたしだけのもの。
 * @typedef {{name: string, items: !Array<!core.Node>, theirs: !Array<!core.Node>, nowCount?: number, isUp?: boolean}} Place
 */

/** 名前の後ろに付く呼び方。付けても付けなくても、同じ人とみなす。 */
const NAME_ENDINGS = [
  'さん',
  'さま',
  '様',
  'くん',
  '君',
  'ちゃん',
  '准教授',
  '教授',
  '先生',
  '先輩',
  '氏',
  '殿',
];
const HONORIFIC = new RegExp(`(${NAME_ENDINGS.join('|')})$`);
/** 同じ人の名前で、書き分けられることが多い字。 */
const VARIANTS = {
  冨: '富',
  髙: '高',
  﨑: '崎',
  邊: '辺',
  邉: '辺',
  澤: '沢',
  齋: '斉',
  斎: '斉',
  齊: '斉',
  濱: '浜',
  濵: '浜',
  嶋: '島',
  廣: '広',
  國: '国',
};
/** 本人が「人ではない」とした名前。 */
export const notPeople = new Set();
/**
 * 同じ人かどうかを比べるための形にする。呼び方、かっこ書き、空白、字の違いを無視する。
 * @param {string} name
 * @return {string}
 */
export const toPersonKey = (name) => {
  const text = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[（(【[].*$/, '')
    .replace(/\s+/g, '')
    .replace(/./gu, (c) => VARIANTS[c] ?? c);
  return text.replace(HONORIFIC, '').replace(HONORIFIC, '') || text;
};
/**
 * 同じ人の名前を探す。姓だけの書き方は、その姓の人が1人だけなら、同じ人とみなす。
 * @param {!Array<string>} names
 * @param {string} name
 * @return {string|undefined}
 */
export function findSamePerson(names, name) {
  const key = toPersonKey(name);
  const exact = names.find((x) => toPersonKey(x) === key);
  if (exact || !/^\p{Script=Han}{2,}/u.test(key)) {
    return exact;
  }
  const isShortOf = (short, long) =>
    /^\p{Script=Han}{2,3}$/u.test(short) &&
    long.startsWith(short) &&
    long.length > short.length &&
    long.length - short.length <= 4;
  const close = names.filter((x) => {
    const other = toPersonKey(x);
    return isShortOf(key, other) || isShortOf(other, key);
  });
  return close.length === 1 ? close[0] : undefined;
}
/** 「さん」などが付いても、特定の人ではない言葉。 */
const COMMON = new Set(
  'みな,皆,おく,奥,客,お客,たく,おとう,おかあ,おじ,おば,おじい,おばあ,おにい,おねえ,おまわり,あか,父,母,兄,姉,弟,妹,娘,息子,医者,業者,担当者,担当,学生,神,大家,店員,本屋,花屋,薬屋,指導,担任,主治医,だれ,どなた'.split(
    ',',
  ),
);
const DAY_WORD =
  /^(今日|明日|昨日|明後日|来週|今週|先週|来月|今月|先月|毎週|毎月|毎日|午前|午後|至急|再度)/;
/**
 * 題の中の「〇〇さん」から、名前を取り出す。
 * @param {string} title
 * @return {!Array<string>}
 */
export function readNames(title) {
  const found = [];
  const pattern =
    /([ぁ-ん]+?|\p{Script=Han}[\p{Script=Han}々]*|[ァ-ヶー]{2,10}|[A-Za-z]{2,15})(さん|くん|ちゃん|先生|教授|先輩)/gu;
  const text = title.normalize('NFKC');
  for (const hit of text.matchAll(pattern)) {
    let [, name] = hit;
    if (/^[ぁ-ん]+$/.test(name)) {
      // 前の言葉に付いた助詞は、名前に入れない。文の頭なら、名前の1文字目とみなす
      if (hit.index > 0) {
        name = name.replace(
          /^(から|まで|との|への|より|[をにへとがはのでも])(?=[ぁ-ん]{2})/,
          '',
        );
      }
    } else {
      name = name.replace(DAY_WORD, '');
    }
    if (
      name.length >= (/^\p{Script=Han}/u.test(name) ? 1 : 2) &&
      name.length <= 10 &&
      !(/^[\p{Script=Han}ぁ-ん]+$/u.test(name) && name.length > 5) &&
      !COMMON.has(name)
    ) {
      found.push(name + hit[2]);
    }
  }
  return found;
}
/**
 * 項目に書いてある、本人以外の名前を返す。
 * @param {!core.State} state
 * @param {string} text
 * @return {!Array<string>}
 */
const splitOthers = (state, text) =>
  core
    .splitOwners(
      text.replace(/(さん|くん|ちゃん|先生|様)(?:と|・|\s)+/g, '$1、'),
    )
    .filter(
      (name) =>
        !['未定', '相手', 'Muse'].includes(name) &&
        !core.isMe(state.me, name) &&
        !notPeople.has(toPersonKey(name)),
    );
/**
 * これまでに出てきた人を、出てきた順に返す。場所を覚えられるように、順番は変えない。
 * @param {!core.State} state
 * @return {!Array<string>}
 */
export function listNames(state) {
  const names = [];
  const meet = (name) => {
    if (!findSamePerson(names, name)) {
      names.push(name);
    }
  };
  for (const node of state.nodes) {
    splitOthers(state, `${node.who}、${node.owner}`).forEach(meet);
  }
  // 欄に書いていなくても、題に「〇〇さん」とあれば、その人もいる
  for (const node of state.nodes) {
    if (!names.some((name) => mentions(node.title, name))) {
      splitOthers(state, readNames(node.title).join('、')).forEach(meet);
    }
  }
  return names;
}
/**
 * 文に出てくる人を返す。前からいる人なら、その書き方にそろえる。
 * @param {!core.State} state
 * @param {string} text
 * @return {!Array<string>}
 */
export function listNamesIn(state, text) {
  const names = listNames(state);
  return [
    ...new Set([
      ...names.filter((name) => mentions(text, name)),
      ...splitOthers(state, readNames(text).join('、')).map(
        (name) => findSamePerson(names, name) ?? name,
      ),
    ]),
  ];
}
/**
 * 題に、その人の名前が出てくるかどうか。
 * @param {string} title
 * @param {string} name
 * @return {boolean}
 */
function mentions(title, name) {
  const text = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/./gu, (c) => VARIANTS[c] ?? c);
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
 * だれの近くに置くかを決める。担当が決まっていないものは、「担当未定」に集める。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @param {!Array<string>=} names
 * @return {string} だれの近くでもなければ空。
 */
export function findPerson(state, node, names = listNames(state)) {
  if (core.isUnset(state, node)) {
    return core.UNSET;
  }
  const settle = (name) => findSamePerson(names, name) ?? name;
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
  const names = listNames(state);
  const written = splitOthers(state, `${node.who}、${node.owner}`).map((name) =>
    findSamePerson(names, name),
  );
  return names.filter(
    (name) =>
      name !== person && (written.includes(name) || mentions(node.title, name)),
  );
}
/**
 * 相手の側にあるものかどうか。返事待ちと、担当がほかの人のもの。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @return {boolean}
 */
export const isTheirs = (state, node) =>
  node.kind === 'wait' || core.getAssignee(state, node).side === 'theirs';
/**
 * その人から、わたしが受け取る用事かどうか。渡すものなら、いいえ。
 * 題の「〇〇から」「〇〇に」を先に見て、なければ前後のつながりで決める。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @param {string} name
 * @return {boolean}
 */
export function isReceiving(state, node, name) {
  if (!name || name === core.UNSET || isTheirs(state, node)) {
    return false;
  }
  const text = node.title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/./gu, (c) => VARIANTS[c] ?? c);
  const key = toPersonKey(name).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const way = new RegExp(
    `${key}(?:${NAME_ENDINGS.join('|')})?(から|に|へ)`,
  ).exec(text)?.[1];
  if (way) {
    return way === 'から';
  }
  const isNear = (id) => {
    const other = core.findItem(state, id);
    return isTheirs(state, other) && findPerson(state, other) === name;
  };
  return (
    state.links.some((link) => link.to === node.id && isNear(link.from)) &&
    !state.links.some((link) => link.from === node.id && isNear(link.to))
  );
}
/**
 * わたしの、まだ終わっていないものが、これを待っているかどうか。
 * @param {!core.State} state
 * @param {!core.Node} node
 * @return {boolean}
 */
function isNeededByMe(state, node) {
  const inside = new Set([
    node.id,
    ...core.getAncestors(state, node.id).map((p) => p.id),
  ]);
  return state.links.some((link) => {
    const next = core.findItem(state, link.to);
    return (
      inside.has(link.from) &&
      !core.isClosed(state, next) &&
      core.getAssignee(state, next).side !== 'theirs'
    );
  });
}
/**
 * 人ごとに、わたしとの間にあるタスクを集める。待っているもの、わたしがやるものの順。
 * その人がやるだけのことは地図に出さず、theirs に分ける。
 * @param {!core.State} state
 * @param {!core.View} view
 * @param {!Array<string>=} added まだタスクのない、足したばかりの人。
 * @return {{places: !Array<!Place>, mine: !Place, idle: !Array<string>}}
 *     mine は、わたしだけのもの。idle は、わたしとの間に、今は何もない人。
 */
export function groupByPerson(state, view, added = []) {
  const names = listNames(state);
  const isAdded = (name) =>
    added.some((x) => findSamePerson(names, x) === name || x === name);
  const fresh = added.filter((name) => !findSamePerson(names, name));
  const open = state.nodes.filter(
    (n) =>
      !['goal', 'habit', 'wish', 'block', 'source'].includes(n.kind) &&
      !core.isClosed(state, n) &&
      !core.getChildren(state, n.id).some((k) => !core.isClosed(state, k)),
  );
  const leftOf = new Map(
    open.map((n) => [
      n.id,
      // 今日足したばかりのものは、日付がなくても、しばらく前の方に出す
      core.findNearestDue(state, n, view.day)?.left ??
        (n.made.happened.slice(0, 10) === view.day ? 7.5 : Infinity),
    ]),
  );
  const all = Map.groupBy(open, (n) => findPerson(state, n, names));
  const toPlace = (name) => {
    const sorted = (all.get(name) ?? []).toSorted((a, b) => {
      const [first, second] = [leftOf.get(a.id), leftOf.get(b.id)];
      return first === second ? 0 : first - second;
    });
    const waits = sorted.filter(
      (n) =>
        isTheirs(state, n) && (n.kind === 'wait' || isNeededByMe(state, n)),
    );
    return {
      name,
      items: [...waits, ...sorted.filter((n) => !isTheirs(state, n))],
      theirs: sorted.filter((n) => isTheirs(state, n)),
    };
  };
  const places = [...names, ...fresh, core.UNSET].map(toPlace);
  const isShown = (place) => place.items.length > 0 || isAdded(place.name);
  return {
    places: places.filter(isShown),
    mine: toPlace(''),
    idle: places
      .filter((p) => !isShown(p) && p.name !== core.UNSET)
      .map((p) => p.name),
  };
}
/**
 * その人に起こりそうなこと。作り話はせず、記録にある推測と、前のものが終わると回ってくるものだけを返す。
 * @param {!core.State} state
 * @param {!Place} place
 * @return {{next: !Array<!core.Node>, guesses: !Array<!core.LedgerEvent>}}
 */
export function listLikely(state, place) {
  const isAbout = (event) => {
    const node = core.findItem(state, event.item);
    const {who, owner, title} = event.data;
    return (
      [who, owner].some(
        (x) =>
          x &&
          core
            .splitOwners(x)
            .some((y) => toPersonKey(y) === toPersonKey(place.name)),
      ) ||
      mentions(title ?? '', place.name) ||
      (!!node && findPerson(state, node) === place.name)
    );
  };
  return {
    next: place.theirs.filter((n) => core.getBlockers(state, n).length > 0),
    guesses: place.name ? state.guesses.filter(isAbout) : [],
  };
}

/** 札と人の大きさ。札は style.css の .node、人は .person と同じ。 */
export const CARD = {w: 168, h: 76};
export const PERSON = {w: 140, h: 88};
/** いちばん上の人の上に置く、滝と崖の高さ。 */
export const SKY = 96;
const GAP = 14;
const ROW = CARD.h + GAP;
const COLUMN = CARD.w + 24;
/** 自分で置いていない札を、1人の近くにいくつまで出すか。 */
const SHOWN_NEAR = 5;
/** 札を、その人からどこまで離して置くか。 */
const REACH = ROW * 7;
/** 札の題が2行と日付まで読める、いちばん小さい大きさ。 */
const READABLE = 0.46;
/** 人のかたまりと、次のかたまりの間。 */
const CLUSTER_GAP = 40;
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
 * 札を置く候補を、近い順に出す。人の札はわたしのいる側へ、わたしだけの札は左右へ伸ばす。
 * @param {string} name
 * @param {number} toward わたしが下にいれば 1、上にいれば -1。
 * @param {number} sides わたしの左右に、何列ずつ置くか。
 */
function* listSlots(name, toward, sides) {
  if (!name) {
    const first = PERSON.w / 2 + GAP;
    for (let row = 0; ; row++) {
      for (const y of row ? [row * ROW, -row * ROW] : [0]) {
        for (let side = 0; side < sides; side++) {
          const x = first + side * COLUMN;
          yield {x: -x - CARD.w, y: y - CARD.h / 2};
          yield {x, y: y - CARD.h / 2};
        }
      }
    }
  }
  const low = PERSON.h / 2 + GAP;
  for (let row = 0; ; row++) {
    const near = low + row * ROW;
    yield {x: -CARD.w / 2, y: toward > 0 ? near : -near - CARD.h};
    if (row >= SHOWN_NEAR) {
      const far = low + (row - SHOWN_NEAR) * ROW;
      yield {x: -CARD.w / 2, y: toward > 0 ? -far - CARD.h : far};
    }
  }
}
/**
 * 初めの置き場所。わたしを真ん中に、人を上と下へ、画面にいちばん大きく収まる列の数で並べる。
 * @param {!Array<{name: string, count: number, isUp: boolean}>} clusters わたしのほかの人と、札の数。isUp は、今その人の番か。
 * @param {number} own わたしだけの札の数。
 * @param {{width: number, height: number}} screen
 * @return {{people: !Map<string, {x: number, y: number}>, sides: number, scale: number}}
 */
function arrangePeople(clusters, own, screen) {
  /** @type {*} */
  let best = null;
  for (let columns = 1; columns <= 9; columns++) {
    const sides = columns >= 5 ? 2 : 1;
    const half =
      Math.max(PERSON.h, Math.ceil(own / (sides * 2)) * ROW) / 2 + CLUSTER_GAP;
    const ends = new Map();
    const people = new Map([['', {x: 0, y: 0}]]);
    for (const {name, count, isUp} of clusters) {
      // わたしに近い所から埋める
      let spot = null;
      for (let column = 0; column < columns; column++) {
        const x = (column - (columns - 1) / 2) * COLUMN;
        for (const side of [-1, 1]) {
          const end = ends.get(`${column}${side}`) ?? half;
          // 今その番の人は滝の側。水が、いつも上から下へ流れる
          const isWrong = isUp !== side < 0;
          const cost = end + Math.abs(x) * 0.3 + (isWrong ? 2.5 * ROW : 0);
          if (!spot || cost < spot.cost) {
            spot = {key: `${column}${side}`, x, side, end, cost};
          }
        }
      }
      const reach = spot.end + count * ROW + PERSON.h / 2;
      people.set(name, {x: spot.x, y: spot.side * reach});
      ends.set(spot.key, reach + PERSON.h / 2 + CLUSTER_GAP);
    }
    const top = Math.max(half, ...[...people.values()].map((p) => -p.y + 44));
    const bottom = Math.max(half, ...[...people.values()].map((p) => p.y + 44));
    const width = Math.max(
      columns * COLUMN,
      own ? PERSON.w + sides * 2 * COLUMN : PERSON.w,
    );
    const scale = Math.min(
      screen.width / width,
      screen.height / (top + bottom + SKY),
    );
    if (!best || scale > best.scale) {
      best = {people, sides, scale};
    }
  }
  return best;
}
/**
 * 人と札の置き場所を決める。本人が置いた所は動かさない。まだのものだけ、空いている所に入れる。
 * @param {!Array<!Place>} places 最後は、わたしだけのもの。
 * @param {{
 *   width: number,
 *   height: number,
 *   findPersonSpot: function(string): ?{x: number, y: number},
 *   findTaskSpot: function(string, string): ?{x: number, y: number},
 *   isClose: boolean,
 *   isPlaced: function(string, string): boolean,
 *   opened: !Set<string>,
 * }} options 札の位置は、人の真ん中からの差。
 * @return {{
 *   people: !Map<string, {x: number, y: number}>,
 *   tasks: !Map<string, {x: number, y: number, name: string}>,
 *   folds: !Map<string, {x: number, y: number, count: number}>,
 *   counts: !Map<string, number>,
 * }}
 */
export function layoutPeople(places, options) {
  // 文字が読める大きさで全員が入るまで、出す札を減らす。寄った時は、多く出す
  const plan = (limit, own) =>
    places.map(({name, items, isUp = false, nowCount = Infinity}) => {
      const isMine = !name;
      // 引いて見ている時は、わたしだけのものは、今できるものだけ
      const most = isMine
        ? Math.min(own, options.isClose ? Infinity : nowCount)
        : limit;
      let room =
        most - items.filter((n) => options.isPlaced(n.id, name)).length;
      const shown = items.filter(
        (n) =>
          options.opened.has(name) ||
          options.isPlaced(n.id, name) ||
          room-- > 0,
      );
      const hidden = items.length - shown.length;
      // 引いて見ている時は「ほか」の札を置かず、しまった数を人の所に出す
      const isFolded = hidden > 0 && options.isClose;
      return {
        name,
        isUp,
        shown,
        hidden,
        isFolded,
        count: shown.length + +isFolded,
      };
    });
  const arrange = (list) =>
    arrangePeople(list.slice(0, -1), list.at(-1).count, options);
  const base = [
    [3, 6],
    [2, 6],
    [2, 4],
    [2, 2],
    [1, 4],
    [1, 2],
    [0, 0],
  ].find(
    ([limit, own]) => !limit || arrange(plan(limit, own)).scale >= READABLE,
  );
  const plans = options.isClose
    ? plan(SHOWN_NEAR, SHOWN_NEAR * 2)
    : plan(...base);
  const first = arrange(plans);
  const isFirstTime = plans.every(({name}) => !options.findPersonSpot(name));
  const people = new Map();
  const tasks = new Map();
  const folds = new Map();
  const counts = new Map();
  /** @type {!Array<*>} */
  const taken = [];
  const isFree = (box) =>
    !taken.some(
      (other) =>
        box.x < other.x + other.w &&
        box.x + box.w > other.x &&
        box.y < other.y + other.h &&
        box.y + box.h > other.y,
    );
  const takePerson = (name, {x, y}) => {
    people.set(name, {x, y});
    taken.push({x: x - PERSON.w / 2, y: y - PERSON.h / 2, ...PERSON});
  };
  for (const {name} of plans) {
    const spot = isFirstTime
      ? first.people.get(name)
      : options.findPersonSpot(name);
    if (spot) {
      takePerson(name, spot);
    }
  }
  const toBox = (name, spot) => ({
    x: people.get(name).x + spot.x,
    y: people.get(name).y + spot.y,
    ...CARD,
  });
  const takeTask = (name, id, box) => {
    tasks.set(id, {x: box.x, y: box.y, name});
    taken.push(box);
  };
  // 本人が置いた札を先に全部押さえてから、残りを空いた所へ入れる
  for (const {name, shown} of plans) {
    for (const node of shown) {
      if (people.has(name) && options.isPlaced(node.id, name)) {
        takeTask(
          name,
          node.id,
          toBox(name, options.findTaskSpot(node.id, name)),
        );
      }
    }
  }
  for (const {name, shown} of plans) {
    for (const node of shown) {
      const spot = people.has(name) && options.findTaskSpot(node.id, name);
      if (spot && !tasks.has(node.id) && isFree(toBox(name, spot))) {
        takeTask(name, node.id, toBox(name, spot));
      }
    }
  }
  for (const {name, count, isUp} of plans) {
    if (!people.has(name)) {
      // 後から出てきた人は、わたしの近くの空いた所へ。今その番の人は、滝の側から探す
      const tall = PERSON.h + count * ROW;
      const {x, y} = people.get('') ?? {x: 0, y: 0};
      const box = {
        x: x - CARD.w / 2,
        y: isUp ? y - 60 - tall : y + 60,
        w: CARD.w,
        h: tall,
      };
      const shift = findFreeShift([box], taken);
      const isAbove = box.y + shift.y + tall / 2 < y;
      takePerson(name, {
        x: x + shift.x,
        y: box.y + shift.y + (isAbove ? PERSON.h / 2 : tall - PERSON.h / 2),
      });
    }
  }
  for (const {name, shown, hidden, isFolded} of plans) {
    const toward = people.get(name).y <= people.get('').y ? 1 : -1;
    const findSlot = () => {
      for (const slot of listSlots(name, toward, first.sides)) {
        const box = toBox(name, slot);
        // 遠くへ押し出すと、だれのものか分からない。置けない分は、しまった数に入れる
        if (Math.abs(slot.y) > REACH && !options.opened.has(name)) {
          return null;
        }
        if (isFree(box)) {
          return box;
        }
      }
    };
    for (const node of shown.filter((n) => !tasks.has(n.id))) {
      const slot = findSlot();
      if (slot) {
        takeTask(name, node.id, slot);
      }
    }
    const left = hidden + shown.filter((n) => !tasks.has(n.id)).length;
    const box = isFolded && findSlot();
    if (box) {
      folds.set(name, {x: box.x, y: box.y, count: left});
      taken.push(box);
    }
    counts.set(name, box ? 0 : left);
  }
  return {people, tasks, folds, counts};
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
