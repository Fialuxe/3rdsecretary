import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../web/core.js';
import {createCare, isUnusual, linkPhones} from '../web/care.js';
import {buildPath, layoutPath, listGoals, traceStop} from '../web/path.js';
import {
  CARD,
  PERSON,
  findPerson,
  groupByPerson,
  layoutPeople,
  listLikely,
  listNames,
  findSamePerson,
  readNames,
} from '../web/people.js';
import {readLine} from '../web/quick.js';
import {add, look, change, undo} from '../worker/muse.js';
import {
  TEST_NOW,
  TEST_DAY,
  TEST_SOURCE,
  daysAgo,
  createLargeBook,
  createBook,
} from './data.js';
const find = (b, id) => core.findItem(b.s, id);
const day = (n) => core.addDays(TEST_DAY, n);
const screen = {
  by: '本人',
  certainty: 'said',
  source: {type: 'screen', ref: '画面操作'},
  happened: `${TEST_DAY}T11:00`,
};
const said = (book, request) =>
  change(
    book.ev,
    book.s,
    {
      source: {type: 'mail', ref: '試験のメール'},
      certainty: 'record',
      happened: TEST_DAY,
      seen: book.s.seq,
      ...request,
    },
    TEST_NOW,
  );

/* ---------- 受け入れ確認 ---------- */
test('受け入れ1: 返信済みは待ちに残らず、後から届いた古い催促でも戻らない', () => {
  const book = createBook([
    ['r', {kind: 'wait', at: daysAgo(9), ask: {who: '甲さん'}}],
  ]);
  assert.equal(core.buildView(book.s, TEST_DAY).waits[0].days, 9);
  book.put([{kind: 'reply', item: 'r'}], {by: '甲さん', happened: daysAgo(1)});
  assert.equal(core.buildView(book.s, TEST_DAY).waits.length, 0);
  book.put([{kind: 'ask', item: 'r', data: {who: '甲さん'}}], {
    happened: daysAgo(4),
  });
  assert.equal(core.buildView(book.s, TEST_DAY).waits.length, 0);
  assert.ok(book.s.late.has(book.ev.at(-1).id));
});
test('受け入れ2、3: 候補と決める作業が両方見え、候補は前の作業の締切にならない', () => {
  const book = createBook(
    [
      ['pick'],
      [
        'go',
        {
          maybe: {
            spans: [
              [day(2), day(2)],
              [day(10), ''],
            ],
          },
        },
      ],
    ],
    [['pick', 'go']],
  );
  assert.equal(core.findNearestDue(book.s, find(book, 'pick'), TEST_DAY), null);
  const text = look(book.s, {}, TEST_NOW).text;
  assert.match(text, /pick［pick］ 日付も印もない/);
  assert.match(text, /「go」の候補は12\/28か1\/5以降/);
  book.put([{kind: 'on', item: 'go', data: {days: [day(2)]}}]);
  assert.equal(
    core.findNearestDue(book.s, find(book, 'pick'), TEST_DAY).date,
    day(2),
  );
  assert.deepEqual(find(book, 'go').maybe, []);
});
test('受け入れ4: 道を決めると、通らなかった道が合流から外れる', () => {
  const book = createBook(
    [
      ['p'],
      ['j', {in: 'p'}],
      ['a', {in: 'p'}],
      ['a2', {in: 'p'}],
      ['b', {in: 'p'}],
      ['m', {in: 'p'}],
    ],
    [
      ['j', 'a', '続ける'],
      ['j', 'b', '抜ける'],
      ['a', 'a2'],
      ['a2', 'm'],
      ['b', 'm'],
    ],
  );
  assert.deepEqual(['a', 'b', 'm'].map(book.st), ['rest', 'rest', 'rest']);
  for (const ops of [
    [{kind: 'done', item: 'j'}],
    [{kind: 'decide', item: 'j', data: {result: 'やめる'}}],
  ]) {
    assert.equal(
      core.addEvents(book.ev, ops, TEST_SOURCE, {now: TEST_NOW}).ok,
      false,
    );
  }
  book.put([{kind: 'decide', item: 'j', data: {result: '抜ける'}}]);
  assert.deepEqual(['a', 'a2', 'b', 'm'].map(book.st), [
    'off',
    'off',
    'ready',
    'rest',
  ]);
  book.put([{kind: 'done', item: 'b'}]);
  assert.equal(book.st('m'), 'ready');
  book.put([{kind: 'done', item: 'm'}]);
  assert.equal(book.st('p'), 'check');
});
test('受け入れ5: 習慣は今日やっても、日本の明日には戻る', () => {
  const b = createBook([['h', {kind: 'habit', done: true}]]);
  const next = core.getToday(Date.parse('2026-12-26T15:01:00Z'));
  assert.equal(b.ev.at(-1).kind, 'did');
  assert.equal(core.buildView(b.s, TEST_DAY).habits[0].did, true);
  assert.equal(next, '2026-12-27');
  assert.equal(core.buildView(b.s, next).habits[0].did, false);
});
test('受け入れ7: 本人とMuseが同時に変えても消えない。同じ所なら断り、何が変わったかを返す', () => {
  const book = createBook([['x']]);
  const seen = book.s.seq;
  book.put([{kind: 'by', item: 'x', data: {day: day(5)}}], screen);
  const refused = said(book, {
    seen,
    events: [{what: 'by', item: 'x', day: day(9)}],
  });
  assert.equal(refused.ok, false);
  assert.match(refused.text, /締切を12\/31にした/);
  const accepted = said(book, {
    seen,
    events: [{what: 'owner', item: 'x', who: '乙さん'}],
  });
  assert.ok(accepted.ok);
  const state = core.buildState([...book.ev, ...accepted.save]);
  const node = core.findItem(state, 'x');
  assert.deepEqual([node.by, node.owner], [day(5), '乙さん']);
});
test('受け入れ8: 200件でも、別に書いた単純な計算と3つの答えが同じで、読む量は決めた内に収まる', () => {
  const events = createLargeBook(200);
  const state = core.buildState(events);
  const summary = core.buildView(state, TEST_DAY);
  const expected = {};
  assert.equal(state.nodes.length, 200);
  for (const event of events) {
    const entry = (expected[event.item] ??= {pre: [], next: []});
    const data = event.data;
    if (event.kind === 'make') {
      Object.assign(entry, data);
    }
    if (event.kind === 'on') {
      entry.on = data.days[0];
    }
    if (event.kind === 'by') {
      entry.by = data.day;
    }
    if (event.kind === 'done') {
      entry.done = 1;
    }
    if (event.kind === 'ask') {
      Object.assign(entry, {since: event.happened, who: data.who});
    }
  }
  for (const e of events) {
    if (e.kind === 'link') {
      expected[e.data.to].pre.push(e.item);
      expected[e.item].next.push(e.data.to);
    }
  }
  const held = (o) =>
    o.pre.some(
      (p) => !expected[p].done && !['habit', 'wish'].includes(expected[p].kind),
    );
  const all = Object.values(expected);
  assert.deepEqual(
    summary.waits.map((w) => `${w.who}${w.days}${w.node.title}`).sort(),
    all
      .filter((o) => o.kind === 'wait' && !held(o))
      .map(
        (o) => `${o.who}${core.countDaysBetween(o.since, TEST_DAY)}${o.title}`,
      )
      .sort(),
  );
  const visiting = {};
  for (const o of all) {
    if (o.on && !o.done) {
      (visiting[o.on] ??= []).push(o.title);
    }
  }
  assert.deepEqual(
    summary.clash.map((c) => [c.date, c.items.map((n) => n.title).sort()]),
    Object.entries(visiting)
      .filter(([, l]) => l.length > 1)
      .map(([d, l]) => [d, l.sort()])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  );
  const due = (itemId) => {
    let best;
    const visit = (itemId) => {
      const entry = expected[itemId];
      if (entry.done || ['habit', 'wish'].includes(entry.kind)) {
        return;
      }
      for (const d of [entry.on, entry.by]) {
        if (d && (!best || d < best)) {
          best = d;
        }
      }
      entry.next.forEach(visit);
    };
    visit(itemId);
    return best;
  };
  const want = Object.keys(expected)
    .filter(
      (k) =>
        expected[k].kind === 'task' &&
        !expected[k].done &&
        !held(expected[k]) &&
        !(expected[k].on > TEST_DAY),
    )
    .map((k) => {
      const d = due(k);
      const left = d ? core.countDaysBetween(TEST_DAY, d) : 1e6;
      return [left <= 3 ? 0 : d ? 2 : 3, left];
    })
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  assert.equal(summary.now.length, want.length);
  assert.deepEqual(
    summary.now.map((x) => [x.rank, x.due?.left ?? 1e6]),
    want,
  );
  const size = look(state, {}, TEST_NOW).text.length;
  console.log(`# 200件の look: ${size}字`);
  assert.ok(size < 12000);
});

