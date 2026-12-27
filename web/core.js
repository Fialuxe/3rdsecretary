/**
 * @fileoverview 出来事の積み重ねから、今の状態を導くルール。
 * 画面とサーバーが同じものを使う。DOMにもCloudflareにも依存しない。
 */

/**
 * 出典。どのチャット、メール、画面から来たか。
 * @typedef {{type: string, ref: string, quote?: string}} Source
 */

/**
 * 出来事。足すだけで、書き換えない。
 * @typedef {{
 *   id: string,
 *   seq: number,
 *   batch: string,
 *   happened: string,
 *   recorded: string,
 *   kind: string,
 *   item: ?string,
 *   data: *,
 *   by: string,
 *   source: !Source,
 *   certainty: string,
 * }} LedgerEvent
 */

/**
 * 毎週の時間。week は曜日の番号で、0が日曜。
 * @typedef {{week: !Array<number>, from: string, to: string}} Weekly
 */

/**
 * 項目。出来事から導いた今の姿。
 * @typedef {{
 *   id: string,
 *   title: string,
 *   kind: string,
 *   in: ?string,
 *   by: string,
 *   on: !Array<string>,
 *   maybe: !Array<!Array<string>>,
 *   top: boolean,
 *   who: string,
 *   owner: string,
 *   size: ?Array<number>,
 *   until: ?{day: string, then: string},
 *   weekly: ?Weekly,
 *   done: boolean,
 *   doneAt: string,
 *   result: string,
 *   note: string,
 *   did: string,
 *   asked: boolean,
 *   checked: ?LedgerEvent,
 *   since: string,
 *   gone: boolean,
 *   goneBy?: !LedgerEvent,
 *   made: !LedgerEvent,
 *   last: !LedgerEvent,
 * }} Node
 */

/**
 * 順番の線。when は、その道に進む条件。
 * @typedef {{from: string, to: string, when: string}} Link
 */

/**
 * 人の名前。show は見せる名前、names は別の書き方。state.names は、本人が先頭で、ほかの人が続く。
 * @typedef {{show: string, names: !Array<string>, set: boolean}} Me
 */

/**
 * 今の状態。gone は消した項目、dead は打ち消された出来事、late は後から届いた古い出来事の番号。
 * @typedef {{
 *   nodes: !Array<!Node>,
 *   byId: !Map<string, !Node>,
 *   gone: !Array<!Node>,
 *   links: !Array<!Link>,
 *   all: !Array<!LedgerEvent>,
 *   dead: !Set<string>,
 *   late: !Set<string>,
 *   me: !Me,
 *   names: !Array<!Me>,
 *   ease: {on: boolean, since: string},
 *   seq: number,
 *   whys: !Map<string, !Array<!LedgerEvent>>,
 *   guesses: !Array<!LedgerEvent>,
 *   offs?: !Map<string, boolean>,
 *   arrivals?: !Map<string, boolean>,
 * }} State
 */

/** @typedef {ReturnType<typeof buildView>} View */
/** @typedef {ReturnType<typeof buildFrame>} Frame */

/**
 * 点検で知らせるまでの日数。仮の値で、根拠になる調査はない。
 */
export const LIMIT_DAYS = {
  wait: 7,
  stale: 14,
  maybe: 7,
  fork: 7,
  near: 3,
  room: 3,
  aging: 7,
};
/**
 * 1日のミリ秒。
 */
const DAY_MS = 864e5;
/**
 * 重複を除く。
 * @template T
 * @param {!Array<T>} a
 * @return {!Array<T>}
 */
const unique = (a) => [...new Set(a)];
/**
 * 日本時間の今日の日付を返す。
 * @param {number=} now ミリ秒の時刻。
 * @return {string} YYYY-MM-DD
 */
export const getToday = (now = Date.now()) =>
  new Date(now + 9 * 36e5).toISOString().slice(0, 10);
/**
 * 日本時間の日時を、分まで返す。
 * @param {number=} now ミリ秒の時刻。
 * @return {string} YYYY-MM-DDTHH:MM
 */
export const getTimestamp = (now = Date.now()) =>
  new Date(now + 9 * 36e5).toISOString().slice(0, 16);
/**
 * 日付に日数を足す。
 * @param {string} d
 * @param {number} n 負の数なら前へ戻る。
 * @return {string}
 */
export const addDays = (d, n) =>
  new Date(Date.parse(d) + n * DAY_MS).toISOString().slice(0, 10);
/**
 * 2つの日付の間の日数を数える。時刻は無視する。
 * @param {string} a
 * @param {string} b
 * @return {number} b が a より前なら負の数。
 */
