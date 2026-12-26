/**
 * @fileoverview 前の2つの道具（地図とAiro）の中身を、出来事へ直す。読むだけで、どこにも書かない。
 * 画面の配置は移さない。元は階ごとの配置で、入れ物を開いて並べる今の画面では重なるため。
 */

import * as core from '../web/core.js';
/**
 * ミリ秒を日時にする。なければ空の文字。
 * @param {*} ms
 * @return {string}
 */
const formatMillis = (ms) =>
  Number.isFinite(ms) && ms > 0 ? core.getTimestamp(ms) : '';
/**
 * 元の番号を、Acasicで使える番号にする。
 * @param {string} p
 * @param {*} id
 * @return {string}
 */
const createSafeId = (p, id) =>
  `${p}-${String(id).replace(/[^\w-]/g, '_')}`.slice(0, 60);
/**
 * 1行の文にして、長さを切る。
 * @param {*} v
 * @param {number} max
 * @return {string}
 */
const toLine = (v, max) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\s]+/g, ' ')
    .trim()
    .slice(0, max);
/**
 * 候補の書き方を、はじめとおわりに分ける。
 * @param {string} t
 * @return {?Array<string>}
 */
const parseDateRange = (t) => {
  const m = /^(\d{4}-\d\d-\d\d)?(\.\.)?(\d{4}-\d\d-\d\d)?$/.exec(t);
  return m && (m[2] ? [m[1] ?? '', m[3] ?? ''] : [m[1], m[1]]);
};
/**
 * 正しい日付だけの一覧にする。
 * @param {*} v
 * @return {!Array<string>}
 */
const filterDates = (v) =>
  (Array.isArray(v) ? v : v ? [v] : []).filter(core.isDate);

/**
 * 地図の中身を、共通の形にする。
 * @param {*} state
 * @param {number=} now
 * @return {{items: !Array<*>, links: !Array<*>}}
 */
export function convertMap(state, now = Date.now()) {
  const nodes = (state?.nodes ?? []).filter((n) => n?.id && n.title);
  return {
    items: nodes.map((n) => ({
      id: createSafeId('g', n.id),
      title: toLine(n.title, 80),
      kind: Object.hasOwn(core.ITEM_TYPE_LABELS, n.kind) ? n.kind : 'task',
      in: n.in ? createSafeId('g', n.in) : null,
      at: formatMillis(n.touched) || core.getTimestamp(now),
      since: formatMillis(n.since) || formatMillis(n.touched),
      dated: !!formatMillis(n.touched),
      from: '地図の写し',
      guess: new Set(),
      raw: n,
      who: toLine(n.who, 40),
      by: core.isDate(n.by) ? n.by : '',
      on: filterDates(n.on),
      maybe: (n.maybe ?? []).map(parseDateRange).filter(Boolean),
      top: !!n.top,
      done: !!n.done && n.kind !== 'habit',
      result: toLine(n.result, 40),
      did: core.isDate(n.did) ? n.did : '',
      owner: '',
      size: null,
    })),
    links: (state?.links ?? []).map((l) => ({
      from: createSafeId('g', l.from),
      to: createSafeId('g', l.to),
      when: toLine(l.when, 40),
      guess: l.sure === false,
      ref: '地図の写し',
    })),
  };
}

const WHOLE_NODE = 'このノード全体';
/**
 * Airoで推測の印が付く欄の名前と、Acasicの所の対応。
 */
const GUESS_LABELS = {
  by: ['日付の条件', 'この日まで', '締切', '締切日'],
  on: ['日付の条件', 'この日に'],
  who: ['待ち', '待ち相手', '送った日'],
  size: ['日数', '最短の日数', '通常の日数', '最長の日数'],
  owner: ['担当'],
  done: ['進み具合', '決定'],
  result: ['分岐', '仮の選択', '決定'],
};
/**
 * Airoの中身を、共通の形にする。
 * @param {*} g
 * @param {number=} now
 * @return {{items: !Array<*>, links: !Array<*>, lost: number, off: number}} lost は移せない細かな情報がある件数、off は動けない日がある人数。
 */