/* ---------- 出来事の決まり ---------- */
test('出典、確かさ、起きた時刻が無いか未来なら、1件も積まない', () => {
  const book = createBook([['x']]);
  const event = [{what: 'done', item: 'x'}];
  for (const request of [
    {source: {type: 'mail', ref: ''}},
    {source: undefined},
    {certainty: undefined},
    {happened: undefined},
    {happened: day(1)},
    {happened: `${TEST_DAY}T23:59`},
    {happened: '12/25'},
    {seen: undefined},
    {seen: 99},
    {source: {type: 'screen', ref: 'x'}},
  ]) {
    assert.equal(
      said(book, {events: event, ...request}).ok,
      false,
      JSON.stringify(request),
    );
  }
  const result = said(book, {
    events: [...event, {what: 'by', item: 'x', day: '2027-02-30'}],
  });
  assert.equal(result.ok, false);
  assert.equal(result.save, undefined);
  assert.match(result.text, /2件目/);
});
test('推測は状態を変えず、確かめることに並ぶ。そうなら積まれ、違えば消える', () => {
  const book = createBook([['x']]);
  const result = said(book, {
    certainty: 'guess',
    events: [{what: 'done', item: 'x'}],
  });
  assert.ok(result.ok);
  const state = core.buildState([...book.ev, ...result.save]);
  assert.equal(
    core.getStatus(state, core.findItem(state, 'x'), TEST_DAY),
    'ready',
  );
  assert.equal(core.buildView(state, TEST_DAY).asks.length, 1);
  const guessId = state.guesses[0].id;
  const events = [...book.ev, ...result.save];
  const yes = core.addEvents(
    events,
    [{kind: 'settle', item: 'x', data: {of: guessId, ok: true}}],
    screen,
    {now: TEST_NOW},
  ).state;
  assert.deepEqual(
    [core.findItem(yes, 'x').done, yes.guesses.length],
    [true, 0],
  );
  const refused = core.addEvents(
    events,
    [{kind: 'settle', item: 'x', data: {of: guessId, ok: false}}],
    screen,
    {now: TEST_NOW},
  ).state;
  assert.deepEqual(
    [core.findItem(refused, 'x').done, refused.guesses.length],
    [false, 0],
  );
});
test('間違いは消さずに打ち消す。打ち消しも打ち消せる。履歴には全部残る', () => {
  const b = createBook([['x', {done: true}]]);
  const id = b.ev.at(-1).id;
  b.put([{kind: 'void', item: 'x', data: {ids: [id]}}]);
  assert.equal(b.st('x'), 'ready');
  b.put([{kind: 'void', item: 'x', data: {ids: [b.ev.at(-1).id]}}]);
  assert.equal(b.st('x'), 'done');
  assert.equal(b.ev.length, 4);
});
test('戻す: 直前のMuseの変更だけを打ち消す。本人が画面で変えた後は断る', () => {
  const book = createBook([['x'], ['y']]);
  const result = said(book, {events: [{what: 'done', item: 'x'}]});
  const events = [...book.ev, ...result.save];
  const batch = result.save[0].batch;
  const undone = undo(events, core.buildState(events), {batch}, TEST_NOW);
  const after = core.buildState([...events, ...undone.save]);
  assert.equal(core.findItem(after, 'x').done, false);
  assert.equal(
    undo([...events, ...undone.save], after, {batch}, TEST_NOW).save,
    undefined,
  ); // 送り直しても2つ戻らない
  const mine = core.addEvents(
    events,
    [{kind: 'top', item: 'y', data: {yes: true}}],
    screen,
    {now: TEST_NOW},
  ).events;
  const refused = undo(
    [...events, ...mine],
    core.buildState([...events, ...mine]),
    {},
    TEST_NOW,
  );
  assert.equal(refused.ok, false);
  assert.match(refused.text, /「y」最優先の印を付けた/);
  const summary = said(createBook([['x']]), {
    events: [{what: 'void', ids: ['nai']}],
  });
  assert.equal(summary.ok, false);
});
test('試す: 保存せず、何が変わるかだけを返す', () => {
  const b = createBook([['a'], ['b']], [['a', 'b']]);
  const r = said(b, {try: true, events: [{what: 'done', item: 'a'}]});
  assert.equal(r.save, null);
  assert.match(r.text, /保存していません/);
  assert.match(r.text, /b［b］: まだ先 → 今できる/);
});
test('Museの書き方: 仮の番号、名前での指定、同じ項目の二重作りの防止', () => {
  const book = createBook([['paper']]);
  const result = said(book, {
    events: [
      {what: 'make', item: 't1', title: '図を直す', in: 'paper'},
      {what: 'make', item: 't2', title: '送る', in: 'paper'},
      {what: 'link', item: 't1', to: 't2'},
      {what: 'maybe', item: 't2', spans: ['2026-12-28', '2027-01-05..']},
    ],
  });
  assert.ok(result.ok, result.text);
  const state = core.buildState([...book.ev, ...result.save]);
  const node = state.nodes.find((n) => n.title === '送る');
  assert.deepEqual(node.maybe, [
    ['2026-12-28', '2026-12-28'],
    ['2027-01-05', ''],
  ]);
  assert.equal(state.links.length, 1);
  assert.equal(core.findItem(state, node.in).title, 'paper');
  const again = change(
    [...book.ev, ...result.save],
    state,
    {
      source: {type: 'mail', ref: 'x'},
      certainty: 'record',
      happened: TEST_DAY,
      seen: state.seq,
      events: [{what: 'make', title: '送る', in: 'paper'}],
    },
    TEST_NOW,
  );
  assert.equal(again.ok, false);
  assert.match(again.text, /もうあります/);
  for (const spans of [
    ['1/5以降'],
    ['..'],
    ['2027-01-08..2027-01-05'],
    ['2027-01-05..x'],
  ]) {
    assert.equal(
      said(book, {events: [{what: 'maybe', item: 'paper', spans}]}).ok,
      false,
    );
  }
});
test('look の絞り込み: 1件の履歴に出典と後から届いた印が出る', () => {
  const book = createBook([['p'], ['x', {in: 'p'}], ['y']]);
  book.put([{kind: 'check', item: 'x'}]);
  assert.match(
    look(book.s, {item: 'x'}, TEST_NOW).text,
    /最後に確かめた日: 2026-12-26（Muse・記録・メール「試験のメール」）/,
  );
  assert.ok(!look(book.s, {within: 'p'}, TEST_NOW).text.includes('y［y］'));
  assert.match(look(book.s, {find: 'y'}, TEST_NOW).text, /y［y］/);
  assert.equal(look(book.s, {item: 'nai'}, TEST_NOW).ok, false);
  for (const part of ['now', 'wait', 'items', 'recent']) {
    assert.ok(look(book.s, {part}, TEST_NOW).ok);
  }
});