export const countDaysBetween = (a, b) =>
  Math.round(
    (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY_MS,
  );
/**
 * 日付を「12/28」の形にする。
 * @param {string} d
 * @return {string}
 */
export const formatMonthDay = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
/**
 * 日時から日付だけを取る。時刻は日付の後ろに付く（締切は T07:59、予定は T16:00 か T16:00-17:00）。
 * @param {string} d
 * @return {string}
 */
export const getDatePart = (d) => d.slice(0, 10);
/**
 * 日時から時刻だけを取る。時刻がなければ空の文字。
 * @param {string} d
 * @return {string}
 */
export const getTimePart = (d) => d.slice(11);
/**
 * 日時を「12/28 16:00」の形にする。時刻がなければ日付だけ。
 * @param {string} d
 * @return {string}
 */
export const formatDateTime = (d) =>
  formatMonthDay(d) + (getTimePart(d) && ` ${getTimePart(d)}`);
/**
 * 続く日をまとめて「12/28〜12/30と1/5」の形にする。
 * @param {!Array<string>} dates 早い順の日時。
 * @return {string}
 */
export const formatDates = (dates) => {
  const out = [];
  for (const date of dates) {
    const scope = out.at(-1);
    if (
      scope &&
      date.length === 10 &&
      scope[1].length === 10 &&
      countDaysBetween(scope[1], date) === 1
    ) {
      scope[1] = date;
    } else {
      out.push([date, date]);
    }
  }
  return out
    .flatMap(([a, b]) =>
      a === b
        ? [formatDateTime(a)]
        : countDaysBetween(a, b) === 1
          ? [formatDateTime(a), formatDateTime(b)]
          : [`${formatMonthDay(a)}〜${formatMonthDay(b)}`],
    )
    .join('と');
};
const WEEKDAY_NAMES = '日月火水木金土';
/**
 * 曜日の番号を返す。
 * @param {string} d
 * @return {number} 0が日曜。
 */
const getWeekday = (d) => new Date(getDatePart(d)).getUTCDay();
/**
 * 毎週の時間を「毎週土 10:00-12:00」の形にする。
 * @param {!Weekly} w
 * @return {string}
 */
export const formatWeekly = (w) =>
  `毎週${w.week.map((i) => WEEKDAY_NAMES[i]).join('')}${w.from ? ` ${w.from}${w.to ? `-${w.to}` : ''}` : ''}`;
/**
 * 候補の範囲を「12/28〜12/30」「1/5以降」の形にする。
 * @param {!Array<string>} span はじめとおわり。片方は空でもよい。
 * @return {string}
 */
export const formatDateRange = ([a, b]) =>
  a && a === b
    ? formatMonthDay(a)
    : a && b
      ? `${formatMonthDay(a)}〜${formatMonthDay(b)}`
      : a
        ? `${formatMonthDay(a)}以降`
        : `${formatMonthDay(b)}まで`;
/**
 * 実在する日付（YYYY-MM-DD）かどうか。
 * @param {*} v
 * @return {boolean}
 */
export const isDate = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().startsWith(v);
/**
 * 日付か、時刻付きの日付かどうか。
 * @param {*} v
 * @return {boolean}
 */
const isDateTime = (v) =>
  typeof v === 'string' &&
  isDate(v.slice(0, 10)) &&
  (v.length === 10 || /^T([01]\d|2[0-3]):[0-5]\d$/.test(v.slice(10)));

/**
 * 時刻（HH:MM）かどうか。
 * @param {string} v
 * @return {boolean}
 */
const isClock = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
/**
 * 予定の日時かどうか。終わりの時刻が付いていてもよい。
 * @param {*} v
 * @return {boolean}
 */
const isScheduleTime = (v) =>
  typeof v === 'string' &&
  (v.length < 17
    ? isDateTime(v)
    : v[16] === '-' &&
      isDateTime(v.slice(0, 16)) &&
      isClock(v.slice(17)) &&
      v.slice(17) > v.slice(11, 16));
/**
 * 出来事を並べる時刻を決める。
 * 日付だけの出来事は、その日に積んだなら積んだ時刻、後から積んだなら昼とみなす。
 * @param {!LedgerEvent} e
 * @return {string}
 */
const getSortKey = (e) =>
  e.happened.length > 10
    ? e.happened
    : e.happened === e.recorded.slice(0, 10)
      ? e.recorded.slice(0, 16)
      : `${e.happened}T12:00`;
/**
 * 出来事の種類ごとの、書き換える所。同じ所の出来事は、新しい方が勝つ。
 */
const SLOT_BY_KIND = {
  done: 'state',
  reopen: 'state',
  ask: 'state',
  reply: 'state',
  decide: 'state',
  type: 'type',
  name: 'title',
  move: 'in',
  drop: 'gone',
  by: 'by',
  on: 'when',
  maybe: 'when',
  top: 'top',
  owner: 'owner',
  size: 'size',
  did: 'did',
  until: 'until',
  weekly: 'weekly',
  me: 'me',
  person: 'person',
  ease: 'ease',
  note: 'note',
};
/**
 * 出来事が書き換える所を返す。どこも書き換えなければ undefined。
 * @param {{kind: string, data?: *}} e
 * @return {string|undefined}
 */
const getSlot = (e) =>
  e.kind === 'link' || e.kind === 'unlink'
    ? `link:${e.data.to}`
    : SLOT_BY_KIND[e.kind];
/**
 * 出来事の種類と、画面に出す名前。
 */
export const EVENT_LABELS = {
  conflict: '食い違いがあった',
  make: '作った',
  name: '名前を変えた',
  move: '移した',
  link: 'つないだ',
  unlink: '線を外した',
  drop: '消した',
  by: '締切',
  on: '決まった日',
  maybe: '候補',
  top: '最優先',
  type: '種類',
  owner: '担当者',
  size: '所要の幅',
  me: '自分の名前を決めた',
  person: '人の名前を揃えた',
  ease: '見え方',
  note: 'メモ',
  why: '背景',
  until: 'いつまで待つか',
  weekly: '毎週の時間',
  done: '終わった',
  reopen: '開き直した',
  ask: '相手に渡した',
  reply: '返事が来た',
  decide: '決まった',
  did: '今日やった',
  check: '確かめた',
  void: '打ち消した',
  settle: '確かめることに答えた',
};
/**
 * 項目の種類と、画面に出す名前。
 */
export const ITEM_TYPE_LABELS = {
  goal: 'ゴール',
  task: 'やること',
  wait: '待ち',
  wish: 'いつか',
  habit: '習慣',
  block: '使えない時間',
  source: '大きな流れ',
};
/**
 * 確かさと、画面に出す名前。
 */
export const CERTAINTY_LABELS = {
  said: '本人の発言',
  record: '記録',
  guess: '推測',
};

/**
 * 出来事から、今の状態を組み立てる。
 * 推測と、打ち消された出来事は、項目に反映しない。
 * @param {!Array<!LedgerEvent>} events
 * @return {!State}
 */
export function buildState(events) {
  const all = [...events].sort((a, b) => a.seq - b.seq);
  const dead = new Set();
  for (const e of [...all].reverse()) {
    if (e.kind === 'void' && !dead.has(e.id)) {
      for (const id of e.data.ids) {
        dead.add(id);
      }
    }
  }
  const settled = new Map(
    all
      .filter((e) => e.kind === 'settle' && !dead.has(e.id))
      .map((e) => [e.data.of, e.data.ok]),
  );
  const live = all.filter(
    (e) => !dead.has(e.id) && e.kind !== 'void' && e.kind !== 'settle',
  );
  const real = live.filter((e) => e.certainty !== 'guess');
  const nodes = [];
  const byId = new Map();
  const links = [];
  const late = new Set();
  const top = new Map();
  for (const event of real) {
    if (event.kind === 'make' && !byId.has(event.item)) {
      const node = {
        id: event.item,
        title: event.data.title,
        kind: event.data.kind ?? 'task',
        in: event.data.in ?? null,
        by: '',
        on: [],
        maybe: [],
        top: false,
        who: event.data.who ?? '',
        owner: event.data.owner ?? '',
        size: null,
        until: null,
        weekly: null,
        done: false,
        doneAt: '',
        result: '',
        note: '',
        did: '',
        asked: false,
        checked: null,
        since: event.happened.slice(0, 10),
        gone: false,
        made: event,
        last: event,
      };
      nodes.push(node);
      byId.set(node.id, node);
    }
  }
  const order = [...real]
    .filter((e) => e.kind !== 'make')
    .sort((a, b) =>
      getSortKey(a) < getSortKey(b)
        ? -1
        : getSortKey(a) > getSortKey(b)
          ? 1
          : a.seq - b.seq,
    );
  const myself = {show: '本人', names: [], set: false};
  /** @type {!Array<!Me>} */
  let people = [];
  const ease = {on: false, since: ''};
  for (const event of order) {
    if (event.kind === 'ease') {
      ease.on = event.data.on;
      ease.since = event.happened.slice(0, 10);
      continue;
    }
    if (event.kind === 'me') {
      Object.assign(myself, event.data, {set: true});
      continue;
    }
    if (event.kind === 'person') {
      people = settlePerson(people, event.data);
      continue;
    }
    const node = byId.get(event.item);
    const data = event.data ?? {};
    if (!node) {
      continue;
    }
    if (
      event.kind !== 'conflict' &&
      !['note', 'why'].includes(event.kind) &&
      (getSortKey(event) >= getSortKey(node.last) || node.last.kind === 'make')
    ) {
      node.last = event;
    }
    const slotName = getSlot(event);
    const slotKey = `${event.item}/${slotName}`;
    if (slotName) {
      const was = top.get(slotKey) ?? [];
      for (const p of was) {
        if (p.seq > event.seq) {
          late.add(p.id);
        }
      }
      top.set(slotKey, [...was, event]);
    } // 後から届いたが、もっと新しい出来事が既にあった
    switch (event.kind) {
      case 'name':
        node.title = data.title;
        break;
      case 'move':
        if (
          !data.in ||
          (byId.has(data.in) &&
            data.in !== node.id &&
            !getAncestorIds(byId, data.in).includes(node.id))
        ) {
          node.in = data.in ?? null;
        }
        break;
      case 'link': {
        const index = links.findIndex(
          (l) => l.from === node.id && l.to === data.to,
        );
        if (index >= 0) {
          links[index].when = data.when ?? '';
        } else if (byId.has(data.to)) {
          links.push({from: node.id, to: data.to, when: data.when ?? ''});
        }
        break;
      }
      case 'unlink': {
        const i = links.findIndex(
          (l) => l.from === node.id && l.to === data.to,
        );
        if (i >= 0) {
          links.splice(i, 1);
        }
        break;
      }
      case 'drop':
        node.gone = true;
        node.goneBy = event;
        break;
      case 'by':
        node.by = data.day ?? '';
        break;
      case 'on':
        node.on = [...(data.days ?? [])].sort();
        if (node.on.length) {
          node.maybe = [];
        }
        break;
      case 'maybe':
        node.maybe = data.spans ?? [];
        if (node.maybe.length) {
          node.on = [];
        }
        break;
      case 'note':
        node.note = data.text;
        break;
      case 'top':
        node.top = !!data.yes;
        break;
      case 'type':
        if (data.kind === 'wait' && node.kind !== 'wait') {
          node.since = event.happened.slice(0, 10);
          node.asked = true;
        }
        node.kind = data.kind;
        if (data.kind === 'habit') {
          node.done = false;
        }
        if (data.who !== undefined) {
          node.who = data.who;
        }
        break;
      case 'owner':
        node.owner = data.who ?? '';
        break;
      case 'size':
        node.size = data.days ?? null;
        break;
      case 'until':
        node.until =
          data.day || data.then
            ? {day: data.day ?? '', then: data.then ?? ''}
            : null;
        break;
      case 'weekly':
        node.weekly = data.week?.length ? data : null;
        break;
      case 'done':
        node.done = true;
        node.doneAt = event.happened.slice(0, 10);
        break;
      case 'reopen':
        node.done = false;
        node.result = '';
        node.since = event.happened.slice(0, 10);
        break;
      case 'check':
        node.checked = event;
        break;
      case 'ask':
        node.kind = 'wait';
        node.done = false;
        node.asked = true;
        if (data.who) {
          node.who = data.who;
        }
        node.since = event.happened.slice(0, 10);
        break;
      case 'reply':
        node.done = true;
        node.doneAt = event.happened.slice(0, 10);
        break;
      case 'decide':
        node.done = true;
        node.result = data.result;
        node.doneAt = event.happened.slice(0, 10);
        break;
      case 'did':
        node.did = event.happened.slice(0, 10);
        break;
    }
  }
  // 消したものを挟んでいた順番は、前後をつなぎ直して残す
  for (const node of nodes) {
    if (node.gone) {
      const pre = links.filter((l) => l.to === node.id);
      const post = links.filter((l) => l.from === node.id);
      for (let i = links.length - 1; i >= 0; i--) {
        if (links[i].from === node.id || links[i].to === node.id) {
          links.splice(i, 1);
        }
      }
      for (const previous of pre) {
        for (const b of post) {
          if (
            previous.from !== b.to &&
            !getAncestorIds(byId, previous.from).includes(b.to) &&
            !getAncestorIds(byId, b.to).includes(previous.from) &&
            !links.some((l) => l.from === previous.from && l.to === b.to)
          ) {
            links.push({from: previous.from, to: b.to, when: previous.when});
          }
        }
      }
    }
  }
  const names = [myself, ...people];
  for (const node of nodes) {
    node.title = unifyNames(names, node.title);
    node.who = unifyNames(names, node.who);
    node.owner =
      node.owner &&
      unique(
        splitOwners(node.owner).map((o) =>
          isMe(myself, o) ? myself.show : unifyNames(people, o),
        ),
      ).join('、');
  }
  const out = nodes.filter((n) => !n.gone);
  const has = new Set(out.map((n) => n.id));
  for (const n of out) {
    while (n.in && !has.has(n.in)) {
      n.in = byId.get(n.in)?.in ?? null;
    }
  }
  const state = /** @type {!State} */ ({
    nodes: out,
    byId: new Map(out.map((n) => [n.id, n])),
    gone: nodes.filter((n) => n.gone),
    links: links.filter((l) => has.has(l.from) && has.has(l.to)),
    all,
    dead,
    late,
    me: myself,
    names,
    ease,
    seq: all.at(-1)?.seq ?? 0,
    // 起きた日の順。まだ推測の項目にも、なぜ聞くのかとして付く
    whys: Map.groupBy(
      real
        .filter((e) => e.kind === 'why')
        .sort(
          (a, b) =>
            a.happened.slice(0, 10).localeCompare(b.happened.slice(0, 10)) ||
            a.seq - b.seq,
        ),
      (e) => e.item,
    ),
    guesses: [],
  });
  const isOpenGuess = (e) => e.certainty === 'guess' && !settled.has(e.id);
  // まだ推測の項目に付いた、締切やつながりの推測もある
  const known = new Set([
    ...has,
    ...live
      .filter((e) => e.kind === 'make' && isOpenGuess(e))
      .map((e) => e.item),
  ]);
  state.guesses = live.filter(
    (event) =>
      isOpenGuess(event) &&
      (event.kind === 'make'
        ? !byId.has(event.item)
        : known.has(event.item) &&
          (event.kind !== 'link' || known.has(event.data.to))) &&
      !real.some(
        (r) =>
          r.item === event.item &&
          getSlot(r) &&
          getSlot(r) === getSlot(event) &&
          r.seq > event.seq,
      ),
  );
  return state;
}
/**
 * まだ答えていない、項目そのものの推測。
 * @param {!State} state
 * @param {?string} id
 * @return {!LedgerEvent|undefined}
 */
export const findGuessedItem = (state, id) =>
  state.guesses.find((e) => e.kind === 'make' && e.item === id);
/**
 * 1回の答えで一緒に決まる推測をまとめる。用事と、それが行き着くゴールは対で聞く。
 * @param {!State} state
 * @param {!LedgerEvent} event 聞くことの中心の推測。
 * @return {{goal: (!LedgerEvent|undefined), parts: !Array<!LedgerEvent>, link: (?{from: string, to: string})}}
 *     link は、台帳に線がなくても、対と読んだ時のつながり。
 */
export function readQuestion(state, event) {
  if (event.kind !== 'make') {
    return {goal: undefined, parts: [], link: null};
  }
  const isGoalGuess = (e) => e?.data.kind === 'goal';
  const wires = state.guesses.filter((e) => e.kind === 'link');
  let goal;
  let link = null;
  if (!isGoalGuess(event)) {
    goal = wires
      .filter((e) => e.item === event.item)
      .map((e) => findGuessedItem(state, e.data.to))
      .find(isGoalGuess);
    // 線のない古い推測。一緒に積まれたのが用事1つとゴール1つだけなら、対と読む
    const twins = state.all.filter(
      (e) =>
        e.batch === event.batch &&
        e.kind === 'make' &&
        e.certainty === 'guess' &&
        !state.dead.has(e.id),
    );
    const other = twins.find((e) => e !== event);
    if (
      !goal &&
      twins.length === 2 &&
      isGoalGuess(other) &&
      findGuessedItem(state, other.item) &&
      !wires.some((e) => [event.item, other.item].includes(e.item)) &&
      !wires.some((e) => e.data.to === other.item)
    ) {
      goal = other;
      link = {from: event.item, to: other.item};
    }
  }
  const own = new Set([event.item, ...(goal ? [goal.item] : [])]);
  const canStand = (id) => own.has(id) || !!findItem(state, id);
  const parts = state.guesses.filter(
    (e) =>
      e.kind !== 'make' &&
      (own.has(e.item) || own.has(e.data.to)) &&
      canStand(e.item) &&
      (e.kind !== 'link' || canStand(e.data.to)),
  );
  return {goal, parts, link};
}
/**
 * 本人に聞くこと。ほかの問いと一緒に決まる推測は、別に数えない。
 * @param {!State} state
 * @return {!Array<!LedgerEvent>}
 */
function listQuestions(state) {
  const makes = state.guesses.filter((e) => e.kind === 'make');
  const paired = new Set(makes.map((e) => readQuestion(state, e).goal));
  return state.guesses.filter((e) =>
    e.kind === 'make'
      ? !paired.has(e)
      : !findGuessedItem(state, e.item) && !findGuessedItem(state, e.data.to),
  );
}
/**
 * 項目の題を返す。消した項目でも分かる。
 * @param {!State} state
 * @param {?string} id
 * @return {string} 見つからなければ空。
 */
export const getTitle = (state, id) =>
  (findItem(state, id) ?? state.gone.find((n) => n.id === id))?.title ?? '';
/**
 * 消した項目を、新しい順に返す。中身ごと消したものは1つにまとめる。
 * ids を打ち消すと、元の場所に戻る。
 * @param {!State} state
 * @return {!Array<{node: !Node, event: !LedgerEvent, ids: !Array<string>, inside: number}>}
 */
export function listDropped(state) {
  const byId = new Map(state.gone.map((n) => [n.id, n]));
  // 一緒に消した入れ物があれば、いちばん外のものにまとめる
  const findRoot = (node) => {
    const box = byId.get(node.in ?? '');
    return box && box.goneBy.batch === node.goneBy.batch ? findRoot(box) : node;
  };
  const groups = new Map();
  for (const node of state.gone) {
    const root = findRoot(node);
    groups.set(root, [...(groups.get(root) ?? []), node.goneBy.id]);
  }
  return [...groups]
    .map(([node, ids]) => ({
      node,
      event: node.goneBy,
      ids,
      inside: ids.length - 1,
    }))
    .sort((a, b) => b.event.seq - a.event.seq);
}
/**
 * 消すと、中身と前後がどうなるかを調べる。inside は中にある数、before と after は、じかにつながる前と後。
 * @param {!State} state
 * @param {string} id
 * @return {{inside: number, before: !Array<string>, after: !Array<string>}}
 */
export const describeDrop = (state, id) => ({
  inside: getDescendants(state, id).length,
  before: state.links.filter((l) => l.to === id).map((l) => l.from),
  after: state.links.filter((l) => l.from === id).map((l) => l.to),
});
/**
 * 全角半角と大文字小文字の違いを無視して比べる。
 * @param {string} a
 * @param {string} b
 * @return {boolean}
 */
const isSameName = (a, b) =>
  a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
/**
 * 「甲さん、本人」のような担当を、1人ずつに分ける。
 * @param {string} t
 * @return {!Array<string>}
 */
export const splitOwners = (t) =>
  t
    .split(/[、,，／/＋+&＆]/)
    .map((x) => x.trim())
    .filter(Boolean);
/**
 * 担当の名前が本人かどうか。
 * @param {!Me} me
 * @param {string} o
 * @return {boolean}
 */
export const isMe = (me, o) =>
  o === '本人' ||
  isSameName(o, me.show) ||
  me.names.some((x) => isSameName(x, o));
/** 名前の後に付く呼び方。 */
const CALLS = 'さん|さま|くん|ちゃん';
/**
 * 書き方1つを、文の中から探す式にする。ほかの言葉の一部には当てない。
 * @param {string} name
 * @return {string}
 */
function toNamePattern(name) {
  const text = name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  if (/^[\x20-\x7e]+$/.test(name)) {
    return `(?<![A-Za-z0-9])${text}(?![A-Za-z0-9])`;
  }
  if (/^\p{Script=Hiragana}+$/u.test(name)) {
    return `${text}(?=${CALLS})|(?<!\\p{Script=Hiragana})${text}(?=\\P{Script=Hiragana}|$)`;
  }
  if (/^[ァ-ヶー]+$/.test(name)) {
    return `(?<![ァ-ヶー])${text}(?![ァ-ヶー])`;
  }
  // 姓と名の間は、空いていても同じ
  return /^\p{Script=Han}+$/u.test(name) ? [...name].join('\\s*') : text;
}
/**
 * 文の中の名前を、見せる名前に揃える。記録の原文は変えない。
 * @param {!Array<!Me>} names
 * @param {string} text
 * @return {string}
 */
export const unifyNames = (names, text) =>
  names.reduce(
    (unified, person) =>
      unified && person.names.some((x) => x !== person.show)
        ? unified.replace(
            // 見せる名前も一緒に探す。「甲野」を「甲野さん」にする時に、2度付けない
            new RegExp(
              [person.show, ...person.names]
                .sort((a, b) => b.length - a.length)
                .map(toNamePattern)
                .join('|'),
              'giu',
            ),
            () => person.show,
          )
        : unified,
    text,
  );
/**
 * 人の見せる名前を決める。同じ人の前の決め方は、1つにまとめる。
 * @param {!Array<!Me>} people
 * @param {{show: string, names: !Array<string>}} next names が空なら、揃えるのをやめる。
 * @return {!Array<!Me>}
 */
function settlePerson(people, {show, names}) {
  const isAbsorbed = (person) =>
    person.show !== show && names.includes(person.show);
  const all = unique([
    ...names,
    ...people.filter(isAbsorbed).flatMap((person) => person.names),
  ]).filter((x) => x !== show);
  return [
    ...people.filter((person) => person.show !== show && !isAbsorbed(person)),
    ...(all.length ? [{show, names: all, set: true}] : []),
  ];
}
/**
 * 担当を決める。書いてあればそれ、なければ入れ物の担当を引き継ぐ。
 * 本人が画面で作ったものは、書いてなければ本人とみなす。
 * @param {!State} state
 * @param {!Node} node
 * @return {{text: string, from: ?Node, side: string}} side は me、theirs、unset のどれか。
 */
export function getAssignee(state, node) {
  const ownerNode = node.owner
    ? node
    : getAncestors(state, node.id).find((p) => p.owner);
  const text =
    ownerNode?.owner ??
    (['screen', 'import'].includes(node.made.source.type) ? state.me.show : '');
  const list = splitOwners(text).filter((o) => o !== '未定');
  return {
    text: list.join('、'),
    from: ownerNode && ownerNode !== node ? ownerNode : null,
    side: !list.length
      ? 'unset'
      : list.some((o) => isMe(state.me, o))
        ? 'me'
        : 'theirs',
  };
}
/** だれの担当でもない用事を集める所の名前。 */
export const UNSET = '担当未定';
/**
 * だれがやるかが、まだ決まっていない用事かどうか。どの画面の件数も、これで数える。
 * 返事待ちは相手が持っていて、入れ物は中の用事で数えるので、入れない。
 * @param {!State} state
 * @param {!Node} node
 * @return {boolean}
 */
export const isUnset = (state, node) =>
  node.kind === 'task' &&
  !isClosed(state, node) &&
  getAssignee(state, node).side === 'unset' &&
  !getChildren(state, node.id).some((k) => !isClosed(state, k));
/**
 * 中にある、まだ終わっていないものを返す。中をさらに分けた入れ物と、ゴールは、数えない。
 * @param {!State} state
 * @param {string} id
 * @return {!Array<!Node>}
 */
export const listOpenInside = (state, id) =>
  getDescendants(state, id).filter(
    (n) =>
      !isGoal(n) &&
      !isClosed(state, n) &&
      !getChildren(state, n.id).some((k) => !isClosed(state, k)),
  );
/**
 * 外側の入れ物の番号を、内側から順に返す。
 * @param {!Map<string, !Node>} byId
 * @param {string} id
 * @return {!Array<string>}
 */
const getAncestorIds = (byId, id) => {
  const out = [];
  for (
    let n = byId.get(byId.get(id)?.in);
    n && !out.includes(n.id);
    n = byId.get(n.in)
  ) {
    out.push(n.id);
  }
  return out;
};
/**
 * 番号から項目を探す。
 * @param {!State} s
 * @param {?string} id
 * @return {!Node|undefined}
 */
export const findItem = (s, id) => s.byId.get(id);
/**
 * 外側の入れ物を、内側から順に返す。
 * @param {!State} s
 * @param {string} id
 * @return {!Array<!Node>}
 */
export const getAncestors = (s, id) =>
  getAncestorIds(s.byId, id).map((i) => findItem(s, i));
/**
 * すぐ中にある項目を返す。
 * @param {!State} s
 * @param {string} id
 * @return {!Array<!Node>}
 */
export const getChildren = (s, id) => s.nodes.filter((n) => n.in === id);
/**
 * 中にある項目を、奥まで全部返す。
 * @param {!State} s
 * @param {string} id
 * @return {!Array<!Node>}
 */
export const getDescendants = (s, id) =>
  getChildren(s, id).flatMap((n) => [n, ...getDescendants(s, n.id)]);
/**
 * 終わりのある項目（やることか待ち）かどうか。
 * @param {{kind: string}} n
 * @return {boolean}
 */
const isCompletable = (n) => n.kind === 'task' || n.kind === 'wait';
/**
 * ゴールかどうか。することではなく、終わった時にどうなっているかを表す。
 * @param {{kind: string}} n
 * @return {boolean}
 */
export const isGoal = (n) => n.kind === 'goal';
/**
 * 大きな流れかどうか。本人が名前を付けて、用途ごとに海と滝を分けたもの。いつも一番外にあり、終わらない。
 * @param {!Node} n
 * @return {boolean}
 */
export const isSource = (n) => n.kind === 'source';
/**
 * 次へ進む前に、終わるのを待つものかどうか。
 * @param {{kind: string}} n
 * @return {boolean}
 */
const isAwaited = (n) => isCompletable(n) || isGoal(n);
/**
 * ゴールのすぐ手前にあるもの。線でつないだものと、中に入れたもの。
 * @param {!State} state
 * @param {!Node} goal
 * @return {!Array<!Node>}
 */
export const listBefore = (state, goal) =>
  unique([
    ...state.links
      .filter((l) => l.to === goal.id && !isRejectedPath(state, l))
      .map((l) => findItem(state, l.from)),
    ...getChildren(state, goal.id),
  ]).filter(isAwaited);
/**
 * ゴールにたどり着いたかどうか。手前が全部終われば、だれも印を付けなくても着いたことになる。
 * 手前が1つもないものは、着いたとは言わない。
 * @param {!State} state
 * @param {!Node} goal
 * @return {boolean}
 */
function isReached(state, goal) {
  state.arrivals ??= new Map();
  if (!state.arrivals.has(goal.id)) {
    state.arrivals.set(goal.id, false);
    const before = listBefore(state, goal);
    const isUndecided = state.links.some(
      (l) =>
        l.to === goal.id &&
        l.when &&
        findItem(state, l.from).done &&
        !findItem(state, l.from).result,
    );
    state.arrivals.set(
      goal.id,
      !isUndecided &&
        before.every((n) => isClosed(state, n)) &&
        before.some((n) => isDone(state, n)),
    );
  }
  return state.arrivals.get(goal.id);
}
/**
 * ゴールにたどり着いた日。まだなら空。
 * @param {!State} state
 * @param {!Node} goal
 * @return {string}
 */
export const getArrivedDay = (state, goal) =>
  !isDone(state, goal)
    ? ''
    : goal.done
      ? goal.doneAt
      : listBefore(state, goal)
          .filter((n) => isDone(state, n))
          .map((n) =>
            isGoal(n)
              ? getArrivedDay(state, n)
              : n.done
                ? n.doneAt
                : (getAncestors(state, n.id).find((p) => p.done)?.doneAt ?? ''),
          )
          .sort()
          .at(-1);

/* 状態。地図の判断を引き継ぐ */
/**
 * 終わったかどうか。入れ物が終わっていれば、中も終わりとみなす。ゴールは、手前が全部終われば終わり。
 * @param {!State} s
 * @param {!Node} n
 * @return {boolean}
 */
export const isDone = (s, n) =>
  n.done ||
  (isGoal(n) && isReached(s, n)) ||
  getAncestors(s, n.id).some((p) => p.done);
/**
 * 分かれ目の選択肢を返す。分かれ目でなければ空。
 * @param {!State} s
 * @param {!Node} n
 * @return {!Array<string>}
 */
export const getDecisionOptions = (s, n) =>
  unique(s.links.filter((l) => l.from === n.id && l.when).map((l) => l.when));
/**
 * 線の条件とは別の道に決まったかどうか。
 * @param {!State} s
 * @param {!Link} l
 * @return {boolean}
 */
const isRejectedPath = (s, l) => {
  const a = findItem(s, l.from);
  return !!l.when && a.done && !!a.result && a.result !== l.when;
};
/**
 * 線にたどり着くまでに通る、分かれ目と選択肢を集める。
 * @param {!State} state
 * @param {!Link} link
 * @param {!Set<!Link>=} seen
 * @return {!Map<string, !Set<string>>}
 */
function collectDecisions(state, link, seen = new Set()) {
  const out = new Map();
  const add = (k, w) => out.set(k, new Set([...(out.get(k) ?? []), w]));
  if (link.when) {
    add(link.from, link.when);
  }
  if (seen.has(link)) {
    return out;
  }
  seen.add(link);
  const fromIds = new Set([
    link.from,
    ...getAncestorIds(state.byId, link.from),
  ]);
  for (const k of state.links) {
    if (fromIds.has(k.to)) {
      for (const [d, ws] of collectDecisions(state, k, seen)) {
        for (const w of ws) {
          add(d, w);
        }
      }
    }
  }
  return out;
}
/**
 * 2つの道が、同時には通れない組み合わせかどうか。
 * @param {!Map<string, !Set<string>>} a
 * @param {!Map<string, !Set<string>>} b
 * @return {boolean}
 */
const areExclusive = (a, b) =>
  [...a].some(([d, ws]) => b.has(d) && ![...ws].some((w) => b.get(d).has(w)));
/**
 * 手前の線を、どれか1つを通れば足りる組ごとにまとめる。
 * @param {!State} state
 * @param {!Node} node
 * @return {!Array<!Array<!Link>>}
 */
function groupIncomingLinks(state, node) {
  const groups = [];
  const some = state.links.some((l) => l.when);
  for (const link of state.links) {
    if (link.to === node.id) {
      const r = some ? collectDecisions(state, link) : new Map();
      const g =
        some && groups.find((g) => g.every((x) => areExclusive(x.r, r)));
      if (g) {
        g.push({l: link, r});
      } else {
        groups.push([{l: link, r}]);
      }
    }
  }
  return groups.map((g) => g.map((x) => x.l));
}
/**
 * 分かれ目で選ばれず、通らなくなった項目かどうか。
 * @param {!State} state
 * @param {!Node} node
 * @return {boolean}
 */
export function isSkipped(state, node) {
  state.offs ??= new Map();
  if (state.offs.has(node.id)) {
    return state.offs.get(node.id);
  }
  state.offs.set(node.id, false);
  let skipped = false;
  if (state.links.some((l) => l.when) && !isDone(state, node)) {
    const parent = findItem(state, node.in);
    const gone = (l) =>
      isRejectedPath(state, l) || isSkipped(state, findItem(state, l.from));
    const all = groupIncomingLinks(state, node);
    skipped =
      !!(parent && isSkipped(state, parent)) ||
      all.some(
        (g) => g.every(gone) && g.some((l) => isRejectedPath(state, l)),
      ) ||
      (all.length > 0 && all.every((g) => g.every(gone)));
  }
  state.offs.set(node.id, skipped);
  return skipped;
}
/**
 * もうすることがない（終わったか、通らない）かどうか。
 * @param {!State} s
 * @param {!Node} n
 * @return {boolean}
 */
export const isClosed = (s, n) => isDone(s, n) || isSkipped(s, n);
/**
 * 先に終わらせる必要がある項目を返す。
 * @param {!State} state
 * @param {!Node} node
 * @return {!Array<!Node>}
 */
export const getBlockers = (state, node) => {
  const selfIds = new Set([node.id, ...getAncestorIds(state.byId, node.id)]);
  return unique(
    state.links
      .filter((l) => selfIds.has(l.to))
      .filter((l) => {
        const a = findItem(state, l.from);
        return (
          isAwaited(a) &&
          (!isClosed(state, a) || (!!l.when && a.done && !a.result))
        );
      })
      .map((l) => findItem(state, l.from)),
  );
};
/**
 * 項目の今の状態を決める。
 * @param {!State} state
 * @param {!Node} node
 * @param {string=} day
 * @return {string} STATE の見出しのどれか。
 */
export function getStatus(state, node, day = getToday()) {
  if (isDone(state, node)) {
    return 'done';
  }
  if (isSkipped(state, node)) {
    return 'off';
  }
  if (!isCompletable(node)) {
    return node.kind;
  }
  if (getBlockers(state, node).length) {
    return 'rest';
  }
  const kids = getChildren(state, node.id);
  const must = kids.filter((k) => isCompletable(k) && !isSkipped(state, k));
  // 返事待ちは、中に小さいことを入れても、返事が来るまで待ちのまま
  if (kids.length && node.kind !== 'wait') {
    return must.length && must.every((k) => k.done) ? 'check' : 'open';
  }
  return node.kind === 'wait'
    ? 'wait'
    : node.on.length && node.on.every((d) => getDatePart(d) > day)
      ? 'rest'
      : {me: 'ready', theirs: 'theirs', unset: 'unset'}[
          getAssignee(state, node).side
        ];
}
/**
 * 項目の状態と、画面に出す名前。
 */
export const STATUS_LABELS = {
  ready: '今できる',
  theirs: 'ほかの人の番',
  unset: '担当が決まっていない',
  wait: '待ち',
  rest: 'まだ先',
  open: '進行中',
  check: '中は全部終わった',
  done: '終わった',
  off: '通らない道',
  habit: '習慣',
  wish: 'いつか',
  block: '使えない時間',
  goal: 'ゴール',
  source: '大きな流れ',
};
/**
 * 項目の今の状態を、人に見せる言葉にする。
 * @param {!Node} node
 * @param {string} status
 * @return {string}
 */
export const describeStatus = (node, status) =>
  isGoal(node) && status === 'done' ? 'たどり着いた' : STATUS_LABELS[status];

/* 締切。手前へ伝わるのは、締切と決まった日だけ。候補は伝えない */
/**
 * 項目自身か、その先にある、いちばん近い締切か決まった日を探す。候補の日は数えない。
 * @param {!State} state
 * @param {!Node} node
 * @param {string=} day
 * @return {?{date: string, left: number, node: !Node}}
 */
export function findNearestDue(state, node, day = getToday()) {
  const seen = new Set();
  let best = null;
  const see = (candidate) => {
    if (
      !candidate ||
      seen.has(candidate.id) ||
      isClosed(state, candidate) ||
      !isAwaited(candidate)
    ) {
      return;
    }
    seen.add(candidate.id);
    const own = [
      candidate.by,
      candidate.on.find((d) => d >= day) ?? candidate.on.at(-1),
    ]
      .filter(Boolean)
      .sort()[0];
    if (own && (!best || own < best.date)) {
      best = {date: own, left: countDaysBetween(day, own), node: candidate};
    }
    for (const l of state.links) {
      if (l.from === candidate.id) {
        const to = findItem(state, l.to);
        see(to);
        if (!isClosed(state, to)) {
          getDescendants(state, to.id).forEach(see);
        }
      }
    }
    see(findItem(state, candidate.in));
  };
  see(node);
  return best;
}
/**
 * 最後の出来事からの日数を数える。
 * @param {!Node} n
 * @param {string=} day
 * @return {number}
 */
export const countIdleDays = (n, day = getToday()) =>
  Math.max(0, countDaysBetween(n.last.happened, day));
/**
 * 待っている日数を数える。
 * 頼んだ日が記録にあればその日から。なければ、手前が終わって相手の番になった日から。
 * @param {!State} s
 * @param {!Node} n
 * @param {string=} day
 * @return {number}
 */
export const countWaitingDays = (s, n, day = getToday()) => {
  const me = new Set([n.id, ...getAncestorIds(s.byId, n.id)]);
  const turn = n.asked
    ? []
    : s.links
        .filter((l) => me.has(l.to))
        .map((l) => findItem(s, l.from).doneAt)
        .filter(Boolean);
  return Math.max(0, countDaysBetween([n.since, ...turn].sort().at(-1), day));
};

/**
 * 今できること、待ち、重なり、点検などを、状態からまとめて導く。
 * @param {!State} state
 * @param {string=} day
 * @param {?string=} root この入れ物の中だけに絞る。
 */
export function buildView(state, day = getToday(), root = null) {
  const scope = root
    ? new Set([root, ...getDescendants(state, root).map((n) => n.id)])
    : null;
  const scopedNodes = state.nodes.filter((n) => !scope || scope.has(n.id));
  const statuses = new Map(
    state.nodes.map((n) => [n.id, getStatus(state, n, day)]),
  );
  const withStatus = (k) => scopedNodes.filter((n) => statuses.get(n.id) === k);
  const blocks = scopedNodes.filter(
    (n) => n.kind === 'block' && !isClosed(state, n),
  );
  const allBlocks = state.nodes.filter(
    (n) => n.kind === 'block' && !isClosed(state, n),
  );
  const shutBy = createBlockFinder(state, allBlocks);
  const rows = (nodes) =>
    nodes
      .map((node) => {
        const due = findNearestDue(state, node, day);
        const isTop = node.top;
        const box = getAncestors(state, node.id).find((p) => p.top);
        const stop = shutBy(node, day)[0];
        const rank = stop
          ? 4
          : due && due.left <= LIMIT_DAYS.near
            ? 0
            : isTop
              ? 1
              : due
                ? 2
                : 3;
        const why =
          [
            due &&
              (due.left < 0
                ? `「${due.node.title}」の日（${formatDateTime(due.date)}）を過ぎている`
                : `${due.node === node ? '' : `先の「${due.node.title}」が`}${formatDateTime(due.date)}${due.node.by === due.date ? 'まで' : ''}`),
            isTop && '最優先の印',
            box && `最優先の「${box.title}」の中`,
            statuses.get(node.id) === 'rest' &&
              getBlockers(state, node).length > 0 &&
              `「${getBlockers(state, node)[0].title}」の後`,
            stop && `今日は「${stop.title}」で使えない`,
            countIdleDays(node, day) >= LIMIT_DAYS.aging &&
              `${countIdleDays(node, day)}日前の情報`,
          ]
            .filter(Boolean)
            .join('、') || '日付も印もない';
        return {node, due, rank, why};
      })
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          (a.due?.left ?? 1e6) - (b.due?.left ?? 1e6) ||
          (a.due?.date ?? '').localeCompare(b.due?.date ?? '') ||
          a.node.made.seq - b.node.made.seq,
      );
  // ほかの人の番のものは、その先にある本人のことと一緒に見せる
  const now = rows(withStatus('ready'));
  const theirs = rows(withStatus('theirs')).map((x) => ({
    ...x,
    who: getAssignee(state, x.node).text,
    next: state.links
      .filter((l) => l.from === x.node.id)
      .map((l) => findItem(state, l.to)),
  }));
  const unset = rows(scopedNodes.filter((n) => isUnset(state, n)));
  const waits = withStatus('wait')
    .map((n) => ({
      node: n,
      who: n.who || '相手は未記入',
      days: countWaitingDays(state, n, day),
    }))
    .sort((a, b) => b.days - a.days);
  const open = scopedNodes.filter(
    (n) => isCompletable(n) && !isClosed(state, n),
  );
  const ours = open.filter((n) => getAssignee(state, n).side !== 'theirs');
  const nested = (a, b) =>
    getAncestorIds(state.byId, a.id).includes(b.id) ||
    getAncestorIds(state.byId, b.id).includes(a.id);
  const pairs = (xs, d) => {
    const ys = xs.filter(
      (n) =>
        !xs.some(
          (m) => m !== n && getAncestorIds(state.byId, m.id).includes(n.id),
        ),
    );
    return ys.length > 1 ? [{date: d, items: ys}] : [];
  };
  const days = (k) =>
    unique(
      ours
        .flatMap((n) => n[k])
        .filter(Boolean)
        .map(getDatePart)
        .filter((d) => d >= day),
    ).sort();
  const clash = days('on').flatMap((d) =>
    pairs(
      ours.filter((n) => n.on.some((x) => getDatePart(x) === d)),
      d,
    ),
  );
  const dues = days('by').flatMap((d) =>
    pairs(
      ours.filter((n) => n.by && getDatePart(n.by) === d),
      d,
    ),
  );
  const soft = days('on').flatMap((day) => {
    const fixed = ours.filter(
      (n) =>
        n.maybe.some(([a, b]) => (!a || a <= day) && (!b || b >= day)) &&
        !n.on.length,
    );
    const flexible = ours.filter(
      (n) =>
        n.on.some((x) => getDatePart(x) === day) &&
        !fixed.some((x) => nested(x, n)),
    );
    return fixed.length && flexible.length
      ? [{date: day, on: flexible, maybe: fixed}]
      : [];
  });
  const forks = open
    .filter((n) => getDecisionOptions(state, n).length)
    .map((n) => ({
      node: n,
      options: getDecisionOptions(state, n).map((o) => ({
        name: o,
        to: state.links
          .filter((l) => l.from === n.id && l.when === o)
          .map((l) => findItem(state, l.to).title),
      })),
    }));
  const habits = withStatus('habit').map((n) => ({
    node: n,
    did: n.did === day,
  }));
  const stale = open
    .filter(
      (n) =>
        ['ready', 'theirs', 'unset', 'wait'].includes(statuses.get(n.id)) &&
        countIdleDays(n, day) >= LIMIT_DAYS.stale,
    )
    .map((n) => ({node: n, days: countIdleDays(n, day)}))
    .sort((a, b) => b.days - a.days);
  // 点検
  const found = [];
  const add = (title, n, text) => found.push({title, node: n, text});
  for (const node of open) {
    const when = node.by || node.on[0];
    if (
      !when ||
      !['rest', 'ready', 'theirs', 'unset', 'open'].includes(
        statuses.get(node.id),
      )
    ) {
      continue;
    }
    const pre = state.links
      .filter((l) => l.to === node.id)
      .map((l) => findItem(state, l.from))
      .filter((m) => !isClosed(state, m));
    if (
      pre.length &&
      !getChildren(state, node.id).length &&
      pre.every((m) => m.by || m.on.length)
    ) {
      const free = countUsableDays(
        state,
        node,
        getDatePart(
          pre
            .map((m) => m.on.at(-1) ?? m.by)
            .sort()
            .at(-1),
        ),
        addDays(when.slice(0, 10), -1),
        shutBy,
      ).free;
      if (free >= LIMIT_DAYS.room) {
        add(
          '間に作業がない',
          node,
          `${pre.map((m) => `「${m.title}」`).join('')}から「${node.title}」（${formatDateTime(when)}）までの間に、使える日が${free}日あり、作業が置かれていない`,
        );
      }
    }
  }
  for (const waiting of waits) {
    if (waiting.node.until?.day && getDatePart(waiting.node.until.day) <= day) {
      add(
        '待つのを決め直す日',
        waiting.node,
        `${waiting.who}の「${waiting.node.title}」は${formatDateTime(waiting.node.until.day)}まで待つと決めていた${waiting.node.until.then ? `。来なければ「${waiting.node.until.then}」` : ''}`,
      );
    } else if (waiting.days >= LIMIT_DAYS.wait && !waiting.node.until?.day) {
      add(
        '待ちが長い',
        waiting.node,
        `${waiting.who}を${waiting.days}日待っている「${waiting.node.title}」`,
      );
    }
  }
  for (const x of stale) {
    add(
      '最後の出来事が古い',
      x.node,
      `「${x.node.title}」は${x.days}日動きがない`,
    );
  }
  for (const node of open) {
    if (!node.on.length) {
      for (const span of [...node.maybe]
        .sort((a, b) => ((a[0] || a[1]) < (b[0] || b[1]) ? -1 : 1))
        .slice(0, 1)) {
        const left = countDaysBetween(day, span[0] || span[1]);
        if (left <= LIMIT_DAYS.maybe) {
          add(
            '候補が決まらないまま近い',
            node,
            `「${node.title}」の候補は${node.maybe.map(formatDateRange).join('か')}。まだ決まっていない`,
          );
        }
      }
    }
  }
  for (const fork of forks) {
    const due = state.links
      .filter((l) => l.from === fork.node.id && l.when)
      .map((l) => findNearestDue(state, findItem(state, l.to), day))
      .filter(Boolean)
      .sort((a, b) => a.left - b.left)[0];
    if (due && due.left <= LIMIT_DAYS.fork) {
      add(
        '分かれ道の先の締切が近い',
        fork.node,
        `「${fork.node.title}」が決まらないまま、先の「${due.node.title}」が${formatMonthDay(due.date)}`,
      );
    }
  }
  for (const c of clash) {
    add(
      '決まった予定が同じ日',
      c.items[0],
      `${formatMonthDay(c.date)}: ${c.items.map((n) => n.title).join('、')}`,
    );
  }
  for (const c of soft) {
    add(
      '候補と予定が同じ日',
      c.maybe[0],
      `${formatMonthDay(c.date)}: 予定「${c.on.map((n) => n.title).join('、')}」と、候補「${c.maybe.map((n) => n.title).join('、')}」`,
    );
  }
  const unsure = open
    .filter(
      (n) =>
        !n.checked &&
        countIdleDays(n, day) > 0 &&
        !getChildren(state, n.id).length,
    )
    .sort((a, b) => countIdleDays(b, day) - countIdleDays(a, day));
  if (unsure.length) {
    add(
      '確かめた記録がない',
      unsure[0],
      `${unsure.length}件。情報の古い順に${unsure
        .slice(0, 3)
        .map((n) => `「${n.title}」${countIdleDays(n, day)}日前`)
        .join('、')}`,
    );
  }
  for (const node of ours) {
    for (const fixedTime of node.on) {
      if (getDatePart(fixedTime) >= day) {
        for (const block of blocks) {
          if (
            getBlockScope(state, block).has(node.id) &&
            getTimesOn(block, getDatePart(fixedTime)).some(
              (t) => !t || isOverlapping(t, getTimePart(fixedTime)),
            )
          ) {
            add(
              '使えない時間に予定',
              node,
              `${formatDateTime(fixedTime)}の「${node.title}」は、「${block.title}」と重なる`,
            );
          }
        }
      }
    }
  }
  // 使えない時間が、締切や決まった日のあるどれに、何日分効くか
  const limits = blocks.map((node) => {
    const scope = getBlockScope(state, node);
    const hits = open
      .filter((n) => scope.has(n.id) && !getChildren(state, n.id).length)
      .map((n) => ({node: n, to: n.by || n.on.at(-1)}))
      .filter((x) => x.to && getDatePart(x.to) >= day)
      .map((x) => ({
        ...x,
        ...countUsableDays(
          state,
          x.node,
          getStartDate(state, x.node, day),
          getDatePart(x.to),
          shutBy,
        ),
      }))
      .filter((x) => x.by.has(node))
      .sort((a, b) => (a.to < b.to ? -1 : 1));
    return {node, scope: scope.name, hits};
  });
  return {
    blocks,
    limits,
    shutBy,
    theirs,
    unset,
    day,
    statuses,
    now,
    waits,
    clash,
    dues,
    soft,
    forks,
    habits,
    stale,
    found,
    asks: listQuestions(state).filter(
      (e) => !scope || scope.has(e.item) || scope.has(e.data.in),
    ),
    check: withStatus('check'),
  };
}

