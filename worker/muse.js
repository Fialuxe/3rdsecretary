/**
 * @fileoverview Museの道具（look、change、undo）の中身。Cloudflareに依存しない。
 */

import * as core from '../web/core.js';
import {findSamePerson, listNames} from '../web/people.js';
const {
  findItem: find,
  formatDateTime: formatDateTime,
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
let currentNames = []; // 名前の揃え方。look と change の入口で入れる
/**
 * 出来事の、誰が、確かさ、出典を1行にする。
 * @param {!core.LedgerEvent} e
 * @return {string}
 */
const formatSource = (e) =>
  `${core.unifyNames(currentNames, e.by)}・${core.CERTAINTY_LABELS[e.certainty]}・${core.SOURCE_LABELS[e.source.type]}「${e.source.ref}」`;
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
  goal: 'ゴール',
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
    ? `。${n.until.day ? `${formatDateTime(n.until.day)}まで待つ` : '待つ日は未定'}${n.until.then ? `、来なければ「${n.until.then}」` : ''}`
    : '';
/**
 * 作った時の題名を返す。
 * @param {!core.State} s
 * @param {?string} id
 * @return {string|undefined}
 */
const makeOf = (s, id) =>
  s.all.find((x) => x.kind === 'make' && x.item === id)?.data.title;
/**
 * 出来事の対象の名前を返す。消した項目や、まだ推測の項目でも探す。
 * @param {!core.State} s
 * @param {*} e
 * @return {string}
 */
const getTitle = (s, e) =>
  core.getTitle(s, e.item) ||
  (makeOf(s, e.item) && core.unifyNames(s.names, makeOf(s, e.item))) ||
  (['me', 'person', 'ease'].includes(e.kind) ? '設定' : '項目');
/**
 * 名前の合う、消したものを並べる。だれが消したかで、戻し方が違う。
 * @param {!core.State} state
 * @param {string} query
 * @return {!Array<string>}
 */
function listDroppedLines(state, query) {
  const dropped = core
    .listDropped(state)
    .filter(({node}) => node.title.toLowerCase().includes(query));
  return dropped.length
    ? [
        `■消したもの ${dropped.length}件（終わったのではない）`,
        ...truncateList(
          dropped.map(
            ({node, event, ids, inside}) =>
              `- ${node.title}${inside ? `と中の${inside}件` : ''}: ${event.happened} ${event.source.type === 'screen' ? '本人が画面で消した。戻せるのは本人だけ（設定の「消したもの」）' : `${event.by}（${formatSource(event)}）。戻すなら void で ids: ${JSON.stringify(ids)}`}`,
          ),
          20,
        ),
      ]
    : [];
}
/**
 * 消した時に、中身と前後がどうなったかを知らせる。
 * @param {!core.State} state 消す前の状態。
 * @param {!Array<!core.LedgerEvent>} events
 * @return {!Array<string>}
 */
function listDropEffects(state, events) {
  const dropped = events.filter(
    (e) => e.kind === 'drop' && e.certainty !== 'guess',
  );
  const names = (ids) =>
    ids.map((id) => `「${core.getTitle(state, id)}」`).join('、');
  return dropped.flatMap((event) => {
    if (!find(state, event.item)) {
      return [];
    }
    const {before, after} = core.describeDrop(state, event.item);
    const left = core
      .getChildren(state, event.item)
      .filter((n) => !dropped.some((d) => d.item === n.id)).length;
    return [
      left && `中の${left}件は残り、外に出た`,
      before.length &&
        after.length &&
        `${names(before)}の次は${names(after)}になる`,
    ]
      .filter(Boolean)
      .map((text) => `- ${getTitle(state, event)}を消した: ${text}`);
  });
}
/** 本人が「1つずつ見る」を選んでいる間、look の頭に付ける文。 */
const EASE_NOTE =
  '本人は今、画面を「1つずつ見る」にしている。伝えるのは1件だけ。';
/** その間、聞かれるまで出さない欄。 */
const QUIET_PARTS = ['stale', 'check'];
const ROW_LABELS = {on: '予定', by: '締切', block: '使えない', goal: 'ゴール'};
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
 * @param {!core.State} state
 * @param {!core.View} summary
 * @param {string} start
 * @param {number} span
 * @return {!Array<string>}
 */
function renderFrame(state, summary, start, span) {
  const frame = core.buildFrame(state, start, span, summary);
  const out = [];
  const put = (name, xs) => {
    if (xs.length) {
      out.push(`■${name}`, ...xs.map((x) => `- ${x}`));
    }
  };
  if (span > 14) {
    const weeks = new Map();
    for (const x of frame.bars) {
      const w = core.addDays(
        core.getDatePart(x.to),
        -((new Date(core.getDatePart(x.to)).getUTCDay() + 6) % 7),
      );
      weeks.set(w, [...(weeks.get(w) ?? []), x]);
    }
    out.push(
      `${frame.day}〜${frame.last}（${span}日間）。日付のあるもの${frame.bars.filter((x) => !core.isGoal(x.node)).length}件${frame.beyond ? `、この先の締切${frame.beyond}件` : ''}`,
    );
    for (const [w, xs] of weeks) {
      put(
        `${core.formatMonthDay(w)}の週`,
        xs.map(
          (x) =>
            `${formatDateTime(x.to)} ${core.isGoal(x.node) ? 'ゴール' : x.soft ? '候補' : x.node.by ? '締切' : '予定'} ${x.node.title}${formatId(x.node)}${core.isGoal(x.node) ? '' : formatAssigneeNote(state, x.node)} ${formatRemaining(x)}`,
        ),
      );
    }
    put(
      '使えない時間と、効く範囲',
      summary.limits
        .filter(
          (l) =>
            l.node.weekly ||
            l.node.on.some(
              (d) =>
                core.getDatePart(d) >= frame.day &&
                core.getDatePart(d) <= frame.last,
            ),
        )
        .map((l) => renderLimit(l)),
    );
  } else {
    put(
      span > 1
        ? `日ごと（${frame.day}〜${frame.last}）`
        : `${core.formatMonthDay(frame.day)}の予定と締切`,
      frame.days.flatMap((dayFrame) => [
        ...dayFrame.rows.map(
          (r) =>
            `${span > 1 ? `${core.formatMonthDay(dayFrame.date)} ` : ''}${r.time ? `${r.time} ` : ''}${ROW_LABELS[r.what]} ${r.node.title}${formatId(r.node)}${['block', 'goal'].includes(r.what) ? '' : formatAssigneeNote(state, r.node)}`,
        ),
        ...(dayFrame.mins
          ? [
              `${core.formatMonthDay(dayFrame.date)} 本人の予定は合わせて${formatMinutes(dayFrame.mins)}（終わりの時刻があるものだけ）`,
            ]
          : []),
        ...dayFrame.over.map(
          ([a, b]) =>
            `${core.formatMonthDay(dayFrame.date)} 重なり: ${a.title}／${b.title}`,
        ),
      ]),
    );
  }
  put(
    'この枠に締切がかかっていて、今できること',
    frame.work.map(
      (x) =>
        `${x.node.title}${formatId(x.node)}${formatAssigneeNote(state, x.node)} ${x.why}`,
    ),
  );
  put('ほかの人の番', frame.theirs.map(renderTheirs));
  put(
    '担当が決まっていない',
    frame.unset.map((x) => `${x.node.title}${formatId(x.node)} ${x.why}`),
  );
  put(
    '待ち（この枠にかかるもの）',
    frame.waits.map(
      (w) =>
        `${w.who} ${w.days}日 ${w.node.title}${formatId(w.node)}${formatUntil(w.node)}`,
    ),
  );
  put(
    '決めること（決めるのは本人）',
    frame.decide.map((x) => `${x.node.title}${formatId(x.node)} ${x.text}`),
  );
  if (!frame.days.length && out.length < 2) {
    out.push('この枠にかかるものはありません。');
  }
  out.push(
    `枠の外: 待ち${frame.rest.waits}件、確かめること${frame.rest.asks}件`,
  );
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
 * @param {*} limit
 * @return {string}
 */
const renderLimit = (limit) =>
  `${limit.node.title}${formatId(limit.node)} ${[limit.node.on.length && daysText(limit.node.on), limit.node.weekly && core.formatWeekly(limit.node.weekly)].filter(Boolean).join('、') || '日は未記入'}。効く範囲は${limit.scope}${
    limit.hits.length
      ? `。影響: ${limit.hits
          .slice(0, 5)
          .map(
            (x) =>
              `「${x.node.title}」${formatDateTime(x.to)}まで使える日 ${x.free}/${x.all}日`,
          )
          .join('、')}`
      : ''
  }`;
/**
 * look で返す欄を並べる。
 * @param {!core.State} state
 * @param {!core.View} summary
 * @param {?Set<string>} scope
 * @return {!Array<!Array<*>>} 番号、見出し、中身、行の作り方、件数の上限。
 */
function listSections(state, summary, scope) {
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
      summary.now,
      (x) =>
        `${x.node.title}${formatPlace(state, x.node)}${formatId(x.node)}${core.getAssignee(state, x.node).text === state.me.show ? '' : formatAssigneeNote(state, x.node)} ${x.why}`,
      10,
    ],
    [
      'theirs',
      'ほかの人の番（本人の作業ではない）',
      summary.theirs,
      renderTheirs,
      10,
    ],
    [
      'unset',
      '担当が決まっていない（まだ動けないものも入れた全部）',
      summary.unset,
      (x) =>
        `${x.node.title}${formatPlace(state, x.node)}${formatId(x.node)} ${x.why}`,
      10,
    ],
    [
      'wait',
      `待ち（待つ相手、日数。${core.LIMIT_DAYS.wait}日以上は長い）`,
      summary.waits,
      (x) =>
        `${x.who} ${x.days}日 ${x.node.title}${formatId(x.node)}${core.getAssignee(state, x.node).text ? formatAssigneeNote(state, x.node) : ''}${formatUntil(x.node)}`,
      40,
    ],
    [
      'clash',
      '決まった予定が同じ日',
      summary.clash,
      (x) => `${x.date} ${x.items.map((n) => n.title).join('／')}`,
      20,
    ],
    [
      'clash',
      '予定と候補が同じ日',
      summary.soft,
      (x) =>
        `${x.date} 予定 ${x.on.map((n) => n.title).join('／')}　候補 ${x.maybe.map((n) => n.title).join('／')}`,
      10,
    ],
    [
      'due',
      '締切が同じ日',
      summary.dues,
      (x) => `${x.date} ${x.items.map((n) => n.title).join('／')}`,
      10,
    ],
    [
      'fork',
      '分かれ目（決めるのは本人）',
      summary.forks,
      (x) =>
        `${x.node.title}${formatId(x.node)} ${x.options.map((o) => `${o.name}→${o.to.join('、')}`).join(' ／ ')}`,
      10,
    ],
    [
      'goal',
      'ゴール（終わった時の状態。作業ではないので、件数に入れない。手前が全部終わると、自分でたどり着く）',
      state.nodes
        .filter(
          (n) =>
            core.isGoal(n) &&
            !core.isClosed(state, n) &&
            (!scope || scope.has(n.id)),
        )
        .sort((a, b) => (a.by || '9').localeCompare(b.by || '9')),
      (goal) => {
        const before = core
          .listBefore(state, goal)
          .filter((k) => !core.isClosed(state, k));
        return `${goal.title}${formatId(goal)} ${goal.by ? `${formatDateTime(goal.by)}まで` : 'いつまでかは未記入'}。${
          before.length
            ? `すぐ手前は「${before
                .slice(0, 3)
                .map((k) => k.title)
                .join('」「')}」${before.length > 3 ? 'ほか' : ''}`
            : '手前の用事がつながっていない'
        }`;
      },
      10,
    ],
    [
      'source',
      '大きな流れ（本人が頭の使い方で分けた、いちばん外の区切り。用事ではない）',
      scope ? [] : state.nodes.filter(core.isSource),
      (n) =>
        `${n.title}${formatId(n)} 中に${core.listOpenInside(state, n.id).length}件`,
      10,
    ],
    [
      'habit',
      '習慣',
      summary.habits,
      (x) =>
        `${x.node.title}${formatId(x.node)} ${x.did ? '今日やった' : '今日はまだ'}`,
      15,
    ],
    [
      'block',
      '使えない時間と、効く範囲',
      summary.limits.filter(
        ({node: n}) =>
          n.weekly ||
          !n.on.length ||
          core.getDatePart(n.on.at(-1)) >= summary.day,
      ),
      renderLimit,
      15,
    ],
    [
      'stale',
      `古い項目（${core.LIMIT_DAYS.stale}日以上）`,
      summary.stale,
      (x) =>
        `${x.days}日 ${x.node.title}${formatId(x.node)} 最後は${say(state, x.node.last)}（${formatSource(x.node.last)}）`,
      10,
    ],
    [
      'ask',
      '確かめること（推測。状態には入っていない）',
      summary.asks,
      (e) => {
        const {goal, parts} = core.readQuestion(state, e);
        const together = [
          goal && `対のゴール「${goal.data.title}」`,
          ...parts.filter((x) => x.kind !== 'link').map((x) => say(state, x)),
        ].filter(Boolean);
        const isLone =
          e.data.kind === 'goal' && !parts.some((x) => x.kind === 'link');
        return `${e.kind === 'make' ? '' : `${getTitle(state, e)}: `}${say(state, e)}（${formatSource(e)}）［推測 ${e.id}］${together.length ? `。1回の答えで一緒に決まる: ${together.join('、')}` : ''}${isLone ? `。${LONE_GOAL_HINT}` : ''}`;
      },
      10,
    ],
    [
      'ask',
      '中が全部終わった。これで終わりか本人に聞く',
      summary.check,
      (n) => `${n.title}${formatId(n)}`,
      10,
    ],
    [
      'check',
      '点検',
      summary.found.filter((f) => !seen.has(f.title)),
      (f) => `${f.title}: ${f.text}`,
      12,
    ],
    [
      'recent',
      '最近積んだ出来事',
      [...state.all]
        .reverse()
        .filter((e) => !core.isLook(e) && (!scope || scope.has(e.item))),
      (e) =>
        `${e.happened} ${getTitle(state, e)} ${say(state, e)}（${formatSource(e)}）${state.dead.has(e.id) ? '※打ち消した' : ''}`,
      8,
    ],
  ];
  return rows;
}
/**
 * 項目の状態を1行にする。
 * @param {!core.State} state
 * @param {!core.View} summary
 * @param {!core.Node} node
 * @return {string}
 */
