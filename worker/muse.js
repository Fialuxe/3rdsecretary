/**
 * @fileoverview Museの道具（look、change、undo）の中身。Cloudflareに依存しない。
 */

import * as core from '../web/core.js';
const {
  findItem: find,
  formatDateTime: wt,
  describeEvent: say,
  formatDateRange: spanText,
  formatDates: daysText,
} = core;

/**
 * すぐ外の入れ物を「（〜の中）」の形にする。
 * @param {!core.State} s
 * @param {!core.Node} n
 * @return {string}
 */
const formatPlace = (s, n) =>
  core
    .getAncestors(s, n.id)
    .slice(0, 1)
    .map((p) => `（${p.title}の中）`)
    .join('');
/**
 * 番号を「［番号］」の形にする。
 * @param {!core.Node} n
 * @return {string}
 */
const formatId = (n) => `［${n.id}］`;
let currentMe = null; // 名前の揃え方。look と change の入口で入れる
/**
 * 出来事の、誰が、確かさ、出典を1行にする。
 * @param {!core.LedgerEvent} e
 * @return {string}
 */
const formatSource = (e) =>
  `${currentMe ? core.unifyMyName(currentMe, e.by) : e.by}・${core.CERTAINTY_LABELS[e.certainty]}・${core.SOURCE_LABELS[e.source.type]}「${e.source.ref}」`;
/**
 * look で選べる欄。
 */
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
/**
 * 担当を文にする。
 * @param {!core.State} s
 * @param {!core.Node} n
 * @return {string}
 */
const formatAssignee = (s, n) => {
  const c = core.getAssignee(s, n);
  return `担当 ${c.text || '未定'}${c.from ? `、「${c.from.title}」から` : ''}`;
};
/**
 * 担当を括弧に入れる。
 * @param {!core.State} s
 * @param {!core.Node} n
 * @return {string}
 */
const formatAssigneeNote = (s, n) => `（${formatAssignee(s, n)}）`;
/**
 * いつまで待つかを文にする。
 * @param {!core.Node} n
 * @return {string}
 */
const formatUntil = (n) =>
  n.until
    ? `。${n.until.day ? `${wt(n.until.day)}まで待つ` : '待つ日は未定'}${n.until.then ? `、来なければ「${n.until.then}」` : ''}`
    : '';
/**
 * 出来事の対象の名前を返す。やめた項目や、まだ推測の項目でも探す。
 * @param {!core.State} s
 * @param {*} e
 * @return {string}
 */
const getTitle = (s, e) =>
  find(s, e.item)?.title ??
  s.all.find((x) => x.kind === 'make' && x.item === e.item)?.data.title ??
  (e.kind === 'me' ? '設定' : '項目');
const ROW_LABELS = {on: '予定', by: '締切', block: '使えない'};
/**
 * 分を「1時間30分」の形にする。
 * @param {number} m
 * @return {string}
 */
const formatMinutes = (m) =>
  m
    ? `${Math.floor(m / 60) ? `${Math.floor(m / 60)}時間` : ''}${m % 60 ? `${m % 60}分` : ''}`
    : '';
/**
 * 締切までの残りと、使える日数を文にする。
 * @param {*} x
 * @return {string}
 */
const formatRemaining = (x) =>
  `${x.left < 0 ? `${-x.left}日過ぎ` : `あと${x.left}日`}${x.all > 1 ? `、使える日 ${x.free}/${x.all}日${x.by.size ? `（${[...x.by].map((b) => b.title).join('、')}を除く）` : ''}` : ''}`;
/**
 * 決めた期間の予定、締切、待ちを文にする。
 * @param {!core.State} s
 * @param {!core.View} v
 * @param {string} start
 * @param {number} span
 * @return {!Array<string>}
 */
