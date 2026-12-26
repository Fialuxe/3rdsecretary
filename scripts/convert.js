// 地図とAiroの中身を、出来事へ直す。読むだけで、どこにも書かない。
// 画面の配置は移さない（元は階ごとの配置で、入れ物を開いて並べる今の画面では重なるため）
import * as C from '../web/core.js';
const when = (ms) => (Number.isFinite(ms) && ms > 0 ? C.stamp(ms) : '');
const safe = (p, id) =>
  `${p}-${String(id).replace(/[^\w-]/g, '_')}`.slice(0, 60);
const line = (v, max) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\s]+/g, ' ')
    .trim()
    .slice(0, max);
const span = (t) => {
  const m = /^(\d{4}-\d\d-\d\d)?(\.\.)?(\d{4}-\d\d-\d\d)?$/.exec(t);
  return m && (m[2] ? [m[1] ?? '', m[3] ?? ''] : [m[1], m[1]]);
};
const days = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter(C.isDay);

export function fromMap(state, now = Date.now()) {
  const nodes = (state?.nodes ?? []).filter((n) => n?.id && n.title);
  return {
    items: nodes.map((n) => ({
      id: safe('g', n.id),
      title: line(n.title, 80),
      kind: Object.hasOwn(C.TYPE, n.kind) ? n.kind : 'task',
      in: n.in ? safe('g', n.in) : null,
      at: when(n.touched) || C.stamp(now),
      since: when(n.since) || when(n.touched),
      dated: !!when(n.touched),
      from: '地図の写し',
      guess: new Set(),
      raw: n,
      who: line(n.who, 40),
      by: C.isDay(n.by) ? n.by : '',
      on: days(n.on),
      maybe: (n.maybe ?? []).map(span).filter(Boolean),
      top: !!n.top,
      done: !!n.done && n.kind !== 'habit',
      result: line(n.result, 40),
      did: C.isDay(n.did) ? n.did : '',
      owner: '',
      size: null,
    })),
    links: (state?.links ?? []).map((l) => ({
      from: safe('g', l.from),
      to: safe('g', l.to),
      when: line(l.when, 40),
      guess: l.sure === false,
      ref: '地図の写し',
    })),
  };
}

