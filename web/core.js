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
 *   made: !LedgerEvent,
 *   last: !LedgerEvent,
 * }} Node
 */

/**
 * 順番の線。when は、その道に進む条件。
 * @typedef {{from: string, to: string, when: string}} Link
 */

/**
 * 本人の名前。show は見せる名前、names は別の書き方。
 * @typedef {{show: string, names: !Array<string>, set: boolean}} Me
 */

/**
 * 今の状態。dead は打ち消された出来事、late は後から届いた古い出来事の番号。
 * @typedef {{
 *   nodes: !Array<!Node>,
 *   byId: !Map<string, !Node>,
 *   links: !Array<!Link>,
 *   all: !Array<!LedgerEvent>,
 *   dead: !Set<string>,
 *   late: !Set<string>,
 *   me: !Me,
 *   seq: number,
 *   guesses: !Array<!LedgerEvent>,
 *   offs?: !Map<string, boolean>,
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
 * @param {!Array<string>} ds 早い順の日時。
 * @return {string}
 */
export const formatDates = (ds) => {
  const out = [];
  for (const d of ds) {
    const r = out.at(-1);
    if (
      r &&
      d.length === 10 &&
      r[1].length === 10 &&
      countDaysBetween(r[1], d) === 1
    ) {
      r[1] = d;
    } else {
      out.push([d, d]);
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
  drop: 'やめた',
  by: '締切',
  on: '決まった日',
  maybe: '候補',
  top: '最優先',
  type: '種類',
  owner: '担当者',
  size: '所要の幅',
  me: '自分の名前を決めた',
  note: 'メモ',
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
  task: 'やること',
  wait: '待ち',
  wish: 'いつか',
  habit: '習慣',
  block: '使えない時間',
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
  for (const e of real) {
    if (e.kind === 'make' && !byId.has(e.item)) {
      const n = {
        id: e.item,
        title: e.data.title,
        kind: e.data.kind ?? 'task',
        in: e.data.in ?? null,
        by: '',
        on: [],
        maybe: [],
        top: false,
        who: e.data.who ?? '',
        owner: e.data.owner ?? '',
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
        since: e.happened.slice(0, 10),
        gone: false,
        made: e,
        last: e,
      };
      nodes.push(n);
      byId.set(n.id, n);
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
  const me = {show: '本人', names: [], set: false};
  for (const e of order) {
    if (e.kind === 'me') {
      Object.assign(me, e.data, {set: true});
      continue;
    }
    const n = byId.get(e.item);
    const d = e.data ?? {};
    if (!n) {
      continue;
    }
    if (
      e.kind !== 'conflict' &&
      e.kind !== 'note' &&
      (getSortKey(e) >= getSortKey(n.last) || n.last.kind === 'make')
    ) {
      n.last = e;
    }
    const g = getSlot(e);
    const k = `${e.item}/${g}`;
    if (g) {
      const was = top.get(k) ?? [];
      for (const p of was) {
        if (p.seq > e.seq) {
          late.add(p.id);
        }
      }
      top.set(k, [...was, e]);
    } // 後から届いたが、もっと新しい出来事が既にあった
    switch (e.kind) {
      case 'name':
        n.title = d.title;
        break;
      case 'move':
        if (
          !d.in ||
          (byId.has(d.in) &&
            d.in !== n.id &&
            !getAncestorIds(byId, d.in).includes(n.id))
        ) {
          n.in = d.in ?? null;
        }
        break;
      case 'link': {
        const i = links.findIndex((l) => l.from === n.id && l.to === d.to);
        if (i >= 0) {
          links[i].when = d.when ?? '';
        } else if (byId.has(d.to)) {
          links.push({from: n.id, to: d.to, when: d.when ?? ''});
        }
        break;
      }
      case 'unlink': {
        const i = links.findIndex((l) => l.from === n.id && l.to === d.to);
        if (i >= 0) {
          links.splice(i, 1);
        }
        break;
      }
      case 'drop':
        n.gone = true;
        break;
      case 'by':
        n.by = d.day ?? '';
        break;
      case 'on':
        n.on = [...(d.days ?? [])].sort();
        if (n.on.length) {
          n.maybe = [];
        }
        break;
      case 'maybe':
        n.maybe = d.spans ?? [];
        if (n.maybe.length) {
          n.on = [];
        }
        break;
      case 'note':
        n.note = d.text;
        break;
      case 'top':
        n.top = !!d.yes;
        break;
      case 'type':
        if (d.kind === 'wait' && n.kind !== 'wait') {
          n.since = e.happened.slice(0, 10);
          n.asked = true;
        }
        n.kind = d.kind;
        if (d.kind === 'habit') {
          n.done = false;
        }
        if (d.who !== undefined) {
          n.who = d.who;
        }
        break;
      case 'owner':
        n.owner = d.who ?? '';
        break;
      case 'size':
        n.size = d.days ?? null;
        break;
      case 'until':
        n.until =
          d.day || d.then ? {day: d.day ?? '', then: d.then ?? ''} : null;
        break;
      case 'weekly':
        n.weekly = d.week?.length ? d : null;
        break;
      case 'done':
        n.done = true;
        n.doneAt = e.happened.slice(0, 10);
        break;
      case 'reopen':
        n.done = false;
        n.result = '';
        n.since = e.happened.slice(0, 10);
        break;
      case 'check':
        n.checked = e;
        break;
      case 'ask':
        n.kind = 'wait';
        n.done = false;
        n.asked = true;
        if (d.who) {
          n.who = d.who;
        }
        n.since = e.happened.slice(0, 10);
        break;
      case 'reply':
        n.done = true;
        n.doneAt = e.happened.slice(0, 10);
        break;
      case 'decide':
        n.done = true;
        n.result = d.result;
        n.doneAt = e.happened.slice(0, 10);
        break;
      case 'did':
        n.did = e.happened.slice(0, 10);
        break;
    }
  }
  // やめたものを挟んでいた順番は、前後をつなぎ直して残す
  for (const n of nodes) {
    if (n.gone) {
      const pre = links.filter((l) => l.to === n.id);
      const post = links.filter((l) => l.from === n.id);
      for (let i = links.length - 1; i >= 0; i--) {
        if (links[i].from === n.id || links[i].to === n.id) {
          links.splice(i, 1);
        }
      }
      for (const a of pre) {
        for (const b of post) {
          if (
            a.from !== b.to &&
            !getAncestorIds(byId, a.from).includes(b.to) &&
            !getAncestorIds(byId, b.to).includes(a.from) &&
            !links.some((l) => l.from === a.from && l.to === b.to)
          ) {
            links.push({from: a.from, to: b.to, when: a.when});
          }
        }
      }
    }
  }
  for (const n of nodes) {
    n.title = unifyMyName(me, n.title);
    n.who = unifyMyName(me, n.who);
    n.owner =
      n.owner &&
      splitOwners(n.owner)
        .map((o) => (isMe(me, o) ? me.show : o))
        .join('、');
  }
  const out = nodes.filter((n) => !n.gone);
  const has = new Set(out.map((n) => n.id));
  for (const n of out) {
    while (n.in && !has.has(n.in)) {
      n.in = byId.get(n.in)?.in ?? null;
    }
  }
  const s = /** @type {!State} */ ({
    nodes: out,
    byId: new Map(out.map((n) => [n.id, n])),
    links: links.filter((l) => has.has(l.from) && has.has(l.to)),
    all,
    dead,
    late,
    me,
    seq: all.at(-1)?.seq ?? 0,
    guesses: [],
  });
  s.guesses = live.filter(
    (e) =>
      e.certainty === 'guess' &&
      !settled.has(e.id) &&
      (e.kind === 'make' ? !byId.has(e.item) : has.has(e.item)) &&
      !real.some(
        (r) =>
          r.item === e.item &&
          getSlot(r) &&
          getSlot(r) === getSlot(e) &&
          r.seq > e.seq,
      ),
  );
  return s;
}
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
/**
 * 文の中の本人の名前を、見せる名前に揃える。記録の原文は変えない。
 * @param {!Me} me
 * @param {string} t
 * @return {string}
 */
export const unifyMyName = (me, t) =>
  [...me.names]
    .sort((a, b) => b.length - a.length)
    .reduce(
      (r, x) =>
        x === me.show
          ? r
          : r.replace(
              new RegExp(
                /^[\x20-\x7e]+$/.test(x)
                  ? `(?<![A-Za-z0-9])${x.replace(/[^\w ]/g, '\\$&')}(?![A-Za-z0-9])`
                  : x.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'),
                'gi',
              ),
              () => me.show,
            ),
      t,
    );
/**
 * 担当を決める。書いてあればそれ、なければ入れ物の担当を引き継ぐ。
 * 本人が画面で作ったものは、書いてなければ本人とみなす。
 * @param {!State} s
 * @param {!Node} n
 * @return {{text: string, from: ?Node, side: string}} side は me、theirs、unset のどれか。
 */
export function getAssignee(s, n) {
  const p = n.owner ? n : getAncestors(s, n.id).find((p) => p.owner);
  const text =
    p?.owner ??
    (['screen', 'import'].includes(n.made.source.type) ? s.me.show : '');
  const list = splitOwners(text).filter((o) => o !== '未定');
  return {
    text: list.join('、'),
    from: p && p !== n ? p : null,
    side: !list.length
      ? 'unset'
      : list.some((o) => isMe(s.me, o))
        ? 'me'
        : 'theirs',
  };
}
/**
 * 外側の入れ物の番号を、内側から順に返す。
 * @param {!Map<string, !Node>} m
 * @param {string} id
 * @return {!Array<string>}
 */
const getAncestorIds = (m, id) => {
  const out = [];
  for (
    let n = m.get(m.get(id)?.in);
    n && !out.includes(n.id);
    n = m.get(n.in)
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

/* 状態。地図の判断を引き継ぐ */
/**
 * 終わったかどうか。入れ物が終わっていれば、中も終わりとみなす。
 * @param {!State} s
 * @param {!Node} n
 * @return {boolean}
 */
export const isDone = (s, n) =>
  n.done || getAncestors(s, n.id).some((p) => p.done);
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
 * @param {!State} s
 * @param {!Link} l
 * @param {!Set<!Link>=} seen
 * @return {!Map<string, !Set<string>>}
 */
function collectDecisions(s, l, seen = new Set()) {
  const out = new Map();
  const add = (k, w) => out.set(k, new Set([...(out.get(k) ?? []), w]));
  if (l.when) {
    add(l.from, l.when);
  }
  if (seen.has(l)) {
    return out;
  }
  seen.add(l);
  const up = new Set([l.from, ...getAncestorIds(s.byId, l.from)]);
  for (const k of s.links) {
    if (up.has(k.to)) {
      for (const [d, ws] of collectDecisions(s, k, seen)) {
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
 * @param {!State} s
 * @param {!Node} n
 * @return {!Array<!Array<!Link>>}
 */
function groupIncomingLinks(s, n) {
  const groups = [];
  const some = s.links.some((l) => l.when);
  for (const l of s.links) {
    if (l.to === n.id) {
      const r = some ? collectDecisions(s, l) : new Map();
      const g =
        some && groups.find((g) => g.every((x) => areExclusive(x.r, r)));
      if (g) {
        g.push({l, r});
      } else {
        groups.push([{l, r}]);
      }
    }
  }
  return groups.map((g) => g.map((x) => x.l));
}
/**
 * 分かれ目で選ばれず、通らなくなった項目かどうか。
 * @param {!State} s
 * @param {!Node} n
 * @return {boolean}
 */
export function isSkipped(s, n) {
  s.offs ??= new Map();
  if (s.offs.has(n.id)) {
    return s.offs.get(n.id);
  }
  s.offs.set(n.id, false);
  let v = false;
  if (s.links.some((l) => l.when) && !isDone(s, n)) {
    const up = findItem(s, n.in);
    const gone = (l) =>
      isRejectedPath(s, l) || isSkipped(s, findItem(s, l.from));
    const all = groupIncomingLinks(s, n);
    v =
      !!(up && isSkipped(s, up)) ||
      all.some((g) => g.every(gone) && g.some((l) => isRejectedPath(s, l))) ||
      (all.length > 0 && all.every((g) => g.every(gone)));
  }
  s.offs.set(n.id, v);
  return v;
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
 * @param {!State} s
 * @param {!Node} n
 * @return {!Array<!Node>}
 */
export const getBlockers = (s, n) => {
  const me = new Set([n.id, ...getAncestorIds(s.byId, n.id)]);
  return unique(
    s.links
      .filter((l) => me.has(l.to))
      .filter((l) => {
        const a = findItem(s, l.from);
        return (
          isCompletable(a) &&
          (!isClosed(s, a) || (!!l.when && a.done && !a.result))
        );
      })
      .map((l) => findItem(s, l.from)),
  );
};
/**
 * 項目の今の状態を決める。
 * @param {!State} s
 * @param {!Node} n
 * @param {string=} day
 * @return {string} STATE の見出しのどれか。
 */
export function getStatus(s, n, day = getToday()) {
  if (isDone(s, n)) {
    return 'done';
  }
  if (isSkipped(s, n)) {
    return 'off';
  }
  if (!isCompletable(n)) {
    return n.kind;
  }
  if (getBlockers(s, n).length) {
    return 'rest';
  }
  const kids = getChildren(s, n.id);
  const must = kids.filter((k) => isCompletable(k) && !isSkipped(s, k));
  if (kids.length) {
    return must.length && must.every((k) => k.done) ? 'check' : 'open';
  }
  return n.kind === 'wait'
    ? 'wait'
    : n.on.length && n.on.every((d) => getDatePart(d) > day)
      ? 'rest'
      : {me: 'ready', theirs: 'theirs', unset: 'unset'}[getAssignee(s, n).side];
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
};

/* 締切。手前へ伝わるのは、締切と決まった日だけ。候補は伝えない */
/**
 * 項目自身か、その先にある、いちばん近い締切か決まった日を探す。候補の日は数えない。
 * @param {!State} s
 * @param {!Node} n
 * @param {string=} day
 * @return {?{date: string, left: number, node: !Node}}
 */
export function findNearestDue(s, n, day = getToday()) {
  const seen = new Set();
  let best = null;
  const see = (m) => {
    if (!m || seen.has(m.id) || isClosed(s, m) || !isCompletable(m)) {
      return;
    }
    seen.add(m.id);
    const own = [m.by, m.on.find((d) => d >= day) ?? m.on.at(-1)]
      .filter(Boolean)
      .sort()[0];
    if (own && (!best || own < best.date)) {
      best = {date: own, left: countDaysBetween(day, own), node: m};
    }
    for (const l of s.links) {
      if (l.from === m.id) {
        const to = findItem(s, l.to);
        see(to);
        if (!isClosed(s, to)) {
          getDescendants(s, to.id).forEach(see);
        }
      }
    }
    see(findItem(s, m.in));
  };
  see(n);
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
 * @param {!State} s
 * @param {string=} day
 * @param {?string=} root この入れ物の中だけに絞る。
 */
export function buildView(s, day = getToday(), root = null) {
  const scope = root
    ? new Set([root, ...getDescendants(s, root).map((n) => n.id)])
    : null;
  const ns = s.nodes.filter((n) => !scope || scope.has(n.id));
  const st = new Map(s.nodes.map((n) => [n.id, getStatus(s, n, day)]));
  const of = (k) => ns.filter((n) => st.get(n.id) === k);
  const blocks = ns.filter((n) => n.kind === 'block' && !isClosed(s, n));
  const allBlocks = s.nodes.filter(
    (n) => n.kind === 'block' && !isClosed(s, n),
  );
  const shutBy = createBlockFinder(s, allBlocks);
  const rows = (k) =>
    of(k)
      .map((n) => {
        const d = findNearestDue(s, n, day);
        const t = n.top;
        const box = getAncestors(s, n.id).find((p) => p.top);
        const stop = shutBy(n, day)[0];
        const rank = stop
          ? 4
          : d && d.left <= LIMIT_DAYS.near
            ? 0
            : t
              ? 1
              : d
                ? 2
                : 3;
        const why =
          [
            d &&
              (d.left < 0
                ? `「${d.node.title}」の日（${formatDateTime(d.date)}）を過ぎている`
                : `${d.node === n ? '' : `先の「${d.node.title}」が`}${formatDateTime(d.date)}${d.node.by === d.date ? 'まで' : ''}`),
            t && '最優先の印',
            box && `最優先の「${box.title}」の中`,
            stop && `今日は「${stop.title}」で使えない`,
            countIdleDays(n, day) >= LIMIT_DAYS.aging &&
              `${countIdleDays(n, day)}日前の情報`,
          ]
            .filter(Boolean)
            .join('、') || '日付も印もない';
        return {node: n, due: d, rank, why};
      })
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          (a.due?.left ?? 1e6) - (b.due?.left ?? 1e6) ||
          (a.due?.date ?? '').localeCompare(b.due?.date ?? '') ||
          a.node.made.seq - b.node.made.seq,
      );
  // ほかの人の番のものは、その先にある本人のことと一緒に見せる
  const now = rows('ready');
  const theirs = rows('theirs').map((x) => ({
    ...x,
    who: getAssignee(s, x.node).text,
    next: s.links
      .filter((l) => l.from === x.node.id)
      .map((l) => findItem(s, l.to)),
  }));
  const unset = rows('unset');
  const waits = of('wait')
    .map((n) => ({
      node: n,
      who: n.who || '相手は未記入',
      days: countWaitingDays(s, n, day),
    }))
    .sort((a, b) => b.days - a.days);
  const open = ns.filter((n) => isCompletable(n) && !isClosed(s, n));
  const ours = open.filter((n) => getAssignee(s, n).side !== 'theirs');
  const nested = (a, b) =>
    getAncestorIds(s.byId, a.id).includes(b.id) ||
    getAncestorIds(s.byId, b.id).includes(a.id);
  const pairs = (xs, d) => {
    const ys = xs.filter(
      (n) =>
        !xs.some((m) => m !== n && getAncestorIds(s.byId, m.id).includes(n.id)),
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
  const soft = days('on').flatMap((d) => {
    const m = ours.filter(
      (n) =>
        n.maybe.some(([a, b]) => (!a || a <= d) && (!b || b >= d)) &&
        !n.on.length,
    );
    const o = ours.filter(
      (n) =>
        n.on.some((x) => getDatePart(x) === d) && !m.some((x) => nested(x, n)),
    );
    return m.length && o.length ? [{date: d, on: o, maybe: m}] : [];
  });
  const forks = open
    .filter((n) => getDecisionOptions(s, n).length)
    .map((n) => ({
      node: n,
      options: getDecisionOptions(s, n).map((o) => ({
        name: o,
        to: s.links
          .filter((l) => l.from === n.id && l.when === o)
          .map((l) => findItem(s, l.to).title),
      })),
    }));
  const habits = of('habit').map((n) => ({node: n, did: n.did === day}));
  const stale = open
    .filter(
      (n) =>
        ['ready', 'theirs', 'unset', 'wait'].includes(st.get(n.id)) &&
        countIdleDays(n, day) >= LIMIT_DAYS.stale,
    )
    .map((n) => ({node: n, days: countIdleDays(n, day)}))
    .sort((a, b) => b.days - a.days);
  // 点検
  const found = [];
  const add = (title, n, text) => found.push({title, node: n, text});
  for (const n of open) {
    const when = n.by || n.on[0];
    if (
      !when ||
      !['rest', 'ready', 'theirs', 'unset', 'open'].includes(st.get(n.id))
    ) {
      continue;
    }
    const pre = s.links
      .filter((l) => l.to === n.id)
      .map((l) => findItem(s, l.from))
      .filter((m) => !isClosed(s, m));
    if (
      pre.length &&
      !getChildren(s, n.id).length &&
      pre.every((m) => m.by || m.on.length)
    ) {
      const free = countUsableDays(
        s,
        n,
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
          n,
          `${pre.map((m) => `「${m.title}」`).join('')}から「${n.title}」（${formatDateTime(when)}）までの間に、使える日が${free}日あり、作業が置かれていない`,
        );
      }
    }
  }
  for (const w of waits) {
    if (w.node.until?.day && getDatePart(w.node.until.day) <= day) {
      add(
        '待つのを決め直す日',
        w.node,
        `${w.who}の「${w.node.title}」は${formatDateTime(w.node.until.day)}まで待つと決めていた${w.node.until.then ? `。来なければ「${w.node.until.then}」` : ''}`,
      );
    } else if (w.days >= LIMIT_DAYS.wait && !w.node.until?.day) {
      add(
        '待ちが長い',
        w.node,
        `${w.who}を${w.days}日待っている「${w.node.title}」`,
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
  for (const n of open) {
    if (!n.on.length) {
      for (const v of [...n.maybe]
        .sort((a, b) => ((a[0] || a[1]) < (b[0] || b[1]) ? -1 : 1))
        .slice(0, 1)) {
        const left = countDaysBetween(day, v[0] || v[1]);
        if (left <= LIMIT_DAYS.maybe) {
          add(
            '候補が決まらないまま近い',
            n,
            `「${n.title}」の候補は${n.maybe.map(formatDateRange).join('か')}。まだ決まっていない`,
          );
        }
      }
    }
  }
  for (const f of forks) {
    const d = s.links
      .filter((l) => l.from === f.node.id && l.when)
      .map((l) => findNearestDue(s, findItem(s, l.to), day))
      .filter(Boolean)
      .sort((a, b) => a.left - b.left)[0];
    if (d && d.left <= LIMIT_DAYS.fork) {
      add(
        '分かれ道の先の締切が近い',
        f.node,
        `「${f.node.title}」が決まらないまま、先の「${d.node.title}」が${formatMonthDay(d.date)}`,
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
        !n.checked && countIdleDays(n, day) > 0 && !getChildren(s, n.id).length,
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
  for (const n of ours) {
    for (const d of n.on) {
      if (getDatePart(d) >= day) {
        for (const b of blocks) {
          if (
            getBlockScope(s, b).has(n.id) &&
            getTimesOn(b, getDatePart(d)).some(
              (t) => !t || isOverlapping(t, getTimePart(d)),
            )
          ) {
            add(
              '使えない時間に予定',
              n,
              `${formatDateTime(d)}の「${n.title}」は、「${b.title}」と重なる`,
            );
          }
        }
      }
    }
  }
  // 使えない時間が、締切や決まった日のあるどれに、何日分効くか
  const limits = blocks.map((b) => {
    const r = getBlockScope(s, b);
    const hits = open
      .filter((n) => r.has(n.id) && !getChildren(s, n.id).length)
      .map((n) => ({node: n, to: n.by || n.on.at(-1)}))
      .filter((x) => x.to && getDatePart(x.to) >= day)
      .map((x) => ({
        ...x,
        ...countUsableDays(
          s,
          x.node,
          getStartDate(s, x.node, day),
          getDatePart(x.to),
          shutBy,
        ),
      }))
      .filter((x) => x.by.has(b))
      .sort((a, b) => (a.to < b.to ? -1 : 1));
    return {node: b, scope: r.name, hits};
  });
  return {
    blocks,
    limits,
    shutBy,
    theirs,
    unset,
    day,
    statuses: st,
    now,
    waits,
    clash,
    dues,
    soft,
    forks,
    habits,
    stale,
    found,
    asks: s.guesses.filter(
      (e) => !scope || scope.has(e.item) || scope.has(e.data.in),
    ),
    check: of('check'),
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
 * @param {!State} s
 * @param {!Node} b
 * @return {!Set<string> & {name: string}}
 */
export function getBlockScope(s, b) {
  const to = s.links
    .filter((l) => l.from === b.id)
    .map((l) => findItem(s, l.to));
  const all = to.length
    ? to.flatMap((n) => [n, ...getDescendants(s, n.id)])
    : b.in
      ? getDescendants(s, b.in)
      : s.nodes;
  return Object.assign(new Set(all.map((n) => n.id)), {
    name: to.length
      ? to.map((n) => `「${n.title}」`).join('')
      : b.in
        ? `「${findItem(s, b.in).title}」の中`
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
 * @param {!State} s
 * @param {!Node} n
 * @param {string} day
 * @return {string}
 */
const getStartDate = (s, n, day) =>
  [
    day,
    ...s.links
      .filter((l) => l.to === n.id)
      .map((l) => findItem(s, l.from))
      .filter((m) => isCompletable(m) && !isClosed(s, m))
      .map((m) => getDatePart(m.on.at(-1) || m.by || day)),
  ]
    .sort()
    .at(-1);
/**
 * 期間の中の、使える日数を数える。
 * @param {!State} s
 * @param {!Node} n
 * @param {string} from
 * @param {string} to
 * @param {function(!Node, string): !Array<!Node>} shutBy
 * @return {{from: string, all: number, free: number, by: !Set<!Node>}}
 */
export function countUsableDays(s, n, from, to, shutBy) {
  let free = 0;
  const by = new Set();
  const all = Math.max(0, countDaysBetween(from, to) + 1);
  for (let i = 0; i < Math.min(all, 800); i++) {
    const b = shutBy(n, addDays(from, i));
    if (b.length) {
      b.forEach((x) => by.add(x));
    } else {
      free++;
    }
  }
  return {from, all, free, by};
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
 * @param {!State} s
 * @param {string=} day
 * @return {number} 7〜800。
 */
export const getHorizonDays = (s, day = getToday()) =>
  Math.min(
    800,
    Math.max(
      7,
      ...s.nodes
        .filter((n) => isCompletable(n) && !isClosed(s, n))
        .flatMap((n) => [n.by, ...n.on, ...n.maybe.flat()])
        .filter(Boolean)
        .map((d) => countDaysBetween(day, d) + 1),
    ),
  );
/* 今日や今週の枠。その中で、何が重なり、何を待ち、何を決めるか */
/**
 * 決めた期間の中の、予定、重なり、待ち、決めることをまとめる。
 * @param {!State} s
 * @param {string=} day 期間のはじめの日。今日は v.day。
 * @param {number=} span 日数。
 * @param {!View=} v
 */
export function buildFrame(
  s,
  day = getToday(),
  span = 1,
  v = buildView(s, day),
) {
  const last = addDays(day, span - 1);
  const early = day <= v.day;
  const inside = (d) =>
    !!d && getDatePart(d) <= last && (early || getDatePart(d) >= day);
  const theirs = (n) => getAssignee(s, n).side === 'theirs';
  const open = s.nodes.filter((n) => isCompletable(n) && !isClosed(s, n));
  const days = [];
  for (let i = 0; i < span; i++) {
    const date = addDays(day, i);
    const rows = [];
    const put = (what, n, time) => rows.push({what, node: n, time});
    for (const n of open) {
      for (const t of getTimesOn(n, date)) {
        put('on', n, t);
      }
    }
    for (const n of v.blocks) {
      for (const t of getTimesOn(n, date)) {
        put('block', n, t);
      }
    }
    for (const n of open) {
      if (n.by && getDatePart(n.by) === date) {
        put('by', n, getTimePart(n.by));
      }
    }
    rows.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    const busy = rows.filter((r) => r.what !== 'by' && !theirs(r.node));
    const over = busy.flatMap((a, i) =>
      busy
        .slice(i + 1)
        .filter(
          (b) =>
            a.node !== b.node &&
            (a.what === 'on' || b.what === 'on') &&
            !getAncestorIds(s.byId, a.node.id).includes(b.node.id) &&
            !getAncestorIds(s.byId, b.node.id).includes(a.node.id) &&
            (isOverlapping(a.time, b.time) ||
              (a.what === 'block' && !a.time) ||
              (b.what === 'block' && !b.time)) &&
            [
              [a, b],
              [b, a],
            ].every(
              ([x, y]) =>
                x.what !== 'block' || getBlockScope(s, x.node).has(y.node.id),
            ),
        )
        .map((b) => [a.node, b.node]),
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
  const waits = v.waits.filter(
    (w) =>
      inside(w.node.until?.day) ||
      (early && !w.node.until?.day && w.days >= LIMIT_DAYS.wait) ||
      inside(findNearestDue(s, w.node, v.day)?.date),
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
  for (const f of v.forks) {
    const d = s.links
      .filter((l) => l.from === f.node.id && l.when)
      .map((l) => findNearestDue(s, findItem(s, l.to), v.day)?.date)
      .filter(inside)
      .sort()[0];
    if (d) {
      decide.push({
        node: f.node,
        text: `${f.options.map((o) => o.name).join('か')}。先の締切は${formatDateTime(d)}`,
      });
    }
  }
  for (const n of open) {
    if (
      !n.on.length &&
      n.maybe.some(([a, b]) => (a || b) <= last && (!b || b >= day))
    ) {
      decide.push({
        node: n,
        text: `候補は${n.maybe.map(formatDateRange).join('か')}`,
      });
    }
  }
  // 長さが見えるように、始められる日から締切までを1本にする
  const bars = open
    .filter(
      (n) =>
        !getDescendants(s, n.id).some(
          (k) => k.by || k.on.length || k.maybe.length,
        ),
    )
    .flatMap((n) => {
      const to =
        n.by || n.on.at(-1) || n.maybe.map(([a, b]) => a || b).sort()[0];
      return to && inside(to)
        ? [
            {
              node: n,
              to,
              soft: !n.by && !n.on.length,
              left: countDaysBetween(v.day, to),
              who: getAssignee(s, n),
              ...countUsableDays(
                s,
                n,
                n.on.length && !n.by
                  ? getDatePart(n.on[0])
                  : getStartDate(s, n, v.day),
                getDatePart(to),
                v.shutBy,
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
    work: pick(v.now),
    theirs: pick(v.theirs),
    unset: pick(v.unset),
    rest: {waits: v.waits.length - waits.length, asks: v.asks.length},
  };
}

/* 出来事を、人の言葉で */
/**
 * 出来事を、人の言葉にする。
 * @param {!State} s
 * @param {!LedgerEvent} e
 * @return {string}
 */
export const describeEvent = (s, e) => unifyMyName(s.me, describeRaw(s, e));
/**
 * 出来事を言葉にする。本人の名前はまだ揃えない。
 * @param {!State} s
 * @param {!LedgerEvent} e
 * @return {string}
 */
function describeRaw(s, e) {
  const d = e.data ?? {};
  const t = (id) =>
    findItem(s, id)?.title ??
    s.all.find((x) => x.kind === 'make' && x.item === id)?.data.title ??
    '不明';
  switch (e.kind) {
    case 'make':
      return e.certainty === 'guess'
        ? `「${d.title}」という項目を作る`
        : EVENT_LABELS.make;
    case 'me':
      return `自分の名前を「${d.show}」に揃えた${d.names.length ? `（別の書き方: ${d.names.map((x) => [...x].join('\u2060')).join('、')}）` : ''}`;
    case 'until':
      return d.day || d.then
        ? `${d.day ? `${formatDateTime(d.day)}まで待つ` : '待つ日は未定'}${d.then ? `。来なければ「${d.then}」` : ''}`
        : '待つ日を外した';
    case 'weekly':
      return d.week?.length ? formatWeekly(d) : '毎週の時間を外した';
    case 'name':
      return `名前を「${d.title}」にした`;
    case 'move':
      return d.in ? `「${t(d.in)}」の中に入れた` : '外に出した';
    case 'link':
      return `この次に「${t(d.to)}」${d.when ? `（${d.when}場合）` : ''}`;
    case 'unlink':
      return `「${t(d.to)}」への線を外した`;
    case 'by':
      return d.day ? `締切を${formatDateTime(d.day)}にした` : '締切を外した';
    case 'conflict':
      return `食い違い: ${d.text}`;
    case 'on':
      return d.days?.length
        ? `${formatDates(d.days)}に決まった`
        : '決まった日を外した';
    case 'maybe':
      return d.spans?.length
        ? `候補は${d.spans.map(formatDateRange).join('か')}`
        : '候補をやめた';
    case 'note':
      return d.text
        ? `メモ: ${d.text.replace(/\s+/g, ' ').slice(0, 60)}${d.text.length > 60 ? '…' : ''}`
        : 'メモを消した';
    case 'top':
      return d.yes ? '最優先の印を付けた' : '最優先の印を外した';
    case 'type':
      return `種類を「${ITEM_TYPE_LABELS[d.kind]}」にした`;
    case 'owner':
      return d.who ? `担当は${d.who}` : '担当を外した';
    case 'size':
      return d.days ? `所要は${d.days[0]}〜${d.days[1]}日` : '所要の幅を外した';
    case 'ask':
      return `${d.who || '相手'}に渡した。ここから待ち`;
    case 'reply':
      return '返事が来た';
    case 'decide':
      return `「${d.result}」に決まった`;
    case 'void':
      return `${d.ids.length}件を打ち消した`;
    case 'settle':
      return d.ok ? '推測は合っていた' : '推測は違っていた';
    default:
      return EVENT_LABELS[e.kind] ?? e.kind;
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
const DATE_HELP =
  '日付は 2026-12-28、時刻も要るなら 2026-12-28T16:00（日本時間）の形で書いてください。';
const ITEM_TYPE_HELP = '種類は task、wait、wish、habit、block のどれかです。';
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
  maybe: (d) =>
    !(
      Array.isArray(d.spans) &&
      d.spans.length <= 10 &&
      d.spans.every(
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
    !(isId(d.of) && typeof d.ok === 'boolean') &&
    'どの推測か、合っていたかがありません。',
};
/**
 * 積めない理由を返す。積めるなら空の文字。
 * @param {!State} s
 * @param {*} o
 * @param {string} certainty
 * @param {number} now
 * @return {string}
 */
function findProblem(s, o, certainty, now) {
  const d = o.data ?? {};
  const n = findItem(s, o.item);
  if (!Object.hasOwn(EVENT_LABELS, o.kind) || o.kind === 'conflict') {
    return `「${o.kind}」という出来事はありません。`;
  }
  if (!isDateTime(o.happened)) {
    return 'いつ起きたか（happened）がありません。2026-12-25 か 2026-12-25T14:30 の形で書いてください。';
  }
  if (
    o.happened.slice(0, 10) > getToday(now) ||
    (o.happened.length > 10 && o.happened > getTimestamp(now))
  ) {
    return '起きた時刻が未来です。先の予定は、締切や決まった日の中身として積んでください。';
  }
  if (!isLine(o.by, 40)) {
    return '誰が言ったか（by）がありません。';
  }
  const bad = DATA_CHECKS[o.kind]?.(d);
  if (bad) {
    return String(bad);
  }
  if (o.kind === 'make') {
    if (!isId(o.item) || s.all.some((e) => e.item === o.item)) {
      return '項目の番号が使えません。';
    }
    return d.in && !findItem(s, d.in) ? '入れる先が見つかりません。' : '';
  }
  if (o.kind === 'me') {
    return certainty === 'guess'
      ? '自分の名前は、推測では決められません。'
      : '';
  }
  if (o.kind === 'void') {
    return d.ids.every((id) => s.all.some((e) => e.id === id))
      ? ''
      : '打ち消す出来事が見つかりません。';
  }
  if (o.kind === 'settle' && certainty === 'guess') {
    return '推測に、推測では答えられません。';
  }
  if (o.kind === 'settle') {
    return s.guesses.some((e) => e.id === d.of)
      ? ''
      : 'その推測は見つからないか、もう答えが出ています。';
  }
  if (!n) {
    const g = s.guesses.find((e) => e.kind === 'make' && e.item === o.item);
    return g
      ? `「${g.data.title}」はまだ推測で、項目になっていません。本人に確かめて settle で答えてから積んでください。`
      : '対象の項目が見つかりません。';
  }
  if (o.kind === 'until' && n.kind !== 'wait') {
    return `「${n.title}」は待ちではありません。いつまで待つかは、待ちにだけ置けます。`;
  }
  if (o.kind === 'weekly' && n.kind !== 'block') {
    return `「${n.title}」は「使えない時間」ではありません。毎週の時間は、使えない時間にだけ置けます。`;
  }
  if (
    o.kind === 'unlink' &&
    !s.links.some((l) => l.from === n.id && l.to === d.to)
  ) {
    return 'その線はありません。';
  }
  if (
    o.kind === 'decide' &&
    getDecisionOptions(s, n).length &&
    !getDecisionOptions(s, n).includes(d.result)
  ) {
    return `「${n.title}」の道は ${getDecisionOptions(s, n)
      .map((x) => `「${x}」`)
      .join('')} です。`;
  }
  if (
    (o.kind === 'done' || o.kind === 'reply') &&
    getDecisionOptions(s, n).length
  ) {
    return `「${n.title}」は分かれ目です。どれに決まったか（decide）を積んでください。`;
  }
  if (o.kind === 'ask' && !d.who && !n.who) {
    return '誰に渡したかがありません。';
  }
  if (o.kind === 'link' || (o.kind === 'move' && d.in)) {
    return !findItem(s, d.to ?? d.in)
      ? 'つなぐ先が見つかりません。'
      : findCycle(s, o);
  }
  return '';
}
/**
 * 1つの変更に、一緒に起きるはずの出来事を足す。
 * @param {!State} s
 * @param {*} o
 * @param {string} certainty
 * @return {!Array<*>}
 */
function expandOperation(s, o, certainty) {
  const n = findItem(s, o.item);
  const more = (kind, item, data = {}) => ({...o, kind, item, data});
  if (o.kind === 'done' && n?.kind === 'habit') {
    return [more('did', o.item)];
  }
  if (certainty === 'guess') {
    return [o];
  }
  if (o.kind === 'settle' && o.data.ok) {
    const g = s.guesses.find((e) => e.id === o.data.of);
    return g
      ? [more(g.kind, g.item, g.data), more('settle', g.item, o.data)]
      : [o];
  }
  if (o.kind === 'drop' && o.data?.deep && n) {
    return [...getDescendants(s, n.id).reverse(), n].map((k) =>
      more('drop', k.id),
    );
  }
  // 終わった入れ物の中に、これから終わらせるものが増えたら、入れ物も開き直す
  const into = o.kind === 'make' || o.kind === 'move' ? o.data.in : n?.in;
  const live =
    o.kind === 'make'
      ? isCompletable({kind: o.data.kind ?? 'task'})
      : o.kind === 'move'
        ? n && isCompletable(n) && !n.done
        : o.kind === 'reopen' || o.kind === 'ask';
  const shut =
    live && into
      ? [findItem(s, into), ...getAncestors(s, into)].filter((p) => p?.done)
      : [];
  return [...shut.map((p) => more('reopen', p.id)), o];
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
  const no = (m) => ({ok: false, message: `積んでいません。${m}`});
  const out = [];
  let s = start;
  if (!Array.isArray(ops) || !ops.length || ops.length > 80) {
    return no('一度に積めるのは1〜80件です。');
  }
  if (
    !Object.hasOwn(SOURCE_LABELS, src?.source?.type ?? '') ||
    !isLine(src.source.ref, 200)
  ) {
    return no(
      '出典（どのチャット、メール、画面か。原文へ戻れる手がかり）がありません。',
    );
  }
  if (!isOptionalLine(src.source.quote, 300)) {
    return no('引用は1行、300文字までです。');
  }
  for (const [i, op] of ops.entries()) {
    const certainty = op.certainty ?? src.certainty;
    const o = {
      kind: op.kind,
      item: op.item ?? null,
      data: op.data ?? {},
      by: op.by ?? src.by,
      happened: op.happened ?? src.happened,
    };
    const at = ops.length > 1 ? `${i + 1}件目: ` : '';
    if (!Object.hasOwn(CERTAINTY_LABELS, certainty ?? '')) {
      return no(
        `${at}確かさ（said 本人の発言、record 記録、guess 推測）がありません。`,
      );
    }
    const bad = findProblem(s, o, certainty, now);
    if (bad) {
      return no(at + bad);
    }
    for (const x of expandOperation(s, o, certainty)) {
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
    s = buildState([...events, ...out]);
  }
  return {ok: true, events: out, state: s};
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
  for (const [i, e] of list.entries()) {
    const at = `${i + 1}件目: `;
    if (!isId(e?.id) || ids.has(e.id)) {
      return `${at}番号が使えません。`;
    }
    ids.add(e.id);
    if (
      !Object.hasOwn(EVENT_LABELS, e.kind) ||
      ['void', 'settle', 'me'].includes(e.kind)
    ) {
      return `${at}この種類は取り込めません。`;
    }
    if (!isDateTime(e.happened) || e.happened.slice(0, 10) > getToday(now)) {
      return `${at}いつ起きたかが違います。`;
    }
    if (
      !Object.hasOwn(CERTAINTY_LABELS, e.certainty ?? '') ||
      (e.source?.type !== 'import' &&
        !['chat', 'mail', 'calendar'].includes(e.source?.type)) ||
      !isLine(e.source.ref, 200) ||
      !isLine(e.by, 40)
    ) {
      return `${at}出典、確かさ、誰が、のどれかがありません。`;
    }
    if (
      typeof e.data !== 'object' ||
      !e.data ||
      JSON.stringify(e.data).length > 20000
    ) {
      return `${at}中身が大きすぎるか、ありません。`;
    }
    const bad =
      e.kind === 'conflict'
        ? !isLine(e.data.text, 300) && '食い違いの中身がありません。'
        : DATA_CHECKS[e.kind]?.(e.data);
    if (bad) {
      return `${at}${bad}`;
    }
    if (e.kind === 'make') {
      if (
        !isId(e.item) ||
        items.has(e.item) ||
        (e.data.in && !items.has(e.data.in))
      ) {
        return `${at}項目の番号か、入れる先が違います。`;
      }
      items.add(e.item);
    } else if (
      !items.has(e.item) ||
      (e.kind === 'link' && !items.has(e.data.to))
    ) {
      return `${at}対象の項目がありません。`;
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
 * @param {!State} s
 * @param {*} o
 * @return {string} だめな理由。よければ空の文字。
 */
export function findCycle(s, o) {
  const ns = s.nodes.map((n) =>
    o.kind === 'move' && n.id === o.item ? {...n, in: o.data.in ?? null} : n,
  );
  const ls =
    o.kind === 'link' ? [...s.links, {from: o.item, to: o.data.to}] : s.links;
  const next = new Map(
    ns.flatMap((n) => [
      ['<' + n.id, ['>' + n.id]],
      ['>' + n.id, []],
    ]),
  );
  for (const n of ns) {
    if (next.has('<' + n.in)) {
      next.get('<' + n.in).push('<' + n.id);
      next.get('>' + n.id).push('>' + n.in);
    }
  }
  for (const l of ls) {
    next.get('>' + l.from)?.push('<' + l.to);
  }
  const mark = new Map();
  const walk = (k) => {
    if (mark.has(k)) {
      return mark.get(k) === 1;
    }
    mark.set(k, 1);
    if ((next.get(k) ?? []).some(walk)) {
      return true;
    }
    mark.set(k, 2);
    return false;
  };
  return [...next.keys()].some(walk)
    ? '輪になってしまいます（これが終わらないと始まらないもの同士）。'
    : '';
}
/**
 * Museが読んだ後に、本人が画面で同じ所を変えた出来事を返す。
 * @param {!State} s
 * @param {!Array<*>} ops
 * @param {number} seen Museが最後に読んだ番号。
 * @return {!Array<!LedgerEvent>}
 */
export function findConflictingEdits(s, ops, seen) {
  const mine = s.all.filter(
    (e) => e.seq > seen && !s.dead.has(e.id) && e.source.type === 'screen',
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
 * 戻せる直前の変更を探す。
 * @param {!State} s
 * @param {string} who me か muse。自分の変更だけを戻せる。
 * @return {{ok: boolean, message?: string, after?: !Array<!LedgerEvent>, ids?: !Array<string>, last?: !LedgerEvent, batch?: string}}
 */
export function findUndoTarget(s, who) {
  const last = [...s.all]
    .reverse()
    .find(
      (e) =>
        !s.dead.has(e.id) &&
        e.kind !== 'void' &&
        e.source.type !== 'import' &&
        (who === 'muse') === (e.source.type !== 'screen'),
    );
  if (!last) {
    return {ok: false, message: '戻せる変更はありません。'};
  }
  const after =
    who === 'muse'
      ? s.all.filter((e) => e.seq > last.seq && e.source.type === 'screen')
      : [];
  if (after.length) {
    return {
      ok: false,
      message: `戻していません。その後に本人が画面で変えています: ${after
        .slice(-3)
        .map(
          (e) =>
            `「${findItem(s, e.item)?.title ?? '項目'}」${describeEvent(s, e)}`,
        )
        .join('、')}`,
      after,
    };
  }
  return {
    ok: true,
    ids: s.all
      .filter((e) => e.batch === last.batch && !s.dead.has(e.id))
      .map((e) => e.id),
    last,
    batch: last.batch,
  };
}