function renderFrame(s, v, start, span) {
  const f = core.buildFrame(s, start, span, v);
  const out = [];
  const put = (name, xs) => {
    if (xs.length) {
      out.push(`■${name}`, ...xs.map((x) => `- ${x}`));
    }
  };
  if (span > 14) {
    const weeks = new Map();
    for (const x of f.bars) {
      const w = core.addDays(
        core.getDatePart(x.to),
        -((new Date(core.getDatePart(x.to)).getUTCDay() + 6) % 7),
      );
      weeks.set(w, [...(weeks.get(w) ?? []), x]);
    }
    out.push(
      `${f.day}〜${f.last}（${span}日間）。日付のあるもの${f.bars.length}件${f.beyond ? `、この先の締切${f.beyond}件` : ''}`,
    );
    for (const [w, xs] of weeks) {
      put(
        `${core.formatMonthDay(w)}の週`,
        xs.map(
          (x) =>
            `${wt(x.to)} ${x.soft ? '候補' : x.node.by ? '締切' : '予定'} ${x.node.title}${formatId(x.node)}${formatAssigneeNote(s, x.node)} ${formatRemaining(x)}`,
        ),
      );
    }
    put(
      '使えない時間と、効く範囲',
      v.limits
        .filter(
          (l) =>
            l.node.weekly ||
            l.node.on.some(
              (d) =>
                core.getDatePart(d) >= f.day && core.getDatePart(d) <= f.last,
            ),
        )
        .map((l) => renderLimit(l)),
    );
  } else {
    put(
      span > 1
        ? `日ごと（${f.day}〜${f.last}）`
        : `${core.formatMonthDay(f.day)}の予定と締切`,
      f.days.flatMap((d) => [
        ...d.rows.map(
          (r) =>
            `${span > 1 ? `${core.formatMonthDay(d.date)} ` : ''}${r.time ? `${r.time} ` : ''}${ROW_LABELS[r.what]} ${r.node.title}${formatId(r.node)}${r.what === 'block' ? '' : formatAssigneeNote(s, r.node)}`,
        ),
        ...(d.mins
          ? [
              `${core.formatMonthDay(d.date)} 本人の予定は合わせて${formatMinutes(d.mins)}（終わりの時刻があるものだけ）`,
            ]
          : []),
        ...d.over.map(
          ([a, b]) =>
            `${core.formatMonthDay(d.date)} 重なり: ${a.title}／${b.title}`,
        ),
      ]),
    );
  }
  put(
    'この枠に締切がかかっていて、今できること',
    f.work.map(
      (x) =>
        `${x.node.title}${formatId(x.node)}${formatAssigneeNote(s, x.node)} ${x.why}`,
    ),
  );
  put('ほかの人の番', f.theirs.map(renderTheirs));
  put(
    '担当が決まっていない',
    f.unset.map((x) => `${x.node.title}${formatId(x.node)} ${x.why}`),
  );
  put(
    '待ち（この枠にかかるもの）',
    f.waits.map(
      (w) =>
        `${w.who} ${w.days}日 ${w.node.title}${formatId(w.node)}${formatUntil(w.node)}`,
    ),
  );
  put(
    '決めること（決めるのは本人）',
    f.decide.map((x) => `${x.node.title}${formatId(x.node)} ${x.text}`),
  );
  if (!f.days.length && out.length < 2) {
    out.push('この枠にかかるものはありません。');
  }
  out.push(`枠の外: 待ち${f.rest.waits}件、確かめること${f.rest.asks}件`);
  return out;
}
/**
 * ほかの人の番の行を作る。
 * @param {*} x
 * @return {string}
 */
const renderTheirs = (x) =>
  `${x.who}: ${x.node.title}${formatId(x.node)} ${x.why}${x.next.length ? `。終わると「${x.next.map((n) => n.title).join('」「')}」へ` : ''}`;
/**
 * 使えない時間と、効く範囲の行を作る。
 * @param {*} l
 * @return {string}
 */
const renderLimit = (l) =>
  `${l.node.title}${formatId(l.node)} ${[l.node.on.length && daysText(l.node.on), l.node.weekly && core.formatWeekly(l.node.weekly)].filter(Boolean).join('、') || '日は未記入'}。効く範囲は${l.scope}${
    l.hits.length
      ? `。影響: ${l.hits
          .slice(0, 5)
          .map(
            (x) =>
              `「${x.node.title}」${wt(x.to)}まで使える日 ${x.free}/${x.all}日`,
          )
          .join('、')}`
      : ''
  }`;