/**
 * 項目がその日の何時から何時かを返す。時刻がなければ空の文字。
 * @param {!Node} n
 * @param {string} d
 * @return {!Array<string>}
 */
const getTimesOn = (n, d) => [
  ...n.on.filter((x) => getDatePart(x) === d).map(getTimePart),
  ...(n.weekly?.week.includes(getWeekday(d))
    ? [
        n.weekly.from
          ? `${n.weekly.from}${n.weekly.to ? `-${n.weekly.to}` : ''}`
          : '',
      ]
    : []),
];
/**
 * 2つの時間帯が重なるかどうか。時刻のないものは、重ならないとみなす。
 * @param {string} a
 * @param {string} b
 * @return {boolean}
 */
const isOverlapping = (a, b) => {
  if (!a || !b) {
    return false;
  }
  const [p, q = p] = a.split('-');
  const [x, y = x] = b.split('-');
  return p === x || (p < y && x < q);
};
/**
 * 使えない時間が効く範囲を返す。
 * 線を引いてあればその先だけ、なければ同じ入れ物の中、一番外にあれば全部。
 * @param {!State} state
 * @param {!Node} node
 * @return {!Set<string> & {name: string}}
 */
export function getBlockScope(state, node) {
  const to = state.links
    .filter((l) => l.from === node.id)
    .map((l) => findItem(state, l.to));
  const all = to.length
    ? to.flatMap((n) => [n, ...getDescendants(state, n.id)])
    : node.in
      ? getDescendants(state, node.in)
      : state.nodes;
  return Object.assign(new Set(all.map((n) => n.id)), {
    name: to.length
      ? to.map((n) => `「${n.title}」`).join('')
      : node.in
        ? `「${findItem(state, node.in).title}」の中`
        : '全部',
  });
}
/**
 * その日が丸ごと使えなくなる理由を調べる関数を作る。時刻のあるものは、丸ごとではないので数えない。
 * @param {!State} s
 * @param {!Array<!Node>} blocks
 * @return {function(!Node, string): !Array<!Node>}
 */
