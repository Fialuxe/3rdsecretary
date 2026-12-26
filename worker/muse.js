// Museの3つの道具の中身。Cloudflareに依存しない
import * as C from '../web/core.js';
const {find, wt, say, spanText, daysText} = C;

const place = (s, n) =>
  C.around(s, n.id)
    .slice(0, 1)
    .map((p) => `（${p.title}の中）`)
    .join('');
const id = (n) => `［${n.id}］`;
let me = null; // 名前の揃え方。look と change の入口で入れる
const from = (e) =>
  `${me ? C.tidy(me, e.by) : e.by}・${C.SURE[e.certainty]}・${C.SOURCE[e.source.type]}「${e.source.ref}」`;
export const PARTS = {
  today: '今日の枠',
  week: '7日の枠',
  month: '30日の枠',
  until: 'いちばん遠い締切までの枠',
  now: '今できること（本人が担当）',
  theirs: 'ほかの人の番',
  unset: '担当が決まっていない',
  wait: '待ち',
  clash: '予定の重なり',
  due: '締切の重なり',
  fork: '分かれ目',
  habit: '習慣',
  block: '使えない時間と、効く範囲',
  stale: '古い項目',
  ask: '確かめること',
  check: '点検',
  recent: '最近の出来事',
  items: '項目の一覧',
};
const who = (s, n) => {
  const c = C.charge(s, n);
  return `担当 ${c.text || '未定'}${c.from ? `、「${c.from.title}」から` : ''}`;
};
const own = (s, n) => `（${who(s, n)}）`;
const until = (n) =>
  n.until
    ? `。${n.until.day ? `${wt(n.until.day)}まで待つ` : '待つ日は未定'}${n.until.then ? `、来なければ「${n.until.then}」` : ''}`
    : '';
const title = (s, e) =>
  find(s, e.item)?.title ??
  s.all.find((x) => x.kind === 'make' && x.item === e.item)?.data.title ??
  (e.kind === 'me' ? '設定' : '項目');
const WHAT = {on: '予定', by: '締切', block: '使えない'};
const hours = (m) =>
  m
    ? `${Math.floor(m / 60) ? `${Math.floor(m / 60)}時間` : ''}${m % 60 ? `${m % 60}分` : ''}`
    : '';
const spare = (x) =>
  `${x.left < 0 ? `${-x.left}日過ぎ` : `あと${x.left}日`}${x.all > 1 ? `、使える日 ${x.free}/${x.all}日${x.by.size ? `（${[...x.by].map((b) => b.title).join('、')}を除く）` : ''}` : ''}`;