/**
 * look で返す欄を並べる。
 * @param {!core.State} s
 * @param {!core.View} v
 * @param {?Set<string>} scope
 * @return {!Array<!Array<*>>} 番号、見出し、中身、行の作り方、件数の上限。
 */
function listSections(s, v, scope) {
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
        `${x.node.title}${formatPlace(s, x.node)}${formatId(x.node)}${core.getAssignee(s, x.node).text === s.me.show ? '' : formatAssigneeNote(s, x.node)} ${x.why}`,
      10,
    ],
    [
      'theirs',
      'ほかの人の番（本人の作業ではない）',
      v.theirs,
      renderTheirs,
      10,
    ],
    [
      'unset',
      '担当が決まっていない',
      v.unset,
      (x) =>
        `${x.node.title}${formatPlace(s, x.node)}${formatId(x.node)} ${x.why}`,
      10,
    ],
    [
      'wait',
      `待ち（待つ相手、日数。${core.LIMIT_DAYS.wait}日以上は長い）`,
      v.waits,
      (x) =>
        `${x.who} ${x.days}日 ${x.node.title}${formatId(x.node)}${core.getAssignee(s, x.node).text ? formatAssigneeNote(s, x.node) : ''}${formatUntil(x.node)}`,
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
        `${x.node.title}${formatId(x.node)} ${x.options.map((o) => `${o.name}→${o.to.join('、')}`).join(' ／ ')}`,
      10,
    ],
    [
      'habit',
      '習慣',
      v.habits,
      (x) =>
        `${x.node.title}${formatId(x.node)} ${x.did ? '今日やった' : '今日はまだ'}`,
      15,
    ],
    [
      'block',
      '使えない時間と、効く範囲',
      v.limits.filter(
        ({node: n}) =>
          n.weekly || !n.on.length || core.getDatePart(n.on.at(-1)) >= v.day,
      ),
      renderLimit,
      15,
    ],
    [
      'stale',
      `古い項目（${core.LIMIT_DAYS.stale}日以上）`,
      v.stale,
      (x) =>
        `${x.days}日 ${x.node.title}${formatId(x.node)} 最後は${say(s, x.node.last)}（${formatSource(x.node.last)}）`,
      10,
    ],
    [
      'ask',
      '確かめること（推測。状態には入っていない）',
      v.asks,
      (e) =>
        `${e.kind === 'make' ? '' : `${getTitle(s, e)}: `}${say(s, e)}（${formatSource(e)}）［推測 ${e.id}］`,
      10,
    ],
    [
      'ask',
      '中が全部終わった。これで終わりか本人に聞く',
      v.check,
      (n) => `${n.title}${formatId(n)}`,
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
        `${e.happened} ${getTitle(s, e)} ${say(s, e)}（${formatSource(e)}）${s.dead.has(e.id) ? '※打ち消した' : ''}`,
      8,
    ],
  ];
  return rows;
}
/**
 * 項目の状態を1行にする。
 * @param {!core.State} s
 * @param {!core.View} v
 * @param {!core.Node} n
 * @return {string}
 */
const summarizeItem = (s, v, n) =>
  [
    core.STATUS_LABELS[v.statuses.get(n.id)],
    n.kind === 'wait' &&
      !n.done &&
      `${n.who || '相手は未記入'} ${core.countWaitingDays(s, n, v.day)}日${formatUntil(n)}`,
    n.kind !== 'block' && formatAssignee(s, n),
    n.by && `${wt(n.by)}まで`,
    n.on.length && `${daysText(n.on)}${n.kind === 'block' ? '' : 'に決まり'}`,
    n.weekly && core.formatWeekly(n.weekly),
    n.maybe.length && `候補 ${n.maybe.map(spanText).join('か')}`,
    n.top && '最優先',
    n.result && `${n.result}に決まった`,
  ]
    .filter(Boolean)
    .join('、');
/**
 * 入れ物の中を、字下げした一覧にする。
 * @param {!core.State} s
 * @param {!core.View} v
 * @param {?core.Node} root
 * @return {!Array<string>}
 */