const createBlockFinder = (s, blocks) => {
  const bs = blocks.map((b) => ({b, r: getBlockScope(s, b)}));
  return (n, d) =>
    bs
      .filter((x) => x.r.has(n.id) && getTimesOn(x.b, d).some((t) => !t))
      .map((x) => x.b);
};
/**
 * 項目を始められる、いちばん早い日を返す。
 * @param {!State} state
 * @param {!Node} node
 * @param {string} day
 * @return {string}
 */
const getStartDate = (state, node, day) =>
  [
    day,
    ...state.links
      .filter((l) => l.to === node.id)
      .map((l) => findItem(state, l.from))
      .filter((m) => isCompletable(m) && !isClosed(state, m))
      .map((m) => getDatePart(m.on.at(-1) || m.by || day)),
  ]
    .sort()
    .at(-1);
/**
 * 期間の中の、使える日数を数える。
 * @param {!State} state
 * @param {!Node} node
 * @param {string} from
 * @param {string} to
 * @param {function(!Node, string): !Array<!Node>} shutBy
 * @return {{from: string, all: number, free: number, by: !Set<!Node>}}
 */
export function countUsableDays(state, node, from, to, shutBy) {
  let free = 0;
  const blockedBy = new Set();
  const all = Math.max(0, countDaysBetween(from, to) + 1);
  for (let i = 0; i < Math.min(all, 800); i++) {
    const b = shutBy(node, addDays(from, i));
    if (b.length) {
      b.forEach((x) => blockedBy.add(x));
    } else {
      free++;
    }
  }
  return {from, all, free, by: blockedBy};
}
/**
 * 時間帯の長さを分で返す。終わりがなければ0。
 * @param {string} t
 * @return {number}
 */