function framed(s, v, start, span) {
  const f = C.frame(s, start, span, v);
  const out = [];
  const put = (name, xs) => {
    if (xs.length) {
      out.push(`■${name}`, ...xs.map((x) => `- ${x}`));
    }
  };
  if (span > 14) {
    const weeks = new Map();
    for (const x of f.bars) {
      const w = C.addDays(
        C.dayOf(x.to),
        -((new Date(C.dayOf(x.to)).getUTCDay() + 6) % 7),
      );
      weeks.set(w, [...(weeks.get(w) ?? []), x]);
    }
    out.push(
      `${f.day}〜${f.last}（${span}日間）。日付のあるもの${f.bars.length}件${f.beyond ? `、この先の締切${f.beyond}件` : ''}`,
    );
    for (const [w, xs] of weeks) {
      put(
        `${C.md(w)}の週`,
        xs.map(
          (x) =>
            `${wt(x.to)} ${x.soft ? '候補' : x.n.by ? '締切' : '予定'} ${x.n.title}${id(x.n)}${own(s, x.n)} ${spare(x)}`,
        ),
      );
    }
    put(
      '使えない時間と、効く範囲',
      v.limits
        .filter(
          (l) =>
            l.n.weekly ||
            l.n.on.some((d) => C.dayOf(d) >= f.day && C.dayOf(d) <= f.last),
        )
        .map((l) => limit(l)),
    );
  } else {
    put(
      span > 1 ? `日ごと（${f.day}〜${f.last}）` : `${C.md(f.day)}の予定と締切`,
      f.days.flatMap((d) => [
        ...d.rows.map(
          (r) =>
            `${span > 1 ? `${C.md(d.date)} ` : ''}${r.time ? `${r.time} ` : ''}${WHAT[r.what]} ${r.n.title}${id(r.n)}${r.what === 'block' ? '' : own(s, r.n)}`,
        ),
        ...(d.mins
          ? [
              `${C.md(d.date)} 本人の予定は合わせて${hours(d.mins)}（終わりの時刻があるものだけ）`,
            ]
          : []),
        ...d.over.map(
          ([a, b]) => `${C.md(d.date)} 重なり: ${a.title}／${b.title}`,
        ),
      ]),
    );
  }
  put(
    'この枠に締切がかかっていて、今できること',
    f.work.map((x) => `${x.n.title}${id(x.n)}${own(s, x.n)} ${x.why}`),
  );
  put('ほかの人の番', f.theirs.map(theirs));
  put(
    '担当が決まっていない',
    f.unset.map((x) => `${x.n.title}${id(x.n)} ${x.why}`),
  );
  put(
    '待ち（この枠にかかるもの）',
    f.waits.map(
      (w) => `${w.who} ${w.days}日 ${w.n.title}${id(w.n)}${until(w.n)}`,
    ),
  );
  put(
    '決めること（決めるのは本人）',
    f.decide.map((x) => `${x.n.title}${id(x.n)} ${x.text}`),
  );
  if (!f.days.length && out.length < 2) {
    out.push('この枠にかかるものはありません。');
  }
  out.push(`枠の外: 待ち${f.rest.waits}件、確かめること${f.rest.asks}件`);
  return out;
}
const theirs = (x) =>
  `${x.who}: ${x.n.title}${id(x.n)} ${x.why}${x.next.length ? `。終わると「${x.next.map((n) => n.title).join('」「')}」へ` : ''}`;
const limit = (l) =>
  `${l.n.title}${id(l.n)} ${[l.n.on.length && daysText(l.n.on), l.n.weekly && C.weeklyText(l.n.weekly)].filter(Boolean).join('、') || '日は未記入'}。効く範囲は${l.scope}${
    l.hits.length
      ? `。影響: ${l.hits
          .slice(0, 5)
          .map(
            (x) =>
              `「${x.n.title}」${wt(x.to)}まで使える日 ${x.free}/${x.all}日`,
          )
          .join('、')}`
      : ''
  }`;