const renderOutline = (s, v, root) => {
  const out = [];
  const walk = (n, d) => {
    out.push(
      `${'  '.repeat(d)}- ${n.title}${formatId(n)} ${summarizeItem(s, v, n)}`,
    );
    core.getChildren(s, n.id).forEach((k) => walk(k, d + 1));
  };
  (root ? [root] : s.nodes.filter((n) => !n.in)).forEach((n) => walk(n, 0));
  return out;
};
/**
 * 長い一覧を切り、残りの件数を書く。
 * @param {!Array<string>} xs
 * @param {number} max
 * @return {!Array<string>}
 */
const truncateList = (xs, max) =>
  xs.length > max
    ? [
        ...xs.slice(0, max),
        `ほか${xs.length - max}件は省いた。within（入れ物）か find（名前）で絞る`,
      ]
    : xs;

/**
 * 本人の名前が決まっていない時の知らせを作る。担当に出てくる名前のどれが本人か分からないため。
 * @param {!core.State} s
 * @return {string}
 */
const renderNameWarning = (s) => {
  const xs = s.me.set
    ? []
    : [
        ...new Set(
          s.nodes
            .flatMap((n) => core.splitOwners(n.owner))
            .filter((o) => o !== '本人' && o !== '未定'),
        ),
      ];
  return xs.length
    ? `※本人の名前が決まっていない。担当に ${xs.slice(0, 6).join('、')} がいて、今は全員をほかの人とみなしている。本人に、見せる名前を聞いて me で決める`
    : '';
};
/**
 * 比べやすいように、空白と大文字小文字の違いを除く。
 * @param {string} t
 * @return {string}
 */
const normalizeName = (t) =>
  t.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
/**
 * Museが指した項目を探す。
 * 番号、同じ名前、作った時の仮の番号、名前の一部の順に見る。2つ以上当たれば、選ばずに聞き返す。
 * @param {!core.State} s
 * @param {*} v
 * @return {{node?: !core.Node, bad?: string}}
 */
function resolveItem(s, v) {
  if (typeof v !== 'string') {
    return {bad: '項目を指定してください。'};
  }
  const n = find(s, v);
  if (n) {
    return {node: n};
  }
  const t = core.unifyMyName(s.me, v.trim());
  const q = normalizeName(t);
  const same =
    [
      (n) => n.title === t,
      (n) => n.made.data.as === v,
      (n) => q.length > 1 && normalizeName(n.title).includes(q),
    ]
      .map((f) => s.nodes.filter(f))
      .find((xs) => xs.length) ?? [];
  return same.length === 1
    ? {node: same[0]}
    : {
        bad: same.length
          ? `「${v}」は${same.length}件あります。番号で指してください: ${same.map((n) => `${n.title}${formatPlace(s, n)}${formatId(n)}`).join('、')}`
          : `「${v}」が見つかりません。look の find で探してください。`,
      };
}

/**
 * 今の状態を文章で返す。
 * @param {!core.State} s
 * @param {*=} a
 * @param {number=} now
 * @return {{ok: boolean, text: string}}
 */