const countMinutes = (t) => {
  const [a, b] = t.split('-').map((x) => +x.slice(0, 2) * 60 + +x.slice(3));
  return b ? b - a : 0;
};
/**
 * 日付のあるもののうち、いちばん遠い日までの日数を返す。
 * @param {!State} state
 * @param {string=} day
 * @return {number} 7〜800。
 */
export const getHorizonDays = (state, day = getToday()) =>
  Math.min(
    800,
    Math.max(
      7,
      ...state.nodes
        .filter((n) => isAwaited(n) && !isClosed(state, n))
        .flatMap((n) => [n.by, ...n.on, ...n.maybe.flat()])
        .filter(Boolean)
        .map((d) => countDaysBetween(day, d) + 1),
    ),
  );
/* 今日や今週の枠。その中で、何が重なり、何を待ち、何を決めるか */
/**
 * 決めた期間の中の、予定、重なり、待ち、決めることをまとめる。
 * @param {!State} state
 * @param {string=} day 期間のはじめの日。今日は v.day。
 * @param {number=} span 日数。
 * @param {!View=} summary
 */
export function buildFrame(
  state,
  day = getToday(),
  span = 1,
  summary = buildView(state, day),
) {
  const last = addDays(day, span - 1);
  const early = day <= summary.day;
  const inside = (d) =>
    !!d && getDatePart(d) <= last && (early || getDatePart(d) >= day);
  const theirs = (n) => getAssignee(state, n).side === 'theirs';
  const open = state.nodes.filter(
    (n) => isCompletable(n) && !isClosed(state, n),
  );
  const goals = state.nodes.filter((n) => isGoal(n) && !isClosed(state, n));
  const days = [];
  for (let offset = 0; offset < span; offset++) {
    const date = addDays(day, offset);
    const rows = [];
    const put = (what, n, time) => rows.push({what, node: n, time});
    for (const n of open) {
      for (const t of getTimesOn(n, date)) {
        put('on', n, t);
      }
    }
    for (const n of summary.blocks) {
      for (const t of getTimesOn(n, date)) {
        put('block', n, t);
      }
    }
    for (const n of open) {
      if (n.by && getDatePart(n.by) === date) {
        put('by', n, getTimePart(n.by));
      }
    }
    for (const n of goals) {
      if ([n.by, ...n.on].some((d) => d && getDatePart(d) === date)) {
        put('goal', n, '');
      }
    }
    rows.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    const busy = rows.filter(
      (r) => !['by', 'goal'].includes(r.what) && !theirs(r.node),
    );
    const over = busy.flatMap((first, offset) =>
      busy
        .slice(offset + 1)
        .filter(
          (second) =>
            first.node !== second.node &&
            (first.what === 'on' || second.what === 'on') &&
            !getAncestorIds(state.byId, first.node.id).includes(
              second.node.id,
            ) &&
            !getAncestorIds(state.byId, second.node.id).includes(
              first.node.id,
            ) &&
            (isOverlapping(first.time, second.time) ||
              (first.what === 'block' && !first.time) ||
              (second.what === 'block' && !second.time)) &&
            [
              [first, second],
              [second, first],
            ].every(
              ([x, y]) =>
                x.what !== 'block' ||
                getBlockScope(state, x.node).has(y.node.id),
            ),
        )
        .map((b) => [first.node, b.node]),
    );
    if (rows.length) {
      days.push({
        date,
        rows,
        over,
        mins: busy
          .filter((r) => r.what === 'on')
          .reduce((t, r) => t + countMinutes(r.time), 0),
      });
    }
  }
  const waits = summary.waits.filter(
    (w) =>
      inside(w.node.until?.day) ||
      (early && !w.node.until?.day && w.days >= LIMIT_DAYS.wait) ||
      inside(findNearestDue(state, w.node, summary.day)?.date),
  );
  const decide = [];
  for (const w of waits) {
    if (inside(w.node.until?.day)) {
      decide.push({
        node: w.node,
        text: `${formatDateTime(w.node.until.day)}まで待つ。来なければ「${w.node.until.then || '未定'}」`,
      });
    }
  }
  for (const fork of summary.forks) {
    const due = state.links
      .filter((l) => l.from === fork.node.id && l.when)
      .map(
        (l) => findNearestDue(state, findItem(state, l.to), summary.day)?.date,
      )
      .filter(inside)
      .sort()[0];
    if (due) {
      decide.push({
        node: fork.node,
        text: `${fork.options.map((o) => o.name).join('か')}。先の締切は${formatDateTime(due)}`,
      });
    }
  }
  for (const node of open) {
    if (
      !node.on.length &&
      node.maybe.some(([a, b]) => (a || b) <= last && (!b || b >= day))
    ) {
      decide.push({
        node,
        text: `候補は${node.maybe.map(formatDateRange).join('か')}`,
      });
    }
  }
  // 長さが見えるように、始められる日から締切までを1本にする
  const bars = [...open, ...goals]
    .filter(
      (n) =>
        !getDescendants(state, n.id).some(
          (k) => k.by || k.on.length || k.maybe.length,
        ),
    )
    .flatMap((node) => {
      const to =
        node.by ||
        node.on.at(-1) ||
        node.maybe.map(([a, b]) => a || b).sort()[0];
      return to && inside(to)
        ? [
            {
              node,
              to,
              soft: !node.by && !node.on.length,
              left: countDaysBetween(summary.day, to),
              // ゴールには担当がない
              who: isGoal(node)
                ? {text: '', from: null, side: 'me'}
                : getAssignee(state, node),
              ...countUsableDays(
                state,
                node,
                node.on.length && !node.by
                  ? getDatePart(node.on[0])
                  : getStartDate(state, node, summary.day),
                getDatePart(to),
                summary.shutBy,
              ),
            },
          ]
        : [];
    })
    .sort((a, b) => (a.to < b.to ? -1 : 1));
  const pick = (xs) =>
    xs.filter(
      (x) => inside(x.due?.date) && !decide.some((y) => y.node === x.node),
    );
  return {
    day,
    last,
    days,
    waits,
    decide,
    bars,
    beyond: open.filter((n) => n.by && getDatePart(n.by) > last).length,
    work: pick(summary.now),
    theirs: pick(summary.theirs),
    unset: pick(summary.unset),
    rest: {
      waits: summary.waits.length - waits.length,
      asks: summary.asks.length,
    },
  };
}

/* 出来事を、人の言葉で */
/**
 * 出来事を、人の言葉にする。
 * @param {!State} s
 * @param {!LedgerEvent} e
 * @return {string}
 */
export const describeEvent = (s, e) => unifyNames(s.names, describeRaw(s, e));
/**
 * 出来事を言葉にする。本人の名前はまだ揃えない。
 * @param {!State} state
 * @param {!LedgerEvent} event
 * @return {string}
 */