/* ---------- 使ってみて足したもの（2026-12-26） ---------- */
const applyChange = (b, a) => {
  const r = said(b, a);
  assert.ok(r.ok, r.text);
  const ev = [...b.ev, ...(r.save ?? [])];
  return {ev, s: core.buildState(ev), r};
};
test('送り直し: 同じ中身は2度積まない。番号を付ければ seen が変わっても見分け、別の中身なら断る', () => {
  const book = createBook([['x']]);
  const request = {events: [{what: 'make', title: '新しい'}], seen: book.s.seq};
  const one = applyChange(book, request);
  const two = said(one, request);
  assert.ok(two.ok);
  assert.equal(two.save, undefined);
  assert.match(two.text, /もう積んであります/);
  const keyed = {events: [{what: 'done', item: 'x'}], batch: 'muse-0001'};
  const later = applyChange(one, keyed);
  const again = said(later, keyed);
  assert.equal(again.save, undefined);
  assert.ok(again.ok);
  assert.equal(
    said(later, {...keyed, events: [{what: 'check', item: 'x'}]}).ok,
    false,
  );
  const undone = undo(later.ev, later.s, {batch: 'muse-0001'}, TEST_NOW);
  assert.ok(undone.ok, undone.text);
  const after = [...later.ev, ...undone.save];
  assert.match(
    said({ev: after, s: core.buildState(after)}, keyed).text,
    /その後に取り消して/,
  );
  assert.equal(said(book, {...keyed, batch: 'あ'}).ok, false);
});
test('推測の項目: 確かめることに並び、項目にはならない。そうなら項目になり、違えば消える', () => {
  const book = createBook([['p']]);
  const guessed = applyChange(book, {
    certainty: 'guess',
    events: [{what: 'make', title: '宮沢の候補', in: 'p'}],
  });
  const guessId = guessed.s.guesses[0].id;
  assert.equal(guessed.s.nodes.length, 1);
  assert.match(
    look(guessed.s, {}, TEST_NOW).text,
    /「宮沢の候補」という項目を作る/,
  );
  assert.equal(core.buildView(guessed.s, TEST_DAY, 'p').asks.length, 1);
  assert.equal(
    said(guessed, {events: [{what: 'make', title: '宮沢の候補'}]}).ok,
    false,
  );
  assert.equal(
    said(guessed, {
      certainty: 'guess',
      events: [{what: 'settle', of: guessId, ok: true}],
    }).ok,
    false,
  );
  const yes = applyChange(guessed, {
    events: [{what: 'settle', of: guessId, ok: true}],
  }).s;
  assert.deepEqual(
    [yes.nodes.at(-1).title, yes.nodes.at(-1).in, yes.guesses.length],
    ['宮沢の候補', 'p', 0],
  );
  const state = applyChange(guessed, {
    events: [{what: 'settle', of: guessId, ok: false}],
  }).s;
  assert.deepEqual([state.nodes.length, state.guesses.length], [1, 0]);
  const targetState = applyChange(book, {
    events: [
      {what: 'make', item: 't', title: '撮影'},
      {what: 'on', item: 't', day: day(9), certainty: 'guess'},
    ],
  }).s;
  assert.equal(
    core.getStatus(targetState, targetState.nodes.at(-1), TEST_DAY),
    'unset',
  );
  assert.equal(targetState.guesses.length, 1);
});
test('締切の時刻: 日本時間で持ち、時差付きは直す。残り日数や重なりは日で見る', () => {
  const book = createBook([['x'], ['y', {by: {day: '2027-01-11'}}]]);
  const {s: state} = applyChange(book, {
    events: [{what: 'by', item: 'x', day: '2027-01-10T23:59+01:00'}],
  });
  assert.equal(core.findItem(state, 'x').by, '2027-01-11T07:59');
  assert.match(look(state, {}, TEST_NOW).text, /x［x］ 1\/11 07:59まで/);
  assert.equal(core.buildView(state, TEST_DAY).dues[0].items.length, 2);
  assert.equal(
    core.findNearestDue(state, core.findItem(state, 'x'), TEST_DAY).left,
    16,
  );
  const text = applyChange(book, {
    events: [{what: 'on', item: 'x', day: `${TEST_DAY}T16:00`}],
  }).s;
  assert.equal(
    core.getStatus(text, core.findItem(text, 'x'), TEST_DAY),
    'ready',
  );
  for (const d of ['2027-01-11T25:00', '2027-01-11T10:00-09:00x']) {
    assert.equal(
      said(book, {events: [{what: 'by', item: 'x', day: d}]}).ok,
      false,
    );
  }
  assert.equal(
    said(book, {
      events: [{what: 'on', item: 'x', day: '2027-01-11T17:00-16:00'}],
    }).ok,
    false,
  );
});
test('使えない時間: やることに並ばず、次を止めず、重なる予定だけを知らせる', () => {
  const book = createBook([
    ['x', {on: {days: ['2027-02-03']}}],
    ['y', {on: {days: ['2027-01-02T11:00']}}],
    ['z', {on: {days: ['2027-01-02T13:00']}}],
    ['w'],
  ]);
  const {s: state} = applyChange(book, {
    events: [
      {what: 'make', item: 'a', title: '不在', kind: 'block'},
      {what: 'on', item: 'a', days: ['2027-02-01..2027-02-07']},
      {what: 'make', item: 'c', title: '買い物', kind: 'block'},
      {what: 'weekly', item: 'c', week: '土', time: '10:00-12:00'},
    ],
  });
  const summary = core.buildView(state, TEST_DAY);
  assert.ok(!summary.now.some((x) => x.node.kind === 'block'));
  assert.ok(summary.now.some((x) => x.node.id === 'w'));
  assert.deepEqual(
    summary.found
      .filter((f) => f.title === '使えない時間に予定')
      .map((f) => f.node.id),
    ['x', 'y'],
  );
  assert.match(look(state, {}, TEST_NOW).text, /不在［[\w-]+］ 2\/1〜2\/7/);
  assert.match(look(state, {}, TEST_NOW).text, /毎週土 10:00-12:00/);
  assert.equal(
    said(book, {events: [{what: 'weekly', item: 'w', week: '土'}]}).ok,
    false,
  );
  assert.equal(
    said(book, {
      events: [
        {what: 'make', item: 'c', title: 'c', kind: 'block'},
        {what: 'weekly', item: 'c', week: 'x'},
      ],
    }).ok,
    false,
  );
});
test('入れ物の最優先は、中の並びを変えず、理由にだけ出る', () => {
  const summary = core.buildView(
    createBook([
      ['p', {top: {yes: true}}],
      ['a', {in: 'p'}],
      ['b', {by: {day: day(20)}}],
      ['c', {top: {yes: true}}],
    ]).s,
    TEST_DAY,
  );
  assert.deepEqual(
    summary.now.map((x) => x.node.id),
    ['c', 'b', 'a'],
  );
  assert.match(summary.now[2].why, /最優先の「p」の中/);
});
test('間に作業がない: 2日以内の隣り合う予定では出さない', () => {
  const node = (data) =>
    core
      .buildView(
        createBook(
          [
            ['a', {by: {day: day(1)}}],
            ['b', {on: {days: [day(1 + data)]}}],
          ],
          [['a', 'b']],
        ).s,
        TEST_DAY,
      )
      .found.filter((f) => f.title === '間に作業がない').length;
  assert.deepEqual([1, 2, 3, 4, 8].map(node), [0, 0, 1, 1, 1]);
  const book = createBook(
    [
      ['a', {by: {day: day(1)}}],
      ['b', {on: {days: [day(9)]}}],
      ['off', {kind: 'block', on: {days: [2, 3, 4, 5, 6].map(day)}}],
    ],
    [['a', 'b']],
  );
  const isFound = (s) =>
    core.buildView(s, TEST_DAY).found.some((f) => f.title === '間に作業がない');
  assert.equal(isFound(book.s), true);
  book.put([
    {kind: 'on', item: 'off', data: {days: [2, 3, 4, 5, 6, 7].map(day)}},
  ]);
  assert.equal(isFound(book.s), false);
});
test('待ち: いつまで待つか、来なければどうするか、担当が見える。その日が来たら知らせる', () => {
  const book = createBook([
    [
      'w',
      {kind: 'wait', who: '甲さん', at: daysAgo(9), owner: {who: '乙さん'}},
    ],
    ['x'],
  ]);
  const onDay = (d) =>
    applyChange(book, {
      events: [{what: 'until', item: 'w', day: d, then: '電話する'}],
    }).s;
  assert.match(
    look(onDay(day(2)), {part: 'wait'}, TEST_NOW).text,
    /甲さん 9日 w［w］（担当 乙さん）。12\/28まで待つ、来なければ「電話する」/,
  );
  assert.deepEqual(
    [day(2), TEST_DAY].map((d) =>
      core
        .buildView(onDay(d), TEST_DAY)
        .found.filter((f) => /待/.test(f.title))
        .map((f) => f.title),
    ),
    [[], ['待つのを決め直す日']],
  );
  assert.equal(
    said(book, {events: [{what: 'until', item: 'x', day: TEST_DAY}]}).ok,
    false,
  );
});
test('名前の一部と、前の束の仮の番号で指せる。2つ以上当たれば選ばず聞き返す', () => {
  const book = applyChange(createBook([]), {
    events: [
      {what: 'make', item: 'amaze', title: 'A MAZE. に提出する'},
      {what: 'make', item: 't2', title: '提出の動画'},
    ],
  });
  const node = core.findItem(
    applyChange(book, {events: [{what: 'done', item: 'amaze'}]}).s,
    book.s.nodes[0].id,
  );
  assert.equal(node.done, true);
  assert.ok(
    applyChange(book, {events: [{what: 'done', item: '動画'}]}).s.nodes[1].done,
  );
  const refused = said(book, {events: [{what: 'done', item: '提出'}]});
  assert.equal(refused.ok, false);
  assert.match(refused.text, /2件あります/);
  assert.equal(said(book, {events: [{what: 'done', item: '画'}]}).ok, false);
});
test('今日と7日の枠: 重なり、待ち、決めることだけが、その枠の分だけ出る', () => {
  const book = applyChange(
    createBook([
      ['meet', {on: {days: [`${TEST_DAY}T16:00-17:00`]}}],
      ['talk', {on: {days: [`${TEST_DAY}T16:30`]}}],
      ['noon', {on: {days: [`${TEST_DAY}T12:00`]}}],
      ['send', {by: {day: day(5)}}],
      ['far', {by: {day: day(30)}}],
      ['maybe1', {maybe: {spans: [[day(3), day(3)]]}}],
      [
        'reply',
        {kind: 'wait', who: '甲さん', until: {day: day(4), then: '電話'}},
      ],
      ['idle', {kind: 'wait', who: '丁さん'}],
    ]),
    {
      events: [
        {what: 'make', item: 'r', title: '休憩', kind: 'block'},
        {
          what: 'weekly',
          item: 'r',
          week: '日月火水木金土',
          time: '16:00-16:15',
        },
      ],
    },
  );
  const data = core.buildFrame(book.s, TEST_DAY, 1);
  const waiting = core.buildFrame(book.s, TEST_DAY, 7);
  const names = (xs) =>
    xs
      .map((p) =>
        p
          .map((n) => n.title)
          .sort()
          .join(),
      )
      .sort();
  assert.deepEqual(names(data.days[0].over), ['meet,休憩', 'meet,talk'].sort());
  assert.deepEqual(
    [data.waits.length, data.decide.length, data.work.map((x) => x.node.id)],
    [0, 0, ['noon', 'meet', 'talk']],
  );
  assert.deepEqual(
    waiting.decide.map((x) => x.node.id).sort(),
    ['maybe1', 'reply'].sort(),
  );
  assert.deepEqual(
    [waiting.waits.map((x) => x.node.id), waiting.rest.waits],
    [['reply'], 1],
  );
  assert.ok(
    waiting.work.some((x) => x.node.id === 'send') &&
      !waiting.work.some((x) => x.node.id === 'far'),
  );
  assert.match(
    look(book.s, {part: 'today'}, TEST_NOW).text,
    /16:00-17:00 予定 meet/,
  );
  assert.ok(!look(book.s, {part: 'today'}, TEST_NOW).text.includes('send'));
  assert.match(look(book.s, {part: 'week'}, TEST_NOW).text, /12\/31 締切 send/);
});