function sections(s, v, scope) {
  const seen = new Set([
    '最後の出来事が古い',
    '待ちが長い',
    '決まった予定が同じ日',
    '候補と予定が同じ日',
  ]); // 別の欄に同じ内容がある
  const rows = [
    [
      'now',
      '本人が今できること（3日以内、最優先、締切の近い順。順番は情報で、勧めではない）',
      v.now,
      (x) =>
        `${x.n.title}${place(s, x.n)}${id(x.n)}${C.charge(s, x.n).text === s.me.show ? '' : own(s, x.n)} ${x.why}`,
      10,
    ],
    ['theirs', 'ほかの人の番（本人の作業ではない）', v.theirs, theirs, 10],
    [
      'unset',
      '担当が決まっていない',
      v.unset,
      (x) => `${x.n.title}${place(s, x.n)}${id(x.n)} ${x.why}`,
      10,
    ],
    [
      'wait',
      `待ち（待つ相手、日数。${C.LIMIT.wait}日以上は長い）`,
      v.waits,
      (x) =>
        `${x.who} ${x.days}日 ${x.n.title}${id(x.n)}${C.charge(s, x.n).text ? own(s, x.n) : ''}${until(x.n)}`,
      40,
    ],
    [
      'clash',
      '決まった予定が同じ日',
      v.clash,
      (x) => `${x.date} ${x.items.map((n) => n.title).join('／')}`,
      20,
    ],
    [
      'clash',
      '予定と候補が同じ日',
      v.soft,
      (x) =>
        `${x.date} 予定 ${x.on.map((n) => n.title).join('／')}　候補 ${x.maybe.map((n) => n.title).join('／')}`,
      10,
    ],
    [
      'due',
      '締切が同じ日',
      v.dues,
      (x) => `${x.date} ${x.items.map((n) => n.title).join('／')}`,
      10,
    ],
    [
      'fork',
      '分かれ目（決めるのは本人）',
      v.forks,
      (x) =>
        `${x.n.title}${id(x.n)} ${x.options.map((o) => `${o.name}→${o.to.join('、')}`).join(' ／ ')}`,
      10,
    ],
    [
      'habit',
      '習慣',
      v.habits,
      (x) => `${x.n.title}${id(x.n)} ${x.did ? '今日やった' : '今日はまだ'}`,
      15,
    ],
    [
      'block',
      '使えない時間と、効く範囲',
      v.limits.filter(
        ({n}) => n.weekly || !n.on.length || C.dayOf(n.on.at(-1)) >= v.day,
      ),
      limit,
      15,
    ],
    [
      'stale',
      `古い項目（${C.LIMIT.stale}日以上）`,
      v.stale,
      (x) =>
        `${x.days}日 ${x.n.title}${id(x.n)} 最後は${say(s, x.n.last)}（${from(x.n.last)}）`,
      10,
    ],
    [
      'ask',
      '確かめること（推測。状態には入っていない）',
      v.asks,
      (e) =>
        `${e.kind === 'make' ? '' : `${title(s, e)}: `}${say(s, e)}（${from(e)}）［推測 ${e.id}］`,
      10,
    ],
    [
      'ask',
      '中が全部終わった。これで終わりか本人に聞く',
      v.check,
      (n) => `${n.title}${id(n)}`,
      10,
    ],
    [
      'check',
      '点検',
      v.found.filter((f) => !seen.has(f.title)),
      (f) => `${f.title}: ${f.text}`,
      12,
    ],
    [
      'recent',
      '最近積んだ出来事',
      [...s.all].reverse().filter((e) => !scope || scope.has(e.item)),
      (e) =>
        `${e.happened} ${title(s, e)} ${say(s, e)}（${from(e)}）${s.dead.has(e.id) ? '※打ち消した' : ''}`,
      8,
    ],
  ];
  return rows;
}
const brief = (s, v, n) =>
  [
    C.STATE[v.st.get(n.id)],
    n.kind === 'wait' &&
      !n.done &&
      `${n.who || '相手は未記入'} ${C.waited(s, n, v.day)}日${until(n)}`,
    n.kind !== 'block' && who(s, n),
    n.by && `${wt(n.by)}まで`,
    n.on.length && `${daysText(n.on)}${n.kind === 'block' ? '' : 'に決まり'}`,
    n.weekly && C.weeklyText(n.weekly),
    n.maybe.length && `候補 ${n.maybe.map(spanText).join('か')}`,
    n.top && '最優先',
    n.result && `${n.result}に決まった`,
  ]
    .filter(Boolean)
    .join('、');
const outline = (s, v, root) => {
  const out = [];
  const walk = (n, d) => {
    out.push(`${'  '.repeat(d)}- ${n.title}${id(n)} ${brief(s, v, n)}`);
    C.inside(s, n.id).forEach((k) => walk(k, d + 1));
  };
  (root ? [root] : s.nodes.filter((n) => !n.in)).forEach((n) => walk(n, 0));
  return out;
};
const cut = (xs, max) =>
  xs.length > max
    ? [
        ...xs.slice(0, max),
        `ほか${xs.length - max}件は省いた。within（入れ物）か find（名前）で絞る`,
      ]
    : xs;