const WHOLE = 'このノード全体';
const LABEL = {
  by: ['日付の条件', 'この日まで', '締切', '締切日'],
  on: ['日付の条件', 'この日に'],
  who: ['待ち', '待ち相手', '送った日'],
  size: ['日数', '最短の日数', '通常の日数', '最長の日数'],
  owner: ['担当'],
  done: ['進み具合', '決定'],
  result: ['分岐', '仮の選択', '決定'],
};
export function fromAiro(g, now = Date.now()) {
  const people = new Map((g?.people ?? []).map((p) => [p.id, p.name]));
  const name = (v) => people.get(v) ?? v;
  const ref = 'Airoの写し';
  const back = C.today(now);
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
    line(n.branch?.options.find((o) => o.id === id)?.label, 40);
  return {
    items: [
      ...(g?.projects ?? []).map((p) => ({
        ...blank,
        id: safe('ap', p.id),
        title: line(p.name, 80),
        kind: 'task',
        in: null,
        at:
          nodes
            .filter((n) => n.project === p.id)
            .map((n) => n.updatedAt)
            .filter(C.isDay)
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
          [n.cond?.by, n.deadline?.date].filter(C.isDay).sort()[0] ?? '';
        const lo = d?.min ?? d?.typ;
        const hi = d?.max ?? d?.typ;
        const mark = (k) =>
          n.guesses?.some(
            (x) =>
              x === WHOLE ||
              LABEL[k].some(
                (l) => x === l || (l === '仮の選択' && x.startsWith(l)),
              ),
          );
        return {
          ...blank,
          id: safe('a', n.id),
          title: line(n.title, 80),
          kind: n.kind === 'wait' ? 'wait' : 'task',
          in: g.projects?.some((p) => p.id === n.project)
            ? safe('ap', n.project)
            : null,
          at: C.isDay(n.updatedAt) ? n.updatedAt : back,
          dated: C.isDay(n.updatedAt),
          raw: n,
          who: line(name(n.wait?.on), 40),
          since: n.wait?.sentAt ?? '',
          by,
          on: days(n.cond?.on),
          owner: line((n.who ?? []).map(name).join('、'), 40),
          size:
            lo !== undefined && hi !== undefined && lo <= hi ? [lo, hi] : null,
          done: n.status === 'done' || !!n.branch?.decided,
          result: n.branch?.decided ? side(n, n.branch.selected) : '',
          guess: new Set(Object.keys(LABEL).filter(mark)),
        };
      }),
    ],
    links: (g?.edges ?? []).map((e) => {
      const from = nodes.find((n) => n.id === e.from);
      return {
        from: safe('a', e.from),
        to: safe('a', e.to),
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

const plain = (t) =>
  t.toLowerCase().replace(/[\s　「」『』（）()・、。,.\-ー〜~]/g, '');
const pairs = (t) => new Set([...t].slice(1).map((c, i) => [...t][i] + c));
function alike(a, b) {
  const [x, y] = [plain(a), plain(b)];
  if (x === y) {
    return 1;
  }
  if (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x))) {
    return 0.8;
  }
  const [p, q] = [pairs(x), pairs(y)];
  return p.size + q.size
    ? (2 * [...p].filter((c) => q.has(c)).length) / (p.size + q.size)
    : 0;
}
/** 名前がちょうど同じ組と、似ているだけで本人に聞く組 */
export function match(map, airo) {
  const sure = [];
  const ask = [];
  const used = new Set();
  const count = (xs, t) => xs.filter((x) => plain(x.title) === plain(t)).length;
  for (const a of airo.items) {
    const best = map.items
      .filter((m) => !used.has(m.id))
      .map((m) => ({m, v: alike(m.title, a.title)}))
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

const FIELD = {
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
const show = (k, v) =>
  k === 'done'
    ? v
      ? '終わった'
      : 'まだ'
    : k === 'kind'
      ? C.TYPE[v]
      : k === 'on'
        ? C.daysText(v)
        : k === 'maybe'
          ? v.map(C.spanText).join('か')
          : k === 'by'
            ? C.wt(v)
            : k === 'size'
              ? v.join('〜') + '日'
              : v;
const none = (v) => v === '' || v === null || (Array.isArray(v) && !v.length);
function merge(m, a) {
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
  for (const k of Object.keys(FIELD)) {
    if (a.box && (k === 'kind' || k === 'done')) {
      continue;
    }
    const use = none(neu[k]) ? old : neu;
    out[k] = use[k];
    if (use.guess.has(k)) {
      out.guess.add(k);
    }
    if (
      !none(neu[k]) &&
      !none(old[k]) &&
      JSON.stringify(neu[k]) !== JSON.stringify(old[k])
    ) {
      out.notes.push(
        `${FIELD[k]}は、${neu.from}が「${show(k, neu[k])}」、${old.from}が「${show(k, old[k])}」。新しい${neu.from}を採った`,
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

/** same は [地図の項目, Airoの項目] の組。replies は { 項目の番号: { day, ref } } */
export function toEvents(map, airo, same = [], replies = {}, now = Date.now()) {
  const alias = new Map(same.map(([m, a]) => [a.id, m.id]));
  const id = (v) => alias.get(v) ?? v;
  const twin = new Map(same.map(([m, a]) => [m.id, a]));
  const items = [
    ...map.items.map((m) => (twin.has(m.id) ? merge(m, twin.get(m.id)) : m)),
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
  const state = C.build(
    out.map((e, i) => ({...e, seq: i + 1, recorded: C.stamp(now)})),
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
      C.loop(state, {kind: 'link', item: from.id, data: {to: to.id}});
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
      put(n, 'conflict', {text: text.slice(0, 300)}, {happened: C.stamp(now)});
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
    if (n.did && n.did <= C.today(now)) {
      put(n, 'did', {}, {happened: n.did});
    }
    if (n.kind === 'wait' && n.since && n.since.slice(0, 10) <= C.today(now)) {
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
