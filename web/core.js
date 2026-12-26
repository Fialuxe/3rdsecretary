// 出来事の積み重ねから、今の状態を導く。画面にもサーバーにも依存しない
export const LIMIT = {
  wait: 7,
  stale: 14,
  maybe: 7,
  fork: 7,
  near: 3,
  room: 3,
  aging: 7,
}; // 仮の日数。知見はない
const DAY = 864e5;
const uniq = (a) => [...new Set(a)];
export const today = (now = Date.now()) =>
  new Date(now + 9 * 36e5).toISOString().slice(0, 10);
export const stamp = (now = Date.now()) =>
  new Date(now + 9 * 36e5).toISOString().slice(0, 16);
export const addDays = (d, n) =>
  new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
export const gap = (a, b) =>
  Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY);
export const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
// 時刻は日付の後ろに付く。締切は T07:59、予定は T16:00 か T16:00-17:00
export const dayOf = (d) => d.slice(0, 10);
export const clockOf = (d) => d.slice(11);
export const wt = (d) => md(d) + (clockOf(d) && ` ${clockOf(d)}`);
export const daysText = (ds) => {
  const out = [];
  for (const d of ds) {
    const r = out.at(-1);
    if (r && d.length === 10 && r[1].length === 10 && gap(r[1], d) === 1) {
      r[1] = d;
    } else {
      out.push([d, d]);
    }
  }
  return out
    .flatMap(([a, b]) =>
      a === b
        ? [wt(a)]
        : gap(a, b) === 1
          ? [wt(a), wt(b)]
          : [`${md(a)}〜${md(b)}`],
    )
    .join('と');
};
const WEEK = '日月火水木金土';
const weekday = (d) => new Date(dayOf(d)).getUTCDay();
export const weeklyText = (w) =>
  `毎週${w.week.map((i) => WEEK[i]).join('')}${w.from ? ` ${w.from}${w.to ? `-${w.to}` : ''}` : ''}`;
export const spanText = ([a, b]) =>
  a && a === b
    ? md(a)
    : a && b
      ? `${md(a)}〜${md(b)}`
      : a
        ? `${md(a)}以降`
        : `${md(b)}まで`;
export const isDay = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().startsWith(v);
const isWhen = (v) =>
  typeof v === 'string' &&
  isDay(v.slice(0, 10)) &&
  (v.length === 10 || /^T([01]\d|2[0-3]):[0-5]\d$/.test(v.slice(10)));

const isClock = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isOn = (v) =>
  typeof v === 'string' &&
  (v.length < 17
    ? isWhen(v)
    : v[16] === '-' &&
      isWhen(v.slice(0, 16)) &&
      isClock(v.slice(17)) &&
      v.slice(17) > v.slice(11, 16));
// 日付だけの出来事は、その日に積んだなら積んだ時刻、後から積んだなら昼とみなす
const key = (e) =>
  e.happened.length > 10
    ? e.happened
    : e.happened === e.recorded.slice(0, 10)
      ? e.recorded.slice(0, 16)
      : `${e.happened}T12:00`;
const GROUP = {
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
const slot = (e) =>
  e.kind === 'link' || e.kind === 'unlink'
    ? `link:${e.data.to}`
    : GROUP[e.kind];
export const KIND = {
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
export const TYPE = {
  task: 'やること',
  wait: '待ち',
  wish: 'いつか',
  habit: '習慣',
  block: '使えない時間',
};
export const SURE = {said: '本人の発言', record: '記録', guess: '推測'};

export function build(events) {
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
      key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.seq - b.seq,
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
      (key(e) >= key(n.last) || n.last.kind === 'make')
    ) {
      n.last = e;
    }
    const g = slot(e);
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
          (byId.has(d.in) && d.in !== n.id && !ups(byId, d.in).includes(n.id))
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
            !ups(byId, a.from).includes(b.to) &&
            !ups(byId, b.to).includes(a.from) &&
            !links.some((l) => l.from === a.from && l.to === b.to)
          ) {
            links.push({from: a.from, to: b.to, when: a.when});
          }
        }
      }
    }
  }
  for (const n of nodes) {
    n.title = tidy(me, n.title);
    n.who = tidy(me, n.who);
    n.owner =
      n.owner &&
      owners(n.owner)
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
  const s = {
    nodes: out,
    byId: new Map(out.map((n) => [n.id, n])),
    links: links.filter((l) => has.has(l.from) && has.has(l.to)),
    all,
    dead,
    late,
    me,
    seq: all.at(-1)?.seq ?? 0,
  };
  s.guesses = live.filter(
    (e) =>
      e.certainty === 'guess' &&
      !settled.has(e.id) &&
      (e.kind === 'make' ? !byId.has(e.item) : has.has(e.item)) &&
      !real.some(
        (r) =>
          r.item === e.item && slot(r) && slot(r) === slot(e) && r.seq > e.seq,
      ),
  );
  return s;
}
// 本人の名前は、書き方が混ざっても1つに揃えて見せる。記録の原文は変えない
const same = (a, b) =>
  a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