test('担当: ほかの人の番と担当未定は、本人の今できることに混ざらない。入れ物の担当は引き継ぎ、書いてあればそれが勝つ', () => {
  const book = applyChange(createBook([]), {
    events: [
      {what: 'make', item: 'p', title: '企画', owner: '本人'},
      {what: 'make', item: 'a', title: '動画', in: 'p', owner: '甲さん'},
      {what: 'by', item: 'a', day: day(1)},
      {what: 'make', item: 'b', title: '判断', in: 'p'},
      {what: 'make', item: 'n', title: '下書き', in: 'p'},
      {what: 'make', item: 'c', title: '撮影', owner: '未定', in: 'p'},
      {what: 'make', item: 'd', title: '二人で', owner: '甲さん、本人'},
      {what: 'make', item: 'e', title: '誰か'},
      {what: 'link', item: 'a', to: 'b'},
    ],
  });
  const summary = core.buildView(book.s, TEST_DAY);
  const text = (xs) => xs.map((x) => x.node.title);
  assert.deepEqual(
    [text(summary.now), text(summary.theirs), text(summary.unset)],
    [['下書き', '二人で'], ['動画'], ['撮影', '誰か']],
  );
  const link = look(book.s, {}, TEST_NOW).text;
  assert.match(link, /甲さん: 動画［[\w-]+］ 12\/27まで。終わると「判断」へ/);
  assert.match(
    look(book.s, {find: '下書き'}, TEST_NOW).text,
    /担当 本人、「企画」から/,
  );
  assert.match(book.r.text, /「誰か」: 担当の記録がない/);
  assert.equal(
    core.buildView(
      createBook([
        ['q', {by: {day: TEST_DAY}, own: '甲さん'}],
        ['r', {by: {day: TEST_DAY}}],
      ]).s,
      TEST_DAY,
    ).dues.length,
    0,
  );
});
test('本人の名前: 決めると、担当、題名、履歴の表示が揃い、原文と検索は残る', () => {
  const book = applyChange(createBook([]), {
    events: [
      {what: 'make', item: 'a', title: 'Taroが動画を判断', owner: 'Taro'},
      {what: 'make', item: 'z', title: 'Tarotの本', owner: '甲さん'},
    ],
  });
  assert.equal(core.buildView(book.s, TEST_DAY).now.length, 0);
  assert.match(
    look(book.s, {}, TEST_NOW).text,
    /※本人の名前が決まっていない.*Taro、甲さん/,
  );
  const later = applyChange(book, {
    events: [{what: 'me', title: '太郎', names: ['Taro']}],
    certainty: 'said',
  });
  const node = later.s.nodes[0];
  assert.deepEqual(
    [
      node.title,
      node.owner,
      later.s.nodes[1].title,
      core.buildView(later.s, TEST_DAY).now.length,
    ],
    ['太郎が動画を判断', '太郎', 'Tarotの本', 1],
  );
  assert.equal(later.ev[0].data.title, 'Taroが動画を判断');
  assert.ok(
    applyChange(later, {events: [{what: 'done', item: 'Taroが動画を判断'}]}).s
      .nodes[0].done,
  );
  assert.ok(!/Taro(?!t)/.test(look(later.s, {item: node.id}, TEST_NOW).text));
  assert.equal(
    said(book, {
      events: [{what: 'me', title: '太郎', names: ['Taro']}],
      certainty: 'guess',
    }).ok,
    false,
  );
  assert.equal(
    core.buildView(
      applyChange(later, {events: [{what: 'make', title: '別', owner: '本人'}]})
        .s,
      TEST_DAY,
    ).now.length,
    2,
  );
  for (const names of [['(.*'], ['a+b\\'], ['太郎']]) {
    applyChange(book, {events: [{what: 'me', title: '太郎', names}]});
  }
});
test('人の名前: 1つの表示名に決めると、担当、待つ相手、題名、履歴、検索から、前の書き方が消える。原文は残り、戻せる', () => {
  const book = applyChange(createBook([]), {
    events: [
      {what: 'make', item: 'a', title: '動画を作る', owner: '甲野'},
      {
        what: 'make',
        item: 'b',
        title: '甲野 花子の返事',
        kind: 'wait',
        who: '甲野花子',
      },
      {
        what: 'make',
        item: 'c',
        title: '乙山と話す',
        owner: '乙山、甲野花子、甲野',
      },
      {what: 'make', item: 'd', title: '丙田さんの資料', owner: '本人'},
    ],
  });
  const later = applyChange(book, {
    events: [
      {what: 'person', title: '甲野', names: ['甲野花子', '花子']},
      {what: 'person', title: '丙多', names: ['丙田']},
    ],
    certainty: 'said',
  });
  assert.ok(later.r.ok, later.r.text);
  assert.deepEqual(
    later.s.nodes.map((n) => [n.title, n.who, n.owner]),
    [
      ['動画を作る', '', '甲野'],
      ['甲野の返事', '甲野', ''],
      ['乙山と話す', '', '乙山、甲野'],
      ['丙多さんの資料', '', '本人'],
    ],
  );
  assert.deepEqual(
    listNames(later.s).toSorted(),
    ['丙多さん', '乙山', '甲野'].toSorted(),
  );
  for (const node of later.s.nodes) {
    const shown = look(later.s, {item: node.id}, TEST_NOW).text;
    // 名前を決めた記録そのものは、項目の履歴に出ない
    assert.doesNotMatch(shown, /花子|丙田/, node.title);
  }
  assert.match(look(later.s, {find: '花子'}, TEST_NOW).text, /」 3件/);
  assert.equal(later.ev[1].data.who, '甲野花子');
  // もう一度決めると、前の決め方は引き継がれる
  const renamed = applyChange(later, {
    events: [{what: 'person', title: '甲野さん', names: ['甲野']}],
    certainty: 'said',
  });
  assert.equal(renamed.s.nodes[1].title, '甲野さんの返事');
  assert.equal(renamed.s.nodes[1].who, '甲野さん');
  // 間違えたら戻せる
  const undone = undo(later.ev, later.s, {}, TEST_NOW);
  assert.ok(undone.ok, undone.text);
  assert.equal(
    core.buildState([...later.ev, ...undone.save]).nodes[1].who,
    '甲野花子',
  );
  // 推測では決めない。本人の名前や、ほかの言葉の一部は変えない
  const refuse = (event, certainty = 'said') =>
    said(book, {events: [{what: 'person', ...event}], certainty}).ok;
  assert.equal(refuse({title: '甲野', names: ['甲野花子']}, 'guess'), false);
  assert.equal(refuse({title: '甲野', names: ['本人']}), false);
  const kana = applyChange(
    applyChange(createBook([]), {
      events: [
        {
          what: 'make',
          item: 'k',
          title: 'さくらんぼをさくらさんに送る',
          owner: '本人',
        },
      ],
    }),
    {
      events: [{what: 'person', title: '丁川', names: ['さくら']}],
      certainty: 'said',
    },
  );
  assert.equal(kana.s.nodes[0].title, 'さくらんぼを丁川さんに送る');
});
test('担当未定の件数: 一覧、担当が決まっていない欄、点検で同じになる。まだ動けないものも数える', () => {
  const book = createBook(
    [
      ['shoot', {own: '未定'}],
      ['submit', {own: ''}],
      ['draft'],
      ['review', {own: '未定'}],
      ['box', {own: ''}],
      ['inner', {in: 'box'}],
      ['reply', {own: '', kind: 'wait', who: '甲野'}],
    ],
    [['draft', 'review']],
  );
  const count = (request) =>
    look(book.s, request, TEST_NOW).text.match(/^- .*担当 未定/gm)?.length;
  assert.equal(count({part: 'items'}), 3);
  const text = look(book.s, {part: 'unset'}, TEST_NOW).text;
  assert.match(text, /■担当が決まっていない[^\n]* 3件/);
  assert.match(text, /review.*「draft」の後/);
});
test('担当の出どころ: 書かずに足して、入れ物の人の担当になる時は、Museに知らせる', () => {
  const book = applyChange(createBook([['videos', {own: '甲野'}]]), {
    events: [
      {what: 'make', item: 'x', title: '引き継ぎを受ける', in: 'videos'},
    ],
  });
  assert.match(
    book.r.text,
    /「引き継ぎを受ける」: 担当を書いていないので、入れ物「videos」の甲野の担当になる/,
  );
});
test('使えない時間の効く範囲: 線の先、入れ物の中、全部。締切までの使える日を、別の数え方と比べる', () => {
  const off = {kind: 'block', on: {days: [3, 4, 5].map(day)}};
  const items = [
    ['p'],
    ['x', {in: 'p', by: {day: day(9)}}],
    ['y', {by: {day: day(9)}}],
  ];
  const hit = (b) =>
    core
      .buildView(b.s, TEST_DAY)
      .limits[0].hits.map((h) => [h.node.id, h.free, h.all]);
  assert.deepEqual(hit(createBook([...items, ['o', off]])), [
    ['x', 7, 10],
    ['y', 7, 10],
  ]);
  assert.deepEqual(hit(createBook([...items, ['o', {...off, in: 'p'}]])), [
    ['x', 7, 10],
  ]);
  assert.deepEqual(hit(createBook([...items, ['o', off]], [['o', 'y']])), [
    ['y', 7, 10],
  ]);
  const node = core.buildView(
    createBook([
      ...items,
      ['o', {kind: 'block', on: {days: [TEST_DAY]}, in: 'p'}],
    ]).s,
    TEST_DAY,
  ).now;
  assert.match(node.at(-1).why, /今日は「o」で使えない/);
  assert.equal(node.at(-1).node.id, 'x');
});
test('時間の規模: 30日、いちばん遠い締切まで、来週へずらした枠', () => {
  const state = createBook(
    [
      ['a', {by: {day: day(2)}}],
      ['b', {by: {day: day(9)}}],
      ['c', {by: {day: day(20)}}],
      ['d', {by: {day: day(65)}}],
      ['a2', {on: {days: [day(3)]}}],
    ],
    [['b', 'c']],
  ).s;
  const onDay = (a) => look(state, a, TEST_NOW).text;
  const has = (t, ...xs) =>
    ['a', 'b', 'c', 'd'].filter((x) => t.includes(`［${x}］`)).join('') ===
    xs.join('');
  assert.equal(core.getHorizonDays(state, TEST_DAY), 66);
  assert.ok(has(onDay({part: 'week'}), 'a'));
  assert.ok(has(onDay({part: 'week', from: day(7)}), 'b'));
  assert.ok(has(onDay({part: 'month'}), 'a', 'b', 'c'));
  assert.match(onDay({part: 'month'}), /この先の締切1件/);
  assert.ok(has(onDay({part: 'until'}), 'a', 'b', 'c', 'd'));
  assert.match(onDay({part: 'until'}), /d［d］（担当 本人） あと65日/);
  assert.match(onDay({part: 'month'}), /c［c］.*あと20日、使える日 12\/12日/);
  for (const a of [{from: 'x'}, {days: 0}, {days: 9999}]) {
    assert.equal(look(state, a, TEST_NOW).ok, false);
  }
});
test('題名に状態や日付が入っていれば知らせ、古い情報は日数が出る', () => {
  const result = said(createBook([]), {
    events: [{what: 'make', title: '払う（未払い、12/16時点）', owner: '本人'}],
  });
  assert.match(result.text, /題名に状態や日付/);
  const book = createBook([['x', {at: daysAgo(10)}]]);
  assert.match(
    look(book.s, {}, TEST_NOW).text,
    /x［x］ 日付も印もない|10日前の情報/,
  );
  assert.match(
    look(book.s, {item: 'x'}, TEST_NOW).text,
    /記録なし（情報は10日前）/,
  );
  assert.ok(
    core
      .buildView(book.s, TEST_DAY)
      .found.some((f) => f.title === '確かめた記録がない'),
  );
  book.put([{kind: 'check', item: 'x'}]);
  assert.ok(!core.buildView(book.s, TEST_DAY).found.length);
});

