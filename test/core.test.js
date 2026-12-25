import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../web/core.js';
import { look, change, undo } from '../worker/muse.js';
import { NOW, T, SRC, ago, big, book } from './data.js';
const find = (b, id) => C.find(b.s, id), day = n => C.addDays(T, n), screen = { by: '本人', certainty: 'said', source: { type: 'screen', ref: '画面操作' }, happened: `${T}T11:00` };
const said = (b, a) => change(b.ev, b.s, { source: { type: 'mail', ref: '試験のメール' }, certainty: 'record', happened: T, seen: b.s.seq, ...a }, NOW);

/* ---------- 受け入れ確認 ---------- */
test('受け入れ1: 返信済みは待ちに残らず、後から届いた古い催促でも戻らない', () => {
  const b = book([['r', { kind: 'wait', at: ago(9), ask: { who: '甲さん' } }]]);
  assert.equal(C.view(b.s, T).waits[0].days, 9);
  b.put([{ kind: 'reply', item: 'r' }], { by: '甲さん', happened: ago(1) }); assert.equal(C.view(b.s, T).waits.length, 0);
  b.put([{ kind: 'ask', item: 'r', data: { who: '甲さん' } }], { happened: ago(4) }); assert.equal(C.view(b.s, T).waits.length, 0); assert.ok(b.s.late.has(b.ev.at(-1).id));
});
test('受け入れ2、3: 候補と決める作業が両方見え、候補は前の作業の締切にならない', () => {
  const b = book([['pick'], ['go', { maybe: { spans: [[day(2), day(2)], [day(10), '']] } }]], [['pick', 'go']]);
  assert.equal(C.due(b.s, find(b, 'pick'), T), null); const t = look(b.s, {}, NOW).text;
  assert.match(t, /pick［pick］ 日付も印もない/); assert.match(t, /「go」の候補は12\/28か1\/5以降/);
  b.put([{ kind: 'on', item: 'go', data: { days: [day(2)] } }]); assert.equal(C.due(b.s, find(b, 'pick'), T).date, day(2)); assert.deepEqual(find(b, 'go').maybe, []);
});
test('受け入れ4: 道を決めると、通らなかった道が合流から外れる', () => {
  const b = book([['p'], ['j', { in: 'p' }], ['a', { in: 'p' }], ['a2', { in: 'p' }], ['b', { in: 'p' }], ['m', { in: 'p' }]], [['j', 'a', '続ける'], ['j', 'b', '抜ける'], ['a', 'a2'], ['a2', 'm'], ['b', 'm']]);
  assert.deepEqual(['a', 'b', 'm'].map(b.st), ['rest', 'rest', 'rest']);
  for (const ops of [[{ kind: 'done', item: 'j' }], [{ kind: 'decide', item: 'j', data: { result: 'やめる' } }]]) assert.equal(C.add(b.ev, ops, SRC, { now: NOW }).ok, false);
  b.put([{ kind: 'decide', item: 'j', data: { result: '抜ける' } }]); assert.deepEqual(['a', 'a2', 'b', 'm'].map(b.st), ['off', 'off', 'ready', 'rest']);
  b.put([{ kind: 'done', item: 'b' }]); assert.equal(b.st('m'), 'ready'); b.put([{ kind: 'done', item: 'm' }]); assert.equal(b.st('p'), 'check');
});
test('受け入れ5: 習慣は今日やっても、日本の明日には戻る', () => {
  const b = book([['h', { kind: 'habit', done: true }]]), next = C.today(Date.parse('2026-12-26T15:01:00Z'));
  assert.equal(b.ev.at(-1).kind, 'did'); assert.equal(C.view(b.s, T).habits[0].did, true); assert.equal(next, '2026-12-27'); assert.equal(C.view(b.s, next).habits[0].did, false);
});
test('受け入れ7: 本人とMuseが同時に変えても消えない。同じ所なら断り、何が変わったかを返す', () => {
  const b = book([['x']]), seen = b.s.seq; b.put([{ kind: 'by', item: 'x', data: { day: day(5) } }], screen);
  const no = said(b, { seen, events: [{ what: 'by', item: 'x', day: day(9) }] }); assert.equal(no.ok, false); assert.match(no.text, /締切を12\/31にした/);
  const ok = said(b, { seen, events: [{ what: 'owner', item: 'x', who: '乙さん' }] }); assert.ok(ok.ok); const s = C.build([...b.ev, ...ok.save]), n = C.find(s, 'x'); assert.deepEqual([n.by, n.owner], [day(5), '乙さん']);
});
test('受け入れ8: 200件でも、別に書いた単純な計算と3つの答えが同じで、読む量は決めた内に収まる', () => {
  const ev = big(200), s = C.build(ev), v = C.view(s, T), M = {};
  assert.equal(s.nodes.length, 200);
  for (const e of ev) { const o = M[e.item] ??= { pre: [], next: [] }, d = e.data; if (e.kind === 'make') Object.assign(o, d); if (e.kind === 'on') o.on = d.days[0]; if (e.kind === 'by') o.by = d.day; if (e.kind === 'done') o.done = 1; if (e.kind === 'ask') Object.assign(o, { since: e.happened, who: d.who }); }
  for (const e of ev) if (e.kind === 'link') { M[e.data.to].pre.push(e.item); M[e.item].next.push(e.data.to); }
  const held = o => o.pre.some(p => !M[p].done && !['habit', 'wish'].includes(M[p].kind)), all = Object.values(M);
  assert.deepEqual(v.waits.map(w => `${w.who}${w.days}${w.n.title}`).sort(), all.filter(o => o.kind === 'wait' && !held(o)).map(o => `${o.who}${C.gap(o.since, T)}${o.title}`).sort());
  const on = {}; for (const o of all) if (o.on && !o.done) (on[o.on] ??= []).push(o.title);
  assert.deepEqual(v.clash.map(c => [c.date, c.items.map(n => n.title).sort()]), Object.entries(on).filter(([, l]) => l.length > 1).map(([d, l]) => [d, l.sort()]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const due = k => { let best; const go = k => { const o = M[k]; if (o.done || ['habit', 'wish'].includes(o.kind)) return; for (const d of [o.on, o.by]) if (d && (!best || d < best)) best = d; o.next.forEach(go); }; go(k); return best; };
  const want = Object.keys(M).filter(k => M[k].kind === 'task' && !M[k].done && !held(M[k]) && !(M[k].on > T)).map(k => { const d = due(k), left = d ? C.gap(T, d) : 1e6; return [left <= 3 ? 0 : M[k].in === 'a0' ? 1 : d ? 2 : 3, left]; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  assert.equal(v.now.length, want.length); assert.deepEqual(v.now.map(x => [x.rank, x.d?.left ?? 1e6]), want);
  const size = look(s, {}, NOW).text.length; console.log(`# 200件の look: ${size}字`); assert.ok(size < 12000);
});

/* ---------- 出来事の決まり ---------- */
test('出典、確かさ、起きた時刻が無いか未来なら、1件も積まない', () => {
  const b = book([['x']]), e = [{ what: 'done', item: 'x' }];
  for (const a of [{ source: { type: 'mail', ref: '' } }, { source: undefined }, { certainty: undefined }, { happened: undefined }, { happened: day(1) }, { happened: `${T}T23:59` }, { happened: '12/25' }, { seen: undefined }, { seen: 99 }, { source: { type: 'screen', ref: 'x' } }]) assert.equal(said(b, { events: e, ...a }).ok, false, JSON.stringify(a));
  const r = said(b, { events: [...e, { what: 'by', item: 'x', day: '2027-02-30' }] }); assert.equal(r.ok, false); assert.equal(r.save, undefined); assert.match(r.text, /2件目/);
});
test('推測は状態を変えず、確かめることに並ぶ。そうなら積まれ、違えば消える', () => {
  const b = book([['x']]); const r = said(b, { certainty: 'guess', events: [{ what: 'done', item: 'x' }] }); assert.ok(r.ok); const s = C.build([...b.ev, ...r.save]);
  assert.equal(C.status(s, C.find(s, 'x'), T), 'ready'); assert.equal(C.view(s, T).asks.length, 1); const of = s.guesses[0].id, ev = [...b.ev, ...r.save];
  const yes = C.add(ev, [{ kind: 'settle', item: 'x', data: { of, ok: true } }], screen, { now: NOW }).state; assert.deepEqual([C.find(yes, 'x').done, yes.guesses.length], [true, 0]);
  const no = C.add(ev, [{ kind: 'settle', item: 'x', data: { of, ok: false } }], screen, { now: NOW }).state; assert.deepEqual([C.find(no, 'x').done, no.guesses.length], [false, 0]);
  assert.equal(said(b, { certainty: 'guess', events: [{ what: 'make', title: '言っていない' }] }).ok, false);
});
test('間違いは消さずに打ち消す。打ち消しも打ち消せる。履歴には全部残る', () => {
  const b = book([['x', { done: true }]]), id = b.ev.at(-1).id; b.put([{ kind: 'void', item: 'x', data: { ids: [id] } }]); assert.equal(b.st('x'), 'ready');
  b.put([{ kind: 'void', item: 'x', data: { ids: [b.ev.at(-1).id] } }]); assert.equal(b.st('x'), 'done'); assert.equal(b.ev.length, 4);
});
test('戻す: 直前のMuseの変更だけを打ち消す。本人が画面で変えた後は断る', () => {
  const b = book([['x'], ['y']]), r = said(b, { events: [{ what: 'done', item: 'x' }] }), ev = [...b.ev, ...r.save], batch = r.save[0].batch;
  const u = undo(ev, C.build(ev), { batch }, NOW), after = C.build([...ev, ...u.save]); assert.equal(C.find(after, 'x').done, false);
  assert.equal(undo([...ev, ...u.save], after, { batch }, NOW).save, undefined); // 送り直しても2つ戻らない
  const mine = C.add(ev, [{ kind: 'top', item: 'y', data: { yes: true } }], screen, { now: NOW }).events, no = undo([...ev, ...mine], C.build([...ev, ...mine]), {}, NOW); assert.equal(no.ok, false); assert.match(no.text, /「y」最優先の印を付けた/);
  const v = said(book([['x']]), { events: [{ what: 'void', ids: ['nai'] }] }); assert.equal(v.ok, false);
});
test('試す: 保存せず、何が変わるかだけを返す', () => {
  const b = book([['a'], ['b']], [['a', 'b']]), r = said(b, { try: true, events: [{ what: 'done', item: 'a' }] }); assert.equal(r.save, null); assert.match(r.text, /保存していません/); assert.match(r.text, /b［b］: まだ先 → 今できる/);
});
test('Museの書き方: 仮の番号、名前での指定、同じ項目の二重作りの防止', () => {
  const b = book([['paper']]), r = said(b, { events: [{ what: 'make', item: 't1', title: '図を直す', in: 'paper' }, { what: 'make', item: 't2', title: '送る', in: 'paper' }, { what: 'link', item: 't1', to: 't2' }, { what: 'maybe', item: 't2', spans: ['2026-12-28', '2027-01-05..'] }] });
  assert.ok(r.ok, r.text); const s = C.build([...b.ev, ...r.save]), n = s.nodes.find(n => n.title === '送る'); assert.deepEqual(n.maybe, [['2026-12-28', '2026-12-28'], ['2027-01-05', '']]); assert.equal(s.links.length, 1); assert.equal(C.find(s, n.in).title, 'paper');
  const again = change([...b.ev, ...r.save], s, { source: { type: 'mail', ref: 'x' }, certainty: 'record', happened: T, seen: s.seq, events: [{ what: 'make', title: '送る', in: 'paper' }] }, NOW); assert.equal(again.ok, false); assert.match(again.text, /もうあります/);
  for (const spans of [['1/5以降'], ['..'], ['2027-01-08..2027-01-05'], ['2027-01-05..x']]) assert.equal(said(b, { events: [{ what: 'maybe', item: 'paper', spans }] }).ok, false);
});
test('look の絞り込み: 1件の履歴に出典と後から届いた印が出る', () => {
  const b = book([['p'], ['x', { in: 'p' }], ['y']]); b.put([{ kind: 'check', item: 'x' }]);
  assert.match(look(b.s, { item: 'x' }, NOW).text, /最後に確かめた日: 2026-12-26（Muse・記録・メール「試験のメール」）/); assert.ok(!look(b.s, { within: 'p' }, NOW).text.includes('y［y］')); assert.match(look(b.s, { find: 'y' }, NOW).text, /y［y］/); assert.equal(look(b.s, { item: 'nai' }, NOW).ok, false);
  for (const part of ['now', 'wait', 'items', 'recent']) assert.ok(look(b.s, { part }, NOW).ok);
});

/* ---------- 地図から引き継いだ判断 ---------- */
test('順番、入れ子、待ちの日数', () => {
  const b = book([['send', { at: ago(9) }], ['back', { kind: 'wait', at: ago(9) }], ['work', { at: ago(9) }]], [['send', 'back'], ['back', 'work']]);
  assert.deepEqual(['send', 'back', 'work'].map(b.st), ['ready', 'rest', 'rest']); b.put([{ kind: 'done', item: 'send' }], { happened: ago(2) }); assert.deepEqual(['back', 'work'].map(b.st), ['wait', 'rest']); assert.equal(C.view(b.s, T).waits[0].days, 2); // 相手の番になった日から
  b.put([{ kind: 'reply', item: 'back' }]); assert.equal(b.st('work'), 'ready');
});
test('中が全部終わっても、包みは本人に聞く。中に続きが増えれば開き直す', () => {
  const b = book([['p'], ['a', { in: 'p', done: true }]]); assert.equal(b.st('p'), 'check'); b.put([{ kind: 'done', item: 'p' }]); assert.equal(b.st('p'), 'done');
  b.put([{ kind: 'make', item: 'c', data: { title: '続き', in: 'p' } }]); assert.equal(b.st('p'), 'open'); assert.equal(b.st('c'), 'ready');
  for (const kind of ['wish', 'habit']) assert.equal(book([['p'], ['a', { in: 'p', kind }]]).st('p'), 'open');
});
test('やめても前後の順番は残り、中身は外へ出る。中身ごともやめられる', () => {
  const b = book([['a'], ['x'], ['b'], ['k', { in: 'x' }]], [['a', 'x'], ['x', 'b']]); b.put([{ kind: 'drop', item: 'x' }]); assert.equal(b.st('b'), 'rest'); assert.deepEqual(b.s.links.map(l => l.from + l.to), ['ab']); assert.equal(find(b, 'k').in, null);
  const c = book([['x'], ['k', { in: 'x' }]]); c.put([{ kind: 'drop', item: 'x', data: { deep: true } }]); assert.equal(c.s.nodes.length, 0);
});
test('輪になる線や入れ子は断る', () => {
  const b = book([['a'], ['b', { in: 'a' }], ['c']], [['a', 'c']]);
  for (const o of [{ kind: 'link', item: 'c', data: { to: 'b' } }, { kind: 'link', item: 'b', data: { to: 'a' } }, { kind: 'move', item: 'a', data: { in: 'b' } }, { kind: 'link', item: 'c', data: { to: 'c' } }]) assert.equal(C.add(b.ev, [o], SRC, { now: NOW }).ok, false, JSON.stringify(o));
});
test('予定、候補、締切の重なりは別々。包みと中身は重なりにしない', () => {
  const d = { days: [day(2)] }, b = book([['a', { on: d }], ['b', { on: d }], ['c', { maybe: { spans: [[day(2), day(2)]] } }], ['p', { by: { day: day(9) } }], ['q', { in: 'p', by: { day: day(9) } }], ['r', { by: { day: day(9) } }]]), v = C.view(b.s, T);
  assert.deepEqual(v.clash.map(c => c.items.map(n => n.id)), [['a', 'b']]); assert.deepEqual(v.soft.map(c => c.maybe.map(n => n.id)), [['c']]); assert.deepEqual(v.dues.map(c => c.items.map(n => n.id)), [['q', 'r']]); assert.deepEqual([b.st('a'), b.st('c')], ['rest', 'ready']);
});
test('点検: 間に作業がない、長い待ち、古い、分かれ道の先の締切', () => {
  const b = book([['review', { by: { day: day(5) } }], ['submit', { by: { day: day(8) } }], ['w', { kind: 'wait', at: ago(7), who: '甲さん' }], ['old', { at: ago(14) }], ['j'], ['k', { by: { day: day(6) } }]], [['review', 'submit'], ['j', 'k', '続ける']]);
  assert.deepEqual(C.view(b.s, T).found.map(f => f.title).sort(), ['分かれ道の先の締切が近い', '待ちが長い', '最後の出来事が古い', '間に作業がない'].sort());
  b.put([{ kind: 'check', item: 'old' }]); assert.ok(!C.view(b.s, T).stale.length);
});
test('でたらめな出来事でも止まらず、どの順で届いても同じ答えになる', () => {
  let z = 7; const R = n => (z = (z * 48271) % 2147483647) % n;
  for (let k = 0; k < 60; k++) {
    let ev = []; const now = NOW; for (let i = 0; i < 40; i++) {
      const s = C.build(ev), any = () => s.nodes[R(s.nodes.length || 1)]?.id ?? 'x', kind = ['make', 'make', 'make', 'link', 'move', 'done', 'reopen', 'drop', 'ask', 'reply', 'decide', 'void', 'by', 'on', 'type', 'unlink', 'did'][R(17)];
      const data = { make: { title: 't' + i, in: R(2) ? any() : null, kind: ['task', 'wait', 'wish', 'habit'][R(4)] }, link: { to: any(), when: ['', 'A', 'B'][R(3)] }, move: { in: R(3) ? any() : null }, decide: { result: 'AB'[R(2)] }, void: { ids: [ev[R(ev.length || 1)]?.id ?? 'x'] }, by: { day: day(R(20)) }, on: { days: [day(R(9))] }, type: { kind: ['task', 'wait', 'wish', 'habit'][R(4)] }, unlink: { to: any() }, ask: { who: '甲' } }[kind] ?? {};
      const r = C.add(ev, [{ kind, item: kind === 'make' ? 'i' + i : any(), data, happened: ago(R(9)) }], SRC, { now, start: s }); if (r.ok) ev = [...ev, ...r.events];
    }
    const s = C.build(ev), t = look(s, {}, NOW).text; assert.ok(t.length); C.view(s, T); assert.equal(look(C.build([...ev].reverse()), {}, NOW).text, t);
  }
});
test('極限の場面: 200件に、割り込み10件と、古い情報5件が混ざっても、3つの答えが崩れない', () => {
  let ev = big(200); const s0 = C.build(ev), v0 = C.view(s0, T), waits = v0.waits.slice(0, 5); let errors = 0;
  const put = (a) => { const s = C.build(ev), r = change(ev, s, { source: { type: 'mail', ref: '割り込み' }, certainty: 'record', happened: T, seen: s.seq, ...a }, NOW); if (!r.ok) errors++; else ev = [...ev, ...r.save]; };
  waits.forEach((w, i) => { put({ events: [{ what: 'reply', item: w.n.id }], happened: `${T}T09:00` }); put({ events: [{ what: 'make', title: `割り込み${i}` }, { what: 'make', title: `別の割り込み${i}` }] }); put({ events: [{ what: 'ask', item: w.n.id, who: w.who }], happened: ago(2) }); });
  const v = C.view(C.build(ev), T); assert.equal(errors, 0); assert.equal(v.waits.length, v0.waits.length - 5 + v.waits.filter(w => !v0.waits.some(o => o.n.id === w.n.id)).length); assert.ok(waits.every(w => !v.waits.some(x => x.n.id === w.n.id)));
  assert.deepEqual(v.clash.map(c => c.date), v0.clash.map(c => c.date)); assert.ok(v.now[0].rank <= v0.now[0].rank);
});