export function look(s, a = {}, now = Date.now()) {
  currentMe = s.me;
  const day = core.getToday(now);
  const head = `${day}（${'日月火水木金土'[new Date(day).getUTCDay()]}）　seen ${s.seq}　項目${s.nodes.length}件`;
  const no = (m) => ({ok: false, text: m});
  if (a.item) {
    const p = resolveItem(s, a.item);
    if (p.bad) {
      return no(p.bad);
    }
    const n = p.node;
    const v = core.buildView(s, day);
    const names = (xs) => xs.map((x) => `${x.title}${formatId(x)}`).join('、');
    const links = (f) =>
      s.links
        .filter((l) => l[f] === n.id)
        .map(
          (l) =>
            `${find(s, l[f === 'from' ? 'to' : 'from']).title}${l.when ? `（${l.when}の時）` : ''}`,
        )
        .join('、');
    const d = core.findNearestDue(s, n, day);
    const hist = s.all.filter((e) => e.item === n.id).reverse();
    return {
      ok: true,
      text: [
        head,
        `■${n.title}${formatId(n)}`,
        summarizeItem(s, v, n),
        core.getAncestors(s, n.id).length &&
          `入っている所: ${names(core.getAncestors(s, n.id))}`,
        core.getChildren(s, n.id).length &&
          `中: ${names(core.getChildren(s, n.id))}`,
        links('to') && `手前: ${links('to')}`,
        links('from') && `次: ${links('from')}`,
        d && d.node !== n && `先の締切: ${d.node.title} ${wt(d.date)}`,
        n.size && `所要: ${n.size[0]}〜${n.size[1]}日`,
        `最後に確かめた日: ${n.checked ? `${n.checked.happened.slice(0, 10)}（${formatSource(n.checked)}）` : `記録なし（情報は${core.countIdleDays(n, day)}日前）`}`,
        n.note && `■本人のメモ\n${n.note}`,
        `■出来事 ${hist.length}件（新しく積んだ順）`,
        ...truncateList(
          hist.map(
            (e) =>
              `- ${e.happened} ${say(s, e)}（${formatSource(e)}${e.source.quote ? `「${e.source.quote}」` : ''}）［${e.id}］${s.dead.has(e.id) ? '※打ち消した' : s.late.has(e.id) ? '※もっと新しい出来事があり、今の状態は変えていない' : e.certainty === 'guess' ? '※推測' : ''}`,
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
    const v = core.buildView(s, day);
    const hit = s.nodes.filter((n) =>
      [n.title, n.who, n.owner].some((t) => t.toLowerCase().includes(q)),
    );
    return {
      ok: true,
      text: [
        head,
        `■「${a.find}」 ${hit.length}件`,
        ...truncateList(
          hit.map(
            (n) =>
              `- ${n.title}${formatPlace(s, n)}${formatId(n)} ${summarizeItem(s, v, n)}`,
          ),
          40,
        ),
      ].join('\n'),
    };
  }
  let root = null;
  if (a.within) {
    const p = resolveItem(s, a.within);
    if (p.bad) {
      return no(p.bad);
    }
    root = p.node;
  }
  if (a.part && !Object.hasOwn(PARTS, a.part)) {
    return no(`part は ${Object.keys(PARTS).join('、')} のどれかです。`);
  }
  const v = core.buildView(s, day, root?.id);
  const scope =
    root &&
    new Set([root.id, ...core.getDescendants(s, root.id).map((n) => n.id)]);
  const out = [head];
  const spans = {today: 1, week: 7, month: 30};
  if (a.from && !core.isDate(a.from)) {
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
        ? Math.max(
            1,
            core.getHorizonDays(s, day) - core.countDaysBetween(day, start),
          )
        : 7);
    return {
      ok: true,
      text: [head, renderNameWarning(s), ...renderFrame(s, v, start, span)]
        .filter(Boolean)
        .join('\n'),
    };
  }
  if (renderNameWarning(s)) {
    out.push(renderNameWarning(s));
  }
  if (a.part === 'items' || (root && !a.part)) {
    out.push(
      `■${root ? `「${root.title}」の中` : '項目の一覧'}`,
      ...truncateList(renderOutline(s, v, root), 250),
    );
  }
  for (const [key, name, xs, f, max] of listSections(s, v, scope)) {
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

/**
 * 候補の書き方を、はじめとおわりに分ける。形が違えば x を入れ、後の確かめで断る。
 * @param {string} t
 * @return {!Array<string>}
 */
const parseDateRange = (t) => {
  const m = /^(\d{4}-\d\d-\d\d)?(\.\.)?(\d{4}-\d\d-\d\d)?$/.exec(t);
  return !m || (m[1] && m[3] && !m[2])
    ? ['x', 'x']
    : m[2]
      ? [m[1] ?? '', m[3] ?? '']
      : [m[1] ?? 'x', m[1] ?? 'x'];
};
/**
 * 時差の付いた時刻を、日本時間に直す。
 * 予定（on）の「-17:00」は終わりの時刻なので、秒かZか時差の形の時だけ直す。
 * @param {*} v
 * @return {*}
 */
const toJapanTime = (v) => {
  const m =
    typeof v === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-](0\d|1[0-4]):\d\d)$/.test(v)
      ? Date.parse(v)
      : NaN;
  return Number.isNaN(m) ? v : core.getTimestamp(m);
};
/**
 * 「はじめ..おわり」を、1日ずつに分ける。
 * @param {*} v
 * @return {!Array<string>}
 */
const expandDates = (v) => {
  const [a, b, c] = String(v).split('..');
  if (
    c !== undefined ||
    !core.isDate(a) ||
    !core.isDate(b) ||
    a > b ||
    core.countDaysBetween(a, b) > 100
  ) {
    return [/-\d\d:\d\d$/.test(v) ? v : toJapanTime(v)];
  }
  return Array.from({length: core.countDaysBetween(a, b) + 1}, (_, i) =>
    core.addDays(a, i),
  );
};
/**
 * Museの書き方を、積む出来事の形に直す。
 * @param {!core.State} s
 * @param {!Array<*>} list
 * @return {{ops?: !Array<*>, bad?: string}}
 */
function parseEvents(s, list) {
  const made = new Map();
  const ops = [];
  for (const [i, x] of list.entries()) {
    if (x?.what === 'make') {
      const twin = s.nodes.find(
        (n) =>
          n.title === String(x.title ?? '').trim() &&
          !core.isClosed(s, n) &&
          (n.in ?? null) ===
            (x.in ? (resolveItem(s, x.in).node?.id ?? null) : null),
      );
      if (
        twin &&
        !(x.in && list.some((y) => y.what === 'make' && y.item === x.in))
      ) {
        return {
          bad: `${i + 1}件目: 同じ場所に「${twin.title}」${formatId(twin)}がもうあります。同じものなら、それを変えてください。別のものなら、違いの分かる名前にしてください。`,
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
      const nid = core.createId('m');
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
  /** @type {function(*): {id?: string, bad?: string}} */
  const ref = (v) =>
    typeof made.get(v) === 'string'
      ? {id: made.get(v)}
      : ((p) => (p.node ? {id: p.node.id} : p))(resolveItem(s, v));
  for (const [i, x] of list.entries()) {
    const o = {
      kind: x.what,
      happened: toJapanTime(x.happened),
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
      d.day = toJapanTime(x.day ?? '');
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
      d.day = toJapanTime(x.day ?? '');
    }
    if (x.what === 'on') {
      d.days = (x.days ?? (x.day ? [x.day] : [])).flatMap(expandDates);
    }
    if (x.what === 'maybe') {
      d.spans = (x.spans ?? []).map((t) => parseDateRange(String(t)));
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

/**
 * 中身から短い印を作る。返事が途中で切れて、同じ中身が送り直された時に見分ける。
 * @param {*} v
 * @return {string}
 */
const fingerprint = (v) => {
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
/**
 * Museが付けた番号の変更かどうか。
 * @param {string} b
 * @param {string} k
 * @return {boolean}
 */
const isSameBatch = (b, k) => b === k || b.startsWith(`${k}--`);
/**
 * 積めるが、置き場所が別にあるものを知らせる。
 * @param {!core.State} s
 * @param {!Array<!core.LedgerEvent>} es
 * @return {!Array<string>}
 */
function listHints(s, es) {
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
        core.getAssignee(s, n).side === 'unset' &&
        !core.getChildren(s, n.id).length &&
        !n.owner
      ) {
        out.push(
          `- 「${n.title}」: 担当の記録がない。「担当が決まっていない」に並ぶ`,
        );
      }
    }
  }
  return out.length ? ['気づいたこと', ...truncateList(out, 12)] : [];
}
/**
 * Museの変更を確かめて、積む出来事を作る。保存は呼び出し側がする。
 * @param {!Array<!core.LedgerEvent>} events
 * @param {!core.State} s
 * @param {*} a
 * @param {number=} now
 * @return {{ok: boolean, text: string, save?: ?Array<!core.LedgerEvent>}}
 */
export function change(events, s, a, now = Date.now()) {
  currentMe = s.me;
  const no = (m) => ({ok: false, text: m});
  const day = core.getToday(now);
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
    ? `${a.batch}--${fingerprint(body)}`
    : `b${fingerprint([...body, a.seen])}`;
  const old = s.all.filter((e) =>
    a.batch ? isSameBatch(e.batch, a.batch) : e.batch === batch,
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
        ...truncateList(
          old.map((e) => `- ${getTitle(s, e)}: ${say(s, e)}`),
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
  const r = parseEvents(
    s,
    (a.events ?? []).map((x) => ({...x})),
  );
  if (r.bad) {
    return no(`積んでいません。${r.bad}`);
  }
  const got = core.addEvents(
    events,
    r.ops,
    {
      by: 'Muse',
      certainty: a.certainty,
      happened: toJapanTime(a.happened),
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
  const hit = core.findConflictingEdits(s, got.events, a.seen);
  if (hit.length) {
    return no(
      `積んでいません。読んだ後に、本人が画面で同じ所を変えています: ${hit.map((e) => `${find(s, e.item)?.title ?? '項目'}（${say(s, e)}、${e.happened}）`).join('、')}。look で読み直してから、必要な分だけ積んでください。今の番号は ${s.seq} です。`,
    );
  }
  const t = got.state;
  const was = core.buildView(s, day).statuses;
  const is = core.buildView(t, day).statuses;
  const name = (i) => find(t, i)?.title ?? getTitle(t, {item: i});
  const lines = got.events.map(
    (e) =>
      `- ${name(e.item)}: ${say(t, e)}${e.certainty === 'guess' ? '（推測なので状態は変えず、「確かめること」に入る）' : t.late.has(e.id) ? '（もっと新しい出来事が既にあるので、記録には残るが、今の状態は変わらない）' : ''}`,
  );
  const moved = t.nodes
    .filter((n) => was.get(n.id) !== is.get(n.id))
    .map(
      (n) =>
        `- ${n.title}${formatId(n)}: ${was.has(n.id) ? `${core.STATUS_LABELS[was.get(n.id)]} → ` : '新しい項目、'}${core.STATUS_LABELS[is.get(n.id)]}`,
    );
  const text = [
    a.try
      ? '試しただけで、保存していません。'
      : `積みました（${got.events.length}件）。取り消すなら undo に batch: "${batch}"。`,
    ...truncateList(lines, 30),
    ...(moved.length
      ? ['状態が変わる項目', ...truncateList(moved, 30)]
      : ['状態が変わる項目はありません。']),
    ...listHints(t, got.events),
    `seen ${a.try ? s.seq : t.seq}`,
  ].join('\n');
  return {ok: true, text, save: a.try ? null : got.events};
}

/**
 * Museの直前の変更を打ち消す出来事を作る。保存は呼び出し側がする。
 * @param {!Array<!core.LedgerEvent>} events
 * @param {!core.State} s
 * @param {*=} a
 * @param {number=} now
 * @return {{ok: boolean, text: string, save?: ?Array<!core.LedgerEvent>}}
 */
export function undo(events, s, a = {}, now = Date.now()) {
  if (a.batch) {
    const es = s.all.filter((e) => isSameBatch(e.batch, a.batch));
    if (es.length && es.every((e) => s.dead.has(e.id))) {
      return {ok: true, text: 'その変更は、もう取り消してあります。'};
    }
  }
  const u = core.findUndoTarget(s, 'muse');
  if (!u.ok) {
    return {ok: false, text: u.message};
  }
  if (a.batch && !isSameBatch(u.batch, a.batch)) {
    return {
      ok: false,
      text: `戻していません。直前の変更は "${u.batch}"（${say(s, u.last)}）で、指定と違います。`,
    };
  }
  const got = core.addEvents(
    events,
    [{kind: 'void', item: u.last.item, data: {ids: u.ids}}],
    {
      by: 'Muse',
      certainty: 'record',
      happened: core.getTimestamp(now),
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
          .map((e) => `- ${getTitle(s, e)}: ${say(s, e)}`)
          .join('\n')}\nseen ${got.state.seq}`,
      }
    : {ok: false, text: got.message};
}