/* ---------- 地図から引き継いだ判断 ---------- */
test('順番、入れ子、待ちの日数', () => {
  const book = createBook(
    [
      ['send', {at: daysAgo(9)}],
      ['back', {kind: 'wait', at: daysAgo(9)}],
      ['work', {at: daysAgo(9)}],
    ],
    [
      ['send', 'back'],
      ['back', 'work'],
    ],
  );
  assert.deepEqual(['send', 'back', 'work'].map(book.st), [
    'ready',
    'rest',
    'rest',
  ]);
  book.put([{kind: 'done', item: 'send'}], {happened: daysAgo(2)});
  assert.deepEqual(['back', 'work'].map(book.st), ['wait', 'rest']);
  assert.equal(core.buildView(book.s, TEST_DAY).waits[0].days, 2); // 相手の番になった日から
  book.put([{kind: 'reply', item: 'back'}]);
  assert.equal(book.st('work'), 'ready');
});
test('中が全部終わっても、包みは本人に聞く。中に続きが増えれば開き直す', () => {
  const book = createBook([['p'], ['a', {in: 'p', done: true}]]);
  assert.equal(book.st('p'), 'check');
  book.put([{kind: 'done', item: 'p'}]);
  assert.equal(book.st('p'), 'done');
  book.put([{kind: 'make', item: 'c', data: {title: '続き', in: 'p'}}]);
  assert.equal(book.st('p'), 'open');
  assert.equal(book.st('c'), 'ready');
  for (const kind of ['wish', 'habit']) {
    assert.equal(createBook([['p'], ['a', {in: 'p', kind}]]).st('p'), 'open');
  }
});
test('やめても前後の順番は残り、中身は外へ出る。中身ごともやめられる', () => {
  const book = createBook(
    [['a'], ['x'], ['b'], ['k', {in: 'x'}]],
    [
      ['a', 'x'],
      ['x', 'b'],
    ],
  );
  book.put([{kind: 'drop', item: 'x'}]);
  assert.equal(book.st('b'), 'rest');
  assert.deepEqual(
    book.s.links.map((l) => l.from + l.to),
    ['ab'],
  );
  assert.equal(find(book, 'k').in, null);
  const later = createBook([['x'], ['k', {in: 'x'}]]);
  later.put([{kind: 'drop', item: 'x', data: {deep: true}}]);
  assert.equal(later.s.nodes.length, 0);
});
test('消した項目: 終わった数に入らず、だれがいつ消したかが残り、後からでも元の場所と前後に戻せる', () => {
  const book = createBook(
    [['box'], ['a', {in: 'box'}], ['x', {in: 'box'}], ['b', {in: 'box'}]],
    [
      ['a', 'x'],
      ['x', 'b'],
    ],
  );
  const before = book.s;
  assert.deepEqual(core.describeDrop(before, 'x'), {
    inside: 0,
    before: ['a'],
    after: ['b'],
  });
  book.put([{kind: 'drop', item: 'x'}], screen);
  book.put([{kind: 'drop', item: 'box', data: {deep: true}}], screen);
  book.put([{kind: 'make', item: 'z', data: {title: 'z'}}], screen);
  assert.deepEqual(
    book.s.nodes.map((n) => n.id),
    ['z'],
  );
  const [box, x] = core.listDropped(book.s);
  assert.deepEqual(
    [box.node.title, box.inside, x.node.title, x.inside],
    ['box', 2, 'x', 0],
  );
  assert.equal(x.event.by, '本人');
  assert.equal(x.node.done, false);
  // 間にほかの変更があっても、新しい順でなくても戻せる
  for (const entry of [box, x]) {
    book.put(
      [{kind: 'void', item: entry.node.id, data: {ids: entry.ids}}],
      screen,
    );
  }
  const now = book.s;
  assert.deepEqual(core.listDropped(now), []);
  assert.equal(find(book, 'x').in, 'box');
  assert.deepEqual(
    now.links.map((l) => l.from + l.to),
    before.links.map((l) => l.from + l.to),
  );
});
test('消した項目を戻すと順番が輪になる時は、壊さずに断る', () => {
  const book = createBook([['p'], ['a'], ['x', {in: 'p'}]], [['a', 'x']]);
  book.put([{kind: 'drop', item: 'x'}]);
  const [{ids}] = core.listDropped(book.s);
  book.put([{kind: 'link', item: 'p', data: {to: 'a'}}]);
  const result = core.addEvents(
    book.ev,
    [{kind: 'void', item: 'x', data: {ids}}],
    screen,
    {now: TEST_NOW},
  );
  assert.equal(result.ok, false);
  assert.match(result.message, /輪/);
});
test('Museも消せて、中身と前後がどうなるかが返り、探すと消したものと分かる。本人が消したものは、足し直す前に気づける', () => {
  const book = createBook(
    [
      ['box', {name: {title: '箱'}}],
      ['doc', {in: 'box'}],
      ['pre', {name: {title: '前'}}],
      ['post', {name: {title: '後'}}],
    ],
    [
      ['pre', 'box'],
      ['box', 'post'],
    ],
  );
  const result = said(book, {events: [{what: 'drop', item: '箱'}]});
  assert.match(result.text, /箱: 消した/);
  assert.match(result.text, /中の1件は残り、外に出た/);
  assert.match(result.text, /「前」の次は「後」/);
  const later = createBook([['old', {name: {title: '古い約束の確認'}}]]);
  later.put([{kind: 'drop', item: 'old'}], screen);
  const found = look(later.s, {find: '約束'}, TEST_NOW).text;
  assert.match(found, /消したもの 1件/);
  assert.match(found, /本人が画面で消した/);
  assert.match(
    add(later.ev, later.s, {items: [{title: '古い約束の確認'}]}, TEST_NOW).text,
    /本人が.*消した/,
  );
  const byMuse = createBook([['draft', {name: {title: '下書き'}}]]);
  byMuse.put([{kind: 'drop', item: 'draft'}]);
  const [{ids}] = core.listDropped(byMuse.s);
  assert.ok(look(byMuse.s, {find: '下書き'}, TEST_NOW).text.includes(ids[0]));
});
test('輪になる線や入れ子は断る', () => {
  const book = createBook([['a'], ['b', {in: 'a'}], ['c']], [['a', 'c']]);
  for (const entry of [
    {kind: 'link', item: 'c', data: {to: 'b'}},
    {kind: 'link', item: 'b', data: {to: 'a'}},
    {kind: 'move', item: 'a', data: {in: 'b'}},
    {kind: 'link', item: 'c', data: {to: 'c'}},
  ]) {
    assert.equal(
      core.addEvents(book.ev, [entry], TEST_SOURCE, {now: TEST_NOW}).ok,
      false,
      JSON.stringify(entry),
    );
  }
});
test('予定、候補、締切の重なりは別々。包みと中身は重なりにしない', () => {
  const data = {days: [day(2)]};
  const book = createBook([
    ['a', {on: data}],
    ['b', {on: data}],
    ['c', {maybe: {spans: [[day(2), day(2)]]}}],
    ['p', {by: {day: day(9)}}],
    ['q', {in: 'p', by: {day: day(9)}}],
    ['r', {by: {day: day(9)}}],
  ]);
  const summary = core.buildView(book.s, TEST_DAY);
  assert.deepEqual(
    summary.clash.map((c) => c.items.map((n) => n.id)),
    [['a', 'b']],
  );
  assert.deepEqual(
    summary.soft.map((c) => c.maybe.map((n) => n.id)),
    [['c']],
  );
  assert.deepEqual(
    summary.dues.map((c) => c.items.map((n) => n.id)),
    [['q', 'r']],
  );
  assert.deepEqual([book.st('a'), book.st('c')], ['rest', 'ready']);
});
test('点検: 間に作業がない、長い待ち、古い、分かれ道の先の締切', () => {
  const book = createBook(
    [
      ['review', {by: {day: day(3)}}],
      ['submit', {by: {day: day(8)}}],
      ['w', {kind: 'wait', at: daysAgo(7), who: '甲さん'}],
      ['old', {at: daysAgo(14)}],
      ['j'],
      ['k', {by: {day: day(6)}}],
    ],
    [
      ['review', 'submit'],
      ['j', 'k', '続ける'],
    ],
  );
  assert.deepEqual(
    core
      .buildView(book.s, TEST_DAY)
      .found.map((f) => f.title)
      .sort(),
    [
      '確かめた記録がない',
      '分かれ道の先の締切が近い',
      '待ちが長い',
      '最後の出来事が古い',
      '間に作業がない',
    ].sort(),
  );
  book.put([{kind: 'check', item: 'old'}]);
  assert.ok(!core.buildView(book.s, TEST_DAY).stale.length);
});
test('でたらめな出来事でも止まらず、どの順で届いても同じ答えになる', () => {
  let seed = 7;
  const nextRandom = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let keyed = 0; keyed < 60; keyed++) {
    let events = [];
    const now = TEST_NOW;
    for (let index = 0; index < 40; index++) {
      const state = core.buildState(events);
      const any = () =>
        state.nodes[nextRandom(state.nodes.length || 1)]?.id ?? 'x';
      const kind = [
        'make',
        'make',
        'make',
        'link',
        'move',
        'done',
        'reopen',
        'drop',
        'ask',
        'reply',
        'decide',
        'void',
        'by',
        'on',
        'type',
        'unlink',
        'did',
      ][nextRandom(17)];
      const data =
        {
          make: {
            title: 't' + index,
            in: nextRandom(2) ? any() : null,
            kind: ['task', 'wait', 'wish', 'habit', 'block'][nextRandom(5)],
          },
          link: {to: any(), when: ['', 'A', 'B'][nextRandom(3)]},
          move: {in: nextRandom(3) ? any() : null},
          decide: {result: 'AB'[nextRandom(2)]},
          void: {ids: [events[nextRandom(events.length || 1)]?.id ?? 'x']},
          by: {day: day(nextRandom(20))},
          on: {days: [day(nextRandom(9))]},
          type: {
            kind: ['task', 'wait', 'wish', 'habit', 'block'][nextRandom(5)],
          },
          unlink: {to: any()},
          ask: {who: '甲'},
        }[kind] ?? {};
      const result = core.addEvents(
        events,
        [
          {
            kind,
            item: kind === 'make' ? 'i' + index : any(),
            data,
            happened: daysAgo(nextRandom(9)),
          },
        ],
        TEST_SOURCE,
        {now, start: state},
      );
      if (result.ok) {
        events = [...events, ...result.events];
      }
    }
    const targetState = core.buildState(events);
    const text = look(targetState, {}, TEST_NOW).text;
    assert.ok(text.length);
    core.buildView(targetState, TEST_DAY);
    assert.equal(
      look(core.buildState([...events].reverse()), {}, TEST_NOW).text,
      text,
    );
  }
});
test('極限の場面: 200件に、割り込み10件と、古い情報5件が混ざっても、3つの答えが崩れない', () => {
  let events = createLargeBook(200);
  const state = core.buildState(events);
  const initialSummary = core.buildView(state, TEST_DAY);
  const waits = initialSummary.waits.slice(0, 5);
  let errors = 0;
  const put = (request) => {
    const state = core.buildState(events);
    const result = change(
      events,
      state,
      {
        source: {type: 'mail', ref: '割り込み'},
        certainty: 'record',
        happened: TEST_DAY,
        seen: state.seq,
        ...request,
      },
      TEST_NOW,
    );
    if (!result.ok) {
      errors++;
    } else {
      events = [...events, ...result.save];
    }
  };
  waits.forEach((waiting, index) => {
    put({
      events: [{what: 'reply', item: waiting.node.id}],
      happened: `${TEST_DAY}T09:00`,
    });
    put({
      events: [
        {what: 'make', title: `割り込み${index}`},
        {what: 'make', title: `別の割り込み${index}`},
      ],
    });
    put({
      events: [{what: 'ask', item: waiting.node.id, who: waiting.who}],
      happened: daysAgo(2),
    });
  });
  const summary = core.buildView(core.buildState(events), TEST_DAY);
  assert.equal(errors, 0);
  assert.equal(
    summary.waits.length,
    initialSummary.waits.length -
      5 +
      summary.waits.filter(
        (w) => !initialSummary.waits.some((o) => o.node.id === w.node.id),
      ).length,
  );
  assert.ok(
    waits.every((w) => !summary.waits.some((x) => x.node.id === w.node.id)),
  );
  assert.deepEqual(
    summary.clash.map((c) => c.date),
    initialSummary.clash.map((c) => c.date),
  );
  assert.ok(summary.now[0].rank <= initialSummary.now[0].rank);
});
test('実例: 考えたことをメモに書ける。最後の出来事や放置の日数は変わらず、Museは読めるが書けない', () => {
  const book = createBook([['v', {at: daysAgo(5)}]]);
  const last = find(book, 'v').last.id;
  book.put(
    [{kind: 'note', item: 'v', data: {text: '音が小さい\n先に3本だけ見る'}}],
    screen,
  );
  const node = find(book, 'v');
  assert.equal(node.note, '音が小さい\n先に3本だけ見る');
  assert.equal(node.last.id, last);
  assert.equal(core.countIdleDays(node, TEST_DAY), 5);
  assert.match(
    look(book.s, {item: 'v'}, TEST_NOW).text,
    /■本人のメモ\n音が小さい\n先に3本だけ見る/,
  );
  book.put([{kind: 'note', item: 'v', data: {text: '書き直した'}}], screen);
  book.put(
    [{kind: 'void', data: {ids: core.findUndoTarget(book.s, 'me').ids}}],
    screen,
  );
  assert.match(find(book, 'v').note, /3本だけ/);
  assert.equal(
    core.addEvents(
      book.ev,
      [{kind: 'note', item: 'v', data: {text: 'あ'.repeat(5001)}}],
      screen,
      {now: TEST_NOW},
    ).ok,
    false,
  );
});
test('Museの変更は、種類によらず全部気づけて、1つずつ前に戻せる', () => {
  const book = createBook(
    [['a', {by: {day: TEST_DAY}}], ['b'], ['c'], ['gone']],
    [['b', 'c']],
  );
  const base = book.s.seq;
  const isSeen = (e) => e.seq <= base;
  book.put([
    {kind: 'by', item: 'a', data: {day: daysAgo(-2)}},
    {kind: 'note', item: 'a', data: {text: '書いた'}},
    {kind: 'size', item: 'a', data: {days: [1, 3]}},
    {kind: 'type', item: 'c', data: {kind: 'wait', who: '甲さん'}},
    {kind: 'unlink', item: 'b', data: {to: 'c'}},
    {kind: 'drop', item: 'gone', data: {}},
  ]);
  const news = core.listNews(book.s, isSeen);
  assert.deepEqual(news.map((x) => `${x.item} ${x.slot}`).sort(), [
    'a by',
    'a note',
    'a size',
    'b next',
    'c state',
    'gone gone',
  ]);
  for (const x of news) {
    book.put([{kind: 'void', item: x.item, data: {ids: x.ids}}], screen);
  }
  assert.deepEqual(core.listNews(book.s, isSeen), []);
  assert.equal(find(book, 'a').by, TEST_DAY);
  assert.ok(find(book, 'gone'));
});
test('本人がチャットで言ったことを積んだだけなら、知らせは控える。元の言葉がなければ知らせる', () => {
  const book = createBook([['a'], ['b']]);
  const base = book.s.seq;
  for (const [item, quote] of [
    ['a', 'aは終わった'],
    ['b', undefined],
  ]) {
    book.put([{kind: 'done', item, data: {}}], {
      certainty: 'said',
      source: {type: 'chat', ref: '試験', ...(quote ? {quote} : {})},
    });
  }
  assert.deepEqual(
    core.listNews(book.s, (e) => e.seq <= base).map((x) => x.quiet),
    [true, false],
  );
});
test('引用と日付が違って見える時は、画面でなくMuseに読み直してもらう', () => {
  const gap = (quote, day) =>
    core.findQuoteGap({kind: 'by', data: {day}, source: {quote}});
  assert.equal(gap('28日でお願いします', '2026-12-26'), '28日');
  assert.equal(gap('28日でお願いします', '2026-12-28'), '');
  for (const quote of ['10日ほどかかる', '来週の金曜', '26〜28日', '3日前に']) {
    assert.equal(gap(quote, '2026-12-20'), '', quote);
  }
});