function describeRaw(state, event) {
  const data = event.data ?? {};
  const titleOf = (id) =>
    getTitle(state, id) ||
    state.all.find((x) => x.kind === 'make' && x.item === id)?.data.title ||
    '不明';
  switch (event.kind) {
    case 'make':
      return event.certainty === 'guess'
        ? `「${data.title}」という項目を作る`
        : EVENT_LABELS.make;
    case 'me':
      return `自分の名前を「${data.show}」に揃えた${data.names.length ? `（別の書き方: ${data.names.map((x) => [...x].join('\u2060')).join('、')}）` : ''}`;
    case 'person':
      return data.names.length
        ? `人の名前を「${data.show}」に揃えた`
        : `「${data.show}」の名前を揃えるのをやめた`;
    case 'ease':
      return data.on ? '1つずつ見るようにした' : 'いつもの見え方に戻した';
    case 'until':
      return data.day || data.then
        ? `${data.day ? `${formatDateTime(data.day)}まで待つ` : '待つ日は未定'}${data.then ? `。来なければ「${data.then}」` : ''}`
        : '待つ日を外した';
    case 'weekly':
      return data.week?.length ? formatWeekly(data) : '毎週の時間を外した';
    case 'name':
      return `名前を「${data.title}」にした`;
    case 'move':
      return data.in ? `「${titleOf(data.in)}」の中に入れた` : '外に出した';
    case 'link':
      return `この次に「${titleOf(data.to)}」${data.when ? `（${data.when}場合）` : ''}`;
    case 'unlink':
      return `「${titleOf(data.to)}」への線を外した`;
    case 'by':
      return data.day
        ? `締切を${formatDateTime(data.day)}にした`
        : '締切を外した';
    case 'conflict':
      return `食い違い: ${data.text}`;
    case 'on':
      return data.days?.length
        ? `${formatDates(data.days)}に決まった`
        : '決まった日を外した';
    case 'maybe':
      return data.spans?.length
        ? `候補は${data.spans.map(formatDateRange).join('か')}`
        : '候補をやめた';
    case 'note':
      return data.text
        ? `メモ: ${data.text.replace(/\s+/g, ' ').slice(0, 60)}${data.text.length > 60 ? '…' : ''}`
        : 'メモを消した';
    case 'why':
      return `背景: ${data.text}`;
    case 'top':
      return data.yes ? '最優先の印を付けた' : '最優先の印を外した';
    case 'type':
      return data.who && data.kind !== 'wait'
        ? `${data.who === '本人' ? state.me.show : data.who}の近くに置いた`
        : `種類を「${ITEM_TYPE_LABELS[data.kind]}」にした${data.who ? `。相手は${data.who}` : ''}`;
    case 'owner':
      return data.who ? `担当は${data.who}` : '担当を外した';
    case 'size':
      return data.days
        ? `所要は${data.days[0]}〜${data.days[1]}日`
        : '所要の幅を外した';
    case 'ask':
      return `${data.who || '相手'}に渡した。ここから待ち`;
    case 'reply':
      return '返事が来た';
    case 'decide':
      return `「${data.result}」に決まった`;
    case 'void':
      return `${data.ids.length}件を打ち消した`;
    case 'settle':
      return data.ok
        ? '推測は合っていた'
        : `推測は違っていた${data.why ? `。理由: ${data.why}` : ''}`;
    default:
      return EVENT_LABELS[event.kind] ?? event.kind;
  }
}

/* 積む前の確かめ。画面もMuseも同じ所を通る。だめなら理由を返し、1件も積まない */
/**
 * 1行の文で、長さが収まっているかどうか。
 * @param {*} v
 * @param {number} max
 * @return {boolean}
 */
const isLine = (v, max) =>
  typeof v === 'string' &&
  v.trim() !== '' &&
  v.length <= max &&
  !/[\u0000-\u001f]/.test(v);
/**
 * 空か、1行の文かどうか。
 * @param {*} v
 * @param {number} max
 * @return {boolean}
 */
const isOptionalLine = (v, max) =>
  v === undefined || v === '' || isLine(v, max);
/**
 * 番号に使える形かどうか。
 * @param {*} v
 * @return {boolean}
 */
const isId = (v) => typeof v === 'string' && /^[\w-]{1,60}$/.test(v);
const SOURCE_HELP =
  '大きな流れ（source）は、いつも一番外に置きます。何かの中に入れる、順番の線を引く、終わりにする、はできません。用事やプロジェクトを、その中に入れてください。';
/**
 * 大きな流れに、用事のような扱いをしていないか。
 * @param {!State} state
 * @param {!Node} node
 * @param {*} operation
 * @return {boolean}
 */
function isMisusedSource(state, node, {kind, data}) {
  const to = kind === 'link' && findItem(state, data.to);
  if (to && isSource(to)) {
    return true;
  }
  if (kind === 'type' && data.kind === 'source' && !isSource(node)) {
    return (
      !!node.in ||
      state.links.some((l) => l.from === node.id || l.to === node.id)
    );
  }
  return (
    isSource(node) &&
    (['link', 'done', 'ask', 'reply', 'decide', 'by', 'on', 'maybe'].includes(
      kind,
    ) ||
      (kind === 'move' && !!data.in))
  );
}
const DATE_HELP =
  '日付は 2026-12-28、時刻も要るなら 2026-12-28T16:00（日本時間）の形で書いてください。';
const ITEM_TYPE_HELP =
  '種類は task、wait、goal、wish、habit、block、source のどれかです。';
/**
 * 出来事の種類ごとの、中身の形の確かめ。だめなら理由を、よければ空か false を返す。
 * @type {!Object<string, function(*): (string|boolean)>}
 */
const DATA_CHECKS = {
  make: (d) =>
    !isLine(d.title, 80)
      ? '名前は1〜80文字で書いてください。'
      : !Object.hasOwn(ITEM_TYPE_LABELS, d.kind ?? 'task')
        ? ITEM_TYPE_HELP
        : !(
            isOptionalLine(d.who, 40) &&
            isOptionalLine(d.as, 80) &&
            isOptionalLine(d.owner, 40)
          ) && '相手の名前が長すぎます。',
  name: (d) => !isLine(d.title, 80) && '名前は1〜80文字で書いてください。',
  link: (d) => !isOptionalLine(d.when, 40) && '条件は40文字までです。',
  by: (d) => d.day !== '' && !isDateTime(d.day) && DATE_HELP,
  on: (d) =>
    !(
      Array.isArray(d.days) &&
      d.days.length <= 100 &&
      d.days.every(isScheduleTime)
    ) &&
    `${DATE_HELP}終わりの時刻は 2026-12-28T16:00-17:00、続く日は100日までです。`,
  maybe: (data) =>
    !(
      Array.isArray(data.spans) &&
      data.spans.length <= 10 &&
      data.spans.every(
        (p) =>
          Array.isArray(p) &&
          p.length === 2 &&
          (p[0] || p[1]) &&
          p.every((x) => x === '' || isDate(x)) &&
          !(p[0] && p[1] && p[0] > p[1]),
      )
    ) && `候補の形が違います。${DATE_HELP}`,
  note: (d) =>
    !(
      typeof d.text === 'string' &&
      d.text.length <= 5000 &&
      !/[\u0000-\u0009\u000b-\u001f]/.test(d.text)
    ) && 'メモは5000文字までです。',
  why: (d) =>
    !isLine(d.text, 200) &&
    '背景は、起きたことを1行、200文字までで書いてください。',
  top: (d) =>
    typeof d.yes !== 'boolean' &&
    '最優先の印を付けるか外すかを書いてください。',
  type: (d) =>
    (!Object.hasOwn(ITEM_TYPE_LABELS, d.kind ?? '') ||
      !isOptionalLine(d.who, 40)) &&
    ITEM_TYPE_HELP,
  until: (d) =>
    !((!d.day || isDateTime(d.day)) && isOptionalLine(d.then, 80)) &&
    `いつまで待つか（day）と、来なければどうするか（then、80文字まで）を書いてください。${DATE_HELP}`,
  me: (d) =>
    !(
      isLine(d.show, 20) &&
      Array.isArray(d.names) &&
      d.names.length <= 10 &&
      d.names.every((x) => isLine(x, 40) && x.length > 1)
    ) &&
    '自分の名前は、見せる名前（20文字まで）と、別の書き方（2文字以上、10個まで）です。',
  person: (d) =>
    !(
      isLine(d.show, 40) &&
      !/[、,，／/＋+&＆]/.test(d.show) &&
      Array.isArray(d.names) &&
      d.names.length <= 10 &&
      d.names.every((x) => isLine(x, 40) && x.length > 1)
    ) &&
    '人の名前は、見せる名前（40文字まで）と、別の書き方（2文字以上、10個まで）です。',
  ease: (d) =>
    typeof d.on !== 'boolean' && '1つずつ見るか、やめるかを書いてください。',
  weekly: (d) =>
    !(
      Array.isArray(d.week) &&
      d.week.length <= 7 &&
      d.week.every((i) => Number.isInteger(i) && i >= 0 && i <= 6) &&
      (!d.from || isClock(d.from)) &&
      (!d.to || (d.from && isClock(d.to) && d.to > d.from))
    ) && '毎週の時間は、曜日と 10:00-12:00 の形で書いてください。',
  owner: (d) => !isOptionalLine(d.who, 40) && '担当者は40文字までです。',
  size: (d) =>
    d.days !== null &&
    !(
      Array.isArray(d.days) &&
      d.days.length === 2 &&
      d.days.every((x) => Number.isFinite(x) && x >= 0 && x <= 3650) &&
      d.days[0] <= d.days[1]
    ) &&
    '所要の幅は、最短と最長の日数です。',
  ask: (d) => !isOptionalLine(d.who, 40) && '相手の名前が長すぎます。',
  decide: (d) => !isLine(d.result, 40) && '何に決まったかがありません。',
  void: (d) =>
    !(Array.isArray(d.ids) && d.ids.length > 0 && d.ids.every(isId)) &&
    '打ち消す出来事の番号がありません。',
  settle: (d) =>
    !(
      isId(d.of) &&
      typeof d.ok === 'boolean' &&
      (d.why === undefined || (!d.ok && isLine(d.why, 200)))
    ) && 'どの推測か、合っていたかがありません。',
};
/**
 * 積めない理由を返す。積めるなら空の文字。
 * @param {!State} state
 * @param {*} operation
 * @param {string} certainty
 * @param {number} now
 * @return {string}
 */
function findProblem(state, operation, certainty, now) {
  const data = operation.data ?? {};
  const node = findItem(state, operation.item);
  if (
    !Object.hasOwn(EVENT_LABELS, operation.kind) ||
    operation.kind === 'conflict'
  ) {
    return `「${operation.kind}」という出来事はありません。`;
  }
  if (!isDateTime(operation.happened)) {
    return 'いつ起きたか（happened）がありません。2026-12-25 か 2026-12-25T14:30 の形で書いてください。';
  }
  if (
    operation.happened.slice(0, 10) > getToday(now) ||
    (operation.happened.length > 10 && operation.happened > getTimestamp(now))
  ) {
    return '起きた時刻が未来です。先の予定は、締切や決まった日の中身として積んでください。';
  }
  if (!isLine(operation.by, 40)) {
    return '誰が言ったか（by）がありません。';
  }
  const bad = DATA_CHECKS[operation.kind]?.(data);
  if (bad) {
    return String(bad);
  }
  if (operation.kind === 'make') {
    if (
      !isId(operation.item) ||
      state.all.some((e) => e.item === operation.item)
    ) {
      return '項目の番号が使えません。';
    }
    return data.in && data.kind === 'source'
      ? SOURCE_HELP
      : data.in && !findItem(state, data.in)
        ? '入れる先が見つかりません。'
        : '';
  }
  if (operation.kind === 'me') {
    return certainty === 'guess'
      ? '自分の名前は、推測では決められません。'
      : '';
  }
  if (operation.kind === 'person') {
    return certainty === 'guess'
      ? '人の名前は、推測では揃えられません。'
      : [data.show, ...data.names].some((x) => isMe(state.me, x))
        ? '本人の名前が入っています。本人の名前は me で決めてください。'
        : '';
  }
  if (operation.kind === 'ease') {
    return certainty === 'said' && operation.by === '本人'
      ? ''
      : '見え方を変えられるのは、本人だけです。';
  }
  if (operation.kind === 'void') {
    return data.ids.every((id) => state.all.some((e) => e.id === id))
      ? findReturnCycle(state, operation)
      : '打ち消す出来事が見つかりません。';
  }
  if (operation.kind === 'settle' && certainty === 'guess') {
    return '推測に、推測では答えられません。';
  }
  if (operation.kind === 'settle') {
    // 「違う」の理由は、答えた後からも足せる
    const isReason =
      !!data.why &&
      state.all.some(
        (e) =>
          e.kind === 'settle' &&
          e.data.of === data.of &&
          !e.data.ok &&
          !state.dead.has(e.id),
      );
    return isReason || state.guesses.some((e) => e.id === data.of)
      ? ''
      : 'その推測は見つからないか、もう答えが出ています。';
  }
  if (operation.kind === 'why') {
    return certainty === 'guess'
      ? '背景は、起きた事実だけです。推測は、その項目の変更として guess で積んでください。'
      : (state.whys.get(operation.item) ?? []).some(
            (e) => e.data.text === data.text,
          )
        ? '同じ背景が、もうあります。'
        : state.all.some((e) => e.kind === 'make' && e.item === operation.item)
          ? ''
          : '対象の項目が見つかりません。';
  }
  const asked = node ? undefined : findGuessedItem(state, operation.item);
  if (certainty === 'guess' && operation.kind === 'link') {
    const end = findGuessedItem(state, data.to);
    if ((node && end) || (asked && (end || findItem(state, data.to)))) {
      return operation.item === data.to ? '自分にはつなげません。' : '';
    }
  }
  // 推測の項目には、日付の推測を付けられる。項目への答えで一緒に決まる
  if (asked && certainty === 'guess' && ['by', 'on'].includes(operation.kind)) {
    return '';
  }
  if (!node) {
    return asked
      ? `「${asked.data.title}」はまだ推測で、項目になっていません。本人に確かめて settle で答えてから積んでください。`
      : '対象の項目が見つかりません。';
  }
  if (isMisusedSource(state, node, operation)) {
    return SOURCE_HELP;
  }
  if (operation.kind === 'until' && node.kind !== 'wait') {
    return `「${node.title}」は待ちではありません。いつまで待つかは、待ちにだけ置けます。`;
  }
  if (operation.kind === 'weekly' && node.kind !== 'block') {
    return `「${node.title}」は「使えない時間」ではありません。毎週の時間は、使えない時間にだけ置けます。`;
  }
  if (
    operation.kind === 'unlink' &&
    !state.links.some((l) => l.from === node.id && l.to === data.to)
  ) {
    return 'その線はありません。';
  }
  if (
    operation.kind === 'decide' &&
    getDecisionOptions(state, node).length &&
    !getDecisionOptions(state, node).includes(data.result)
  ) {
    return `「${node.title}」の道は ${getDecisionOptions(state, node)
      .map((x) => `「${x}」`)
      .join('')} です。`;
  }
  if (
    (operation.kind === 'done' || operation.kind === 'reply') &&
    getDecisionOptions(state, node).length
  ) {
    return `「${node.title}」は分かれ目です。どれに決まったか（decide）を積んでください。`;
  }
  if (operation.kind === 'ask' && !data.who && !node.who) {
    return '誰に渡したかがありません。';
  }
  if (operation.kind === 'link' || (operation.kind === 'move' && data.in)) {
    return !findItem(state, data.to ?? data.in)
      ? 'つなぐ先が見つかりません。'
      : findCycle(state, operation);
  }
  return '';
}
/**
 * 1つの答えを、一緒に決まる推測まで広げる。用事とゴールを2回答えさせない。
 * @param {!State} state
 * @param {!LedgerEvent} guess
 * @param {*} operation settle の出来事。
 * @return {!Array<*>}
 */