// 本人の名前が決まっていない間は、担当に出てくる名前のどれが本人か分からない
const unnamed = (s) => {
  const xs = s.me.set
    ? []
    : [
        ...new Set(
          s.nodes
            .flatMap((n) => C.owners(n.owner))
            .filter((o) => o !== '本人' && o !== '未定'),
        ),
      ];
  return xs.length
    ? `※本人の名前が決まっていない。担当に ${xs.slice(0, 6).join('、')} がいて、今は全員をほかの人とみなしている。本人に、見せる名前を聞いて me で決める`
    : '';
};
// 番号、ちょうど同じ名前、作った時の仮の番号、名前の一部の順に探す。2つ以上当たれば選ばずに聞き返す
const flat = (t) => t.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
function point(s, v) {
  if (typeof v !== 'string') {
    return {bad: '項目を指定してください。'};
  }
  const n = find(s, v);
  if (n) {
    return {n};
  }
  const t = C.tidy(s.me, v.trim());
  const q = flat(t);
  const same =
    [
      (n) => n.title === t,
      (n) => n.made.data.as === v,
      (n) => q.length > 1 && flat(n.title).includes(q),
    ]
      .map((f) => s.nodes.filter(f))
      .find((xs) => xs.length) ?? [];
  return same.length === 1
    ? {n: same[0]}
    : {
        bad: same.length
          ? `「${v}」は${same.length}件あります。番号で指してください: ${same.map((n) => `${n.title}${place(s, n)}${id(n)}`).join('、')}`
          : `「${v}」が見つかりません。look の find で探してください。`,
      };
}