/* ---------- 調子が悪い時 ---------- */
const ease = (book, on) =>
  core.addEvents(book.ev, [{kind: 'ease', data: {on}}], screen, {
    now: TEST_NOW,
  });
test('溢れている時: 「1つずつ見る」は本人だけが決められ、戻せて、Museには1件だけと伝わる', () => {
  const book = createBook([['old', {at: daysAgo(40)}], ['x']]);
  assert.match(look(book.s, {}, TEST_NOW).text, /■古い項目/);
  const turnedOn = ease(book, true);
  assert.ok(turnedOn.ok, turnedOn.message);
  assert.equal(turnedOn.state.ease.on, true);
  const text = look(turnedOn.state, {}, TEST_NOW).text;
  assert.match(text, /伝えるのは1件だけ/);
  assert.doesNotMatch(text, /■古い項目|■点検/);
  assert.match(
    look(turnedOn.state, {part: 'stale'}, TEST_NOW).text,
    /■古い項目/,
  );
  assert.match(look(turnedOn.state, {part: 'today'}, TEST_NOW).text, /1件だけ/);
  // 見え方は、項目の変更ではない。「戻す」は、直前の項目の変更を指したまま
  assert.equal(core.findUndoTarget(turnedOn.state, 'me').ok, false);
  const made = core.addEvents(
    book.ev,
    [{kind: 'done', item: 'x', data: {}}],
    screen,
    {now: TEST_NOW},
  );
  const after = ease({ev: made.state.all}, true);
  assert.equal(core.findUndoTarget(after.state, 'me').last.kind, 'done');
  assert.doesNotMatch(
    look(after.state, {part: 'recent'}, TEST_NOW).text,
    /1つずつ見るようにした/,
  );
  const off = core.addEvents(
    turnedOn.state.all,
    [{kind: 'ease', data: {on: false}}],
    screen,
    {now: TEST_NOW},
  );
  assert.equal(off.state.ease.on, false);
  assert.equal(
    core.addEvents(
      book.ev,
      [{kind: 'ease', data: {on: true}}],
      {...screen, by: 'Muse', source: {type: 'chat', ref: '試験'}},
      {now: TEST_NOW},
    ).ok,
    false,
  );
});
test('自分で書いたか分からない時: どこから来たかを、記録だけから言う', () => {
  const book = createBook([]);
  const make = (item, src) =>
    book.put([{kind: 'make', item, data: {title: item}}], src);
  const chat = {type: 'chat', ref: '昼の話'};
  make('mine', screen);
  make('mail', {
    by: 'Muse',
    certainty: 'record',
    source: {type: 'mail', ref: '試験'},
  });
  make('told', {
    by: 'Muse',
    certainty: 'said',
    source: {...chat, quote: 'やる'},
  });
  make('other', {by: '甲さん', certainty: 'said', source: chat});
  const say = (id) => core.describeOrigin(book.s, find(book, id));
  assert.match(say('mine'), /あなたがこの画面で/);
  assert.match(say('mail'), /メールを読んで、Museが/);
  assert.match(say('told'), /あなたが話したこと/);
  assert.match(say('other'), /甲さんが言ったこと/);
  assert.deepEqual([...core.listAdded(book.s, () => false)], ['mail', 'other']);
  assert.equal(core.listAdded(book.s, () => true).size, 0);
});
test('調子の控え: 「だいぶ違う」か、違う日が続いた時だけ知らせる。書かない日は数えない', () => {
  const marks = {};
  const check = () => isUnusual((d) => marks[d] ?? '', TEST_DAY);
  assert.equal(check(), false);
  marks[TEST_DAY] = 'bit';
  assert.equal(check(), false);
  marks[day(-2)] = 'bit';
  marks[day(-3)] = 'bit';
  assert.equal(check(), true);
  marks[day(-1)] = 'usual';
  assert.equal(check(), false);
  marks[TEST_DAY] = 'far';
  assert.equal(check(), true);
});
test('調子の控え: 2台で書いても新しい方が残り、つながらない間に書いたものは後で送る', async () => {
  const server = new Map();
  let isOnline = true;
  const device = () => {
    const kept = {};
    return createCare({
      localStore: {
        get: (k) => kept[k] ?? null,
        set: (k, v) => {
          kept[k] = structuredClone(v);
        },
      },
      load: async () => (isOnline ? [...server.values()] : null),
      send: async (r) => (server.set(r.id, structuredClone(r)), {ok: true}),
      changed() {},
    });
  };
  const [phone, desk] = [device(), device()];
  isOnline = false;
  phone.setPlan('who', '姉 090-0000-0000');
  await phone.sync();
  assert.equal(server.size, 0);
  isOnline = true;
  await phone.sync();
  await desk.sync();
  assert.equal(desk.getPlan().who, '姉 090-0000-0000');
  await new Promise((r) => setTimeout(r, 5));
  desk.setPlan('who', '兄');
  await desk.sync();
  phone.setDay(TEST_DAY, 'bit');
  await phone.sync();
  assert.equal(phone.getPlan().who, '兄');
  assert.match(phone.toText(TEST_DAY), /■連絡する人と電話\n兄[^]*少し違う/);
  assert.equal(
    linkPhones('姉 090-0000-0000、2026-12-28'),
    '姉 <a href="tel:09000000000">090-0000-0000</a>、2026-12-28',
  );
});

