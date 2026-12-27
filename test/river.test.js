import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from '../web/core.js';
import {
  buildRiver,
  countGates,
  EVERY_FLOW,
  findSeaAt,
  getGate,
  LEAST_PLACE_Y,
  listGates,
  listOpenedBy,
} from '../web/river.js';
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
  river.channels.filter((c) => c.isWet && c.to).map((c) => `${c.from}→${c.to}`);

test('水は、終わった所の先まで流れ、終わっていない水門で止まる', () => {
  const made = book();
  assert.deepEqual(wetOf(flow(made.ev).river), ['→fig', '→book']);
  finish(made, 'done', 'fig');
  const {river} = flow(made.ev);
  assert.deepEqual(wetOf(river), ['→fig', '→book', 'fig→draft']);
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
  assert.deepEqual(wetOf(river), ['→fig', '→book']);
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

/**
 * 始まりが2つずつある流れを、いくつか作る。締切は後のものほど近い。
 * @param {number} count
 * @param {number=} starts
 */
const createFlows = (count, starts = 2) => {
  const items = [];
  const links = [];
  for (let flowIndex = 0; flowIndex < count; flowIndex++) {
    const name = `f${flowIndex}`;
    for (let index = 0; index < starts; index++) {
      items.push([`${name}s${index}`], [`${name}m${index}`]);
      links.push(
        [`${name}s${index}`, `${name}m${index}`],
        [`${name}m${index}`, `${name}end`],
      );
    }
    items.push([
      `${name}end`,
      {by: {day: core.addDays(TEST_DAY, 40 - flowIndex)}},
    ]);
  }
  return createBook(items, links);
};
const listFalls = (river) => river.channels.filter((c) => !c.from && c.isFall);

test('入ってくる水は、流れがいくつあっても滝1本。いちばん急ぐ流れの上に落ち、どこも上から下へ分かれる', () => {
  for (const count of [1, 3, 7]) {
    for (const opened of [new Set(), new Set([EVERY_FLOW])]) {
      const {river} = flow(createFlows(count).ev, opened);
      const falls = listFalls(river);
      assert.equal(falls.length, 1, `${count}つの流れで滝が${falls.length}本`);
      const urgent = [0, 1].map(
        (index) => river.pools.get(`f${count - 1}s${index}`).x,
      );
      assert.ok(
        Math.abs(falls[0].points[0].x - (urgent[0] + urgent[1]) / 2) < 1,
      );
      for (const {from, points, line} of river.channels) {
        (line ?? points).slice(1).forEach((point, index) => {
          assert.ok(
            point.y > (line ?? points)[index].y,
            `${from}から上へ流れる`,
          );
        });
        // 横へ広がる枝も、はっきり下る
        const [first, last] = [points[0], points.at(-1)];
        assert.ok(
          from || last.y - first.y > Math.abs(last.x - first.x) * 0.25,
          '枝が水平に見える',
        );
      }
      // 横へ渡る水は左右1本ずつまでで、ほかの用事の水たまりを横切らない
      const arms = river.channels.filter((c) => c.line);
      assert.ok(arms.length <= 2);
      for (const spot of arms.flatMap((c) => c.line)) {
        for (const pool of river.pools.values()) {
          assert.ok(
            Math.hypot(spot.x - pool.x, spot.y - pool.y) > pool.r + 8,
            `枝が${pool.id}を横切る`,
          );
        }
      }
      // 滝から分かれる枝は、滝のすぐ下から、どの始まりにも届く
      const heads = [...river.pools.values()].filter((p) => /s\d$/.test(p.id));
      heads.forEach((p) =>
        assert.ok(river.channels.some((c) => !c.from && c.to === p.id)),
      );
    }
  }
});
test('流れが多い時は、急ぐ3つだけを見せ、残りは1つにまとめる。件数は、まとめても開いても変わらない', () => {
  const events = createFlows(7).ev;
  const {river, state, view} = flow(events);
  assert.deepEqual(river.flows, {all: 7, shown: 3});
  const fold = river.pools.get(EVERY_FLOW);
  assert.equal(fold.flows, 4);
  assert.equal(fold.gate, 'mine');
  for (const id of ['f6end', 'f5end', 'f4end']) {
    assert.ok(river.pools.has(id), id);
  }
  const whole = flow(events, new Set([EVERY_FLOW])).river;
  assert.deepEqual(whole.flows, {all: 7, shown: 7});
  assert.equal(countGates(river, state, view), 14);
  assert.equal(countGates(whole, state, view), 14);
  // 触っている流れは、急がなくても見せる
  assert.ok(flow(events, new Set(['f0m1'])).river.pools.has('f0end'));
  // 残りが1つなら、まとめても減らない
  assert.equal(flow(createFlows(4).ev).river.flows.shown, 4);
});
test('1つの流れに始まりが多い時は、初めの2つと、残りの1つにまとめる。先への線は消えない', () => {
  const events = createFlows(1, 6).ev;
  const {river, state, view} = flow(events);
  const starts = river.channels.filter((c) => !c.from && c.to);
  assert.equal(starts.length, 3);
  const fold = river.pools.get('starts:f0end');
  assert.equal(fold.more.length, 4);
  assert.equal(river.channels.filter((c) => c.from === fold.id).length, 4);
  assert.equal(countGates(river, state, view), 6);
  const opened = flow(events, new Set(['starts:f0end'])).river;
  assert.ok(opened.pools.has('f0s5') && !opened.pools.has('starts:f0end'));
});

/** 大きな流れを2つと、分けていないものを1つ持つ記録。 */
const splitBook = () =>
  createBook(
    [
      ['univ', {kind: 'source'}],
      ['home', {kind: 'source'}],
      ['fig', {in: 'univ'}],
      ['draft', {in: 'univ'}],
      ['inn', {in: 'home'}],
      ['ticket', {in: 'home'}],
      ['paper', {in: 'home'}],
      ['shelf'],
    ],
    [
      ['fig', 'draft'],
      ['inn', 'ticket'],
    ],
  );

test('大きな流れは、本人が付けた名前のまま、1つずつ別の海と滝になる。重ならず、間に岬がある', () => {
  const {river} = flow(splitBook().ev);
  assert.deepEqual(
    river.seas.map((s) => s.title),
    ['univ', 'home', 'まだ分けていない'],
  );
  assert.equal(river.capes.length, 2);
  const falls = river.channels.filter((c) => c.isFall);
  assert.equal(falls.length, 3);
  river.seas.forEach((sea, index) => {
    assert.ok(sea.right > sea.left);
    const [{x}] = falls.find((c) => c.when === `fall:${sea.id}`).points;
    assert.ok(x > sea.left && x < sea.right, '滝が、自分の海の外にある');
    if (index) {
      assert.ok(river.capes[index - 1] > river.seas[index - 1].right);
      assert.ok(river.capes[index - 1] < sea.left);
    }
  });
  for (const pool of river.pools.values()) {
    const sea = findSeaAt(river, pool.x);
    assert.equal(sea.id, pool.source, `${pool.id}が、別の海の下にある`);
  }
  assert.equal(
    river.pools.has('univ'),
    false,
    '大きな流れが用事として出ている',
  );
});

test('大きな流れがなければ、今までどおり1つの海と1本の滝', () => {
  const {river} = flow(book().ev);
  assert.deepEqual([river.seas, river.capes], [[], []]);
  assert.equal(river.channels.filter((c) => c.isFall).length, 1);
});

test('大きな流れを消しても、中の用事は残る。空の流れにも滝がある', () => {
  const made = splitBook();
  finish(made, 'drop', 'univ');
  const {state, river} = flow(made.ev);
  assert.equal(core.findItem(state, 'fig').in, null);
  assert.deepEqual(
    river.seas.map((s) => s.title),
    ['home', 'まだ分けていない'],
  );
  const empty = createBook([['work', {kind: 'source'}]]);
  const only = flow(empty.ev).river;
  assert.equal(only.seas.length, 1);
  assert.equal(only.channels.filter((c) => c.isFall).length, 1);
});

test('別の大きな流れとつながった用事は、行き先のある方に、まとめて出る', () => {
  const made = splitBook();
  finish(made, 'link', 'draft', {to: 'inn'});
  const {river} = flow(made.ev);
  for (const id of ['fig', 'draft', 'inn', 'ticket']) {
    assert.equal(river.pools.get(id).source, 'home');
  }
});

test('大きな流れは、用事のように終えたり、つないだり、何かの中に入れたりできない', () => {
  const made = splitBook();
  for (const [kind, item, data] of [
    ['done', 'univ', {}],
    ['link', 'fig', {to: 'home'}],
    ['link', 'univ', {to: 'fig'}],
    ['move', 'univ', {in: 'home'}],
    ['type', 'fig', {kind: 'source'}],
    ['make', 'fresh', {title: 'fresh', in: 'univ', kind: 'source'}],
  ]) {
    assert.throws(() => finish(made, kind, item, data), /大きな流れ/, kind);
  }
  const view = core.buildView(made.s, TEST_DAY);
  assert.ok(!view.now.some((x) => core.isSource(x.node)));
});

test('つながりのない用事にも、滝から水が来る。縦に並ぶ用事は、1本の水から分ける', () => {
  const made = createBook(Array.from({length: 7}, (_, i) => [`k${i}`]));
  const {river} = flow(made.ev);
  for (const id of river.pools.keys()) {
    assert.equal(
      river.channels.filter((c) => c.to === id && c.isWet).length,
      1,
    );
  }
  assert.equal(river.channels.filter((c) => c.isFall).length, 1);
  // 滝1本、左右の枝2本、列の横を下りる水3本、用事へ7本
  assert.equal(river.channels.length, 13);
});

test('海の上に置いた用事も、土の上に出る', () => {
  const made = book();
  for (const id of ['fig', 'book']) {
    const {river} = flow(made.ev, new Set(), {[id]: {x: 100, y: -230}});
    assert.equal(river.pools.get(id).y, LEAST_PLACE_Y);
    assert.equal(river.pools.get(id).x, 100);
  }
});