export function convertAiro(g, now = Date.now()) {
  const people = new Map((g?.people ?? []).map((p) => [p.id, p.name]));
  const name = (v) => people.get(v) ?? v;
  const ref = 'Airoの写し';
  const back = core.getToday(now);
  const blank = {
    who: '',
    by: '',
    on: [],
    maybe: [],
    top: false,
    done: false,
    result: '',
    did: '',
    owner: '',
    size: null,
    since: '',
    from: ref,
  };
  const nodes = g?.nodes ?? [];
  const side = (n, id) =>
    toLine(n.branch?.options.find((o) => o.id === id)?.label, 40);
  return {
    items: [
      ...(g?.projects ?? []).map((p) => ({
        ...blank,
        id: createSafeId('ap', p.id),
        title: toLine(p.name, 80),
        kind: 'task',
        in: null,
        at:
          nodes
            .filter((n) => n.project === p.id)
            .map((n) => n.updatedAt)
            .filter(core.isDate)
            .sort()
            .at(-1) ?? back,
        dated: false,
        guess: new Set(),
        raw: p,
        box: true,
      })),
      ...nodes.map((n) => {
        const d = n.dur;
        const by =
          [n.cond?.by, n.deadline?.date].filter(core.isDate).sort()[0] ?? '';
        const lo = d?.min ?? d?.typ;
        const hi = d?.max ?? d?.typ;
        const mark = (k) =>
          n.guesses?.some(
            (x) =>
              x === WHOLE_NODE ||
              GUESS_LABELS[k].some(
                (l) => x === l || (l === '仮の選択' && x.startsWith(l)),
              ),
          );
        return {
          ...blank,
          id: createSafeId('a', n.id),
          title: toLine(n.title, 80),
          kind: n.kind === 'wait' ? 'wait' : 'task',
          in: g.projects?.some((p) => p.id === n.project)
            ? createSafeId('ap', n.project)
            : null,
          at: core.isDate(n.updatedAt) ? n.updatedAt : back,
          dated: core.isDate(n.updatedAt),
          raw: n,
          who: toLine(name(n.wait?.on), 40),
          since: n.wait?.sentAt ?? '',
          by,
          on: filterDates(n.cond?.on),
          owner: toLine((n.who ?? []).map(name).join('、'), 40),
          size:
            lo !== undefined && hi !== undefined && lo <= hi ? [lo, hi] : null,
          done: n.status === 'done' || !!n.branch?.decided,
          result: n.branch?.decided ? side(n, n.branch.selected) : '',
          guess: new Set(Object.keys(GUESS_LABELS).filter(mark)),
        };
      }),
    ],
    links: (g?.edges ?? []).map((e) => {
      const from = nodes.find((n) => n.id === e.from);
      return {
        from: createSafeId('a', e.from),
        to: createSafeId('a', e.to),
        when: e.option && from?.branch ? side(from, e.option) : '',
        guess: !!e.assumed,
        ref,
      };
    }),
    lost: nodes.filter(
      (n) =>
        n.cond?.from ||
        n.doneWhen ||
        n.branch?.mixed?.length ||
        n.materials?.length ||
        n.note ||
        n.deadline?.time,
    ).length,
    off: (g?.people ?? []).filter((p) => p.off?.length).length,
  };
}

/**
 * 比べやすいように、記号と空白を除く。
 * @param {string} t
 * @return {string}
 */
const normalizeTitle = (t) =>
  t.toLowerCase().replace(/[\s　「」『』（）()・、。,.\-ー〜~]/g, '');
/**
 * 隣り合う2文字の組を集める。
 * @param {string} t
 * @return {!Set<string>}
 */
const getBigrams = (t) => new Set([...t].slice(1).map((c, i) => [...t][i] + c));
/**
 * 2つの名前がどのくらい似ているかを、0〜1で返す。
 * @param {string} a
 * @param {string} b
 * @return {number}
 */
function getSimilarity(a, b) {
  const [x, y] = [normalizeTitle(a), normalizeTitle(b)];
  if (x === y) {
    return 1;
  }
  if (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x))) {
    return 0.8;
  }
  const [p, q] = [getBigrams(x), getBigrams(y)];
  return p.size + q.size
    ? (2 * [...p].filter((c) => q.has(c)).length) / (p.size + q.size)
    : 0;
}
/**
 * 名前がちょうど同じ組と、似ているだけで本人に聞く組を探す。
 * @param {*} map
 * @param {*} airo
 * @return {{sure: !Array<!Array<*>>, ask: !Array<!Array<*>>}}
 */