const flat = () => 60;
const pathOf = (book) => {
  const view = core.buildView(book.s, TEST_DAY);
  const {goals} = listGoals(book.s, view);
  return buildPath(book.s, view, goals[0].roots);
};
test('道すじ: 前のものは必ず上の段にあり、分かりきった線は引かず、終わったものは消える', () => {
  const book = createBook(
    [
      ['goal'],
      ['old', {in: 'goal', done: true}],
      ['s1', {in: 'goal'}],
      ['s2', {in: 'goal'}],
      ['s3', {in: 'goal'}],
    ],
    [
      ['old', 's1'],
      ['s1', 's2'],
      ['s2', 's3'],
      ['s1', 's3'],
    ],
  );
  const path = pathOf(book);
  assert.deepEqual(
    path.steps.map((e) => `${e.from}→${e.to}`),
    ['s1→s2', 's2→s3', 's3→goal'],
  );
  assert.equal(path.done, 1);
  const {spots, crossings} = layoutPath(path, 328, flat);
  for (const e of path.steps) {
    assert.ok(spots.get(e.from).y + 60 < spots.get(e.to).y);
  }
  assert.equal(crossings, 0);
  assert.deepEqual(
    [...traceStop(path, 's2')].sort(),
    [...path.stops.keys()].sort(),
  );
});
test('道すじ: 入れ物へ入る線は、中で最初にやるものへ届く。回る線があっても止まらない', () => {
  const book = createBook(
    [['pre'], ['box'], ['first', {in: 'box'}], ['next', {in: 'box'}]],
    [
      ['pre', 'box'],
      ['first', 'next'],
    ],
  );
  assert.deepEqual(
    pathOf(book).steps.map((e) => `${e.from}→${e.to}`),
    ['pre→first', 'first→next', 'next→box'],
  );
});
test('道すじ: 200件あっても、幅に収まり、1つの行き先に出る札は多すぎない', () => {
  const state = core.buildState(createLargeBook(200));
  const view = core.buildView(state, TEST_DAY);
  const {goals} = listGoals(state, view);
  const began = performance.now();
  for (const goal of goals) {
    const path = buildPath(state, view, goal.roots);
    const {spots} = layoutPath(path, 328, flat);
    for (const spot of spots.values()) {
      assert.ok(spot.x >= -0.5 && spot.x + spot.w <= 328.5, goal.title);
    }
  }
  assert.ok(performance.now() - began < 1500);
});
test('人の地図: 置いた所、待つ相手、担当者、題の名前の順で、だれの近くかが決まる', () => {
  const book = [
    {
      kind: 'make',
      item: 'w',
      data: {title: '返事', kind: 'wait', who: '甲さん'},
    },
    {kind: 'make', item: 'o', data: {title: '会場', owner: '乙山'}},
    {
      kind: 'make',
      item: 'h',
      data: {title: '花を選ぶ', kind: 'wait', who: 'さくら'},
    },
    {
      kind: 'make',
      item: 't1',
      data: {title: '乙山さんに地図を送る', owner: '本人'},
    },
    {
      kind: 'make',
      item: 't2',
      data: {title: 'さくらんぼを買う', owner: '本人'},
    },
    {
      kind: 'make',
      item: 't3',
      data: {title: 'さくらさんに電話', owner: '本人'},
    },
    {kind: 'make', item: 't4', data: {title: '甲虫の本を返す', owner: '本人'}},
    {kind: 'make', item: 'p', data: {title: '本を直す', owner: '本人'}},
    {kind: 'type', item: 'p', data: {kind: 'task', who: '甲'}},
    {kind: 'make', item: 'q', data: {title: '乙山の資料を読む', owner: '本人'}},
    {kind: 'type', item: 'q', data: {kind: 'task', who: '本人'}},
  ].map((event, index) => ({
    id: `e${index}`,
    seq: index + 1,
    by: '本人',
    certainty: 'said',
    batch: 'b',
    source: {type: 'chat', ref: 'x'},
    happened: `${TEST_DAY}T09:00`,
    learned: `${TEST_DAY}T09:00`,
    ...event,
  }));
  const state = core.buildState(book);
  const near = (id) => findPerson(state, core.findItem(state, id));
  assert.deepEqual(
    ['w', 'o', 'h', 't1', 't2', 't3', 't4', 'p', 'q'].map(near),
    ['甲さん', '乙山', 'さくら', '乙山', '', 'さくら', '', '甲さん', ''],
  );
  const map = groupByPerson(state, core.buildView(state, TEST_DAY), ['丙さん']);
  assert.deepEqual(
    map.places.map((p) => [p.name, p.items.map((n) => n.id), p.theirs.length]),
    [
      ['甲さん', ['w', 'p'], 1],
      // 乙山がやるだけの「会場」は、地図に出さない
      ['乙山', ['t1'], 1],
      ['さくら', ['h', 't3'], 1],
      ['丙さん', [], 0],
    ],
  );
  const event = (id, kind, item, data, certainty = 'said') => ({
    ...book[0],
    id,
    seq: 90,
    kind,
    item,
    data,
    certainty,
  });
  const linked = core.buildState([
    ...book,
    event('l1', 'link', 'o', {to: 't4'}),
    event('l2', 'link', 'p', {to: 'o'}),
    event('g1', 'by', 'o', {day: TEST_DAY}, 'guess'),
  ]);
  const place = groupByPerson(
    linked,
    core.buildView(linked, TEST_DAY),
  ).places.find((x) => x.name === '乙山');
  // わたしのタスクが待っていれば、出す
  assert.deepEqual(
    place.items.map((n) => n.id),
    ['o', 't1'],
  );
  const likely = listLikely(linked, place);
  assert.deepEqual(
    [likely.next.map((n) => n.id), likely.guesses.map((e) => e.id)],
    [['o'], ['g1']],
  );
  assert.equal(map.mine.items.length, 3);
});
test('人の地図: 置いた所は動かさず、まだのものは空いた所に入り、200件でも重ならない', () => {
  const state = core.buildState(createLargeBook(200));
  const {places, mine} = groupByPerson(state, core.buildView(state, TEST_DAY), [
    '甲さん',
    '乙山',
  ]);
  const all = [...places, mine];
  const lay = (opened, people = {}, tasks = {}) =>
    layoutPeople(all, {
      width: 340,
      height: 400,
      opened: new Set(opened),
      isPlaced: (id) => !!tasks[id],
      findPersonSpot: (name) => people[name] ?? null,
      findTaskSpot: (id) => tasks[id] ?? null,
    });
  const began = performance.now();
  const {people, tasks, folds} = lay(all.map((p) => p.name));
  assert.ok(performance.now() - began < 1000);
  assert.equal(folds.size, 0);
  const boxes = [
    ...[...people.values()].map((p) => ({
      x: p.x - PERSON.w / 2,
      y: p.y - PERSON.h / 2,
      ...PERSON,
    })),
    ...[...tasks.values()].map((t) => ({...t, ...CARD})),
  ];
  const isApart = (a, b) =>
    a.x + a.w <= b.x ||
    b.x + b.w <= a.x ||
    a.y + a.h <= b.y ||
    b.y + b.h <= a.y;
  assert.ok(
    boxes.every((a, i) => boxes.slice(i + 1).every((b) => isApart(a, b))),
  );
  const far = mine.items.at(-1).id;
  const kept = lay([], {'': {x: 900, y: -300}}, {[far]: {x: 40, y: 500}});
  assert.deepEqual(kept.people.get(''), {x: 900, y: -300});
  assert.deepEqual(kept.tasks.get(far), {x: 940, y: 200, name: ''});
  // 読めない札を並べる代わりに、しまった数を人の所に出す
  assert.ok(kept.counts.get('') > 0);
});
test('人: 題の「〇〇さん」から名前を取り出す。人ではない言葉は取らない', () => {
  for (const [title, names] of [
    ['さくらさんに本を返す', ['さくらさん']],
    ['本をももさんへ返す', ['ももさん']],
    ['駅からはなさんに電話', ['はなさん']],
    ['にしのさんと会う', ['にしのさん']],
    ['資料をにしのさんへ', ['にしのさん']],
    ['明日甲野先生と面談', ['甲野先生']],
    ['アンナさん、丙川さんに連絡', ['アンナさん', '丙川さん']],
    ['みなさんへたくさん配る', []],
    ['お客さんの名簿', []],
    ['本屋さんに寄る', []],
  ]) {
    assert.deepEqual(readNames(title), names, title);
  }
});
test('人: 書き方が違っても1人。姓が同じ人が2人いる時は、勝手にまとめない', () => {
  assert.equal(findSamePerson(['鈴木 一郎'], '鈴木さん'), '鈴木 一郎');
  assert.equal(findSamePerson(['甲さん'], '甲（営業）'), '甲さん');
  assert.equal(findSamePerson(['渡邊先生'], '渡辺'), '渡邊先生');
  assert.equal(
    findSamePerson(['鈴木 一郎', '鈴木 花子'], '鈴木さん'),
    undefined,
  );
  assert.equal(findSamePerson(['さくらさん'], 'さくらこさん'), undefined);
});
test('1行で足す: 締切と相手を読み取り、迷う書き方は題に残す', () => {
  const state = core.buildState([]);
  // 2026-12-26 は土曜日
  for (const [line, title, due] of [
    ['甲さんに図を送る 金曜まで', '甲さんに図を送る', '2027-01-01'],
    ['明日までに家賃を払う', '家賃を払う', '2026-12-27'],
    ['1/5 会費を送る', '会費を送る', '2027-01-05'],
    ['報告 来週火曜 15時', '報告', '2026-12-29T15:00'],
    ['5日間の旅の支度', '5日間の旅の支度', ''],
    ['1/2サイズに切る', '1/2サイズに切る', ''],
    ['日曜大工の道具を買う', '日曜大工の道具を買う', ''],
    ['2/30まで', '2/30まで', ''],
    ['明日', '明日', ''],
  ]) {
    const read = readLine(line, state, '2026-12-26');
    assert.deepEqual([read.title, read.by], [title, due], line);
  }
  const wait = readLine('甲さんの返事待ち', state, '2026-12-26');
  assert.deepEqual([wait.who, wait.isWait], ['甲さん', true]);
});

/* ---------- ゴール。やることではなく、終わった時の状態 ---------- */
const goalBook = () =>
  createBook(
    [
      ['collect'],
      ['write'],
      ['report', {kind: 'goal', by: {day: day(20)}}],
      ['loose'],
    ],
    [
      ['collect', 'write'],
      ['write', 'report'],
    ],
  );
const finishAll = (made, ...ids) =>
  made.put(
    ids.map((item) => ({kind: 'done', item, data: {}})),
    screen,
  );