export function look(s, a = {}, now = Date.now()) {
  me = s.me;
  const day = C.today(now);
  const head = `${day}（${'日月火水木金土'[new Date(day).getUTCDay()]}）　seen ${s.seq}　項目${s.nodes.length}件`;
  const no = (m) => ({ok: false, text: m});
  if (a.item) {
    const p = point(s, a.item);
    if (p.bad) {
      return no(p.bad);
    }
    const n = p.n;
    const v = C.view(s, day);
    const names = (xs) => xs.map((x) => `${x.title}${id(x)}`).join('、');
    const links = (f) =>
      s.links
        .filter((l) => l[f] === n.id)
        .map(
          (l) =>
            `${find(s, l[f === 'from' ? 'to' : 'from']).title}${l.when ? `（${l.when}の時）` : ''}`,
        )
        .join('、');
    const d = C.due(s, n, day);
    const hist = s.all.filter((e) => e.item === n.id).reverse();
    return {
      ok: true,
      text: [
        head,
        `■${n.title}${id(n)}`,
        brief(s, v, n),
        C.around(s, n.id).length && `入っている所: ${names(C.around(s, n.id))}`,
        C.inside(s, n.id).length && `中: ${names(C.inside(s, n.id))}`,
        links('to') && `手前: ${links('to')}`,
        links('from') && `次: ${links('from')}`,
        d && d.node !== n && `先の締切: ${d.node.title} ${wt(d.date)}`,
        n.size && `所要: ${n.size[0]}〜${n.size[1]}日`,
        `最後に確かめた日: ${n.checked ? `${n.checked.happened.slice(0, 10)}（${from(n.checked)}）` : `記録なし（情報は${C.idle(n, day)}日前）`}`,
        n.note && `■本人のメモ\n${n.note}`,
        `■出来事 ${hist.length}件（新しく積んだ順）`,
        ...cut(
          hist.map(
            (e) =>
              `- ${e.happened} ${say(s, e)}（${from(e)}${e.source.quote ? `「${e.source.quote}」` : ''}）［${e.id}］${s.dead.has(e.id) ? '※打ち消した' : s.late.has(e.id) ? '※もっと新しい出来事があり、今の状態は変えていない' : e.certainty === 'guess' ? '※推測' : ''}`,
          ),
          60,
        ),
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }
  if (a.find) {
    const q = String(a.find).toLowerCase();
    const v = C.view(s, day);
    const hit = s.nodes.filter((n) =>
      [n.title, n.who, n.owner].some((t) => t.toLowerCase().includes(q)),
    );
    return {
      ok: true,
      text: [
        head,
        `■「${a.find}」 ${hit.length}件`,
        ...cut(
          hit.map(
            (n) => `- ${n.title}${place(s, n)}${id(n)} ${brief(s, v, n)}`,
          ),
          40,
        ),
      ].join('\n'),
    };
  }
  let root = null;
  if (a.within) {
    const p = point(s, a.within);
    if (p.bad) {
      return no(p.bad);
    }
    root = p.n;
  }
  if (a.part && !Object.hasOwn(PARTS, a.part)) {
    return no(`part は ${Object.keys(PARTS).join('、')} のどれかです。`);
  }
  const v = C.view(s, day, root?.id);
  const scope =
    root && new Set([root.id, ...C.below(s, root.id).map((n) => n.id)]);
  const out = [head];
  const spans = {today: 1, week: 7, month: 30};
  if (a.from && !C.isDay(a.from)) {
    return no('from は 2027-01-04 の形で書いてください。');
  }
  if (
    a.days !== undefined &&
    !(Number.isInteger(a.days) && a.days >= 1 && a.days <= 800)
  ) {
    return no('days は1〜800です。');
  }
  if (spans[a.part] || a.part === 'until' || a.days || a.from) {
    const start = a.from || day;
    const span =
      a.days ||
      spans[a.part] ||
      (a.part === 'until'
        ? Math.max(1, C.horizon(s, day) - C.gap(day, start))
        : 7);
    return {
      ok: true,
      text: [head, unnamed(s), ...framed(s, v, start, span)]
        .filter(Boolean)
        .join('\n'),
    };
  }
  if (unnamed(s)) {
    out.push(unnamed(s));
  }
  if (a.part === 'items' || (root && !a.part)) {
    out.push(
      `■${root ? `「${root.title}」の中` : '項目の一覧'}`,
      ...cut(outline(s, v, root), 250),
    );
  }
  for (const [key, name, xs, f, max] of sections(s, v, scope)) {
    if (a.part ? a.part === key : xs.length) {
      const most = a.part ? 200 : max;
      out.push(
        `■${name} ${xs.length}件`,
        ...xs.slice(0, most).map((x) => `- ${f(x)}`),
      );
      if (xs.length > most) {
        out.push(
          `- ほか${xs.length - most}件は省いた。${a.part ? 'within で絞る' : `part: "${key}" で全部読める`}`,
        );
      }
    }
  }
  return {ok: true, text: out.join('\n')};
}

const span = (t) => {
  const m = /^(\d{4}-\d\d-\d\d)?(\.\.)?(\d{4}-\d\d-\d\d)?$/.exec(t);
  return !m || (m[1] && m[3] && !m[2])
    ? ['x', 'x']
    : m[2]
      ? [m[1] ?? '', m[3] ?? '']
      : [m[1] ?? 'x', m[1] ?? 'x'];
};
// 時差の付いた時刻は、日本時間に直す。予定（on）の「-17:00」は終わりの時刻なので、+ と Z だけを時差とみなす
const jst = (v) => {
  const m =
    typeof v === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-](0\d|1[0-4]):\d\d)$/.test(v)
      ? Date.parse(v)
      : NaN;
  return Number.isNaN(m) ? v : C.stamp(m);
};
const run = (v) => {
  const [a, b, c] = String(v).split('..');
  if (
    c !== undefined ||
    !C.isDay(a) ||
    !C.isDay(b) ||
    a > b ||
    C.gap(a, b) > 100
  ) {
    return [/-\d\d:\d\d$/.test(v) ? v : jst(v)];
  }
  return Array.from({length: C.gap(a, b) + 1}, (_, i) => C.addDays(a, i));
};
// Museの書き方を、出来事の形へ
function read(s, list) {
  const made = new Map();
  const ops = [];
  for (const [i, x] of list.entries()) {
    if (x?.what === 'make') {
      const twin = s.nodes.find(
        (n) =>
          n.title === String(x.title ?? '').trim() &&
          !C.isClosed(s, n) &&
          (n.in ?? null) === (x.in ? (point(s, x.in).n?.id ?? null) : null),
      );
      if (
        twin &&
        !(x.in && list.some((y) => y.what === 'make' && y.item === x.in))
      ) {
        return {
          bad: `${i + 1}件目: 同じ場所に「${twin.title}」${id(twin)}がもうあります。同じものなら、それを変えてください。別のものなら、違いの分かる名前にしてください。`,
        };
      }
      const asked = s.guesses.find(
        (e) =>
          e.kind === 'make' && e.data.title === String(x.title ?? '').trim(),
      );
      if (asked) {
        return {
          bad: `${i + 1}件目: 「${asked.data.title}」は、もう「確かめること」にあります。本人に確かめたら、settle で of: "${asked.id}" に答えてください。`,
        };
      }
      const nid = C.newId('m');
      made.set(nid, x);
      if (x.item) {
        if (made.has(x.item)) {
          return {
            bad: `${i + 1}件目: 仮の番号「${x.item}」が2回使われています。`,
          };
        }
        made.set(x.item, nid);
      }
      x.nid = nid;
    }
  }
  const ref = (v) =>
    typeof made.get(v) === 'string'
      ? {id: made.get(v)}
      : ((p) => (p.n ? {id: p.n.id} : p))(point(s, v));
  for (const [i, x] of list.entries()) {
    const o = {
      kind: x.what,
      happened: jst(x.happened),
      by: x.by,
      certainty: x.certainty,
      data: {},
    };
    const d = o.data;
    const miss = (m) => ({bad: `${i + 1}件目: ${m}`});
    if (x.what === 'make') {
      o.item = x.nid;
    } else if (!['void', 'settle', 'me'].includes(x.what)) {
      const r = ref(x.item);
      if (r.bad) {
        return miss(r.bad);
      }
      o.item = r.id;
    }
    if (x.what === 'move' || x.what === 'make') {
      d.in = null;
      if (x.in) {
        const r = ref(x.in);
        if (r.bad) {
          return miss(r.bad);
        }
        d.in = r.id;
      }
    }
    if (x.what === 'link' || x.what === 'unlink') {
      const r = ref(x.to);
      if (r.bad) {
        return miss(r.bad);
      }
      d.to = r.id;
      if (x.when) {
        d.when = x.when;
      }
    }
    if (x.what === 'make' || x.what === 'name') {
      d.title =
        typeof x.title === 'string' ? x.title.replace(/\s+/g, ' ').trim() : '';
    }
    if (x.what === 'make' || x.what === 'type') {
      d.kind = x.kind ?? (x.what === 'make' ? 'task' : undefined);
    }
    if (x.what === 'make' && x.owner !== undefined) {
      d.owner = x.owner;
    }
    if (x.what === 'me') {
      d.show = x.title ?? '';
      d.names = x.names ?? [];
    }
    if (x.what === 'make' && x.item) {
      d.as = String(x.item);
    }
    if (x.what === 'until') {
      d.day = jst(x.day ?? '');
      d.then = x.then ?? '';
    }
    if (x.what === 'weekly') {
      const [from = '', to = ''] = (x.time ?? '').split('-');
      Object.assign(d, {
        week: x.week ? [...x.week].map((c) => '日月火水木金土'.indexOf(c)) : [],
        from,
        to,
      });
    }
    if (
      ['make', 'type', 'owner', 'ask'].includes(x.what) &&
      x.who !== undefined
    ) {
      d.who = x.who;
    }
    if (x.what === 'by') {
      d.day = jst(x.day ?? '');
    }
    if (x.what === 'on') {
      d.days = (x.days ?? (x.day ? [x.day] : [])).flatMap(run);
    }
    if (x.what === 'maybe') {
      d.spans = (x.spans ?? []).map((t) => span(String(t)));
    }
    if (x.what === 'top') {
      d.yes = x.yes ?? true;
    }
    if (x.what === 'size') {
      d.days = x.range ?? null;
    }
    if (x.what === 'decide') {
      d.result = x.result;
    }
    if (x.what === 'drop' && x.deep) {
      d.deep = true;
    }
    if (x.what === 'settle') {
      d.of = x.of;
      d.ok = x.ok;
      o.item = s.guesses.find((e) => e.id === x.of)?.item ?? null;
    }
    if (x.what === 'void') {
      d.ids = x.ids;
      const es = s.all.filter((e) => (x.ids ?? []).includes(e.id));
      o.item = es[0]?.item ?? null;
      if (es.some((e) => e.source.type === 'screen')) {
        return miss(
          '本人が画面でしたことは、打ち消せません。新しい出来事を積んでください。',
        );
      }
    }
    ops.push(o);
  }
  return {ops};
}