export function findSameItems(map, airo) {
  const sure = [];
  const ask = [];
  const used = new Set();
  const count = (xs, t) =>
    xs.filter((x) => normalizeTitle(x.title) === normalizeTitle(t)).length;
  for (const a of airo.items) {
    const best = map.items
      .filter((m) => !used.has(m.id))
      .map((m) => ({m, v: getSimilarity(m.title, a.title)}))
      .sort((x, y) => y.v - x.v)[0];
    if (!best || best.v < 0.5) {
      continue;
    }
    if (
      best.v === 1 &&
      count(map.items, a.title) === 1 &&
      count(airo.items, a.title) === 1
    ) {
      sure.push([best.m, a]);
      used.add(best.m.id);
    } else {
      ask.push([best.m, a]);
    }
  }
  return {sure, ask};
}

const FIELD_LABELS = {
  kind: '種類',
  who: '待つ相手',
  by: '締切',
  on: '決まった日',
  maybe: '候補',
  done: '終わったか',
  result: '決まった道',
  owner: '担当者',
  size: '所要の幅',
};
/**
 * 食い違った値を文にする。
 * @param {string} k
 * @param {*} v
 * @return {string}
 */
const formatField = (k, v) =>
  k === 'done'
    ? v
      ? '終わった'
      : 'まだ'
    : k === 'kind'
      ? core.ITEM_TYPE_LABELS[v]
      : k === 'on'
        ? core.formatDates(v)
        : k === 'maybe'
          ? v.map(core.formatDateRange).join('か')
          : k === 'by'
            ? core.formatDateTime(v)
            : k === 'size'
              ? v.join('〜') + '日'
              : v;
/**
 * 値がないかどうか。
 * @param {*} v
 * @return {boolean}
 */
const isEmpty = (v) =>
  v === '' || v === null || (Array.isArray(v) && !v.length);
/**
 * 同じ項目の2つの写しを1つにする。食い違いは新しい方を採り、食い違ったことも残す。
 * @param {*} m
 * @param {*} a
 * @return {*}
 */
function mergeItems(m, a) {
  const [neu, old] =
    !a.dated || (m.dated && m.at.slice(0, 10) >= a.at.slice(0, 10))
      ? [m, a]
      : [a, m];
  const out = {
    ...m,
    at: neu.at,
    from: neu.from,
    dated: neu.dated,
    guess: new Set(),
    notes: [],
    raw: {地図: m.raw, Airo: a.raw},
  };
  for (const k of Object.keys(FIELD_LABELS)) {
    if (a.box && (k === 'kind' || k === 'done')) {
      continue;
    }
    const use = isEmpty(neu[k]) ? old : neu;
    out[k] = use[k];
    if (use.guess.has(k)) {
      out.guess.add(k);
    }
    if (
      !isEmpty(neu[k]) &&
      !isEmpty(old[k]) &&
      JSON.stringify(neu[k]) !== JSON.stringify(old[k])
    ) {
      out.notes.push(
        `${FIELD_LABELS[k]}は、${neu.from}が「${formatField(k, neu[k])}」、${old.from}が「${formatField(k, old[k])}」。新しい${neu.from}を採った`,
      );
    }
  }
  if (out.on.length && out.maybe.length) {
    out[neu.on.length ? 'maybe' : 'on'] = [];
  }
  out.since = m.since || a.since;
  out.top = m.top;
  return out;
}

/**
 * 共通の形から、積む出来事を作る。
 * @param {*} map
 * @param {*} airo
 * @param {!Array<!Array<*>>=} same 同じ項目の、地図とAiroの組。
 * @param {!Object<string, {day: string, ref: string}>=} replies もう返事が来ている待ち。
 * @param {number=} now
 * @return {{events: !Array<*>, notes: !Array<string>}}
 */