test('ゴール: 今できることにも、件数にも、担当未定にも入らない', () => {
  const made = goalBook();
  made.put([{kind: 'owner', item: 'report', data: {who: '未定'}}]);
  const view = core.buildView(made.s, TEST_DAY);
  assert.deepEqual(view.now.map((x) => x.node.id).sort(), ['collect', 'loose']);
  assert.deepEqual(view.unset, []);
  assert.deepEqual(view.check, []);
  assert.ok(!view.found.some((f) => f.node?.id === 'report'));
  const near = groupByPerson(made.s, view);
  assert.ok(
    ![near.mine, ...near.places].some((p) =>
      p.items.some((x) => (x.node ?? x).id === 'report'),
    ),
  );
  made.put([
    {kind: 'make', item: 'box', data: {title: 'box', in: null}},
    {kind: 'move', item: 'report', data: {in: 'box'}},
    {kind: 'move', item: 'write', data: {in: 'box'}},
  ]);
  assert.deepEqual(
    core.listOpenInside(made.s, 'box').map((n) => n.id),
    ['write'],
  );
});
test('ゴール: 手前が全部終わると、何もしなくてもたどり着き、開き直せば戻る', () => {
  const made = goalBook();
  assert.equal(made.st('report'), 'goal');
  finishAll(made, 'collect');
  assert.equal(made.st('report'), 'goal');
  finishAll(made, 'write');
  assert.equal(made.st('report'), 'done');
  assert.equal(
    core.describeStatus(find(made, 'report'), 'done'),
    'たどり着いた',
  );
  assert.equal(core.getArrivedDay(made.s, find(made, 'report')), TEST_DAY);
  assert.ok(!made.ev.some((e) => e.item === 'report' && e.kind === 'done'));
  made.put([{kind: 'reopen', item: 'write', data: {}}], screen);
  assert.equal(made.st('report'), 'goal');
  assert.equal(made.st('loose'), 'ready');
});
test('ゴール: 手前がないもの、道が決まっていないものは、たどり着いたことにしない', () => {
  const made = createBook(
    [
      ['alone', {kind: 'goal'}],
      ['fork'],
      ['left'],
      ['right'],
      ['end', {kind: 'goal'}],
      ['next'],
    ],
    [
      ['fork', 'left', 'A'],
      ['fork', 'right', 'B'],
      ['left', 'end'],
      ['right', 'end'],
      ['end', 'next'],
    ],
  );
  assert.equal(made.st('alone'), 'goal');
  assert.equal(made.st('next'), 'rest');
  made.put([{kind: 'decide', item: 'fork', data: {result: 'A'}}], screen);
  assert.equal(made.st('end'), 'goal');
  finishAll(made, 'left');
  assert.equal(made.st('end'), 'done');
  assert.equal(made.st('next'), 'ready');
});
test('ゴール: いつまでかは、手前の用事の急ぎ具合に伝わる', () => {
  const made = goalBook();
  const due = core.findNearestDue(made.s, find(made, 'collect'), TEST_DAY);
  assert.deepEqual([due.node.id, due.left], ['report', 20]);
  const frame = core.buildFrame(made.s, TEST_DAY, 30);
  assert.deepEqual(
    frame.days.flatMap((d) => d.rows.map((r) => [r.what, r.node.id])),
    [['goal', 'report']],
  );
});
test('ゴール: Museは add だけで、ゴールと手前の用事をつないで作れる', () => {
  const made = createBook([['draft', {name: {title: '下書きを書く'}}]]);
  const got = add(
    made.ev,
    made.s,
    {
      items: [
        {title: '申請を出す', for: '3月末までに申請が通っている'},
        {title: '3月末までに申請が通っている', goal: true, by: day(60)},
        {title: '下書きを書く', for: '3月末までに申請が通っている'},
        {title: '夏までに体が軽くなっている', goal: true},
      ],
    },
    TEST_NOW,
  );
  assert.ok(got.ok, got.text);
  const state = core.buildState([...made.ev, ...got.save]);
  const goal = state.nodes.find((n) => n.title.startsWith('3月末'));
  assert.equal(goal.kind, 'goal');
  assert.equal(goal.owner, '');
  assert.equal(state.links.length, 2);
  assert.ok(state.links.every((l) => l.to === goal.id));
  assert.match(got.text, /夏までに体が軽くなっている」.*いつまで/);
  // 送り直しても、2度つながない
  const again = add(
    [...made.ev, ...got.save],
    state,
    {items: [{title: '申請を出す', for: '3月末までに申請が通っている'}]},
    TEST_NOW,
  );
  assert.equal(again.save, null);
  const text = look(state, {}, TEST_NOW).text;
  assert.match(text, /ゴール/);
  assert.match(text, /3月末までに申請が通っている/);
  const lost = add(
    made.ev,
    made.s,
    {items: [{title: '別の用事', for: 'どこにもない'}]},
    TEST_NOW,
  );
  assert.equal(lost.ok, false);
});
test('ゴール: Museは、今ある項目を直接ゴールに変えられ、着いたら知らされる', () => {
  const made = createBook([['a'], ['b']], [['a', 'b']]);
  const turned = said(made, {
    events: [{what: 'type', item: 'b', kind: 'goal'}],
  });
  assert.ok(turned.ok, turned.text);
  assert.match(turned.text, /いつまで/);
  made.put([{kind: 'type', item: 'b', data: {kind: 'goal'}}]);
  const done = said(made, {events: [{what: 'done', item: 'a'}]});
  assert.match(done.text, /b［b］: ゴール → たどり着いた/);
});

/* ---------- 背景。なぜこれがあるかを、起きた事実で ---------- */
test('背景: 起きた日の順に、書いた人を付けて並ぶ。確かめた報告は混ざらず、状態も変えない', () => {
  const book = createBook([['pay', {at: daysAgo(5)}]]);
  const before = find(book, 'pay').last.id;
  const got = said(book, {
    events: [
      {
        what: 'why',
        item: 'pay',
        text: '新しい番号が届いた。対処のために登録し直す',
        happened: daysAgo(1),
      },
      {
        what: 'why',
        item: 'pay',
        text: 'カードの番号が変わった',
        happened: daysAgo(3),
        by: '本人',
      },
      {what: 'check', item: 'pay'},
    ],
  });
  assert.ok(got.ok, got.text);
  const state = core.buildState([
    ...book.ev,
    ...got.save,
    ...core.addEvents(
      [...book.ev, ...got.save],
      [{kind: 'me', data: {show: '甲野', names: []}}],
      screen,
      {now: TEST_NOW},
    ).events,
  ]);
  assert.deepEqual(
    core
      .listBackground(state, 'pay')
      .map((x) => `${x.date} ${x.text}（${x.author}）`),
    [
      '2026年12月23日 カードの番号が変わった（甲野）',
      '2026年12月25日 新しい番号が届いた。対処のために登録し直す（Muse）',
    ],
  );
  assert.notEqual(core.findItem(state, 'pay').last.kind, 'why');
  assert.ok(before);
  const text = look(state, {item: 'pay'}, TEST_NOW).text;
  assert.match(text, /■背景[\s\S]*12月23日 カードの番号が変わった（甲野）/);
  // 事実だけ。推測は背景にならず、同じ文は2度積まない
  for (const x of [
    {text: 'たぶん忘れている', certainty: 'guess'},
    {text: ''},
  ]) {
    assert.equal(
      said(book, {events: [{what: 'why', item: 'pay', ...x}]}).ok,
      false,
    );
  }
});
test('背景: 推測の項目にも付けられ、本人が答える前に読める。書かれていなければMuseに知らせる', () => {
  const book = createBook([]);
  const got = add(
    book.ev,
    book.s,
    {
      items: [
        {
          title: '保険を見直す',
          guess: true,
          why: [{day: daysAgo(2), text: '更新の案内が届いた'}],
        },
        {title: '窓口に電話する', guess: true},
      ],
    },
    TEST_NOW,
  );
  assert.ok(got.ok, got.text);
  assert.match(got.text, /「窓口に電話する」.*背景/);
  assert.doesNotMatch(got.text, /「保険を見直す」: 背景/);
  const state = core.buildState(got.save);
  const guess = state.guesses.find((e) => e.data.title === '保険を見直す');
  assert.equal(
    core.listBackground(state, guess.item)[0].text,
    '更新の案内が届いた',
  );
});
test('背景: まだ書かれていない項目には、足した時の言葉を出す', () => {
  const got = add(
    [],
    core.buildState([]),
    {items: [{title: '傘を買う'}], said: '傘が壊れたから買わないと'},
    TEST_NOW,
  );
  const state = core.buildState(got.save);
  const [line] = core.listBackground(state, state.nodes[0].id);
  assert.deepEqual(
    [line.text, line.author, line.isOwn],
    ['「傘が壊れたから買わないと」', '本人', false],
  );
});
test('確かめること: 用事とゴールの推測は対で1件になり、「そう」1回で、両方と締切とつながりが入る', () => {
  const add1 = (state, items) => add(state.all, state, {items}, TEST_NOW);
  const got = add1(core.buildState([]), [
    {
      title: '申請書を書く',
      guess: true,
      for: '申請が通っている',
      by: '2027-01-20',
    },
    {title: '申請が通っている', goal: true, guess: true, by: '2027-02-10'},
    {title: '傘を買う', guess: true},
  ]);
  assert.ok(got.ok, got.text);
  const state = core.buildState(got.save);
  const {asks} = core.buildView(state, TEST_DAY);
  assert.deepEqual(
    asks.map((e) => e.data.title),
    ['申請書を書く', '傘を買う'],
  );
  assert.equal(
    core.readQuestion(state, asks[0]).goal.data.title,
    '申請が通っている',
  );
  // Museにも1件として見える
  const seen = look(state, {}, TEST_NOW).text;
  assert.match(seen, /申請書を書く.*対のゴール「申請が通っている」/);
  const answer = (from, guessId, isYes, more = {}) =>
    core.addEvents(
      from.all,
      [{kind: 'settle', item: null, data: {of: guessId, ok: isYes, ...more}}],
      {
        by: '本人',
        certainty: 'said',
        source: {type: 'screen', ref: '画面操作'},
        happened: TEST_DAY,
      },
      {now: TEST_NOW, start: from},
    );
  const yes = answer(state, asks[0].id, true).state;
  const find = (s, title) => s.nodes.find((n) => n.title === title);
  const [task, goal] = ['申請書を書く', '申請が通っている'].map((t) =>
    find(yes, t),
  );
  assert.deepEqual([task.by, goal.by], ['2027-01-20', '2027-02-10']);
  assert.deepEqual(
    core.listBefore(yes, goal).map((n) => n.id),
    [task.id],
  );
  assert.equal(yes.guesses.length, 1);
  // 違えば両方なくなる。理由は、答えた後から足せて、Museに伝わる
  const denied = answer(state, asks[0].id, false).state;
  assert.equal(denied.nodes.length, 0);
  assert.equal(denied.guesses.length, 1);
  const told = answer(denied, asks[0].id, false, {why: '別の人が出した'});
  assert.ok(told.ok, told.message);
  assert.equal(told.state.guesses.length, 1);
  assert.match(
    add1(told.state, [{title: '申請書を書く', guess: true}]).text,
    /「違う」と答えた.*別の人が出した/,
  );
  // 用事だけ合っている時は、ゴールを先に違うと答える
  const only = answer(
    answer(state, core.readQuestion(state, asks[0]).goal.id, false).state,
    asks[0].id,
    true,
  ).state;
  assert.deepEqual(
    only.nodes.map((n) => n.title),
    ['申請書を書く'],
  );
});
test('確かめること: 線のない古い推測も、一緒に積まれた用事1つとゴール1つなら対になる。Museは後からもつなげる', () => {
  const guess = (from, events) =>
    change(
      from.all,
      from,
      {
        events,
        source: {type: 'chat', ref: '試験の会話'},
        certainty: 'guess',
        happened: TEST_DAY,
        seen: from.seq,
      },
      TEST_NOW,
    );
  const make = (title, kind = 'task') => ({what: 'make', title, kind});
  const pair = core.buildState(
    guess(core.buildState([]), [
      make('図を描く'),
      make('図が揃っている', 'goal'),
    ]).save,
  );
  assert.equal(core.buildView(pair, TEST_DAY).asks.length, 1);
  assert.ok(core.readQuestion(pair, pair.guesses[0]).link);
  // 3件一緒だと、どれとどれが対か決めつけない
  const many = core.buildState(
    guess(core.buildState([]), [
      make('図を描く'),
      make('表を作る'),
      make('図が揃っている', 'goal'),
    ]).save,
  );
  assert.equal(core.buildView(many, TEST_DAY).asks.length, 3);
  assert.match(look(many, {}, TEST_NOW).text, /用事とつながっていない/);
  const linked = guess(many, [
    {what: 'link', item: '図を描く', to: '図が揃っている'},
  ]);
  assert.ok(linked.ok, linked.text);
  const next = core.buildState([...many.all, ...linked.save]);
  assert.deepEqual(
    core.buildView(next, TEST_DAY).asks.map((e) => e.data.title),
    ['図を描く', '表を作る'],
  );
});