const summarizeItem = (state, summary, node) =>
  [
    core.describeStatus(node, summary.statuses.get(node.id)),
    node.kind === 'wait' &&
      !node.done &&
      `${node.who || '相手は未記入'} ${core.countWaitingDays(state, node, summary.day)}日${formatUntil(node)}`,
    !['block', 'goal', 'source'].includes(node.kind) &&
      (core.getAssignee(state, node).text || core.isUnset(state, node)) &&
      formatAssignee(state, node),
    node.by && `${formatDateTime(node.by)}まで`,
    node.on.length &&
      `${daysText(node.on)}${node.kind === 'block' ? '' : 'に決まり'}`,
    node.weekly && core.formatWeekly(node.weekly),
    node.maybe.length && `候補 ${node.maybe.map(spanText).join('か')}`,
    node.top && '最優先',
    node.result && `${node.result}に決まった`,
  ]
    .filter(Boolean)
    .join('、');
/**
 * 入れ物の中を、字下げした一覧にする。
 * @param {!core.State} state
 * @param {!core.View} summary
 * @param {?core.Node} root
 * @return {!Array<string>}
 */
const renderOutline = (state, summary, root) => {
  const out = [];
  const walk = (n, d) => {
    out.push(
      `${'  '.repeat(d)}- ${n.title}${formatId(n)} ${summarizeItem(state, summary, n)}`,
    );
    core.getChildren(state, n.id).forEach((k) => walk(k, d + 1));
  };
  (root ? [root] : state.nodes.filter((n) => !n.in)).forEach((n) => walk(n, 0));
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
 * @param {!core.State} state
 * @return {string}
 */
const renderNameWarning = (state) => {
  const names = state.me.set
    ? []
    : [
        ...new Set(
          state.nodes
            .flatMap((n) => core.splitOwners(n.owner))
            .filter((o) => o !== '本人' && o !== '未定'),
        ),
      ];
  return names.length
    ? `※本人の名前が決まっていない。担当に ${names.slice(0, 6).join('、')} がいて、今は全員をほかの人とみなしている。本人に、見せる名前を聞いて me で決める`
    : '';
};
/** 背景のない推測について、Museに伝える文。 */
const LONE_GOAL_HINT =
  '用事とつながっていない。本人に別々に2回答えさせないよう、change の link を certainty: guess で、用事からこのゴールへ引く';
const WHY_HINT =
  '背景（why）がない。なぜ聞くのかが、本人に分からない。起きた事実を、日付と一緒に足す';
/**
 * 項目の背景を、起きた日の順に並べる。
 * @param {!core.State} state
 * @param {string} item
 * @return {!Array<string>}
 */
const renderBackground = (state, item) => {
  const lines = core.listBackground(state, item);
  return lines.length
    ? [
        '■背景（起きた事実。日付順）',
        ...lines.map((x) => `- ${x.date} ${x.text}（${x.author}）`),
      ]
    : [];
};
/** いつまでかのないゴールについて、Museに伝える文。 */
const GOAL_DAY_HINT =
  'いつまでにかが書いていない。本人の言葉にあれば by で足す。なければ、話のついでに1度だけ聞く';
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
 * @param {!core.State} state
 * @param {*} reference
 * @return {{node?: !core.Node, bad?: string}}
 */
function resolveItem(state, reference) {
  if (typeof reference !== 'string') {
    return {bad: '項目を指定してください。'};
  }
  const node = find(state, reference);
  if (node) {
    return {node};
  }
  const name = core.unifyNames(state.names, reference.trim());
  const normalized = normalizeName(name);
  const same =
    [
      (n) => n.title === name,
      (n) => n.made.data.as === reference,
      (n) =>
        normalized.length > 1 && normalizeName(n.title).includes(normalized),
    ]
      .map((f) => state.nodes.filter(f))
      .find((xs) => xs.length) ?? [];
  return same.length === 1
    ? {node: same[0]}
    : {
        bad: same.length
          ? `「${reference}」は${same.length}件あります。番号で指してください: ${same.map((n) => `${n.title}${formatPlace(state, n)}${formatId(n)}`).join('、')}`
          : `「${reference}」が見つかりません。look の find で探してください。`,
      };
}
/**
 * まだ本人が答えていない推測の項目を、番号か名前で探す。
 * @param {!core.State} state
 * @param {*} reference
 * @return {!core.LedgerEvent|undefined}
 */
const findAsked = (state, reference) =>
  core.findGuessedItem(state, reference) ??
  state.guesses.find(
    (e) =>
      e.kind === 'make' &&
      [e.id, e.data.title, e.data.as].includes(String(reference).trim()),
  );

/**
 * 今の状態を文章で返す。
 * @param {!core.State} state
 * @param {*=} request
 * @param {number=} now
 * @return {{ok: boolean, text: string}}
 */
export function look(state, request = {}, now = Date.now()) {
  currentNames = state.names;
  const day = core.getToday(now);
  const head = `${day}（${'日月火水木金土'[new Date(day).getUTCDay()]}）　seen ${state.seq}　項目${state.nodes.length}件`;
  const refuse = (m) => ({ok: false, text: m});
  if (request.item) {
    const target = resolveItem(state, request.item);
    if (target.bad) {
      return refuse(target.bad);
    }
    const node = target.node;
    const summary = core.buildView(state, day);
    const names = (xs) => xs.map((x) => `${x.title}${formatId(x)}`).join('、');
    const links = (f) =>
      state.links
        .filter((l) => l[f] === node.id)
        .map(
          (l) =>
            `${find(state, l[f === 'from' ? 'to' : 'from']).title}${l.when ? `（${l.when}の時）` : ''}`,
        )
        .join('、');
    const due = core.findNearestDue(state, node, day);
    const hist = state.all.filter((e) => e.item === node.id).reverse();
    return {
      ok: true,
      text: [
        head,
        `■${node.title}${formatId(node)}`,
        summarizeItem(state, summary, node),
        core.getAncestors(state, node.id).length &&
          `入っている所: ${names(core.getAncestors(state, node.id))}`,
        core.getChildren(state, node.id).length &&
          `中: ${names(core.getChildren(state, node.id))}`,
        links('to') && `手前: ${links('to')}`,
        links('from') && `次: ${links('from')}`,
        due &&
          due.node !== node &&
          `先の締切: ${due.node.title} ${formatDateTime(due.date)}`,
        node.size && `所要: ${node.size[0]}〜${node.size[1]}日`,
        `最後に確かめた日: ${node.checked ? `${node.checked.happened.slice(0, 10)}（${formatSource(node.checked)}）` : `記録なし（情報は${core.countIdleDays(node, day)}日前）`}`,
        ...renderBackground(state, node.id),
        node.note && `■本人のメモ\n${node.note}`,
        `■出来事 ${hist.length}件（新しく積んだ順）`,
        ...truncateList(
          hist.map(
            (e) =>
              `- ${e.happened} ${say(state, e)}（${formatSource(e)}${e.source.quote ? `「${e.source.quote}」` : ''}）［${e.id}］${state.dead.has(e.id) ? '※打ち消した' : state.late.has(e.id) ? '※もっと新しい出来事があり、今の状態は変えていない' : e.certainty === 'guess' ? '※推測' : ''}`,
          ),
          60,
        ),
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }
  if (request.find) {
    const query = core
      .unifyNames(state.names, String(request.find))
      .toLowerCase();
    const summary = core.buildView(state, day);
    const hit = state.nodes.filter((n) =>
      [n.title, n.who, n.owner].some((t) => t.toLowerCase().includes(query)),
    );
    return {
      ok: true,
      text: [
        head,
        `■「${request.find}」 ${hit.length}件`,
        ...truncateList(
          hit.map(
            (n) =>
              `- ${n.title}${formatPlace(state, n)}${formatId(n)} ${summarizeItem(state, summary, n)}`,
          ),
          40,
        ),
        ...listDroppedLines(state, query),
      ].join('\n'),
    };
  }
  let root = null;
  if (request.within) {
    const p = resolveItem(state, request.within);
    if (p.bad) {
      return refuse(p.bad);
    }
    root = p.node;
  }
  if (request.part && !Object.hasOwn(PARTS, request.part)) {
    return refuse(`part は ${Object.keys(PARTS).join('、')} のどれかです。`);
  }
  const scopedSummary = core.buildView(state, day, root?.id);
  const scope =
    root &&
    new Set([root.id, ...core.getDescendants(state, root.id).map((n) => n.id)]);
  const out = [head];
  if (state.ease.on) {
    out.push(EASE_NOTE);
  }
  const spans = {today: 1, week: 7, month: 30};
  if (request.from && !core.isDate(request.from)) {
    return refuse('from は 2027-01-04 の形で書いてください。');
  }
  if (
    request.days !== undefined &&
    !(
      Number.isInteger(request.days) &&
      request.days >= 1 &&
      request.days <= 800
    )
  ) {
    return refuse('days は1〜800です。');
  }
  if (
    spans[request.part] ||
    request.part === 'until' ||
    request.days ||
    request.from
  ) {
    const start = request.from || day;
    const span =
      request.days ||
      spans[request.part] ||
      (request.part === 'until'
        ? Math.max(
            1,
            core.getHorizonDays(state, day) - core.countDaysBetween(day, start),
          )
        : 7);
    return {
      ok: true,
      text: [
        head,
        state.ease.on && EASE_NOTE,
        renderNameWarning(state),
        ...renderFrame(state, scopedSummary, start, span),
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }
  if (renderNameWarning(state)) {
    out.push(renderNameWarning(state));
  }
  if (request.part === 'items' || (root && !request.part)) {
    out.push(
      `■${root ? `「${root.title}」の中` : '項目の一覧'}`,
      ...truncateList(renderOutline(state, scopedSummary, root), 250),
    );
  }
  for (const [key, name, rows, toLine, max] of listSections(
    state,
    scopedSummary,
    scope,
  )) {
    if (state.ease.on && !request.part && QUIET_PARTS.includes(key)) {
      continue;
    }
    if (request.part ? request.part === key : rows.length) {
      const most = request.part ? 200 : max;
      out.push(
        `■${name} ${rows.length}件`,
        ...rows.slice(0, most).map((x) => `- ${toLine(x)}`),
      );
      if (rows.length > most) {
        out.push(
          `- ほか${rows.length - most}件は省いた。${request.part ? 'within で絞る' : `part: "${key}" で全部読める`}`,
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
 * @param {*} value
 * @return {!Array<string>}
 */
const expandDates = (value) => {
  const [first, last, extra] = String(value).split('..');
  if (
    extra !== undefined ||
    !core.isDate(first) ||
    !core.isDate(last) ||
    first > last ||
    core.countDaysBetween(first, last) > 100
  ) {
    return [/-\d\d:\d\d$/.test(value) ? value : toJapanTime(value)];
  }
  return Array.from({length: core.countDaysBetween(first, last) + 1}, (_, i) =>
    core.addDays(first, i),
  );
};
/**
 * Museの書き方を、積む出来事の形に直す。
 * @param {!core.State} state
 * @param {!Array<*>} list
 * @return {{ops?: !Array<*>, bad?: string}}
 */
function parseEvents(state, list) {
  const made = new Map();
  const ops = [];
  for (const [index, x] of list.entries()) {
    if (x?.what === 'make') {
      const twin = state.nodes.find(
        (n) =>
          n.title === String(x.title ?? '').trim() &&
          !core.isClosed(state, n) &&
          (n.in ?? null) ===
            (x.in ? (resolveItem(state, x.in).node?.id ?? null) : null),
      );
      if (
        twin &&
        !(x.in && list.some((y) => y.what === 'make' && y.item === x.in))
      ) {
        return {
          bad: `${index + 1}件目: 同じ場所に「${twin.title}」${formatId(twin)}がもうあります。同じものなら、それを変えてください。別のものなら、違いの分かる名前にしてください。`,
        };
      }
      const asked = state.guesses.find(
        (e) =>
          e.kind === 'make' && e.data.title === String(x.title ?? '').trim(),
      );
      if (asked) {
        return {
          bad: `${index + 1}件目: 「${asked.data.title}」は、もう「確かめること」にあります。本人に確かめたら、settle で of: "${asked.id}" に答えてください。`,
        };
      }
      const nid = core.createId('m');
      made.set(nid, x);
      if (x.item) {
        if (made.has(x.item)) {
          return {
            bad: `${index + 1}件目: 仮の番号「${x.item}」が2回使われています。`,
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
      : ((p) => {
          const id = p.node?.id ?? findAsked(state, v)?.item;
          return id ? {id} : p;
        })(resolveItem(state, v));
  for (const [index, x] of list.entries()) {
    // 作る時に日付も書いてくることがある。黙って捨てずに、締切や決まった日として積む
    if (x.what === 'make' && /^\d{4}-\d/.test(x.by ?? '')) {
      return {
        bad: `${index + 1}件目: by は、だれが言ったかです。締切は day に書いてください。`,
      };
    }
    const operation = {
      kind: x.what,
      happened: toJapanTime(x.happened),
      by: x.by,
      certainty: x.certainty,
      data: {},
    };
    const data = operation.data;
    const miss = (m) => ({bad: `${index + 1}件目: ${m}`});
    if (x.what === 'make') {
      operation.item = x.nid;
    } else if (!['void', 'settle', 'me', 'person'].includes(x.what)) {
      const r = ref(x.item);
      if (r.bad) {
        return miss(r.bad);
      }
      operation.item = r.id;
    }
    if (x.what === 'move' || x.what === 'make') {
      data.in = null;
      if (x.in) {
        const r = ref(x.in);
        if (r.bad) {
          return miss(r.bad);
        }
        data.in = r.id;
      }
    }
    if (x.what === 'link' || x.what === 'unlink') {
      const r = ref(x.to);
      if (r.bad) {
        return miss(r.bad);
      }
      data.to = r.id;
      if (x.when) {
        data.when = x.when;
      }
    }
    if (x.what === 'make' || x.what === 'name') {
      data.title =
        typeof x.title === 'string' ? x.title.replace(/\s+/g, ' ').trim() : '';
    }
    if (x.what === 'make' || x.what === 'type') {
      data.kind = x.kind ?? (x.what === 'make' ? 'task' : undefined);
    }
    if (x.what === 'make' && x.owner !== undefined) {
      data.owner = x.owner;
    }
    if (x.what === 'me' || x.what === 'person') {
      data.show = x.title ?? '';
      data.names = x.names ?? [];
    }
    if (x.what === 'make' && x.item) {
      data.as = String(x.item);
    }
    if (x.what === 'until') {
      data.day = toJapanTime(x.day ?? '');
      data.then = x.then ?? '';
    }
    if (x.what === 'weekly') {
      const [from = '', to = ''] = (x.time ?? '').split('-');
      Object.assign(data, {
        week: x.week ? [...x.week].map((c) => '日月火水木金土'.indexOf(c)) : [],
        from,
        to,
      });
    }
    if (
      ['make', 'type', 'owner', 'ask'].includes(x.what) &&
      x.who !== undefined
    ) {
      data.who = x.who;
    }
    if (x.what === 'by') {
      data.day = toJapanTime(x.day ?? '');
    }
    if (x.what === 'on') {
      data.days = (x.days ?? (x.day ? [x.day] : [])).flatMap(expandDates);
    }
    if (x.what === 'maybe') {
      data.spans = (x.spans ?? []).map((t) => parseDateRange(String(t)));
    }
    if (x.what === 'why') {
      data.text = String(x.text ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      // 推測の項目に付ける背景も、起きた事実
      operation.certainty ??= 'record';
    }
    if (x.what === 'top') {
      data.yes = x.yes ?? true;
    }
    if (x.what === 'size') {
      data.days = x.range ?? null;
    }
    if (x.what === 'decide') {
      data.result = x.result;
    }
    if (x.what === 'drop' && x.deep) {
      data.deep = true;
    }
    if (x.what === 'settle') {
      data.of = x.of;
      data.ok = x.ok;
      if (x.ok === false && x.text) {
        data.why = x.text;
      }
      operation.item = state.guesses.find((e) => e.id === x.of)?.item ?? null;
    }
    if (x.what === 'void') {
      data.ids = x.ids;
      const es = state.all.filter((e) => (x.ids ?? []).includes(e.id));
      operation.item = es[0]?.item ?? null;
      if (es.some((e) => e.source.type === 'screen')) {
        return miss(
          '本人が画面でしたことは、打ち消せません。新しい出来事を積んでください。',
        );
      }
    }
    ops.push(operation);
    if (x.what === 'make' && x.day) {
      ops.push({...operation, kind: 'by', data: {day: toJapanTime(x.day)}});
    }
    if (x.what === 'make' && x.days?.length) {
      ops.push({
        ...operation,
        kind: 'on',
        data: {days: x.days.flatMap(expandDates)},
      });
    }
  }
  return {ops};
}

/**
 * 中身から短い印を作る。返事が途中で切れて、同じ中身が送り直された時に見分ける。
 * @param {*} value
 * @return {string}
 */
const fingerprint = (value) => {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (const c of JSON.stringify(value)) {
    const k = c.codePointAt(0);
    high = Math.imul(high ^ k, 2654435761);
    low = Math.imul(low ^ k, 1597334677);
  }
  return (
    ((high ^ (low >>> 16)) >>> 0).toString(36) +
    ((low ^ (high >>> 13)) >>> 0).toString(36)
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
 * @param {!core.State} state
 * @param {!Array<!core.LedgerEvent>} events
 * @return {!Array<string>}
 */
function listHints(state, events) {
  const out = [];
  const goals = events
    .filter(
      (e) => (e.kind === 'make' || e.kind === 'type') && e.data.kind === 'goal',
    )
    .map((e) => find(state, e.item))
    .filter((n) => n && core.isGoal(n) && !core.isClosed(state, n));
  for (const goal of new Set(goals)) {
    if (!goal.by) {
      out.push(`- 「${goal.title}」: ${GOAL_DAY_HINT}`);
    }
    if (!core.listBefore(state, goal).length) {
      out.push(
        `- 「${goal.title}」: 手前の用事がつながっていない。このままでは、たどり着いたと分からない。link で用事からつなぐ`,
      );
    }
  }
  for (const event of events) {
    if (event.kind === 'make' || event.kind === 'name') {
      const node = find(state, event.item);
      if (!node) {
        continue;
      }
      if (
        /[（(][^）)]*(未払|未定|未確認|時点|年内|停止|まで|\d+\/\d+|問題)[^）)]*[）)]/.test(
          node.title,
        )
      ) {
        out.push(
          `- 「${node.title}」: 題名に状態や日付が入っている。by、until、check などの置き場所がある`,
        );
      }
      if (
        event.kind === 'make' &&
        node.kind === 'task' &&
        core.getAssignee(state, node).side === 'unset' &&
        !core.getChildren(state, node.id).length &&
        !node.owner
      ) {
        out.push(
          `- 「${node.title}」: 担当の記録がない。「担当が決まっていない」に並ぶ`,
        );
      }
      const {from, side, text} = core.getAssignee(state, node);
      if (event.kind === 'make' && node.kind === 'task' && from) {
        if (side === 'theirs') {
          out.push(
            `- 「${node.title}」: 担当を書いていないので、入れ物「${from.title}」の${text}の担当になる。本人が受け取るものなら、owner を「本人」にする`,
          );
        }
      }
    }
  }
  return out.length ? ['気づいたこと', ...truncateList(out, 12)] : [];
}
/**
 * 引用と日付が違って見える所を、Museに読み直してもらう文。人の画面には出さない。
 * 文の意味までは読めず、間違うことがあるため。
 * @param {!core.State} state
 * @param {!Array<!core.LedgerEvent>} events
 * @return {!Array<string>}
 */
const listQuoteGaps = (state, events) =>
  events
    .map((e) => ({e, gap: core.findQuoteGap(e, events)}))
    .filter(({gap}) => gap)
    .map(
      ({e, gap}) =>
        `読み直してください: 「${core.findItem(state, e.item)?.title ?? '項目'}」の引用は${gap}、積んだのは「${say(state, e)}」。違っていれば直し、合っていればそのままで構いません。`,
    );
/**
 * Museの変更を確かめて、積む出来事を作る。保存は呼び出し側がする。
 * @param {!Array<!core.LedgerEvent>} events
 * @param {!core.State} state
 * @param {*} request
 * @param {number=} now
 * @return {{ok: boolean, text: string, save?: ?Array<!core.LedgerEvent>}}
 */
export function change(events, state, request, now = Date.now()) {
  currentNames = state.names;
  const refuse = (m) => ({ok: false, text: m});
  const day = core.getToday(now);
  if (!Number.isInteger(request.seen)) {
    return refuse(
      '積んでいません。seen がありません。look の1行目にある番号を付けてください。',
    );
  }
  if (
    request.batch !== undefined &&
    !/^[A-Za-z0-9_-]{4,30}$/.test(request.batch)
  ) {
    return refuse('積んでいません。batch は、英数字と - _ で4〜30文字です。');
  }
  const body = [
    request.events,
    request.source?.type,
    request.source?.ref,
    request.source?.quote,
    request.certainty,
    request.happened,
  ];
  const batch = request.batch
    ? `${request.batch}--${fingerprint(body)}`
    : `b${fingerprint([...body, request.seen])}`;
  const old = state.all.filter((e) =>
    request.batch ? isSameBatch(e.batch, request.batch) : e.batch === batch,
  );
  if (old.length && old[0].batch !== batch) {
    return refuse(
      `積んでいません。batch "${request.batch}" は、別の中身でもう使っています。新しい変更には、新しい batch を付けてください。`,
    );
  }
  if (old.length) {
    return {
      ok: true,
      text: [
        old.every((e) => state.dead.has(e.id))
          ? 'この変更は前に届いて積み、その後に取り消してあります。今回は何も積んでいません。もう一度積むなら、look の新しい seen と、別の batch で送ってください。'
          : `この変更は、前に届いてもう積んであります（${old.length}件）。今回は何も増やしていません。取り消すなら undo に batch: "${batch}"。`,
        ...truncateList(
          old.map((e) => `- ${getTitle(state, e)}: ${say(state, e)}`),
          30,
        ),
        `seen ${state.seq}`,
      ].join('\n'),
    };
  }
  if (request.seen > state.seq) {
    return refuse(
      '積んでいません。seen が今の番号より先です。look を読み直してください。',
    );
  }
  if (request.source?.type === 'screen' || request.source?.type === 'import') {
    return refuse(
      '積んでいません。画面操作と取り込みの出典は、Museからは付けられません。',
    );
  }
  const parsed = parseEvents(
    state,
    (request.events ?? []).map((x) => ({...x})),
  );
  if (parsed.bad) {
    return refuse(`積んでいません。${parsed.bad}`);
  }
  const got = core.addEvents(
    events,
    parsed.ops,
    {
      by: 'Muse',
      certainty: request.certainty,
      happened: toJapanTime(request.happened),
      source: {
        type: request.source?.type,
        ref: request.source?.ref,
        ...(request.source?.quote ? {quote: request.source.quote} : {}),
      },
    },
    {now, batch, start: state},
  );
  if (!got.ok) {
    return refuse(got.message);
  }
  const hit = core.findConflictingEdits(state, got.events, request.seen);
  if (hit.length) {
    return refuse(
      `積んでいません。読んだ後に、本人が画面で同じ所を変えています: ${hit.map((e) => `${find(state, e.item)?.title ?? '項目'}（${say(state, e)}、${e.happened}）`).join('、')}。look で読み直してから、必要な分だけ積んでください。今の番号は ${state.seq} です。`,
    );
  }
  const nextState = got.state;
  const was = core.buildView(state, day).statuses;
  const statuses = core.buildView(nextState, day).statuses;
  const name = (i) =>
    find(nextState, i)?.title ?? getTitle(nextState, {item: i});
  const lines = got.events.map(
    (e) =>
      `- ${name(e.item)}: ${say(nextState, e)}${e.certainty === 'guess' ? '（推測なので状態は変えず、「確かめること」に入る）' : nextState.late.has(e.id) ? '（もっと新しい出来事が既にあるので、記録には残るが、今の状態は変わらない）' : ''}`,
  );
  const moved = nextState.nodes
    .filter((n) => was.get(n.id) !== statuses.get(n.id))
    .map(
      (n) =>
        `- ${n.title}${formatId(n)}: ${was.has(n.id) ? `${core.describeStatus(n, was.get(n.id))} → ` : '新しい項目、'}${core.describeStatus(n, statuses.get(n.id))}`,
    );
  const text = [
    request.try
      ? '試しただけで、保存していません。'
      : `積みました（${got.events.length}件）。取り消すなら undo に batch: "${batch}"。`,
    ...truncateList(lines, 30),
    ...(moved.length
      ? ['状態が変わる項目', ...truncateList(moved, 30)]
      : ['状態が変わる項目はありません。']),
    ...listDropEffects(state, got.events),
    ...listHints(nextState, got.events),
    ...listQuoteGaps(nextState, got.events),
    `seen ${request.try ? state.seq : nextState.seq}`,
  ].join('\n');
  return {ok: true, text, save: request.try ? null : got.events};
}

/**
 * 題を比べる時の形。空白、記号、字の幅の違いを無視する。
 * @param {string} title
 * @return {string}
 */
const toTitleKey = (title) =>
  String(title)
    .normalize('NFKC')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .toLowerCase();
/**
 * 新しいタスクを足す。先に読まなくてよく、要るのは題だけ。保存は呼び出し側がする。
 * 送り直しや二重登録は題で見分けて、足さずに知らせる。
 * @param {!Array<!core.LedgerEvent>} events
 * @param {!core.State} state
 * @param {{items: !Array<*>, said?: string}} request
 * @param {number=} now
 * @return {{ok: boolean, text: string, save?: ?Array<!core.LedgerEvent>}}
 */
export function add(events, state, request, now = Date.now()) {
  currentNames = state.names;
  const names = listNames(state);
  const open = state.nodes.filter((n) => !core.isClosed(state, n));
  const known = new Map([
    ...open.map((n) => /** @type {const} */ ([toTitleKey(n.title), n.title])),
    ...state.guesses
      .filter((e) => e.kind === 'make')
      .map(
        (e) => /** @type {const} */ ([toTitleKey(e.data.title), e.data.title]),
      ),
  ]);
  const dropped = core
    .listDropped(state)
    .filter(({event}) => event.source.type === 'screen');
  const skipped = [];
  const notes = [];
  const list = [];
  /** 題から、同じ呼び出しの中で付けた仮の番号へ。 */
  const drafts = new Map();
  /** つなぐもの。先のゴールが後ろに書いてあってもよいように、最後に積む。 */
  const wires = [];
  for (const [index, x] of (request.items ?? []).entries()) {
    const title = String(x.title ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const key = toTitleKey(title);
    if (known.has(key)) {
      if (x.for) {
        wires.push({from: known.get(key), to: x.for, isGuess: x.guess});
      }
      skipped.push(`- 「${known.get(key)}」は、もうあります。`);
      continue;
    }
    const close = [...known].find(
      ([other]) =>
        Math.min(other.length, key.length) >= 4 &&
        (other.includes(key) || key.includes(other)),
    );
    if (close) {
      notes.push(
        `- 「${title}」は、前からある「${close[1]}」と似ています。同じものなら undo してください。`,
      );
    }
    const old = dropped.find(({node}) => toTitleKey(node.title) === key);
    if (old) {
      notes.push(
        `- 「${title}」は、本人が${core.formatMonthDay(old.event.happened)}に消したものと同じ名前です。本人が今また言ったのでなければ undo してください。`,
      );
    }
    const refused = state.all.findLast(
      (e) =>
        e.kind === 'settle' &&
        !e.data.ok &&
        !state.dead.has(e.id) &&
        toTitleKey(makeOf(state, e.item) ?? '') === key,
    );
    if (refused) {
      notes.push(
        `- 「${title}」は、本人が${core.formatMonthDay(refused.happened)}に「違う」と答えたものと同じ名前です${refused.data.why ? `（理由: ${refused.data.why}）` : ''}。本人が今また言ったのでなければ undo してください。`,
      );
    }
    known.set(key, title);
    const written = String(x.who ?? '').trim();
    // 前からある人なら、書き方をそろえる。同じ人が2人に分かれない
    const who = findSamePerson(names, written) ?? written;
    const item = `add-${index}`;
    const certainty = x.guess ? 'guess' : undefined;
    drafts.set(key, {item, isGuess: x.guess});
    if (x.for) {
      wires.push({from: title, to: x.for, isGuess: x.guess});
    }
    if (x.goal && !x.by) {
      notes.push(`- 「${title}」: ${GOAL_DAY_HINT}`);
    }
    list.push({
      what: 'make',
      item,
      title,
      kind: x.goal ? 'goal' : x.waiting ? 'wait' : 'task',
      ...(x.goal ? {} : {owner: '本人'}),
      ...(who && !x.goal ? {who} : {}),
      ...(x.in ? {in: x.in} : {}),
      certainty,
    });
    if (x.by) {
      list.push({what: 'by', item, day: x.by, certainty});
    }
    if (x.on) {
      list.push({what: 'on', item, days: [x.on], certainty});
    }
    for (const {day, text, by} of x.why ?? []) {
      list.push({
        what: 'why',
        item,
        text,
        happened: day,
        by,
        certainty: by === '本人' ? 'said' : 'record',
      });
    }
    if (!x.why?.length && x.guess) {
      notes.push(`- 「${title}」: ${WHY_HINT}`);
    }
  }
  for (const {from, to, isGuess} of wires) {
    const [start, end] = [from, to].map(
      (name) =>
        drafts.get(toTitleKey(name)) ?? {
          item: name,
          node: resolveItem(state, name).node,
          isGuess: !resolveItem(state, name).node && !!findAsked(state, name),
        },
    );
    if (start.isGuess || end.isGuess || isGuess) {
      // 推測どうしのつながりも推測として残す。項目への答えで、一緒に決まる
      list.push({
        what: 'link',
        item: start.item,
        to: end.item,
        certainty: 'guess',
      });
    } else if (
      !state.links.some(
        (l) => l.from === start.node?.id && l.to === end.node?.id,
      )
    ) {
      list.push({what: 'link', item: start.item, to: end.item});
    }
  }
  if (!list.length) {
    return {
      ok: true,
      text: ['足したものはありません。', ...skipped].join('\n'),
      save: null,
    };
  }
  const time = core.getTimestamp(now);
  const result = change(
    events,
    state,
    {
      events: list,
      source: {
        type: 'chat',
        ref: `Museとの会話 ${time.replace('T', ' ')}`,
        ...(request.said ? {quote: request.said} : {}),
      },
      certainty: 'said',
      happened: time,
      seen: state.seq,
    },
    now,
  );
  if (!result.ok || !result.save) {
    return result;
  }
  const made = result.save.filter((e) => e.kind === 'make');
  const lines = made.map((event) => {
    const {title, who, kind} = event.data;
    const dates = result.save
      .filter((d) => d.item === event.item && ['by', 'on'].includes(d.kind))
      .map((d) =>
        d.kind === 'by'
          ? `${core.formatDateTime(d.data.day)}まで`
          : core.formatDates(d.data.days),
      );
    return `- ${[
      title,
      kind === 'goal' && 'ゴール',
      who && (kind === 'wait' ? `${who}を待っている` : `${who}のこと`),
      ...dates,
      event.certainty === 'guess' && '推測なので「確かめること」へ',
    ]
      .filter(Boolean)
      .join('。')}`;
  });
  return {
    ok: true,
    save: result.save,
    text: [
      `足しました（${made.length}件）。違っていたら undo に batch: "${result.save[0].batch}"。`,
      ...lines,
      ...result.save
        .filter((e) => e.kind === 'link' && e.certainty !== 'guess')
        .map((e) => {
          const next = core.buildState([...events, ...result.save]);
          return `- つないだ: 「${getTitle(next, e)}」→「${find(next, e.data.to).title}」`;
        }),
      ...skipped,
      ...notes,
    ].join('\n'),
  };
}

/**
 * Museの直前の変更を打ち消す出来事を作る。保存は呼び出し側がする。
 * @param {!Array<!core.LedgerEvent>} events
 * @param {!core.State} state
 * @param {*=} request
 * @param {number=} now
 * @return {{ok: boolean, text: string, save?: ?Array<!core.LedgerEvent>}}
 */
export function undo(events, state, request = {}, now = Date.now()) {
  if (request.batch) {
    const es = state.all.filter((e) => isSameBatch(e.batch, request.batch));
    if (es.length && es.every((e) => state.dead.has(e.id))) {
      return {ok: true, text: 'その変更は、もう取り消してあります。'};
    }
  }
  const target = core.findUndoTarget(state, 'muse');
  if (!target.ok) {
    return {ok: false, text: target.message};
  }
  if (request.batch && !isSameBatch(target.batch, request.batch)) {
    return {
      ok: false,
      text: `戻していません。直前の変更は "${target.batch}"（${say(state, target.last)}）で、指定と違います。`,
    };
  }
  const got = core.addEvents(
    events,
    [{kind: 'void', item: target.last.item, data: {ids: target.ids}}],
    {
      by: 'Muse',
      certainty: 'record',
      happened: core.getTimestamp(now),
      source: {type: 'chat', ref: 'undo'},
    },
    {now, start: state},
  );
  return got.ok
    ? {
        ok: true,
        save: got.events,
        text: `直前の変更（${target.ids.length}件）を打ち消しました。記録には両方残ります。\n${state.all
          .filter((e) => target.ids.includes(e.id))
          .slice(0, 20)
          .map((e) => `- ${getTitle(state, e)}: ${say(state, e)}`)
          .join('\n')}\nseen ${got.state.seq}`,
      }
    : {ok: false, text: got.message};
}
