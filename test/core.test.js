import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../web/core.js';
import {look, change, undo} from '../worker/muse.js';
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
const said = (b, a) =>
  change(
    b.ev,
    b.s,
    {
      source: {type: 'mail', ref: '試験のメール'},
      certainty: 'record',
      happened: TEST_DAY,
      seen: b.s.seq,
      ...a,
    },
    TEST_NOW,
  );

/* ---------- 受け入れ確認 ---------- */
test('受け入れ1: 返信済みは待ちに残らず、後から届いた古い催促でも戻らない', () => {
  const b = createBook([
    ['r', {kind: 'wait', at: daysAgo(9), ask: {who: '甲さん'}}],
  ]);
  assert.equal(core.buildView(b.s, TEST_DAY).waits[0].days, 9);
  b.put([{kind: 'reply', item: 'r'}], {by: '甲さん', happened: daysAgo(1)});
  assert.equal(core.buildView(b.s, TEST_DAY).waits.length, 0);
  b.put([{kind: 'ask', item: 'r', data: {who: '甲さん'}}], {
    happened: daysAgo(4),
  });
  assert.equal(core.buildView(b.s, TEST_DAY).waits.length, 0);
  assert.ok(b.s.late.has(b.ev.at(-1).id));
});
test('受け入れ2、3: 候補と決める作業が両方見え、候補は前の作業の締切にならない', () => {
  const b = createBook(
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
  assert.equal(core.findNearestDue(b.s, find(b, 'pick'), TEST_DAY), null);
  const t = look(b.s, {}, TEST_NOW).text;
  assert.match(t, /pick［pick］ 日付も印もない/);
  assert.match(t, /「go」の候補は12\/28か1\/5以降/);
  b.put([{kind: 'on', item: 'go', data: {days: [day(2)]}}]);
  assert.equal(
    core.findNearestDue(b.s, find(b, 'pick'), TEST_DAY).date,
    day(2),
  );
  assert.deepEqual(find(b, 'go').maybe, []);
});
test('受け入れ4: 道を決めると、通らなかった道が合流から外れる', () => {
  const b = createBook(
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
  assert.deepEqual(['a', 'b', 'm'].map(b.st), ['rest', 'rest', 'rest']);
  for (const ops of [
    [{kind: 'done', item: 'j'}],
    [{kind: 'decide', item: 'j', data: {result: 'やめる'}}],
  ]) {
    assert.equal(
      core.addEvents(b.ev, ops, TEST_SOURCE, {now: TEST_NOW}).ok,
      false,
    );
  }
  b.put([{kind: 'decide', item: 'j', data: {result: '抜ける'}}]);
  assert.deepEqual(['a', 'a2', 'b', 'm'].map(b.st), [
    'off',
    'off',
    'ready',
    'rest',
  ]);
  b.put([{kind: 'done', item: 'b'}]);
  assert.equal(b.st('m'), 'ready');
  b.put([{kind: 'done', item: 'm'}]);
  assert.equal(b.st('p'), 'check');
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
  const b = createBook([['x']]);
  const seen = b.s.seq;
  b.put([{kind: 'by', item: 'x', data: {day: day(5)}}], screen);
  const no = said(b, {seen, events: [{what: 'by', item: 'x', day: day(9)}]});
  assert.equal(no.ok, false);
  assert.match(no.text, /締切を12\/31にした/);
  const ok = said(b, {
    seen,
    events: [{what: 'owner', item: 'x', who: '乙さん'}],
  });
  assert.ok(ok.ok);
  const s = core.buildState([...b.ev, ...ok.save]);
  const n = core.findItem(s, 'x');
  assert.deepEqual([n.by, n.owner], [day(5), '乙さん']);
});
test('受け入れ8: 200件でも、別に書いた単純な計算と3つの答えが同じで、読む量は決めた内に収まる', () => {
  const ev = createLargeBook(200);
  const s = core.buildState(ev);
  const v = core.buildView(s, TEST_DAY);
  const M = {};
  assert.equal(s.nodes.length, 200);
  for (const e of ev) {
    const o = (M[e.item] ??= {pre: [], next: []});
    const d = e.data;
    if (e.kind === 'make') {
      Object.assign(o, d);
    }
    if (e.kind === 'on') {
      o.on = d.days[0];
    }
    if (e.kind === 'by') {
      o.by = d.day;
    }
    if (e.kind === 'done') {
      o.done = 1;
    }
    if (e.kind === 'ask') {
      Object.assign(o, {since: e.happened, who: d.who});
    }
  }
  for (const e of ev) {
    if (e.kind === 'link') {
      M[e.data.to].pre.push(e.item);
      M[e.item].next.push(e.data.to);
    }
  }
  const held = (o) =>
    o.pre.some((p) => !M[p].done && !['habit', 'wish'].includes(M[p].kind));
  const all = Object.values(M);
  assert.deepEqual(
    v.waits.map((w) => `${w.who}${w.days}${w.node.title}`).sort(),
    all
      .filter((o) => o.kind === 'wait' && !held(o))
      .map(
        (o) => `${o.who}${core.countDaysBetween(o.since, TEST_DAY)}${o.title}`,
      )
      .sort(),
  );
  const on = {};
  for (const o of all) {
    if (o.on && !o.done) {
      (on[o.on] ??= []).push(o.title);
    }
  }
  assert.deepEqual(
    v.clash.map((c) => [c.date, c.items.map((n) => n.title).sort()]),
    Object.entries(on)
      .filter(([, l]) => l.length > 1)
      .map(([d, l]) => [d, l.sort()])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  );
  const due = (k) => {
    let best;
    const go = (k) => {
      const o = M[k];
      if (o.done || ['habit', 'wish'].includes(o.kind)) {
        return;
      }
      for (const d of [o.on, o.by]) {
        if (d && (!best || d < best)) {
          best = d;
        }
      }
      o.next.forEach(go);
    };
    go(k);
    return best;
  };
  const want = Object.keys(M)
    .filter(
      (k) =>
        M[k].kind === 'task' &&
        !M[k].done &&
        !held(M[k]) &&
        !(M[k].on > TEST_DAY),
    )
    .map((k) => {
      const d = due(k);
      const left = d ? core.countDaysBetween(TEST_DAY, d) : 1e6;
      return [left <= 3 ? 0 : d ? 2 : 3, left];
    })
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  assert.equal(v.now.length, want.length);
  assert.deepEqual(
    v.now.map((x) => [x.rank, x.due?.left ?? 1e6]),
    want,
  );
  const size = look(s, {}, TEST_NOW).text.length;
  console.log(`# 200件の look: ${size}字`);
  assert.ok(size < 12000);
});

/* ---------- 出来事の決まり ---------- */
test('出典、確かさ、起きた時刻が無いか未来なら、1件も積まない', () => {
  const b = createBook([['x']]);
  const e = [{what: 'done', item: 'x'}];
  for (const a of [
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
    assert.equal(said(b, {events: e, ...a}).ok, false, JSON.stringify(a));
  }
  const r = said(b, {
    events: [...e, {what: 'by', item: 'x', day: '2027-02-30'}],
  });
  assert.equal(r.ok, false);
  assert.equal(r.save, undefined);
  assert.match(r.text, /2件目/);
});
test('推測は状態を変えず、確かめることに並ぶ。そうなら積まれ、違えば消える', () => {
  const b = createBook([['x']]);
  const r = said(b, {certainty: 'guess', events: [{what: 'done', item: 'x'}]});
  assert.ok(r.ok);
  const s = core.buildState([...b.ev, ...r.save]);
  assert.equal(core.getStatus(s, core.findItem(s, 'x'), TEST_DAY), 'ready');
  assert.equal(core.buildView(s, TEST_DAY).asks.length, 1);
  const of = s.guesses[0].id;
  const ev = [...b.ev, ...r.save];
  const yes = core.addEvents(
    ev,
    [{kind: 'settle', item: 'x', data: {of, ok: true}}],
    screen,
    {now: TEST_NOW},
  ).state;
  assert.deepEqual(
    [core.findItem(yes, 'x').done, yes.guesses.length],
    [true, 0],
  );
  const no = core.addEvents(
    ev,
    [{kind: 'settle', item: 'x', data: {of, ok: false}}],
    screen,
    {now: TEST_NOW},
  ).state;
  assert.deepEqual(
    [core.findItem(no, 'x').done, no.guesses.length],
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
  const b = createBook([['x'], ['y']]);
  const r = said(b, {events: [{what: 'done', item: 'x'}]});
  const ev = [...b.ev, ...r.save];
  const batch = r.save[0].batch;
  const u = undo(ev, core.buildState(ev), {batch}, TEST_NOW);
  const after = core.buildState([...ev, ...u.save]);
  assert.equal(core.findItem(after, 'x').done, false);
  assert.equal(
    undo([...ev, ...u.save], after, {batch}, TEST_NOW).save,
    undefined,
  ); // 送り直しても2つ戻らない
  const mine = core.addEvents(
    ev,
    [{kind: 'top', item: 'y', data: {yes: true}}],
    screen,
    {now: TEST_NOW},
  ).events;
  const no = undo(
    [...ev, ...mine],
    core.buildState([...ev, ...mine]),
    {},
    TEST_NOW,
  );
  assert.equal(no.ok, false);
  assert.match(no.text, /「y」最優先の印を付けた/);
  const v = said(createBook([['x']]), {events: [{what: 'void', ids: ['nai']}]});
  assert.equal(v.ok, false);
});
test('試す: 保存せず、何が変わるかだけを返す', () => {
  const b = createBook([['a'], ['b']], [['a', 'b']]);
  const r = said(b, {try: true, events: [{what: 'done', item: 'a'}]});
  assert.equal(r.save, null);
  assert.match(r.text, /保存していません/);
  assert.match(r.text, /b［b］: まだ先 → 今できる/);
});
test('Museの書き方: 仮の番号、名前での指定、同じ項目の二重作りの防止', () => {
  const b = createBook([['paper']]);
  const r = said(b, {
    events: [
      {what: 'make', item: 't1', title: '図を直す', in: 'paper'},
      {what: 'make', item: 't2', title: '送る', in: 'paper'},
      {what: 'link', item: 't1', to: 't2'},
      {what: 'maybe', item: 't2', spans: ['2026-12-28', '2027-01-05..']},
    ],
  });
  assert.ok(r.ok, r.text);
  const s = core.buildState([...b.ev, ...r.save]);
  const n = s.nodes.find((n) => n.title === '送る');
  assert.deepEqual(n.maybe, [
    ['2026-12-28', '2026-12-28'],
    ['2027-01-05', ''],
  ]);
  assert.equal(s.links.length, 1);
  assert.equal(core.findItem(s, n.in).title, 'paper');
  const again = change(
    [...b.ev, ...r.save],
    s,
    {
      source: {type: 'mail', ref: 'x'},
      certainty: 'record',
      happened: TEST_DAY,
      seen: s.seq,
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
      said(b, {events: [{what: 'maybe', item: 'paper', spans}]}).ok,
      false,
    );
  }
});
test('look の絞り込み: 1件の履歴に出典と後から届いた印が出る', () => {
  const b = createBook([['p'], ['x', {in: 'p'}], ['y']]);
  b.put([{kind: 'check', item: 'x'}]);
  assert.match(
    look(b.s, {item: 'x'}, TEST_NOW).text,
    /最後に確かめた日: 2026-12-26（Muse・記録・メール「試験のメール」）/,
  );
  assert.ok(!look(b.s, {within: 'p'}, TEST_NOW).text.includes('y［y］'));
  assert.match(look(b.s, {find: 'y'}, TEST_NOW).text, /y［y］/);
  assert.equal(look(b.s, {item: 'nai'}, TEST_NOW).ok, false);
  for (const part of ['now', 'wait', 'items', 'recent']) {
    assert.ok(look(b.s, {part}, TEST_NOW).ok);
  }
});

/* ---------- 使ってみて足したもの（2026-12-26） ---------- */
const go = (b, a) => {
  const r = said(b, a);
  assert.ok(r.ok, r.text);
  const ev = [...b.ev, ...(r.save ?? [])];
  return {ev, s: core.buildState(ev), r};
};
test('送り直し: 同じ中身は2度積まない。番号を付ければ seen が変わっても見分け、別の中身なら断る', () => {
  const b = createBook([['x']]);
  const a = {events: [{what: 'make', title: '新しい'}], seen: b.s.seq};
  const one = go(b, a);
  const two = said(one, a);
  assert.ok(two.ok);
  assert.equal(two.save, undefined);
  assert.match(two.text, /もう積んであります/);
  const k = {events: [{what: 'done', item: 'x'}], batch: 'muse-0001'};
  const c = go(one, k);
  const again = said(c, k);
  assert.equal(again.save, undefined);
  assert.ok(again.ok);
  assert.equal(said(c, {...k, events: [{what: 'check', item: 'x'}]}).ok, false);
  const u = undo(c.ev, c.s, {batch: 'muse-0001'}, TEST_NOW);
  assert.ok(u.ok, u.text);
  const after = [...c.ev, ...u.save];
  assert.match(
    said({ev: after, s: core.buildState(after)}, k).text,
    /その後に取り消して/,
  );
  assert.equal(said(b, {...k, batch: 'あ'}).ok, false);
});
test('推測の項目: 確かめることに並び、項目にはならない。そうなら項目になり、違えば消える', () => {
  const b = createBook([['p']]);
  const g = go(b, {
    certainty: 'guess',
    events: [{what: 'make', title: '宮沢の候補', in: 'p'}],
  });
  const of = g.s.guesses[0].id;
  assert.equal(g.s.nodes.length, 1);
  assert.match(look(g.s, {}, TEST_NOW).text, /「宮沢の候補」という項目を作る/);
  assert.equal(core.buildView(g.s, TEST_DAY, 'p').asks.length, 1);
  assert.equal(
    said(g, {events: [{what: 'make', title: '宮沢の候補'}]}).ok,
    false,
  );
  assert.equal(
    said(g, {certainty: 'guess', events: [{what: 'settle', of, ok: true}]}).ok,
    false,
  );
  const yes = go(g, {events: [{what: 'settle', of, ok: true}]}).s;
  assert.deepEqual(
    [yes.nodes.at(-1).title, yes.nodes.at(-1).in, yes.guesses.length],
    ['宮沢の候補', 'p', 0],
  );
  const no = go(g, {events: [{what: 'settle', of, ok: false}]}).s;
  assert.deepEqual([no.nodes.length, no.guesses.length], [1, 0]);
  const m = go(b, {
    events: [
      {what: 'make', item: 't', title: '撮影'},
      {what: 'on', item: 't', day: day(9), certainty: 'guess'},
    ],
  }).s;
  assert.equal(core.getStatus(m, m.nodes.at(-1), TEST_DAY), 'unset');
  assert.equal(m.guesses.length, 1);
});
test('締切の時刻: 日本時間で持ち、時差付きは直す。残り日数や重なりは日で見る', () => {
  const b = createBook([['x'], ['y', {by: {day: '2027-01-11'}}]]);
  const {s} = go(b, {
    events: [{what: 'by', item: 'x', day: '2027-01-10T23:59+01:00'}],
  });
  assert.equal(core.findItem(s, 'x').by, '2027-01-11T07:59');
  assert.match(look(s, {}, TEST_NOW).text, /x［x］ 1\/11 07:59まで/);
  assert.equal(core.buildView(s, TEST_DAY).dues[0].items.length, 2);
  assert.equal(
    core.findNearestDue(s, core.findItem(s, 'x'), TEST_DAY).left,
    16,
  );
  const t = go(b, {
    events: [{what: 'on', item: 'x', day: `${TEST_DAY}T16:00`}],
  }).s;
  assert.equal(core.getStatus(t, core.findItem(t, 'x'), TEST_DAY), 'ready');
  for (const d of ['2027-01-11T25:00', '2027-01-11T10:00-09:00x']) {
    assert.equal(
      said(b, {events: [{what: 'by', item: 'x', day: d}]}).ok,
      false,
    );
  }
  assert.equal(
    said(b, {events: [{what: 'on', item: 'x', day: '2027-01-11T17:00-16:00'}]})
      .ok,
    false,
  );
});
test('使えない時間: やることに並ばず、次を止めず、重なる予定だけを知らせる', () => {
  const b = createBook([
    ['x', {on: {days: ['2027-02-03']}}],
    ['y', {on: {days: ['2027-01-02T11:00']}}],
    ['z', {on: {days: ['2027-01-02T13:00']}}],
    ['w'],
  ]);
  const {s} = go(b, {
    events: [
      {what: 'make', item: 'a', title: '不在', kind: 'block'},
      {what: 'on', item: 'a', days: ['2027-02-01..2027-02-07']},
      {what: 'make', item: 'c', title: '買い物', kind: 'block'},
      {what: 'weekly', item: 'c', week: '土', time: '10:00-12:00'},
    ],
  });
  const v = core.buildView(s, TEST_DAY);
  assert.ok(!v.now.some((x) => x.node.kind === 'block'));
  assert.ok(v.now.some((x) => x.node.id === 'w'));
  assert.deepEqual(
    v.found
      .filter((f) => f.title === '使えない時間に予定')
      .map((f) => f.node.id),
    ['x', 'y'],
  );
  assert.match(look(s, {}, TEST_NOW).text, /不在［[\w-]+］ 2\/1〜2\/7/);
  assert.match(look(s, {}, TEST_NOW).text, /毎週土 10:00-12:00/);
  assert.equal(
    said(b, {events: [{what: 'weekly', item: 'w', week: '土'}]}).ok,
    false,
  );
  assert.equal(
    said(b, {
      events: [
        {what: 'make', item: 'c', title: 'c', kind: 'block'},
        {what: 'weekly', item: 'c', week: 'x'},
      ],
    }).ok,
    false,
  );
});
test('入れ物の最優先は、中の並びを変えず、理由にだけ出る', () => {
  const v = core.buildView(
    createBook([
      ['p', {top: {yes: true}}],
      ['a', {in: 'p'}],
      ['b', {by: {day: day(20)}}],
      ['c', {top: {yes: true}}],
    ]).s,
    TEST_DAY,
  );
  assert.deepEqual(
    v.now.map((x) => x.node.id),
    ['c', 'b', 'a'],
  );
  assert.match(v.now[2].why, /最優先の「p」の中/);
});
test('間に作業がない: 2日以内の隣り合う予定では出さない', () => {
  const n = (d) =>
    core
      .buildView(
        createBook(
          [
            ['a', {by: {day: day(1)}}],
            ['b', {on: {days: [day(1 + d)]}}],
          ],
          [['a', 'b']],
        ).s,
        TEST_DAY,
      )
      .found.filter((f) => f.title === '間に作業がない').length;
  assert.deepEqual([1, 2, 3, 4, 8].map(n), [0, 0, 1, 1, 1]);
  const b = createBook(
    [
      ['a', {by: {day: day(1)}}],
      ['b', {on: {days: [day(9)]}}],
      ['off', {kind: 'block', on: {days: [2, 3, 4, 5, 6].map(day)}}],
    ],
    [['a', 'b']],
  );
  const f = (s) =>
    core.buildView(s, TEST_DAY).found.some((f) => f.title === '間に作業がない');
  assert.equal(f(b.s), true);
  b.put([{kind: 'on', item: 'off', data: {days: [2, 3, 4, 5, 6, 7].map(day)}}]);
  assert.equal(f(b.s), false);
});
test('待ち: いつまで待つか、来なければどうするか、担当が見える。その日が来たら知らせる', () => {
  const b = createBook([
    [
      'w',
      {kind: 'wait', who: '甲さん', at: daysAgo(9), owner: {who: '乙さん'}},
    ],
    ['x'],
  ]);
  const at = (d) =>
    go(b, {events: [{what: 'until', item: 'w', day: d, then: '電話する'}]}).s;
  assert.match(
    look(at(day(2)), {part: 'wait'}, TEST_NOW).text,
    /甲さん 9日 w［w］（担当 乙さん）。12\/28まで待つ、来なければ「電話する」/,
  );
  assert.deepEqual(
    [day(2), TEST_DAY].map((d) =>
      core
        .buildView(at(d), TEST_DAY)
        .found.filter((f) => /待/.test(f.title))
        .map((f) => f.title),
    ),
    [[], ['待つのを決め直す日']],
  );
  assert.equal(
    said(b, {events: [{what: 'until', item: 'x', day: TEST_DAY}]}).ok,
    false,
  );
});
test('名前の一部と、前の束の仮の番号で指せる。2つ以上当たれば選ばず聞き返す', () => {
  const b = go(createBook([]), {
    events: [
      {what: 'make', item: 'amaze', title: 'A MAZE. に提出する'},
      {what: 'make', item: 't2', title: '提出の動画'},
    ],
  });
  const n = core.findItem(
    go(b, {events: [{what: 'done', item: 'amaze'}]}).s,
    b.s.nodes[0].id,
  );
  assert.equal(n.done, true);
  assert.ok(go(b, {events: [{what: 'done', item: '動画'}]}).s.nodes[1].done);
  const no = said(b, {events: [{what: 'done', item: '提出'}]});
  assert.equal(no.ok, false);
  assert.match(no.text, /2件あります/);
  assert.equal(said(b, {events: [{what: 'done', item: '画'}]}).ok, false);
});
test('今日と7日の枠: 重なり、待ち、決めることだけが、その枠の分だけ出る', () => {
  const b = go(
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
  const d = core.buildFrame(b.s, TEST_DAY, 1);
  const w = core.buildFrame(b.s, TEST_DAY, 7);
  const names = (xs) =>
    xs
      .map((p) =>
        p
          .map((n) => n.title)
          .sort()
          .join(),
      )
      .sort();
  assert.deepEqual(names(d.days[0].over), ['meet,休憩', 'meet,talk'].sort());
  assert.deepEqual(
    [d.waits.length, d.decide.length, d.work.map((x) => x.node.id)],
    [0, 0, ['noon', 'meet', 'talk']],
  );
  assert.deepEqual(
    w.decide.map((x) => x.node.id).sort(),
    ['maybe1', 'reply'].sort(),
  );
  assert.deepEqual(
    [w.waits.map((x) => x.node.id), w.rest.waits],
    [['reply'], 1],
  );
  assert.ok(
    w.work.some((x) => x.node.id === 'send') &&
      !w.work.some((x) => x.node.id === 'far'),
  );
  assert.match(
    look(b.s, {part: 'today'}, TEST_NOW).text,
    /16:00-17:00 予定 meet/,
  );
  assert.ok(!look(b.s, {part: 'today'}, TEST_NOW).text.includes('send'));
  assert.match(look(b.s, {part: 'week'}, TEST_NOW).text, /12\/31 締切 send/);
});

test('担当: ほかの人の番と担当未定は、本人の今できることに混ざらない。入れ物の担当は引き継ぎ、書いてあればそれが勝つ', () => {
  const b = go(createBook([]), {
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
  const v = core.buildView(b.s, TEST_DAY);
  const t = (xs) => xs.map((x) => x.node.title);
  assert.deepEqual(
    [t(v.now), t(v.theirs), t(v.unset)],
    [['下書き', '二人で'], ['動画'], ['撮影', '誰か']],
  );
  const l = look(b.s, {}, TEST_NOW).text;
  assert.match(l, /甲さん: 動画［[\w-]+］ 12\/27まで。終わると「判断」へ/);
  assert.match(
    look(b.s, {find: '下書き'}, TEST_NOW).text,
    /担当 本人、「企画」から/,
  );
  assert.match(b.r.text, /「誰か」: 担当の記録がない/);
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
  const b = go(createBook([]), {
    events: [
      {what: 'make', item: 'a', title: 'Taroが動画を判断', owner: 'Taro'},
      {what: 'make', item: 'z', title: 'Tarotの本', owner: '甲さん'},
    ],
  });
  assert.equal(core.buildView(b.s, TEST_DAY).now.length, 0);
  assert.match(
    look(b.s, {}, TEST_NOW).text,
    /※本人の名前が決まっていない.*Taro、甲さん/,
  );
  const c = go(b, {
    events: [{what: 'me', title: '太郎', names: ['Taro']}],
    certainty: 'said',
  });
  const n = c.s.nodes[0];
  assert.deepEqual(
    [
      n.title,
      n.owner,
      c.s.nodes[1].title,
      core.buildView(c.s, TEST_DAY).now.length,
    ],
    ['太郎が動画を判断', '太郎', 'Tarotの本', 1],
  );
  assert.equal(c.ev[0].data.title, 'Taroが動画を判断');
  assert.ok(
    go(c, {events: [{what: 'done', item: 'Taroが動画を判断'}]}).s.nodes[0].done,
  );
  assert.ok(!/Taro(?!t)/.test(look(c.s, {item: n.id}, TEST_NOW).text));
  assert.equal(
    said(b, {
      events: [{what: 'me', title: '太郎', names: ['Taro']}],
      certainty: 'guess',
    }).ok,
    false,
  );
  assert.equal(
    core.buildView(
      go(c, {events: [{what: 'make', title: '別', owner: '本人'}]}).s,
      TEST_DAY,
    ).now.length,
    2,
  );
  for (const names of [['(.*'], ['a+b\\'], ['太郎']]) {
    go(b, {events: [{what: 'me', title: '太郎', names}]});
  }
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
  const n = core.buildView(
    createBook([
      ...items,
      ['o', {kind: 'block', on: {days: [TEST_DAY]}, in: 'p'}],
    ]).s,
    TEST_DAY,
  ).now;
  assert.match(n.at(-1).why, /今日は「o」で使えない/);
  assert.equal(n.at(-1).node.id, 'x');
});
test('時間の規模: 30日、いちばん遠い締切まで、来週へずらした枠', () => {
  const s = createBook(
    [
      ['a', {by: {day: day(2)}}],
      ['b', {by: {day: day(9)}}],
      ['c', {by: {day: day(20)}}],
      ['d', {by: {day: day(65)}}],
      ['a2', {on: {days: [day(3)]}}],
    ],
    [['b', 'c']],
  ).s;
  const at = (a) => look(s, a, TEST_NOW).text;
  const has = (t, ...xs) =>
    ['a', 'b', 'c', 'd'].filter((x) => t.includes(`［${x}］`)).join('') ===
    xs.join('');
  assert.equal(core.getHorizonDays(s, TEST_DAY), 66);
  assert.ok(has(at({part: 'week'}), 'a'));
  assert.ok(has(at({part: 'week', from: day(7)}), 'b'));
  assert.ok(has(at({part: 'month'}), 'a', 'b', 'c'));
  assert.match(at({part: 'month'}), /この先の締切1件/);
  assert.ok(has(at({part: 'until'}), 'a', 'b', 'c', 'd'));
  assert.match(at({part: 'until'}), /d［d］（担当 本人） あと65日/);
  assert.match(at({part: 'month'}), /c［c］.*あと20日、使える日 12\/12日/);
  for (const a of [{from: 'x'}, {days: 0}, {days: 9999}]) {
    assert.equal(look(s, a, TEST_NOW).ok, false);
  }
});
test('題名に状態や日付が入っていれば知らせ、古い情報は日数が出る', () => {
  const r = said(createBook([]), {
    events: [{what: 'make', title: '払う（未払い、12/16時点）', owner: '本人'}],
  });
  assert.match(r.text, /題名に状態や日付/);
  const b = createBook([['x', {at: daysAgo(10)}]]);
  assert.match(
    look(b.s, {}, TEST_NOW).text,
    /x［x］ 日付も印もない|10日前の情報/,
  );
  assert.match(
    look(b.s, {item: 'x'}, TEST_NOW).text,
    /記録なし（情報は10日前）/,
  );
  assert.ok(
    core
      .buildView(b.s, TEST_DAY)
      .found.some((f) => f.title === '確かめた記録がない'),
  );
  b.put([{kind: 'check', item: 'x'}]);
  assert.ok(!core.buildView(b.s, TEST_DAY).found.length);
});

/* ---------- 地図から引き継いだ判断 ---------- */
test('順番、入れ子、待ちの日数', () => {
  const b = createBook(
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
  assert.deepEqual(['send', 'back', 'work'].map(b.st), [
    'ready',
    'rest',
    'rest',
  ]);
  b.put([{kind: 'done', item: 'send'}], {happened: daysAgo(2)});
  assert.deepEqual(['back', 'work'].map(b.st), ['wait', 'rest']);
  assert.equal(core.buildView(b.s, TEST_DAY).waits[0].days, 2); // 相手の番になった日から
  b.put([{kind: 'reply', item: 'back'}]);
  assert.equal(b.st('work'), 'ready');
});
test('中が全部終わっても、包みは本人に聞く。中に続きが増えれば開き直す', () => {
  const b = createBook([['p'], ['a', {in: 'p', done: true}]]);
  assert.equal(b.st('p'), 'check');
  b.put([{kind: 'done', item: 'p'}]);
  assert.equal(b.st('p'), 'done');
  b.put([{kind: 'make', item: 'c', data: {title: '続き', in: 'p'}}]);
  assert.equal(b.st('p'), 'open');
  assert.equal(b.st('c'), 'ready');
  for (const kind of ['wish', 'habit']) {
    assert.equal(createBook([['p'], ['a', {in: 'p', kind}]]).st('p'), 'open');
  }
});
test('やめても前後の順番は残り、中身は外へ出る。中身ごともやめられる', () => {
  const b = createBook(
    [['a'], ['x'], ['b'], ['k', {in: 'x'}]],
    [
      ['a', 'x'],
      ['x', 'b'],
    ],
  );
  b.put([{kind: 'drop', item: 'x'}]);
  assert.equal(b.st('b'), 'rest');
  assert.deepEqual(
    b.s.links.map((l) => l.from + l.to),
    ['ab'],
  );
  assert.equal(find(b, 'k').in, null);
  const c = createBook([['x'], ['k', {in: 'x'}]]);
  c.put([{kind: 'drop', item: 'x', data: {deep: true}}]);
  assert.equal(c.s.nodes.length, 0);
});
test('輪になる線や入れ子は断る', () => {
  const b = createBook([['a'], ['b', {in: 'a'}], ['c']], [['a', 'c']]);
  for (const o of [
    {kind: 'link', item: 'c', data: {to: 'b'}},
    {kind: 'link', item: 'b', data: {to: 'a'}},
    {kind: 'move', item: 'a', data: {in: 'b'}},
    {kind: 'link', item: 'c', data: {to: 'c'}},
  ]) {
    assert.equal(
      core.addEvents(b.ev, [o], TEST_SOURCE, {now: TEST_NOW}).ok,
      false,
      JSON.stringify(o),
    );
  }
});
test('予定、候補、締切の重なりは別々。包みと中身は重なりにしない', () => {
  const d = {days: [day(2)]};
  const b = createBook([
    ['a', {on: d}],
    ['b', {on: d}],
    ['c', {maybe: {spans: [[day(2), day(2)]]}}],
    ['p', {by: {day: day(9)}}],
    ['q', {in: 'p', by: {day: day(9)}}],
    ['r', {by: {day: day(9)}}],
  ]);
  const v = core.buildView(b.s, TEST_DAY);
  assert.deepEqual(
    v.clash.map((c) => c.items.map((n) => n.id)),
    [['a', 'b']],
  );
  assert.deepEqual(
    v.soft.map((c) => c.maybe.map((n) => n.id)),
    [['c']],
  );
  assert.deepEqual(
    v.dues.map((c) => c.items.map((n) => n.id)),
    [['q', 'r']],
  );
  assert.deepEqual([b.st('a'), b.st('c')], ['rest', 'ready']);
});
test('点検: 間に作業がない、長い待ち、古い、分かれ道の先の締切', () => {
  const b = createBook(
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
      .buildView(b.s, TEST_DAY)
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
  b.put([{kind: 'check', item: 'old'}]);
  assert.ok(!core.buildView(b.s, TEST_DAY).stale.length);
});
test('でたらめな出来事でも止まらず、どの順で届いても同じ答えになる', () => {
  let z = 7;
  const R = (n) => (z = (z * 48271) % 2147483647) % n;
  for (let k = 0; k < 60; k++) {
    let ev = [];
    const now = TEST_NOW;
    for (let i = 0; i < 40; i++) {
      const s = core.buildState(ev);
      const any = () => s.nodes[R(s.nodes.length || 1)]?.id ?? 'x';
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
      ][R(17)];
      const data =
        {
          make: {
            title: 't' + i,
            in: R(2) ? any() : null,
            kind: ['task', 'wait', 'wish', 'habit', 'block'][R(5)],
          },
          link: {to: any(), when: ['', 'A', 'B'][R(3)]},
          move: {in: R(3) ? any() : null},
          decide: {result: 'AB'[R(2)]},
          void: {ids: [ev[R(ev.length || 1)]?.id ?? 'x']},
          by: {day: day(R(20))},
          on: {days: [day(R(9))]},
          type: {kind: ['task', 'wait', 'wish', 'habit', 'block'][R(5)]},
          unlink: {to: any()},
          ask: {who: '甲'},
        }[kind] ?? {};
      const r = core.addEvents(
        ev,
        [
          {
            kind,
            item: kind === 'make' ? 'i' + i : any(),
            data,
            happened: daysAgo(R(9)),
          },
        ],
        TEST_SOURCE,
        {now, start: s},
      );
      if (r.ok) {
        ev = [...ev, ...r.events];
      }
    }
    const s = core.buildState(ev);
    const t = look(s, {}, TEST_NOW).text;
    assert.ok(t.length);
    core.buildView(s, TEST_DAY);
    assert.equal(
      look(core.buildState([...ev].reverse()), {}, TEST_NOW).text,
      t,
    );
  }
});
test('極限の場面: 200件に、割り込み10件と、古い情報5件が混ざっても、3つの答えが崩れない', () => {
  let ev = createLargeBook(200);
  const s0 = core.buildState(ev);
  const v0 = core.buildView(s0, TEST_DAY);
  const waits = v0.waits.slice(0, 5);
  let errors = 0;
  const put = (a) => {
    const s = core.buildState(ev);
    const r = change(
      ev,
      s,
      {
        source: {type: 'mail', ref: '割り込み'},
        certainty: 'record',
        happened: TEST_DAY,
        seen: s.seq,
        ...a,
      },
      TEST_NOW,
    );
    if (!r.ok) {
      errors++;
    } else {
      ev = [...ev, ...r.save];
    }
  };
  waits.forEach((w, i) => {
    put({
      events: [{what: 'reply', item: w.node.id}],
      happened: `${TEST_DAY}T09:00`,
    });
    put({
      events: [
        {what: 'make', title: `割り込み${i}`},
        {what: 'make', title: `別の割り込み${i}`},
      ],
    });
    put({
      events: [{what: 'ask', item: w.node.id, who: w.who}],
      happened: daysAgo(2),
    });
  });
  const v = core.buildView(core.buildState(ev), TEST_DAY);
  assert.equal(errors, 0);
  assert.equal(
    v.waits.length,
    v0.waits.length -
      5 +
      v.waits.filter((w) => !v0.waits.some((o) => o.node.id === w.node.id))
        .length,
  );
  assert.ok(waits.every((w) => !v.waits.some((x) => x.node.id === w.node.id)));
  assert.deepEqual(
    v.clash.map((c) => c.date),
    v0.clash.map((c) => c.date),
  );
  assert.ok(v.now[0].rank <= v0.now[0].rank);
});
test('実例: 考えたことをメモに書ける。最後の出来事や放置の日数は変わらず、Museは読めるが書けない', () => {
  const b = createBook([['v', {at: daysAgo(5)}]]);
  const last = find(b, 'v').last.id;
  b.put(
    [{kind: 'note', item: 'v', data: {text: '音が小さい\n先に3本だけ見る'}}],
    screen,
  );
  const n = find(b, 'v');
  assert.equal(n.note, '音が小さい\n先に3本だけ見る');
  assert.equal(n.last.id, last);
  assert.equal(core.countIdleDays(n, TEST_DAY), 5);
  assert.match(
    look(b.s, {item: 'v'}, TEST_NOW).text,
    /■本人のメモ\n音が小さい\n先に3本だけ見る/,
  );
  b.put([{kind: 'note', item: 'v', data: {text: '書き直した'}}], screen);
  b.put(
    [{kind: 'void', data: {ids: core.findUndoTarget(b.s, 'me').ids}}],
    screen,
  );
  assert.match(find(b, 'v').note, /3本だけ/);
  assert.equal(
    core.addEvents(
      b.ev,
      [{kind: 'note', item: 'v', data: {text: 'あ'.repeat(5001)}}],
      screen,
      {now: TEST_NOW},
    ).ok,
    false,
  );
});