function expandAnswer(state, guess, operation) {
  const {goal, parts, link} = readQuestion(state, guess);
  const answer = (e, ok) => ({
    ...operation,
    item: e.item,
    data: e === guess ? operation.data : {of: e.id, ok},
  });
  if (!operation.data.ok) {
    // ほかの用事もそのゴールへ向かうなら、ゴールはまだ聞く
    const isShared = state.guesses.some(
      (e) =>
        e.kind === 'link' &&
        e.data.to === goal?.item &&
        e.item !== guess.item &&
        !parts.includes(e),
    );
    return [guess, ...(goal && !isShared ? [goal] : [])].map((e) =>
      answer(e, false),
    );
  }
  const out = [];
  let next = state;
  const put = (asked, kind, item, data) => {
    if (kind === 'link' && findCycle(next, {kind, item, data})) {
      return asked ? [answer(asked, false)] : [];
    }
    const made = {...operation, kind, item, data};
    next = buildState([
      ...next.all,
      {
        ...made,
        id: `next-${next.seq + 1}`,
        seq: next.seq + 1,
        batch: '',
        recorded: '',
        source: guess.source,
        certainty: 'said',
      },
    ]);
    return asked ? [made, answer(asked, true)] : [made];
  };
  for (const e of [guess, ...(goal ? [goal] : []), ...parts]) {
    out.push(...put(e, e.kind, e.item, e.data));
  }
  return link ? [...out, ...put(null, 'link', link.from, {to: link.to})] : out;
}
/**
 * 1つの変更に、一緒に起きるはずの出来事を足す。
 * @param {!State} state
 * @param {*} operation
 * @param {string} certainty
 * @return {!Array<*>}
 */
function expandOperation(state, operation, certainty) {
  const node = findItem(state, operation.item);
  const more = (kind, item, data = {}) => ({...operation, kind, item, data});
  if (operation.kind === 'done' && node?.kind === 'habit') {
    return [more('did', operation.item)];
  }
  if (certainty === 'guess') {
    return [operation];
  }
  if (operation.kind === 'settle') {
    const g = state.guesses.find((e) => e.id === operation.data.of);
    const of = state.all.find((e) => e.id === operation.data.of);
    return g
      ? expandAnswer(state, g, operation)
      : [{...operation, item: operation.item ?? of?.item ?? null}];
  }
  if (operation.kind === 'drop' && operation.data?.deep && node) {
    return [...getDescendants(state, node.id).reverse(), node].map((k) =>
      more('drop', k.id),
    );
  }
  // 終わった入れ物の中に、これから終わらせるものが増えたら、入れ物も開き直す
  const into =
    operation.kind === 'make' || operation.kind === 'move'
      ? operation.data.in
      : node?.in;
  const live =
    operation.kind === 'make'
      ? isCompletable({kind: operation.data.kind ?? 'task'})
      : operation.kind === 'move'
        ? node && isCompletable(node) && !node.done
        : operation.kind === 'reopen' || operation.kind === 'ask';
  const shut =
    live && into
      ? [findItem(state, into), ...getAncestors(state, into)].filter(
          (p) => p?.done,
        )
      : [];
  return [...shut.map((p) => more('reopen', p.id)), operation];
}
/**
 * 新しい番号を作る。
 * @param {string=} p 頭に付ける文字。
 * @return {string}
 */
export const createId = (p = 'e') =>
  p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/**
 * 変更を確かめて、積む出来事を作る。画面もMuseも必ずここを通る。
 * 1件でもだめなら理由を返し、1件も積まない。
 * @param {!Array<!LedgerEvent>} events
 * @param {!Array<*>} ops
 * @param {{by: string, certainty: string, source: !Source, happened: string}} src 1件ごとに by、certainty、happened を変えられる。
 * @param {{now?: number, batch?: string, start?: !State}=} options
 * @return {{ok: boolean, message?: string, events?: !Array<!LedgerEvent>, state?: !State}}
 */
export function addEvents(
  events,
  ops,
  src,
  {now = Date.now(), batch = createId('b'), start = buildState(events)} = {},
) {
  const refuse = (m) => ({ok: false, message: `積んでいません。${m}`});
  const out = [];
  let state = start;
  if (!Array.isArray(ops) || !ops.length || ops.length > 80) {
    return refuse('一度に積めるのは1〜80件です。');
  }
  if (
    !Object.hasOwn(SOURCE_LABELS, src?.source?.type ?? '') ||
    !isLine(src.source.ref, 200)
  ) {
    return refuse(
      '出典（どのチャット、メール、画面か。原文へ戻れる手がかり）がありません。',
    );
  }
  if (!isOptionalLine(src.source.quote, 300)) {
    return refuse('引用は1行、300文字までです。');
  }
  for (const [index, raw] of ops.entries()) {
    const certainty = raw.certainty ?? src.certainty;
    const operation = {
      kind: raw.kind,
      item: raw.item ?? null,
      data: raw.data ?? {},
      by: raw.by ?? src.by,
      happened: raw.happened ?? src.happened,
    };
    const prefix = ops.length > 1 ? `${index + 1}件目: ` : '';
    if (!Object.hasOwn(CERTAINTY_LABELS, certainty ?? '')) {
      return refuse(
        `${prefix}確かさ（said 本人の発言、record 記録、guess 推測）がありません。`,
      );
    }
    const bad = findProblem(state, operation, certainty, now);
    if (bad) {
      return refuse(prefix + bad);
    }
    for (const x of expandOperation(state, operation, certainty)) {
      out.push({
        id: `${batch}-${out.length}`,
        seq: start.seq + out.length + 1,
        batch,
        happened: x.happened,
        recorded: getTimestamp(now),
        kind: x.kind,
        item: x.item,
        data: x.data,
        by: x.by,
        source: src.source,
        certainty,
      });
    }
    state = buildState([...events, ...out]);
  }
  return {ok: true, events: out, state};
}
/**
 * 取り込む出来事を確かめる。
 * 1度に多いので、形だけを1件ずつ見て、つながりは最後にまとめて見る。
 * @param {!Array<*>} list
 * @param {number=} now
 * @return {string} だめな理由。よければ空の文字。
 */
export function validateImport(list, now = Date.now()) {
  if (!Array.isArray(list) || !list.length || list.length > 5000) {
    return '取り込む出来事がありません（多くても5000件まで）。';
  }
  const ids = new Set();
  const items = new Set();
  for (const [index, event] of list.entries()) {
    const prefix = `${index + 1}件目: `;
    if (!isId(event?.id) || ids.has(event.id)) {
      return `${prefix}番号が使えません。`;
    }
    ids.add(event.id);
    if (
      !Object.hasOwn(EVENT_LABELS, event.kind) ||
      ['void', 'settle', 'me', 'person', 'ease'].includes(event.kind)
    ) {
      return `${prefix}この種類は取り込めません。`;
    }
    if (
      !isDateTime(event.happened) ||
      event.happened.slice(0, 10) > getToday(now)
    ) {
      return `${prefix}いつ起きたかが違います。`;
    }
    if (
      !Object.hasOwn(CERTAINTY_LABELS, event.certainty ?? '') ||
      (event.source?.type !== 'import' &&
        !['chat', 'mail', 'calendar'].includes(event.source?.type)) ||
      !isLine(event.source.ref, 200) ||
      !isLine(event.by, 40)
    ) {
      return `${prefix}出典、確かさ、誰が、のどれかがありません。`;
    }
    if (
      typeof event.data !== 'object' ||
      !event.data ||
      JSON.stringify(event.data).length > 20000
    ) {
      return `${prefix}中身が大きすぎるか、ありません。`;
    }
    const bad =
      event.kind === 'conflict'
        ? !isLine(event.data.text, 300) && '食い違いの中身がありません。'
        : DATA_CHECKS[event.kind]?.(event.data);
    if (bad) {
      return `${prefix}${bad}`;
    }
    if (event.kind === 'make') {
      if (
        !isId(event.item) ||
        items.has(event.item) ||
        (event.data.in && !items.has(event.data.in))
      ) {
        return `${prefix}項目の番号か、入れる先が違います。`;
      }
      items.add(event.item);
    } else if (
      !items.has(event.item) ||
      (event.kind === 'link' && !items.has(event.data.to))
    ) {
      return `${prefix}対象の項目がありません。`;
    }
  }
  return findCycle(
    buildState(
      list.map((e, i) => ({...e, seq: i + 1, recorded: getTimestamp(now)})),
    ),
    {},
  );
}
/**
 * 出典の種類と、画面に出す名前。
 */
export const SOURCE_LABELS = {
  chat: 'チャット',
  mail: 'メール',
  calendar: '予定表',
  screen: '画面操作',
  import: '取り込み',
};
/**
 * 変更すると順番が輪になるかどうかを調べる。
 * @param {!State} state
 * @param {*} operation
 * @return {string} だめな理由。よければ空の文字。
 */
export function findCycle(state, operation) {
  const nodes = state.nodes.map((n) =>
    operation.kind === 'move' && n.id === operation.item
      ? {...n, in: operation.data.in ?? null}
      : n,
  );
  const links =
    operation.kind === 'link'
      ? [...state.links, {from: operation.item, to: operation.data.to}]
      : state.links;
  const next = new Map(
    nodes.flatMap((n) => [
      ['<' + n.id, ['>' + n.id]],
      ['>' + n.id, []],
    ]),
  );
  for (const n of nodes) {
    if (next.has('<' + n.in)) {
      next.get('<' + n.in).push('<' + n.id);
      next.get('>' + n.id).push('>' + n.in);
    }
  }
  for (const l of links) {
    next.get('>' + l.from)?.push('<' + l.to);
  }
  const mark = new Map();
  const walk = (nodeId) => {
    if (mark.has(nodeId)) {
      return mark.get(nodeId) === 1;
    }
    mark.set(nodeId, 1);
    if ((next.get(nodeId) ?? []).some(walk)) {
      return true;
    }
    mark.set(nodeId, 2);
    return false;
  };
  return [...next.keys()].some(walk)
    ? '輪になってしまいます（これが終わらないと始まらないもの同士）。'
    : '';
}
/**
 * 消した項目を戻すと、消した後に引いた線と合わせて輪になるなら、理由を返す。
 * @param {!State} state
 * @param {*} operation 打ち消す出来事。
 * @return {string}
 */
function findReturnCycle(state, operation) {
  const back = state.gone.filter((n) =>
    operation.data.ids.includes(n.goneBy.id),
  );
  if (!back.length) {
    return '';
  }
  const next = buildState([
    ...state.all,
    {...back[0].goneBy, ...operation, id: createId(), seq: state.seq + 1},
  ]);
  return next.links.some((l) =>
    findCycle(next, {kind: 'link', item: l.from, data: {to: l.to}}),
  )
    ? '戻すと、消した後に決めた順番と合わせて輪になります。先に、その順番の線を外してください。'
    : '';
}
/**
 * Museが読んだ後に、本人が画面で同じ所を変えた出来事を返す。
 * @param {!State} state
 * @param {!Array<*>} ops
 * @param {number} seen Museが最後に読んだ番号。
 * @return {!Array<!LedgerEvent>}
 */
export function findConflictingEdits(state, ops, seen) {
  const mine = state.all.filter(
    (e) => e.seq > seen && !state.dead.has(e.id) && e.source.type === 'screen',
  );
  return mine.filter((e) =>
    ops.some(
      (o) =>
        o.item === e.item &&
        (o.kind === 'drop' ||
          (getSlot(o) ?? o.kind) === (getSlot(e) ?? e.kind)),
    ),
  );
}
/**
 * 見え方の好みかどうか。項目は変わらないので、項目の履歴にも、戻す対象にも入れない。
 * @param {!LedgerEvent} e
 * @return {boolean}
 */