// 同じ中身の送り直しを見分ける印。返事が途中で切れても、そのまま送り直せる
const print = (v) => {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const c of JSON.stringify(v)) {
    const k = c.codePointAt(0);
    a = Math.imul(a ^ k, 2654435761);
    b = Math.imul(b ^ k, 1597334677);
  }
  return (
    ((a ^ (b >>> 16)) >>> 0).toString(36) +
    ((b ^ (a >>> 13)) >>> 0).toString(36)
  );
};
const keyed = (b, k) => b === k || b.startsWith(`${k}--`);
// 積めるが、置き場所が別にあるものを知らせる
function hints(s, es) {
  const out = [];
  for (const e of es) {
    if (e.kind === 'make' || e.kind === 'name') {
      const n = find(s, e.item);
      if (!n) {
        continue;
      }
      if (
        /[（(][^）)]*(未払|未定|未確認|時点|年内|停止|まで|\d+\/\d+|問題)[^）)]*[）)]/.test(
          n.title,
        )
      ) {
        out.push(
          `- 「${n.title}」: 題名に状態や日付が入っている。by、until、check などの置き場所がある`,
        );
      }
      if (
        e.kind === 'make' &&
        n.kind === 'task' &&
        C.charge(s, n).side === 'unset' &&
        !C.inside(s, n.id).length &&
        !n.owner
      ) {
        out.push(
          `- 「${n.title}」: 担当の記録がない。「担当が決まっていない」に並ぶ`,
        );
      }
    }
  }
  return out.length ? ['気づいたこと', ...cut(out, 12)] : [];
}
export function change(events, s, a, now = Date.now()) {
  me = s.me;
  const no = (m) => ({ok: false, text: m});
  const day = C.today(now);
  if (!Number.isInteger(a.seen)) {
    return no(
      '積んでいません。seen がありません。look の1行目にある番号を付けてください。',
    );
  }
  if (a.batch !== undefined && !/^[A-Za-z0-9_-]{4,30}$/.test(a.batch)) {
    return no('積んでいません。batch は、英数字と - _ で4〜30文字です。');
  }
  const body = [
    a.events,
    a.source?.type,
    a.source?.ref,
    a.source?.quote,
    a.certainty,
    a.happened,
  ];
  const batch = a.batch
    ? `${a.batch}--${print(body)}`
    : `b${print([...body, a.seen])}`;
  const old = s.all.filter((e) =>
    a.batch ? keyed(e.batch, a.batch) : e.batch === batch,
  );
  if (old.length && old[0].batch !== batch) {
    return no(
      `積んでいません。batch "${a.batch}" は、別の中身でもう使っています。新しい変更には、新しい batch を付けてください。`,
    );
  }
  if (old.length) {
    return {
      ok: true,
      text: [
        old.every((e) => s.dead.has(e.id))
          ? 'この変更は前に届いて積み、その後に取り消してあります。今回は何も積んでいません。もう一度積むなら、look の新しい seen と、別の batch で送ってください。'
          : `この変更は、前に届いてもう積んであります（${old.length}件）。今回は何も増やしていません。取り消すなら undo に batch: "${batch}"。`,
        ...cut(
          old.map((e) => `- ${title(s, e)}: ${say(s, e)}`),
          30,
        ),
        `seen ${s.seq}`,
      ].join('\n'),
    };
  }
  if (a.seen > s.seq) {
    return no(
      '積んでいません。seen が今の番号より先です。look を読み直してください。',
    );
  }
  if (a.source?.type === 'screen' || a.source?.type === 'import') {
    return no(
      '積んでいません。画面操作と取り込みの出典は、Museからは付けられません。',
    );
  }
  const r = read(
    s,
    (a.events ?? []).map((x) => ({...x})),
  );
  if (r.bad) {
    return no(`積んでいません。${r.bad}`);
  }
  const got = C.add(
    events,
    r.ops,
    {
      by: 'Muse',
      certainty: a.certainty,
      happened: jst(a.happened),
      source: {
        type: a.source?.type,
        ref: a.source?.ref,
        ...(a.source?.quote ? {quote: a.source.quote} : {}),
      },
    },
    {now, batch, start: s},
  );
  if (!got.ok) {
    return no(got.message);
  }
  const hit = C.clashed(s, got.events, a.seen);
  if (hit.length) {
    return no(
      `積んでいません。読んだ後に、本人が画面で同じ所を変えています: ${hit.map((e) => `${find(s, e.item)?.title ?? '項目'}（${say(s, e)}、${e.happened}）`).join('、')}。look で読み直してから、必要な分だけ積んでください。今の番号は ${s.seq} です。`,
    );
  }
  const t = got.state;
  const was = C.view(s, day).st;
  const is = C.view(t, day).st;
  const name = (i) => find(t, i)?.title ?? title(t, {item: i});
  const lines = got.events.map(
    (e) =>
      `- ${name(e.item)}: ${say(t, e)}${e.certainty === 'guess' ? '（推測なので状態は変えず、「確かめること」に入る）' : t.late.has(e.id) ? '（もっと新しい出来事が既にあるので、記録には残るが、今の状態は変わらない）' : ''}`,
  );
  const moved = t.nodes
    .filter((n) => was.get(n.id) !== is.get(n.id))
    .map(
      (n) =>
        `- ${n.title}${id(n)}: ${was.has(n.id) ? `${C.STATE[was.get(n.id)]} → ` : '新しい項目、'}${C.STATE[is.get(n.id)]}`,
    );
  const text = [
    a.try
      ? '試しただけで、保存していません。'
      : `積みました（${got.events.length}件）。取り消すなら undo に batch: "${batch}"。`,
    ...cut(lines, 30),
    ...(moved.length
      ? ['状態が変わる項目', ...cut(moved, 30)]
      : ['状態が変わる項目はありません。']),
    ...hints(t, got.events),
    `seen ${a.try ? s.seq : t.seq}`,
  ].join('\n');
  return {ok: true, text, save: a.try ? null : got.events};
}

