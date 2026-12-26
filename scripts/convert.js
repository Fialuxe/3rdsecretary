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
    items: nodes.map((node) => ({
      id: createSafeId('g', node.id),
      title: toLine(node.title, 80),
      kind: Object.hasOwn(core.ITEM_TYPE_LABELS, node.kind)
        ? node.kind
        : 'task',
      in: node.in ? createSafeId('g', node.in) : null,
      at: formatMillis(node.touched) || core.getTimestamp(now),
      since: formatMillis(node.since) || formatMillis(node.touched),
      dated: !!formatMillis(node.touched),
      from: '地図の写し',
      guess: new Set(),
      raw: node,
      who: toLine(node.who, 40),
      by: core.isDate(node.by) ? node.by : '',
      on: filterDates(node.on),
      maybe: (node.maybe ?? []).map(parseDateRange).filter(Boolean),
      top: !!node.top,
      done: !!node.done && node.kind !== 'habit',
      result: toLine(node.result, 40),
      did: core.isDate(node.did) ? node.did : '',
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
 * @param {*} graph
 * @param {number=} now
 * @return {{items: !Array<*>, links: !Array<*>, lost: number, off: number}} lost は移せない細かな情報がある件数、off は動けない日がある人数。
 */
export function convertAiro(graph, now = Date.now()) {
  const people = new Map((graph?.people ?? []).map((p) => [p.id, p.name]));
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
  const nodes = graph?.nodes ?? [];
  const side = (n, id) =>
    toLine(n.branch?.options.find((o) => o.id === id)?.label, 40);
  return {
    items: [
      ...(graph?.projects ?? []).map((project) => ({
        ...blank,
        id: createSafeId('ap', project.id),
        title: toLine(project.name, 80),
        kind: 'task',
        in: null,
        at:
          nodes
            .filter((n) => n.project === project.id)
            .map((n) => n.updatedAt)
            .filter(core.isDate)
            .sort()
            .at(-1) ?? back,
        dated: false,
        guess: new Set(),
        raw: project,
        box: true,
      })),
      ...nodes.map((node) => {
        const duration = node.dur;
        const deadline =
          [node.cond?.by, node.deadline?.date].filter(core.isDate).sort()[0] ??
          '';
        const shortest = duration?.min ?? duration?.typ;
        const longest = duration?.max ?? duration?.typ;
        const mark = (k) =>
          node.guesses?.some(
            (x) =>
              x === WHOLE_NODE ||
              GUESS_LABELS[k].some(
                (l) => x === l || (l === '仮の選択' && x.startsWith(l)),
              ),
          );
        return {
          ...blank,
          id: createSafeId('a', node.id),
          title: toLine(node.title, 80),
          kind: node.kind === 'wait' ? 'wait' : 'task',
          in: graph.projects?.some((p) => p.id === node.project)
            ? createSafeId('ap', node.project)
            : null,
          at: core.isDate(node.updatedAt) ? node.updatedAt : back,
          dated: core.isDate(node.updatedAt),
          raw: node,
          who: toLine(name(node.wait?.on), 40),
          since: node.wait?.sentAt ?? '',
          by: deadline,
          on: filterDates(node.cond?.on),
          owner: toLine((node.who ?? []).map(name).join('、'), 40),
          size:
            shortest !== undefined &&
            longest !== undefined &&
            shortest <= longest
              ? [shortest, longest]
              : null,
          done: node.status === 'done' || !!node.branch?.decided,
          result: node.branch?.decided ? side(node, node.branch.selected) : '',
          guess: new Set(Object.keys(GUESS_LABELS).filter(mark)),
        };
      }),
    ],
    links: (graph?.edges ?? []).map((e) => {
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
    off: (graph?.people ?? []).filter((p) => p.off?.length).length,
  };
}

/**
 * 比べやすいように、記号と空白を除く。
 * @param {string} t
 * @return {string}
 */
const normalizeTitle = (t) =>
  t.toLowerCase().replace(/[\s「」『』（）()・、。,.\-ー〜~]/g, '');
/**
 * 隣り合う2文字の組を集める。
 * @param {string} t
 * @return {!Set<string>}
 */
const getBigrams = (t) => new Set([...t].slice(1).map((c, i) => [...t][i] + c));
/**
 * 2つの名前がどのくらい似ているかを、0〜1で返す。
 * @param {string} first
 * @param {string} second
 * @return {number}
 */
function getSimilarity(first, second) {
  const [x, y] = [normalizeTitle(first), normalizeTitle(second)];
  if (x === y) {
    return 1;
  }
  if (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x))) {
    return 0.8;
  }
  const [firstPairs, secondPairs] = [getBigrams(x), getBigrams(y)];
  return firstPairs.size + secondPairs.size
    ? (2 * [...firstPairs].filter((c) => secondPairs.has(c)).length) /
        (firstPairs.size + secondPairs.size)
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
  for (const airoItem of airo.items) {
    const best = map.items
      .filter((m) => !used.has(m.id))
      .map((m) => ({m, v: getSimilarity(m.title, airoItem.title)}))
      .sort((x, y) => y.v - x.v)[0];
    if (!best || best.v < 0.5) {
      continue;
    }
    if (
      best.v === 1 &&
      count(map.items, airoItem.title) === 1 &&
      count(airo.items, airoItem.title) === 1
    ) {
      sure.push([best.m, airoItem]);
      used.add(best.m.id);
    } else {
      ask.push([best.m, airoItem]);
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
 * @param {string} field
 * @param {*} value
 * @return {string}
 */
const formatField = (field, value) =>
  field === 'done'
    ? value
      ? '終わった'
      : 'まだ'
    : field === 'kind'
      ? core.ITEM_TYPE_LABELS[value]
      : field === 'on'
        ? core.formatDates(value)
        : field === 'maybe'
          ? value.map(core.formatDateRange).join('か')
          : field === 'by'
            ? core.formatDateTime(value)
            : field === 'size'
              ? value.join('〜') + '日'
              : value;
/**
 * 値がないかどうか。
 * @param {*} v
 * @return {boolean}
 */
const isEmpty = (v) =>
  v === '' || v === null || (Array.isArray(v) && !v.length);
/**
 * 同じ項目の2つの写しを1つにする。食い違いは新しい方を採り、食い違ったことも残す。
 * @param {*} mapItem
 * @param {*} airoItem
 * @return {*}
 */
function mergeItems(mapItem, airoItem) {
  const [neu, old] =
    !airoItem.dated ||
    (mapItem.dated && mapItem.at.slice(0, 10) >= airoItem.at.slice(0, 10))
      ? [mapItem, airoItem]
      : [airoItem, mapItem];
  const out = {
    ...mapItem,
    at: neu.at,
    from: neu.from,
    dated: neu.dated,
    guess: new Set(),
    notes: [],
    raw: {地図: mapItem.raw, Airo: airoItem.raw},
  };
  for (const field of Object.keys(FIELD_LABELS)) {
    if (airoItem.box && (field === 'kind' || field === 'done')) {
      continue;
    }
    const use = isEmpty(neu[field]) ? old : neu;
    out[field] = use[field];
    if (use.guess.has(field)) {
      out.guess.add(field);
    }
    if (
      !isEmpty(neu[field]) &&
      !isEmpty(old[field]) &&
      JSON.stringify(neu[field]) !== JSON.stringify(old[field])
    ) {
      out.notes.push(
        `${FIELD_LABELS[field]}は、${neu.from}が「${formatField(field, neu[field])}」、${old.from}が「${formatField(field, old[field])}」。新しい${neu.from}を採った`,
      );
    }
  }
  if (out.on.length && out.maybe.length) {
    out[neu.on.length ? 'maybe' : 'on'] = [];
  }
  out.since = mapItem.since || airoItem.since;
  out.top = mapItem.top;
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
  const byId = new Map(items.map((n) => [n.id, n]));
  const put = (target, kind, data = {}, options = {}) =>
    out.push({
      id: `im-${out.length}`,
      batch: 'im',
      kind,
      item: target.id,
      data,
      happened: target.at,
      by: target.from,
      certainty: 'record',
      source: {
        type: 'import',
        ref: target.from + (target.dated ? '' : '（元の日付なし）'),
      },
      ...options,
    });
  // 入れ物から先に作る。輪になっていたら外に出す
  const made = new Set();
  const make = (node, trail = []) => {
    if (made.has(node.id)) {
      return;
    }
    const parent = byId.get(node.in);
    if (node.in && (!parent || trail.includes(node.in))) {
      notes.push(
        `「${node.title}」の入る先が見つからないか輪なので、外に出した`,
      );
      node.in = null;
    } else if (parent) {
      make(parent, [...trail, node.id]);
    }
    if (made.has(node.id)) {
      return;
    }
    made.add(node.id);
    const start =
      node.since && node.since.slice(0, 10) < node.at.slice(0, 10)
        ? node.since
        : node.at;
    put(
      node,
      'make',
      {
        title: node.title,
        in: node.in,
        kind: node.kind,
        ...(node.who ? {who: node.who} : {}),
        was: node.raw,
      },
      {happened: start},
    );
  };
  items.forEach((n) => make(n));
  const state = core.buildState(
    out.map((e, i) => ({...e, seq: i + 1, recorded: core.getTimestamp(now)})),
  );
  const seen = new Set();
  for (const link of [...map.links, ...airo.links]) {
    const from = byId.get(id(link.from));
    const to = byId.get(id(link.to));
    if (!from || !to || from === to || seen.has(from.id + '|' + to.id)) {
      continue;
    }
    const bad =
      !link.guess &&
      core.findCycle(state, {kind: 'link', item: from.id, data: {to: to.id}});
    if (bad) {
      notes.push(`「${from.title}」→「${to.title}」の線は、輪になるので外した`);
      continue;
    }
    seen.add(from.id + '|' + to.id);
    put(
      from,
      'link',
      {to: to.id, when: link.when},
      link.guess
        ? {
            certainty: 'guess',
            source: {type: 'import', ref: `${link.ref}（推測の線）`},
          }
        : {},
    );
    if (!link.guess) {
      state.links.push({from: from.id, to: to.id, when: link.when});
    }
  }
  for (const node of items) {
    const sure = (k) => (node.guess.has(k) ? {certainty: 'guess'} : {});
    for (const text of node.notes ?? []) {
      put(
        node,
        'conflict',
        {text: text.slice(0, 300)},
        {happened: core.getTimestamp(now)},
      );
      notes.push(`食い違い「${node.title}」: ${text}`);
    }
    if (node.owner) {
      put(node, 'owner', {who: node.owner}, sure('owner'));
    }
    if (node.size) {
      put(node, 'size', {days: node.size}, sure('size'));
    }
    if (node.by) {
      put(node, 'by', {day: node.by}, sure('by'));
    }
    if (node.on.length) {
      put(node, 'on', {days: node.on}, sure('on'));
    } else if (node.maybe.length) {
      put(node, 'maybe', {spans: node.maybe});
    }
    if (node.top) {
      put(node, 'top', {yes: true});
    }
    if (node.did && node.did <= core.getToday(now)) {
      put(node, 'did', {}, {happened: node.did});
    }
    if (
      node.kind === 'wait' &&
      node.since &&
      node.since.slice(0, 10) <= core.getToday(now)
    ) {
      put(node, 'ask', {who: node.who}, {happened: node.since, ...sure('who')});
    }
    const reply = replies[node.id];
    if (reply) {
      put(
        node,
        'reply',
        {},
        {
          happened: reply.day,
          by: node.who || '相手',
          source: {type: 'chat', ref: reply.ref},
        },
      );
    } else if (node.done) {
      put(
        node,
        node.result ? 'decide' : 'done',
        node.result ? {result: node.result} : {},
        sure('done'),
      );
    }
  }
  return {events: out, notes};
}