export const isLook = (e) => e.kind === 'ease';
/**
 * 戻せる直前の変更を探す。
 * @param {!State} state
 * @param {string} who me か muse。自分の変更だけを戻せる。
 * @return {{ok: boolean, message?: string, after?: !Array<!LedgerEvent>, ids?: !Array<string>, last?: !LedgerEvent, batch?: string}}
 */
export function findUndoTarget(state, who) {
  const last = [...state.all]
    .reverse()
    .find(
      (e) =>
        !state.dead.has(e.id) &&
        e.kind !== 'void' &&
        !isLook(e) &&
        e.source.type !== 'import' &&
        (who === 'muse') === (e.source.type !== 'screen'),
    );
  if (!last) {
    return {ok: false, message: '戻せる変更はありません。'};
  }
  const after =
    who === 'muse'
      ? state.all.filter(
          (e) => e.seq > last.seq && e.source.type === 'screen' && !isLook(e),
        )
      : [];
  if (after.length) {
    return {
      ok: false,
      message: `戻していません。その後に本人が画面で変えています: ${after
        .slice(-3)
        .map(
          (e) =>
            `「${findItem(state, e.item)?.title ?? '項目'}」${describeEvent(state, e)}`,
        )
        .join('、')}`,
      after,
    };
  }
  return {
    ok: true,
    ids: state.all
      .filter((e) => e.batch === last.batch && !state.dead.has(e.id))
      .map((e) => e.id),
    last,
    batch: last.batch,
  };
}

/**
 * 本人がまだ見ていない、Museの変更1つ。ids を打ち消すと from に戻る。
 * quiet は、本人がチャットで言ったことを積んだだけなので、知らせなくてよいもの。
 * @typedef {{
 *   item: string,
 *   title: string,
 *   slot: string,
 *   label: string,
 *   from: string,
 *   to: string,
 *   last: !LedgerEvent,
 *   ids: !Array<string>,
 *   quiet: boolean,
 * }} News
 */
/**
 * 変わったかどうかを比べる所ごとの、名前と、人に見せる値。
 * @type {!Object<string, !Array<*>>}
 */
const NEWS_SLOTS = {
  gone: ['消した', (s, n) => (n.gone ? '消した' : 'ある')],
  state: [
    '進み',
    (s, n) =>
      `${n.done ? `終わり${n.kind === 'task' || n.kind === 'wait' ? '' : `・${ITEM_TYPE_LABELS[n.kind]}`}${n.result && `（${n.result}）`}` : n.kind === 'wait' ? `${n.who || '相手'}の返事待ち` : n.kind === 'task' ? 'まだ' : ITEM_TYPE_LABELS[n.kind]}`,
  ],
  by: ['締切', (s, n) => (n.by ? formatDateTime(n.by) : 'なし')],
  when: [
    '日',
    (s, n) =>
      n.on.length
        ? formatDates(n.on)
        : n.maybe.length
          ? `候補 ${n.maybe.map(formatDateRange).join('か')}`
          : 'なし',
  ],
  until: [
    '待つ日',
    (s, n) =>
      n.until
        ? `${n.until.day && formatDateTime(n.until.day)}${n.until.then && ` 来なければ${n.until.then}`}`
        : 'なし',
  ],
  owner: ['担当', (s, n) => n.owner || 'なし'],
  title: ['名前', (s, n) => n.title],
  in: ['入れ先', (s, n) => s.byId.get(n.in)?.title ?? '外'],
  next: [
    '次にやること',
    (s, n) =>
      s.links
        .filter((l) => l.from === n.id)
        .map(
          (l) => `${s.byId.get(l.to)?.title}${l.when && `（${l.when}場合）`}`,
        )
        .sort()
        .join('、') || 'なし',
  ],
  note: ['メモ', (s, n) => n.note || 'なし'],
  weekly: [
    '毎週の時間',
    (s, n) => (n.weekly ? formatWeekly(n.weekly) : 'なし'),
  ],
  size: [
    '所要の幅',
    (s, n) => (n.size ? `${n.size[0]}〜${n.size[1]}日` : 'なし'),
  ],
  top: ['最優先', (s, n) => (n.top ? '印あり' : 'なし')],
  did: ['今日やった', (s, n) => n.did || 'なし'],
};
/**
 * 出来事が変える所。進みと種類、線の先は1つにまとめる。
 * @param {!LedgerEvent} e
 * @return {string}
 */
const getNewsSlot = (e) => {
  const slot = getSlot(e) ?? '';
  return slot === 'type' ? 'state' : slot.startsWith('link:') ? 'next' : slot;
};
/**
 * 引用に書かれた日と、積んだ日が違う時だけ、引用の日を返す。
 * 「28日まで」「28日でお願いします」のように、日を1つだけ、言い切った文しか読まない。あとは黙る。
 * @param {!LedgerEvent} event
 * @param {!Array<!LedgerEvent>=} siblings 同じ引用で一度に積んだもの。
 * @return {string}
 */
export function findQuoteGap(event, siblings = [event]) {
  const read = (e) =>
    ['by', 'on', 'until'].includes(e.kind)
      ? [e.data.day, ...(e.data.days ?? [])]
          .filter(Boolean)
          .map((d) => [+d.slice(5, 7), +d.slice(8, 10)])
      : [];
  const text = (event.source.quote ?? '')
    .normalize('NFKC')
    .replace(
      /\([月火水木金土日]\)|\d{1,2}:\d{2}|\d{1,2}時(?:\d{1,2}分|半)?/g,
      '',
    );
  const dates = [
    ...text.matchAll(
      /(?<![\d./第中])(?:(\d{1,2})(?:月|\/))?(\d{1,2})(?:日|(?<=\/\d{1,2}))(?!\d)/g,
    ),
  ];
  if (
    !read(event).length ||
    dates.length !== 1 ||
    /[今明昨翌前後毎]|曜|週|先月|件|以|延|変|だめ|ダメ|無理|不|ない|なく|NG|終わ|から|より|[~〜–—]/.test(
      text,
    )
  ) {
    return '';
  }
  const [all, month, day] = dates[0];
  const rest = text.slice(dates[0].index + all.length).trim();
  if (
    !/^(?:まで(?!.*(?:まし|した))|締切|〆|必着|が締切|です|でお願い|でよろしく|でいかが|に(?:決ま|来|集合|開|行|お願い|会議)|会議|集合|$)/.test(
      rest,
    ) ||
    +day < 1 ||
    +day > 31 ||
    +(month ?? 1) > 12
  ) {
    return '';
  }
  return siblings
    .flatMap(read)
    .some(([m, d]) => d === +day && (!month || m === +month))
    ? ''
    : month
      ? `${+month}/${+day}`
      : `${+day}日`;
}
/**
 * 本人がチャットで言い、その言葉が引用に残っている出来事かどうか。知らせなくてよい。
 * @param {!State} state
 * @param {!LedgerEvent} e
 * @return {boolean}
 */
const isOwnWords = (state, e) =>
  e.certainty === 'said' &&
  e.source.type === 'chat' &&
  (e.by === 'Muse' || isMe(state.me, e.by)) &&
  !!e.source.quote;
/**
 * Museが足し、本人がまだ開いていない項目の番号を返す。自分で書いたものと見分けるため。
 * @param {!State} state
 * @param {function(!LedgerEvent): boolean} isSeen
 * @return {!Set<string>}
 */
export const listAdded = (state, isSeen) =>
  new Set(
    state.nodes
      .filter(
        ({made}) =>
          !['screen', 'import'].includes(made.source.type) &&
          !isSeen(made) &&
          !isOwnWords(state, made),
      )
      .map((n) => n.id),
  );
/**
 * 日付を「2026年12月27日」の形にする。
 * @param {string} d
 * @return {string}
 */
export const formatFullDate = (d) => {
  const [year, month, day] = getDatePart(d).split('-').map(Number);
  return `${year}年${month}月${day}日`;
};
/**
 * 項目の背景。何が起きて、なぜこれがあるか。起きた日の順に、書いた人を付けて返す。
 * まだ書かれていなければ、作った時の本人や相手の言葉を、代わりに1行だけ出す。
 * @param {!State} state
 * @param {string} item 推測の項目の番号でもよい。
 * @return {!Array<{id: string, date: string, text: string, author: string, isOwn: boolean}>} isOwn は、背景として書かれたものかどうか。
 */
export function listBackground(state, item) {
  const toLine = (event, text, by, isOwn) => ({
    id: event.id,
    date: formatFullDate(event.happened),
    text: unifyNames(state.names, text),
    author:
      by === '本人' || isMe(state.me, by)
        ? state.me.show
        : unifyNames(state.names, by),
    isOwn,
  });
  const whys = state.whys.get(item) ?? [];
  if (whys.length) {
    return whys.map((e) => toLine(e, e.data.text, e.by, true));
  }
  const made = state.all.find((e) => e.kind === 'make' && e.item === item);
  const quote = made?.source.quote;
  return quote
    ? [
        toLine(
          made,
          `「${quote}」`,
          made.certainty === 'said' && made.by === 'Muse' ? '本人' : made.by,
          false,
        ),
      ]
    : [];
}
/**
 * その項目が、どこから来たかを言葉にする。本人の記憶でなく、記録だけから言う。
 * @param {!State} state
 * @param {!Node} node
 * @return {string}
 */
export function describeOrigin(state, node) {
  const {made} = node;
  if (made.source.type === 'import') {
    return '前の道具から移しました。';
  }
  if (made.source.type === 'screen') {
    return state.all.some((e) => e.batch === made.batch && e.kind === 'settle')
      ? 'Museの推測に、あなたが「そう」と答えて入りました。'
      : 'あなたがこの画面で書きました。';
  }
  const place = SOURCE_LABELS[made.source.type];
  return made.certainty !== 'said'
    ? `${place}を読んで、Museが書きました。`
    : made.by === 'Muse' || isMe(state.me, made.by)
      ? 'あなたが話したこととして、Museが書きました。'
      : `${made.by}が言ったこととして、Museが書きました。`;
}
/**
 * 本人がまだ見ていないMuseの変更を、項目と所ごとに返す。
 * 出来事の種類を数えず、見る前と今の状態を比べる。だから種類が増えても漏れない。
 * @param {!State} state
 * @param {function(!LedgerEvent): boolean} isSeen
 * @return {!Array<!News>}
 */
export function listNews(state, isSeen) {
  const fresh = state.all.filter(
    (e) =>
      e.source.type !== 'screen' &&
      e.source.type !== 'import' &&
      e.certainty !== 'guess' &&
      !isSeen(e),
  );
  if (!fresh.length) {
    return [];
  }
  const ids = new Set(fresh.map((e) => e.id));
  const past = buildState(state.all.filter((e) => !ids.has(e.id)));
  const byEvent = new Map(state.all.map((e) => [e.id, e]));
  const causes = new Map();
  const add = (e, by) => {
    const k = `${e.item}/${getNewsSlot(e)}`;
    causes.set(k, [...(causes.get(k) ?? []), by]);
  };
  for (const event of fresh) {
    if (state.dead.has(event.id)) {
      continue;
    }
    if (event.kind === 'void') {
      for (const id of event.data.ids) {
        const t = byEvent.get(id);
        if (t && !ids.has(id)) {
          add(t, event);
        }
      }
    } else if (event.kind === 'settle') {
      const t = byEvent.get(event.data.of);
      if (t) {
        add(t, event);
      }
    } else {
      add(event, event);
    }
  }
  // 見せる言葉が同じでも、中身が違えば変わったとみなす
  /** @type {!Object<string, function(*, *): string>} */
  const raw = {
    in: (s, n) => n.in ?? '',
    next: (s, n) =>
      s.links
        .filter((l) => l.from === n.id)
        .map((l) => l.to + l.when)
        .sort()
        .join(),
    state: (s, n) =>
      [n.done, n.result, n.kind, n.kind === 'wait' && n.who].join(),
  };
  const causesMake = new Set(
    fresh.filter((e) => e.kind === 'make').map((e) => e.item),
  );
  const out = [];
  for (const id of new Set([...past.byId.keys(), ...state.byId.keys()])) {
    // 消した項目は状態から外れるので、「ない」ことを「消した」と読む
    const [was, now] = [past, state].map(
      (s, i) =>
        s.byId.get(id) ?? {...(i ? past : state).byId.get(id), gone: true},
    );
    // Museが新しく作ったものは「変えた」ではない
    if (causesMake.has(id)) {
      continue;
    }
    for (const [slot, [label, read]] of Object.entries(NEWS_SLOTS)) {
      if ((now.gone || was.gone) && slot !== 'gone') {
        continue;
      }
      const [from, to] = [read(past, was), read(state, now)];
      const same = raw[slot] ?? read;
      if (same(past, was) === same(state, now)) {
        continue;
      }
      const reasons = causes.get(`${now.id}/${slot}`) ?? [];
      const last = reasons.at(-1);
      if (!last) {
        continue;
      }
      const mine = reasons.every((e) => isOwnWords(state, e));
      out.push({
        item: now.id,
        title: now.title,
        slot,
        label,
        from,
        to,
        last,
        ids: reasons.map((e) => e.id),
        quiet: mine,
      });
    }
  }
  return out;
}