export function undo(events, s, a = {}, now = Date.now()) {
  if (a.batch) {
    const es = s.all.filter((e) => keyed(e.batch, a.batch));
    if (es.length && es.every((e) => s.dead.has(e.id))) {
      return {ok: true, text: 'その変更は、もう取り消してあります。'};
    }
  }
  const u = C.undoable(s, 'muse');
  if (!u.ok) {
    return {ok: false, text: u.message};
  }
  if (a.batch && !keyed(u.batch, a.batch)) {
    return {
      ok: false,
      text: `戻していません。直前の変更は "${u.batch}"（${say(s, u.last)}）で、指定と違います。`,
    };
  }
  const got = C.add(
    events,
    [{kind: 'void', item: u.last.item, data: {ids: u.ids}}],
    {
      by: 'Muse',
      certainty: 'record',
      happened: C.stamp(now),
      source: {type: 'chat', ref: 'undo'},
    },
    {now, start: s},
  );
  return got.ok
    ? {
        ok: true,
        save: got.events,
        text: `直前の変更（${u.ids.length}件）を打ち消しました。記録には両方残ります。\n${s.all
          .filter((e) => u.ids.includes(e.id))
          .slice(0, 20)
          .map((e) => `- ${title(s, e)}: ${say(s, e)}`)
          .join('\n')}\nseen ${got.state.seq}`,
      }
    : {ok: false, text: got.message};
}