export const owners = (t) =>
  t
    .split(/[、,，／/＋+&＆]/)
    .map((x) => x.trim())
    .filter(Boolean);
export const isMe = (me, o) =>
  o === '本人' || same(o, me.show) || me.names.some((x) => same(x, o));
export const tidy = (me, t) =>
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
// 担当。書いてあればそれ、なければ入れ物の担当。本人が画面で作ったものは、書いてなければ本人
export function charge(s, n) {
  const p = n.owner ? n : around(s, n.id).find((p) => p.owner);
  const text =
    p?.owner ??
    (['screen', 'import'].includes(n.made.source.type) ? s.me.show : '');
  const list = owners(text).filter((o) => o !== '未定');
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
const ups = (m, id) => {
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
export const find = (s, id) => s.byId.get(id);
export const around = (s, id) => ups(s.byId, id).map((i) => find(s, i));
export const inside = (s, id) => s.nodes.filter((n) => n.in === id);
export const below = (s, id) =>
  inside(s, id).flatMap((n) => [n, ...below(s, n.id)]);
const ends = (n) => n.kind === 'task' || n.kind === 'wait';

/* 状態。地図の判断を引き継ぐ */
export const isDone = (s, n) => n.done || around(s, n.id).some((p) => p.done);
export const options = (s, n) =>
  uniq(s.links.filter((l) => l.from === n.id && l.when).map((l) => l.when));
const passed = (s, l) => {
  const a = find(s, l.from);
  return !!l.when && a.done && !!a.result && a.result !== l.when;
};
function route(s, l, seen = new Set()) {
  const out = new Map();
  const add = (k, w) => out.set(k, new Set([...(out.get(k) ?? []), w]));
  if (l.when) {
    add(l.from, l.when);
  }
  if (seen.has(l)) {
    return out;
  }
  seen.add(l);
  const up = new Set([l.from, ...ups(s.byId, l.from)]);
  for (const k of s.links) {
    if (up.has(k.to)) {
      for (const [d, ws] of route(s, k, seen)) {
        for (const w of ws) {
          add(d, w);
        }
      }
    }
  }
  return out;
}
const apart = (a, b) =>
  [...a].some(([d, ws]) => b.has(d) && ![...ws].some((w) => b.get(d).has(w)));
function before(s, n) {
  const groups = [];
  const some = s.links.some((l) => l.when);
  for (const l of s.links) {
    if (l.to === n.id) {
      const r = some ? route(s, l) : new Map();
      const g = some && groups.find((g) => g.every((x) => apart(x.r, r)));
      if (g) {
        g.push({l, r});
      } else {
        groups.push([{l, r}]);
      }
    }
  }
  return groups.map((g) => g.map((x) => x.l));
}
export function isOff(s, n) {
  s.offs ??= new Map();
  if (s.offs.has(n.id)) {
    return s.offs.get(n.id);
  }
  s.offs.set(n.id, false);
  let v = false;
  if (s.links.some((l) => l.when) && !isDone(s, n)) {
    const up = find(s, n.in);
    const gone = (l) => passed(s, l) || isOff(s, find(s, l.from));
    const all = before(s, n);
    v =
      !!(up && isOff(s, up)) ||
      all.some((g) => g.every(gone) && g.some((l) => passed(s, l))) ||
      (all.length > 0 && all.every((g) => g.every(gone)));
  }
  s.offs.set(n.id, v);
  return v;
}
export const isClosed = (s, n) => isDone(s, n) || isOff(s, n);
export const blockers = (s, n) => {
  const me = new Set([n.id, ...ups(s.byId, n.id)]);
  return uniq(
    s.links
      .filter((l) => me.has(l.to))
      .filter((l) => {
        const a = find(s, l.from);
        return (
          ends(a) && (!isClosed(s, a) || (!!l.when && a.done && !a.result))
        );
      })
      .map((l) => find(s, l.from)),
  );
};
export function status(s, n, day = today()) {
  if (isDone(s, n)) {
    return 'done';
  }
  if (isOff(s, n)) {
    return 'off';
  }
  if (!ends(n)) {
    return n.kind;
  }
  if (blockers(s, n).length) {
    return 'rest';
  }
  const kids = inside(s, n.id);
  const must = kids.filter((k) => ends(k) && !isOff(s, k));
  if (kids.length) {
    return must.length && must.every((k) => k.done) ? 'check' : 'open';
  }
  return n.kind === 'wait'
    ? 'wait'
    : n.on.length && n.on.every((d) => dayOf(d) > day)
      ? 'rest'
      : {me: 'ready', theirs: 'theirs', unset: 'unset'}[charge(s, n).side];
}
export const STATE = {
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
export function due(s, n, day = today()) {
  const seen = new Set();
  let best = null;
  const see = (m) => {
    if (!m || seen.has(m.id) || isClosed(s, m) || !ends(m)) {
      return;
    }
    seen.add(m.id);
    const own = [m.by, m.on.find((d) => d >= day) ?? m.on.at(-1)]
      .filter(Boolean)
      .sort()[0];
    if (own && (!best || own < best.date)) {
      best = {date: own, left: gap(day, own), node: m};
    }
    for (const l of s.links) {
      if (l.from === m.id) {
        const to = find(s, l.to);
        see(to);
        if (!isClosed(s, to)) {
          below(s, to.id).forEach(see);
        }
      }
    }
    see(find(s, m.in));
  };
  see(n);
  return best;
}
export const idle = (n, day = today()) =>
  Math.max(0, gap(n.last.happened, day));
// 頼んだ日が記録にあればその日から。なければ、手前が終わって相手の番になった日から
export const waited = (s, n, day = today()) => {
  const me = new Set([n.id, ...ups(s.byId, n.id)]);
  const turn = n.asked
    ? []
    : s.links
        .filter((l) => me.has(l.to))
        .map((l) => find(s, l.from).doneAt)
        .filter(Boolean);
  return Math.max(0, gap([n.since, ...turn].sort().at(-1), day));
};

export function view(s, day = today(), root = null) {
  const scope = root
    ? new Set([root, ...below(s, root).map((n) => n.id)])
    : null;
  const ns = s.nodes.filter((n) => !scope || scope.has(n.id));
  const st = new Map(s.nodes.map((n) => [n.id, status(s, n, day)]));
  const of = (k) => ns.filter((n) => st.get(n.id) === k);
  const blocks = ns.filter((n) => n.kind === 'block' && !isClosed(s, n));
  const allBlocks = s.nodes.filter(
    (n) => n.kind === 'block' && !isClosed(s, n),
  );
  const shutBy = shutter(s, allBlocks);
  const rows = (k) =>
    of(k)
      .map((n) => {
        const d = due(s, n, day);
        const t = n.top;
        const box = around(s, n.id).find((p) => p.top);
        const stop = shutBy(n, day)[0];
        const rank = stop
          ? 4
          : d && d.left <= LIMIT.near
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
                ? `「${d.node.title}」の日（${wt(d.date)}）を過ぎている`
                : `${d.node === n ? '' : `先の「${d.node.title}」が`}${wt(d.date)}${d.node.by === d.date ? 'まで' : ''}`),
            t && '最優先の印',
            box && `最優先の「${box.title}」の中`,
            stop && `今日は「${stop.title}」で使えない`,
            idle(n, day) >= LIMIT.aging && `${idle(n, day)}日前の情報`,
          ]
            .filter(Boolean)
            .join('、') || '日付も印もない';
        return {n, d, rank, why};
      })
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          (a.d?.left ?? 1e6) - (b.d?.left ?? 1e6) ||
          (a.d?.date ?? '').localeCompare(b.d?.date ?? '') ||
          a.n.made.seq - b.n.made.seq,
      );
  // ほかの人の番のものは、その先にある本人のことと一緒に見せる
  const now = rows('ready');
  const theirs = rows('theirs').map((x) => ({
    ...x,
    who: charge(s, x.n).text,
    next: s.links.filter((l) => l.from === x.n.id).map((l) => find(s, l.to)),
  }));
  const unset = rows('unset');
  const waits = of('wait')
    .map((n) => ({n, who: n.who || '相手は未記入', days: waited(s, n, day)}))
    .sort((a, b) => b.days - a.days);
  const open = ns.filter((n) => ends(n) && !isClosed(s, n));
  const ours = open.filter((n) => charge(s, n).side !== 'theirs');
  const nested = (a, b) =>
    ups(s.byId, a.id).includes(b.id) || ups(s.byId, b.id).includes(a.id);
  const pairs = (xs, d) => {
    const ys = xs.filter(
      (n) => !xs.some((m) => m !== n && ups(s.byId, m.id).includes(n.id)),
    );
    return ys.length > 1 ? [{date: d, items: ys}] : [];
  };
  const days = (k) =>
    uniq(
      ours
        .flatMap((n) => n[k])
        .filter(Boolean)
        .map(dayOf)
        .filter((d) => d >= day),
    ).sort();
  const clash = days('on').flatMap((d) =>
    pairs(
      ours.filter((n) => n.on.some((x) => dayOf(x) === d)),
      d,
    ),
  );
  const dues = days('by').flatMap((d) =>
    pairs(
      ours.filter((n) => n.by && dayOf(n.by) === d),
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
      (n) => n.on.some((x) => dayOf(x) === d) && !m.some((x) => nested(x, n)),
    );
    return m.length && o.length ? [{date: d, on: o, maybe: m}] : [];
  });
  const forks = open
    .filter((n) => options(s, n).length)
    .map((n) => ({
      n,
      options: options(s, n).map((o) => ({
        name: o,
        to: s.links
          .filter((l) => l.from === n.id && l.when === o)
          .map((l) => find(s, l.to).title),
      })),
    }));
  const habits = of('habit').map((n) => ({n, did: n.did === day}));
  const stale = open
    .filter(
      (n) =>
        ['ready', 'theirs', 'unset', 'wait'].includes(st.get(n.id)) &&
        idle(n, day) >= LIMIT.stale,
    )
    .map((n) => ({n, days: idle(n, day)}))
    .sort((a, b) => b.days - a.days);
  // 点検
  const found = [];
  const add = (title, n, text) => found.push({title, n, text});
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
      .map((l) => find(s, l.from))
      .filter((m) => !isClosed(s, m));
    if (
      pre.length &&
      !inside(s, n.id).length &&
      pre.every((m) => m.by || m.on.length)
    ) {
      const free = room(
        s,
        n,
        dayOf(
          pre
            .map((m) => m.on.at(-1) ?? m.by)
            .sort()
            .at(-1),
        ),
        addDays(when.slice(0, 10), -1),
        shutBy,
      ).free;
      if (free >= LIMIT.room) {
        add(
          '間に作業がない',
          n,
          `${pre.map((m) => `「${m.title}」`).join('')}から「${n.title}」（${wt(when)}）までの間に、使える日が${free}日あり、作業が置かれていない`,
        );
      }
    }
  }
  for (const w of waits) {
    if (w.n.until?.day && dayOf(w.n.until.day) <= day) {
      add(
        '待つのを決め直す日',
        w.n,
        `${w.who}の「${w.n.title}」は${wt(w.n.until.day)}まで待つと決めていた${w.n.until.then ? `。来なければ「${w.n.until.then}」` : ''}`,
      );
    } else if (w.days >= LIMIT.wait && !w.n.until?.day) {
      add('待ちが長い', w.n, `${w.who}を${w.days}日待っている「${w.n.title}」`);
    }
  }
  for (const x of stale) {
    add('最後の出来事が古い', x.n, `「${x.n.title}」は${x.days}日動きがない`);
  }
  for (const n of open) {
    if (!n.on.length) {
      for (const v of [...n.maybe]
        .sort((a, b) => ((a[0] || a[1]) < (b[0] || b[1]) ? -1 : 1))
        .slice(0, 1)) {
        const left = gap(day, v[0] || v[1]);
        if (left <= LIMIT.maybe) {
          add(
            '候補が決まらないまま近い',
            n,
            `「${n.title}」の候補は${n.maybe.map(spanText).join('か')}。まだ決まっていない`,
          );
        }
      }
    }
  }
  for (const f of forks) {
    const d = s.links
      .filter((l) => l.from === f.n.id && l.when)
      .map((l) => due(s, find(s, l.to), day))
      .filter(Boolean)
      .sort((a, b) => a.left - b.left)[0];
    if (d && d.left <= LIMIT.fork) {
      add(
        '分かれ道の先の締切が近い',
        f.n,
        `「${f.n.title}」が決まらないまま、先の「${d.node.title}」が${md(d.date)}`,
      );
    }
  }
  for (const c of clash) {
    add(
      '決まった予定が同じ日',
      c.items[0],
      `${md(c.date)}: ${c.items.map((n) => n.title).join('、')}`,
    );
  }
  for (const c of soft) {
    add(
      '候補と予定が同じ日',
      c.maybe[0],
      `${md(c.date)}: 予定「${c.on.map((n) => n.title).join('、')}」と、候補「${c.maybe.map((n) => n.title).join('、')}」`,
    );
  }
  const unsure = open
    .filter((n) => !n.checked && idle(n, day) > 0 && !inside(s, n.id).length)
    .sort((a, b) => idle(b, day) - idle(a, day));
  if (unsure.length) {
    add(
      '確かめた記録がない',
      unsure[0],
      `${unsure.length}件。情報の古い順に${unsure
        .slice(0, 3)
        .map((n) => `「${n.title}」${idle(n, day)}日前`)
        .join('、')}`,
    );
  }
  for (const n of ours) {
    for (const d of n.on) {
      if (dayOf(d) >= day) {
        for (const b of blocks) {
          if (
            reach(s, b).has(n.id) &&
            at(b, dayOf(d)).some((t) => !t || meet(t, clockOf(d)))
          ) {
            add(
              '使えない時間に予定',
              n,
              `${wt(d)}の「${n.title}」は、「${b.title}」と重なる`,
            );
          }
        }
      }
    }
  }
  // 使えない時間が、締切や決まった日のあるどれに、何日分効くか
  const limits = blocks.map((b) => {
    const r = reach(s, b);
    const hits = open
      .filter((n) => r.has(n.id) && !inside(s, n.id).length)
      .map((n) => ({n, to: n.by || n.on.at(-1)}))
      .filter((x) => x.to && dayOf(x.to) >= day)
      .map((x) => ({
        ...x,
        ...room(s, x.n, startOf(s, x.n, day), dayOf(x.to), shutBy),
      }))
      .filter((x) => x.by.has(b))
      .sort((a, b) => (a.to < b.to ? -1 : 1));
    return {n: b, scope: r.name, hits};
  });
  return {
    blocks,
    limits,
    shutBy,
    theirs,
    unset,
    day,
    st,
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

// その日に、何時から何時か。時刻がなければ空の文字
const at = (n, d) => [
  ...n.on.filter((x) => dayOf(x) === d).map(clockOf),
  ...(n.weekly?.week.includes(weekday(d))
    ? [
        n.weekly.from
          ? `${n.weekly.from}${n.weekly.to ? `-${n.weekly.to}` : ''}`
          : '',
      ]
    : []),
];
const meet = (a, b) => {
  if (!a || !b) {
    return false;
  }
  const [p, q = p] = a.split('-');
  const [x, y = x] = b.split('-');
  return p === x || (p < y && x < q);
};
// 使えない時間が効く範囲。線を引いてあればその先だけ、なければ同じ入れ物の中、一番外にあれば全部
export function reach(s, b) {
  const to = s.links.filter((l) => l.from === b.id).map((l) => find(s, l.to));
  const all = to.length
    ? to.flatMap((n) => [n, ...below(s, n.id)])
    : b.in
      ? below(s, b.in)
      : s.nodes;
  return Object.assign(new Set(all.map((n) => n.id)), {
    name: to.length
      ? to.map((n) => `「${n.title}」`).join('')
      : b.in
        ? `「${find(s, b.in).title}」の中`
        : '全部',
  });
}
// その日が丸ごと使えなくなる理由。時刻のあるものは、丸ごとではないので数えない
const shutter = (s, blocks) => {
  const bs = blocks.map((b) => ({b, r: reach(s, b)}));
  return (n, d) =>
    bs
      .filter((x) => x.r.has(n.id) && at(x.b, d).some((t) => !t))
      .map((x) => x.b);
};
const startOf = (s, n, day) =>
  [
    day,
    ...s.links
      .filter((l) => l.to === n.id)
      .map((l) => find(s, l.from))
      .filter((m) => ends(m) && !isClosed(s, m))
      .map((m) => dayOf(m.on.at(-1) || m.by || day)),
  ]
    .sort()
    .at(-1);
export function room(s, n, from, to, shutBy) {
  let free = 0;
  const by = new Set();
  const all = Math.max(0, gap(from, to) + 1);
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
const mins = (t) => {
  const [a, b] = t.split('-').map((x) => +x.slice(0, 2) * 60 + +x.slice(3));
  return b ? b - a : 0;
};
// 締切まで: 日付のあるもののうち、いちばん遠い日まで
export const horizon = (s, day = today()) =>
  Math.min(
    800,
    Math.max(
      7,
      ...s.nodes
        .filter((n) => ends(n) && !isClosed(s, n))
        .flatMap((n) => [n.by, ...n.on, ...n.maybe.flat()])
        .filter(Boolean)
        .map((d) => gap(day, d) + 1),
    ),
  );
/* 今日や今週の枠。その中で、何が重なり、何を待ち、何を決めるか */
// day は枠のはじめの日。v.day が今日
export function frame(s, day = today(), span = 1, v = view(s, day)) {
  const last = addDays(day, span - 1);
  const early = day <= v.day;
  const inside = (d) => !!d && dayOf(d) <= last && (early || dayOf(d) >= day);
  const theirs = (n) => charge(s, n).side === 'theirs';
  const open = s.nodes.filter((n) => ends(n) && !isClosed(s, n));
  const days = [];
  for (let i = 0; i < span; i++) {
    const date = addDays(day, i);
    const rows = [];
    const put = (what, n, time) => rows.push({what, n, time});
    for (const n of open) {
      for (const t of at(n, date)) {
        put('on', n, t);
      }
    }
    for (const n of v.blocks) {
      for (const t of at(n, date)) {
        put('block', n, t);
      }
    }
    for (const n of open) {
      if (n.by && dayOf(n.by) === date) {
        put('by', n, clockOf(n.by));
      }
    }
    rows.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    const busy = rows.filter((r) => r.what !== 'by' && !theirs(r.n));
    const over = busy.flatMap((a, i) =>
      busy
        .slice(i + 1)
        .filter(
          (b) =>
            a.n !== b.n &&
            (a.what === 'on' || b.what === 'on') &&
            !ups(s.byId, a.n.id).includes(b.n.id) &&
            !ups(s.byId, b.n.id).includes(a.n.id) &&
            (meet(a.time, b.time) ||
              (a.what === 'block' && !a.time) ||
              (b.what === 'block' && !b.time)) &&
            [
              [a, b],
              [b, a],
            ].every(
              ([x, y]) => x.what !== 'block' || reach(s, x.n).has(y.n.id),
            ),
        )
        .map((b) => [a.n, b.n]),
    );
    if (rows.length) {
      days.push({
        date,
        rows,
        over,
        mins: busy
          .filter((r) => r.what === 'on')
          .reduce((t, r) => t + mins(r.time), 0),
      });
    }
  }
  const waits = v.waits.filter(
    (w) =>
      inside(w.n.until?.day) ||
      (early && !w.n.until?.day && w.days >= LIMIT.wait) ||
      inside(due(s, w.n, v.day)?.date),
  );
  const decide = [];
  for (const w of waits) {
    if (inside(w.n.until?.day)) {
      decide.push({
        n: w.n,
        text: `${wt(w.n.until.day)}まで待つ。来なければ「${w.n.until.then || '未定'}」`,
      });
    }
  }
  for (const f of v.forks) {
    const d = s.links
      .filter((l) => l.from === f.n.id && l.when)
      .map((l) => due(s, find(s, l.to), v.day)?.date)
      .filter(inside)
      .sort()[0];
    if (d) {
      decide.push({
        n: f.n,
        text: `${f.options.map((o) => o.name).join('か')}。先の締切は${wt(d)}`,
      });
    }
  }
  for (const n of open) {
    if (
      !n.on.length &&
      n.maybe.some(([a, b]) => (a || b) <= last && (!b || b >= day))
    ) {
      decide.push({n, text: `候補は${n.maybe.map(spanText).join('か')}`});
    }
  }
  // 長さが見えるように、始められる日から締切までを1本にする
  const bars = open
    .filter(
      (n) => !below(s, n.id).some((k) => k.by || k.on.length || k.maybe.length),
    )
    .flatMap((n) => {
      const to =
        n.by || n.on.at(-1) || n.maybe.map(([a, b]) => a || b).sort()[0];
      return to && inside(to)
        ? [
            {
              n,
              to,
              soft: !n.by && !n.on.length,
              left: gap(v.day, to),
              who: charge(s, n),
              ...room(
                s,
                n,
                n.on.length && !n.by ? dayOf(n.on[0]) : startOf(s, n, v.day),
                dayOf(to),
                v.shutBy,
              ),
            },
          ]
        : [];
    })
    .sort((a, b) => (a.to < b.to ? -1 : 1));
  const pick = (xs) =>
    xs.filter((x) => inside(x.d?.date) && !decide.some((y) => y.n === x.n));
  return {
    day,
    last,
    days,
    waits,
    decide,
    bars,
    beyond: open.filter((n) => n.by && dayOf(n.by) > last).length,
    work: pick(v.now),
    theirs: pick(v.theirs),
    unset: pick(v.unset),
    rest: {waits: v.waits.length - waits.length, asks: v.asks.length},
  };
}

/* 出来事を、人の言葉で */
export const say = (s, e) => tidy(s.me, words(s, e));
function words(s, e) {
  const d = e.data ?? {};
  const t = (id) =>
    find(s, id)?.title ??
    s.all.find((x) => x.kind === 'make' && x.item === id)?.data.title ??
    '不明';
  switch (e.kind) {
    case 'make':
      return e.certainty === 'guess'
        ? `「${d.title}」という項目を作る`
        : KIND.make;
    case 'me':
      return `自分の名前を「${d.show}」に揃えた${d.names.length ? `（別の書き方: ${d.names.map((x) => [...x].join('\u2060')).join('、')}）` : ''}`;
    case 'until':
      return d.day || d.then
        ? `${d.day ? `${wt(d.day)}まで待つ` : '待つ日は未定'}${d.then ? `。来なければ「${d.then}」` : ''}`
        : '待つ日を外した';
    case 'weekly':
      return d.week?.length ? weeklyText(d) : '毎週の時間を外した';
    case 'name':
      return `名前を「${d.title}」にした`;
    case 'move':
      return d.in ? `「${t(d.in)}」の中に入れた` : '外に出した';
    case 'link':
      return `この次に「${t(d.to)}」${d.when ? `（${d.when}場合）` : ''}`;
    case 'unlink':
      return `「${t(d.to)}」への線を外した`;
    case 'by':
      return d.day ? `締切を${wt(d.day)}にした` : '締切を外した';
    case 'conflict':
      return `食い違い: ${d.text}`;
    case 'on':
      return d.days?.length
        ? `${daysText(d.days)}に決まった`
        : '決まった日を外した';
    case 'maybe':
      return d.spans?.length
        ? `候補は${d.spans.map(spanText).join('か')}`
        : '候補をやめた';
    case 'note':
      return d.text
        ? `メモ: ${d.text.replace(/\s+/g, ' ').slice(0, 60)}${d.text.length > 60 ? '…' : ''}`
        : 'メモを消した';
    case 'top':
      return d.yes ? '最優先の印を付けた' : '最優先の印を外した';
    case 'type':
      return `種類を「${TYPE[d.kind]}」にした`;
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
      return KIND[e.kind] ?? e.kind;
  }
}

/* 積む前の確かめ。画面もMuseも同じ所を通る。だめなら理由を返し、1件も積まない */
const line = (v, max) =>
  typeof v === 'string' &&
  v.trim() !== '' &&
  v.length <= max &&
  !/[\u0000-\u001f]/.test(v);
const maybeLine = (v, max) => v === undefined || v === '' || line(v, max);
const idOk = (v) => typeof v === 'string' && /^[\w-]{1,60}$/.test(v);
const DAYS =
  '日付は 2026-12-28、時刻も要るなら 2026-12-28T16:00（日本時間）の形で書いてください。';
const KINDS = '種類は task、wait、wish、habit、block のどれかです。';
const SHAPE = {
  make: (d) =>
    !line(d.title, 80)
      ? '名前は1〜80文字で書いてください。'
      : !Object.hasOwn(TYPE, d.kind ?? 'task')
        ? KINDS
        : !(
            maybeLine(d.who, 40) &&
            maybeLine(d.as, 80) &&
            maybeLine(d.owner, 40)
          ) && '相手の名前が長すぎます。',
  name: (d) => !line(d.title, 80) && '名前は1〜80文字で書いてください。',
  link: (d) => !maybeLine(d.when, 40) && '条件は40文字までです。',
  by: (d) => d.day !== '' && !isWhen(d.day) && DAYS,
  on: (d) =>
    !(Array.isArray(d.days) && d.days.length <= 100 && d.days.every(isOn)) &&
    `${DAYS}終わりの時刻は 2026-12-28T16:00-17:00、続く日は100日までです。`,
  maybe: (d) =>
    !(
      Array.isArray(d.spans) &&
      d.spans.length <= 10 &&
      d.spans.every(
        (p) =>
          Array.isArray(p) &&
          p.length === 2 &&
          (p[0] || p[1]) &&
          p.every((x) => x === '' || isDay(x)) &&
          !(p[0] && p[1] && p[0] > p[1]),
      )
    ) && `候補の形が違います。${DAYS}`,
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
    (!Object.hasOwn(TYPE, d.kind ?? '') || !maybeLine(d.who, 40)) && KINDS,
  until: (d) =>
    !((!d.day || isWhen(d.day)) && maybeLine(d.then, 80)) &&
    `いつまで待つか（day）と、来なければどうするか（then、80文字まで）を書いてください。${DAYS}`,
  me: (d) =>
    !(
      line(d.show, 20) &&
      Array.isArray(d.names) &&
      d.names.length <= 10 &&
      d.names.every((x) => line(x, 40) && x.length > 1)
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
  owner: (d) => !maybeLine(d.who, 40) && '担当者は40文字までです。',
  size: (d) =>
    d.days !== null &&
    !(
      Array.isArray(d.days) &&
      d.days.length === 2 &&
      d.days.every((x) => Number.isFinite(x) && x >= 0 && x <= 3650) &&
      d.days[0] <= d.days[1]
    ) &&
    '所要の幅は、最短と最長の日数です。',
  ask: (d) => !maybeLine(d.who, 40) && '相手の名前が長すぎます。',
  decide: (d) => !line(d.result, 40) && '何に決まったかがありません。',
  void: (d) =>
    !(Array.isArray(d.ids) && d.ids.length > 0 && d.ids.every(idOk)) &&
    '打ち消す出来事の番号がありません。',
  settle: (d) =>
    !(idOk(d.of) && typeof d.ok === 'boolean') &&
    'どの推測か、合っていたかがありません。',
};
function wrong(s, o, certainty, now) {
  const d = o.data ?? {};
  const n = find(s, o.item);
  if (!Object.hasOwn(KIND, o.kind) || o.kind === 'conflict') {
    return `「${o.kind}」という出来事はありません。`;
  }
  if (!isWhen(o.happened)) {
    return 'いつ起きたか（happened）がありません。2026-12-25 か 2026-12-25T14:30 の形で書いてください。';
  }
  if (
    o.happened.slice(0, 10) > today(now) ||
    (o.happened.length > 10 && o.happened > stamp(now))
  ) {
    return '起きた時刻が未来です。先の予定は、締切や決まった日の中身として積んでください。';
  }
  if (!line(o.by, 40)) {
    return '誰が言ったか（by）がありません。';
  }
  const bad = SHAPE[o.kind]?.(d);
  if (bad) {
    return bad;
  }
  if (o.kind === 'make') {
    if (!idOk(o.item) || s.all.some((e) => e.item === o.item)) {
      return '項目の番号が使えません。';
    }
    return d.in && !find(s, d.in) ? '入れる先が見つかりません。' : '';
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
    options(s, n).length &&
    !options(s, n).includes(d.result)
  ) {
    return `「${n.title}」の道は ${options(s, n)
      .map((x) => `「${x}」`)
      .join('')} です。`;
  }
  if ((o.kind === 'done' || o.kind === 'reply') && options(s, n).length) {
    return `「${n.title}」は分かれ目です。どれに決まったか（decide）を積んでください。`;
  }
  if (o.kind === 'ask' && !d.who && !n.who) {
    return '誰に渡したかがありません。';
  }
  if (o.kind === 'link' || (o.kind === 'move' && d.in)) {
    return !find(s, d.to ?? d.in) ? 'つなぐ先が見つかりません。' : loop(s, o);
  }
  return '';
}
// 1つの変更から、一緒に起きるはずのことを足す
function complete(s, o, certainty) {
  const n = find(s, o.item);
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
    return [...below(s, n.id).reverse(), n].map((k) => more('drop', k.id));
  }
  // 終わった入れ物の中に、これから終わらせるものが増えたら、入れ物も開き直す
  const into = o.kind === 'make' || o.kind === 'move' ? o.data.in : n?.in;
  const live =
    o.kind === 'make'
      ? ends({kind: o.data.kind ?? 'task'})
      : o.kind === 'move'
        ? n && ends(n) && !n.done
        : o.kind === 'reopen' || o.kind === 'ask';
  const shut =
    live && into
      ? [find(s, into), ...around(s, into)].filter((p) => p?.done)
      : [];
  return [...shut.map((p) => more('reopen', p.id)), o];
}
export const newId = (p = 'e') =>
  p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// src = { by, certainty, source, happened }。1件ごとに by、certainty、happened を変えられる
export function add(
  events,
  ops,
  src,
  {now = Date.now(), batch = newId('b'), start = build(events)} = {},
) {
  const no = (m) => ({ok: false, message: `積んでいません。${m}`});
  const out = [];
  let s = start;
  if (!Array.isArray(ops) || !ops.length || ops.length > 80) {
    return no('一度に積めるのは1〜80件です。');
  }
  if (
    !Object.hasOwn(SOURCE, src?.source?.type ?? '') ||
    !line(src.source.ref, 200)
  ) {
    return no(
      '出典（どのチャット、メール、画面か。原文へ戻れる手がかり）がありません。',
    );
  }
  if (!maybeLine(src.source.quote, 300)) {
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
    if (!Object.hasOwn(SURE, certainty ?? '')) {
      return no(
        `${at}確かさ（said 本人の発言、record 記録、guess 推測）がありません。`,
      );
    }
    const bad = wrong(s, o, certainty, now);
    if (bad) {
      return no(at + bad);
    }
    for (const x of complete(s, o, certainty)) {
      out.push({
        id: `${batch}-${out.length}`,
        seq: start.seq + out.length + 1,
        batch,
        happened: x.happened,
        recorded: stamp(now),
        kind: x.kind,
        item: x.item,
        data: x.data,
        by: x.by,
        source: src.source,
        certainty,
      });
    }
    s = build([...events, ...out]);
  }
  return {ok: true, events: out, state: s};
}
// 取り込みは1度に多いので、形だけを1件ずつ見て、つながりは最後にまとめて見る
export function intake(list, now = Date.now()) {
  if (!Array.isArray(list) || !list.length || list.length > 5000) {
    return '取り込む出来事がありません（多くても5000件まで）。';
  }
  const ids = new Set();
  const items = new Set();
  for (const [i, e] of list.entries()) {
    const at = `${i + 1}件目: `;
    if (!idOk(e?.id) || ids.has(e.id)) {
      return `${at}番号が使えません。`;
    }
    ids.add(e.id);
    if (
      !Object.hasOwn(KIND, e.kind) ||
      ['void', 'settle', 'me'].includes(e.kind)
    ) {
      return `${at}この種類は取り込めません。`;
    }
    if (!isWhen(e.happened) || e.happened.slice(0, 10) > today(now)) {
      return `${at}いつ起きたかが違います。`;
    }
    if (
      !Object.hasOwn(SURE, e.certainty ?? '') ||
      (e.source?.type !== 'import' &&
        !['chat', 'mail', 'calendar'].includes(e.source?.type)) ||
      !line(e.source.ref, 200) ||
      !line(e.by, 40)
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
        ? !line(e.data.text, 300) && '食い違いの中身がありません。'
        : SHAPE[e.kind]?.(e.data);
    if (bad) {
      return at + bad;
    }
    if (e.kind === 'make') {
      if (
        !idOk(e.item) ||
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
  return loop(
    build(list.map((e, i) => ({...e, seq: i + 1, recorded: stamp(now)}))),
    {},
  );
}
export const SOURCE = {
  chat: 'チャット',
  mail: 'メール',
  calendar: '予定表',
  screen: '画面操作',
  import: '取り込み',
};
export function loop(s, o) {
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
// Museが読んだ後に、本人が同じ項目の同じ所を変えていたら断る
export function clashed(s, ops, seen) {
  const mine = s.all.filter(
    (e) => e.seq > seen && !s.dead.has(e.id) && e.source.type === 'screen',
  );
  return mine.filter((e) =>
    ops.some(
      (o) =>
        o.item === e.item &&
        (o.kind === 'drop' || (slot(o) ?? o.kind) === (slot(e) ?? e.kind)),
    ),
  );
}
export function undoable(s, who) {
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
        .map((e) => `「${find(s, e.item)?.title ?? '項目'}」${say(s, e)}`)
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