export function toEvents(map, airo, same = [], replies = {}, now = Date.now()) {
  const alias = new Map(same.map(([m, a]) => [a.id, m.id]));
  const id = (v) => alias.get(v) ?? v;
  const twin = new Map(same.map(([m, a]) => [m.id, a]));
  const items = [
    ...map.items.map((m) =>
      twin.has(m.id) ? mergeItems(m, twin.get(m.id)) : m,
    ),
    ...airo.items
      .filter((a) => !alias.has(a.id))
      .map((a) => ({...a, in: id(a.in)})),
  ];
  const out = [];
  const notes = [];
  const by = new Map(items.map((n) => [n.id, n]));
  const put = (n, kind, data = {}, o = {}) =>
    out.push({
      id: `im-${out.length}`,
      batch: 'im',
      kind,
      item: n.id,
      data,
      happened: n.at,
      by: n.from,
      certainty: 'record',
      source: {
        type: 'import',
        ref: n.from + (n.dated ? '' : '（元の日付なし）'),
      },
      ...o,
    });
  // 入れ物から先に作る。輪になっていたら外に出す
  const made = new Set();
  const make = (n, trail = []) => {
    if (made.has(n.id)) {
      return;
    }
    const up = by.get(n.in);
    if (n.in && (!up || trail.includes(n.in))) {
      notes.push(`「${n.title}」の入る先が見つからないか輪なので、外に出した`);
      n.in = null;
    } else if (up) {
      make(up, [...trail, n.id]);
    }
    if (made.has(n.id)) {
      return;
    }
    made.add(n.id);
    const start =
      n.since && n.since.slice(0, 10) < n.at.slice(0, 10) ? n.since : n.at;
    put(
      n,
      'make',
      {
        title: n.title,
        in: n.in,
        kind: n.kind,
        ...(n.who ? {who: n.who} : {}),
        was: n.raw,
      },
      {happened: start},
    );
  };
  items.forEach((n) => make(n));
  const state = core.buildState(
    out.map((e, i) => ({...e, seq: i + 1, recorded: core.getTimestamp(now)})),
  );
  const seen = new Set();
  for (const l of [...map.links, ...airo.links]) {
    const from = by.get(id(l.from));
    const to = by.get(id(l.to));
    if (!from || !to || from === to || seen.has(from.id + '|' + to.id)) {
      continue;
    }
    const bad =
      !l.guess &&
      core.findCycle(state, {kind: 'link', item: from.id, data: {to: to.id}});
    if (bad) {
      notes.push(`「${from.title}」→「${to.title}」の線は、輪になるので外した`);
      continue;
    }
    seen.add(from.id + '|' + to.id);
    put(
      from,
      'link',
      {to: to.id, when: l.when},
      l.guess
        ? {
            certainty: 'guess',
            source: {type: 'import', ref: `${l.ref}（推測の線）`},
          }
        : {},
    );
    if (!l.guess) {
      state.links.push({from: from.id, to: to.id, when: l.when});
    }
  }
  for (const n of items) {
    const sure = (k) => (n.guess.has(k) ? {certainty: 'guess'} : {});
    for (const text of n.notes ?? []) {
      put(
        n,
        'conflict',
        {text: text.slice(0, 300)},
        {happened: core.getTimestamp(now)},
      );
      notes.push(`食い違い「${n.title}」: ${text}`);
    }
    if (n.owner) {
      put(n, 'owner', {who: n.owner}, sure('owner'));
    }
    if (n.size) {
      put(n, 'size', {days: n.size}, sure('size'));
    }
    if (n.by) {
      put(n, 'by', {day: n.by}, sure('by'));
    }
    if (n.on.length) {
      put(n, 'on', {days: n.on}, sure('on'));
    } else if (n.maybe.length) {
      put(n, 'maybe', {spans: n.maybe});
    }
    if (n.top) {
      put(n, 'top', {yes: true});
    }
    if (n.did && n.did <= core.getToday(now)) {
      put(n, 'did', {}, {happened: n.did});
    }
    if (
      n.kind === 'wait' &&
      n.since &&
      n.since.slice(0, 10) <= core.getToday(now)
    ) {
      put(n, 'ask', {who: n.who}, {happened: n.since, ...sure('who')});
    }
    const r = replies[n.id];
    if (r) {
      put(
        n,
        'reply',
        {},
        {
          happened: r.day,
          by: n.who || '相手',
          source: {type: 'chat', ref: r.ref},
        },
      );
    } else if (n.done) {
      put(
        n,
        n.result ? 'decide' : 'done',
        n.result ? {result: n.result} : {},
        sure('done'),
      );
    }
  }
  return {events: out, notes};
}
