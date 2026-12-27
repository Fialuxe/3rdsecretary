import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from '../web/core.js';
import {buildRiver, getGate, listGates, listOpenedBy} from '../web/river.js';
import {
  createBook,
  createLargeBook,
  daysAgo,
  TEST_DAY,
  TEST_NOW,
} from './data.js';

const flow = (events, opened = new Set(), places = {}) => {
  const state = core.buildState(events);
  const view = core.buildView(state, TEST_DAY);
  const river = buildRiver(state, view, opened, (id) => places[id] ?? null);
  return {state, view, river};
};
const book = () =>
  createBook(
    [
      ['fig'],
      ['draft'],
      ['read', {kind: 'wait', who: '乙さん'}],
      ['form'],
      ['slide'],
      ['poster'],
      ['talk'],
      ['book'],
    ],
    [
      ['fig', 'draft'],
      ['draft', 'read'],
      ['read', 'form'],
      ['form', 'slide', '口頭'],
      ['form', 'poster', 'ポスター'],
      ['slide', 'talk'],
      ['poster', 'talk'],
    ],
  );
const finish = (made, kind, item, data = {}) =>
  made.put([{kind, item, data}], {happened: core.getTimestamp(TEST_NOW)});
const wetOf = (river) =>
  river.channels.filter((c) => c.isWet).map((c) => `${c.from}→${c.to}`);

test('水は、終わった所の先まで流れ、終わっていない水門で止まる', () => {
  const made = book();
  assert.deepEqual(wetOf(flow(made.ev).river), ['→fig']);
  finish(made, 'done', 'fig');
  const {river} = flow(made.ev);
  assert.deepEqual(wetOf(river), ['→fig', 'fig→draft']);
  assert.equal(river.pools.get('draft').fill, 1);
  assert.equal(river.pools.get('read').fill, 0);
});

test('水門の色は、だれの番かで決まる', () => {
  const made = book();
  const gate = (id) => {
    const {state, view} = flow(made.ev);
    return getGate(state, view, core.findItem(state, id));
  };
  assert.equal(gate('fig'), 'mine');
  assert.equal(gate('draft'), 'none');
  finish(made, 'done', 'fig');
  finish(made, 'done', 'draft');
  assert.equal(gate('fig'), 'open');
  assert.equal(gate('read'), 'other');
  finish(made, 'reply', 'read');
  assert.equal(gate('form'), 'pick');
});

test('選ばなかった道には、水を流さない', () => {
  const made = book();
  for (const [kind, item, data] of [
    ['done', 'fig'],
    ['done', 'draft'],
    ['reply', 'read'],
    ['decide', 'form', {result: '口頭'}],
  ]) {
    finish(made, kind, item, data);
  }
  const {river} = flow(made.ev);
  assert.ok(wetOf(river).includes('form→slide'));
  assert.ok(!wetOf(river).includes('form→poster'));
  assert.equal(river.pools.get('poster').gate, 'off');
});

test('今日終えても、水たまりは同じ場所に残る。次の日に湖へ入る', () => {
  const made = book();
  const before = flow(made.ev).river.pools;
  finish(made, 'done', 'fig');
  const after = flow(made.ev).river.pools;
  for (const [id, pool] of before) {
    assert.deepEqual(
      [after.get(id).x, after.get(id).y],
      [pool.x, pool.y],
      `${id}が動いた`,
    );
  }
  const old = createBook(
    [['fig', {done: true, at: daysAgo(1)}], ['draft'], ['talk']],
    [
      ['fig', 'draft'],
      ['draft', 'talk'],
    ],
  );
  const {river} = flow(old.ev);
  assert.ok(!river.pools.has('fig'));
  assert.deepEqual(wetOf(river), ['→draft']);
});

test('推測が付いた用事は、答えるまで「聞いている」水門になる', () => {
  const made = book();
  made.put([{kind: 'done', item: 'fig', data: {}}], {certainty: 'guess'});
  const {river} = flow(made.ev);
  assert.equal(river.pools.get('fig').gate, 'ask');
  assert.deepEqual(wetOf(river), ['→fig']);
});

test('先で多く待っている水門ほど大きく、先に出る。ほかを待つ所は、開くとは言わない', () => {
  const made = createBook(
    [['small'], ['big'], ['two'], ['three'], ['four'], ['join'], ['five']],
    [
      ['small', 'join'],
      ['big', 'two'],
      ['two', 'three'],
      ['three', 'four'],
      ['four', 'join'],
      ['join', 'five'],
    ],
  );
  const {river, state} = flow(made.ev);
  assert.ok(river.pools.get('big').r > river.pools.get('small').r);
  assert.deepEqual(
    listGates(river, state, TEST_DAY).map((p) => p.id),
    ['big', 'small'],
  );
  assert.deepEqual(listOpenedBy(river, 'small'), []);
  assert.deepEqual(
    listOpenedBy(river, 'big').map((p) => p.id),
    ['two'],
  );
});

test('本人が置いた場所は動かさない', () => {
  const {river} = flow(book().ev, new Set(), {fig: {x: 700, y: 900}});
  assert.deepEqual(
    [river.pools.get('fig').x, river.pools.get('fig').y],
    [700, 900],
  );
});

test('200件でも、水たまりは重ならず、すぐ作れる', () => {
  const events = createLargeBook();
  const started = performance.now();
  const {river} = flow(events);
  assert.ok(performance.now() - started < 1500);
  const list = [...river.pools.values()];
  assert.ok(list.length > 20);
  list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) {
      assert.ok(
        Math.hypot(a.x - b.x, a.y - b.y) >
          (a.isSea || b.isSea ? 90 : a.r + b.r),
        `${a.id}と${b.id}が重なる`,
      );
    }
  });
});

test('ゴールは、どの用事よりも下に置く。着いた日は水が満ち、次の日には消える', () => {
  const made = createBook(
    [
      ['box'],
      ['one', {in: 'box'}],
      ['two', {in: 'box'}],
      ['three', {in: 'box'}],
      ['goal', {kind: 'goal', in: 'box'}],
      ['far', {kind: 'goal'}],
      ['alone'],
    ],
    [
      ['one', 'goal'],
      ['two', 'three'],
    ],
  );
  const {river, view} = flow(made.ev);
  const {y} = river.pools.get('goal');
  for (const id of ['box', 'one', 'two', 'three']) {
    assert.ok(river.pools.get(id).y < y, id);
  }
  assert.ok(river.pools.get('alone').y < river.pools.get('far').y);
  assert.equal(river.pools.get('goal').gate, 'none');
  assert.ok(river.pools.get('goal').isSea);
  assert.ok(!river.pools.get('box').isSea);
  assert.ok(
    !listGates(river, core.buildState(made.ev), view.day).some((p) =>
      ['goal', 'far'].includes(p.id),
    ),
  );
  // 先で待っている件数は、用事だけを数える
  assert.equal(river.pools.get('one').behind, 1);
  finish(made, 'done', 'one');
  const after = flow(made.ev).river.pools.get('goal');
  assert.equal(after.gate, 'open');
  assert.ok(after.fill > 0.7);
  const state = core.buildState(made.ev);
  const next = core.addDays(TEST_DAY, 1);
  assert.ok(
    !buildRiver(
      state,
      core.buildView(state, next),
      new Set(),
      () => null,
    ).pools.has('goal'),
  );
});
