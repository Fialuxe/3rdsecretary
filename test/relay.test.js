import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from '../web/core.js';
import {groupByPerson} from '../web/people.js';
import {arrangeHandovers, buildRelay, listHandovers} from '../web/relay.js';
import {createBook, TEST_DAY} from './data.js';

const PEOPLE = ['乙さん', '甲さん', ''];
/**
 * 図→下書き→乙さんに読んでもらう→直す。甲さんの返事→契約。本はどこにもつながらない。
 * @param {...string} ended 終わっているもの。
 */
const read = (...ended) => {
  const book = createBook(
    [
      ['fig'],
      ['draft'],
      ['read', {kind: 'wait', who: '乙さん'}],
      ['fix'],
      ['reply', {kind: 'wait', who: '甲さん'}],
      ['sign'],
      ['book'],
    ].map(([id, more = {}]) => [
      id,
      ended.includes(id) ? {...more, done: true} : more,
    ]),
    [
      ['fig', 'draft'],
      ['draft', 'read'],
      ['read', 'fix'],
      ['reply', 'sign'],
    ],
  );
  const state = book.s;
  return {state, view: core.buildView(state, TEST_DAY)};
};
const connect = ({state, view}, isPlaced = () => false) => {
  const pick = (ids) =>
    ids
      .map((id) => core.findItem(state, id))
      .filter((node) => !core.isClosed(state, node));
  const {places, pairs} = arrangeHandovers(
    state,
    view,
    [
      {name: '乙さん', items: pick(['read']), theirs: []},
      {name: '甲さん', items: pick(['reply']), theirs: []},
      {
        name: '',
        items: pick(['fig', 'draft', 'fix', 'sign', 'book']),
        theirs: [],
      },
    ],
    isPlaced,
  );
  const tasks = new Map(
    places.flatMap(({name, items}) => items.map((node) => [node.id, {name}])),
  );
  const edges = listHandovers(state, view, {
    people: new Map(PEOPLE.map((name) => [name, true])),
    tasks,
    pairs,
  });
  return {
    places,
    pairs,
    edges: edges.map(({from, to, isWet}) => `${from}${isWet ? '=' : '-'}${to}`),
  };
};

test('水は、今その番の人の池から出る。乾いた川底は、次に行く所へ続く', () => {
  const {edges} = connect(read());
  assert.ok(edges.includes('@=fig'), 'わたしの番に水がない');
  assert.ok(edges.includes('fig-read'), '終えると近づく、相手の用事へ続かない');
  assert.ok(edges.includes('read-@乙さん'));
  assert.ok(edges.includes('@甲さん=reply'), '相手の番に水がない');
  assert.ok(edges.includes('reply-sign'), '返事で動く用事へ続かない');
  assert.ok(!edges.some((edge) => /@乙さん=/.test(edge)), 'まだの人に水がある');
});
test('わたしが終えると、水は相手の池に移る。つながりのない用事は、だれにも結ばない', () => {
  const {edges} = connect(read('fig', 'draft'));
  assert.ok(edges.includes('@乙さん=read'));
  assert.ok(edges.includes('read-fix'));
  assert.deepEqual(
    edges.filter((edge) => edge.includes('book')),
    ['@=book'],
  );
});
test('本人が置いた用事は、つながりがあっても列へ動かさない', () => {
  const {places} = connect(read(), (id) => id === 'fig');
  assert.ok(places.at(-1).items.some((node) => node.id === 'fig'));
  assert.ok(!places[0].items.some((node) => node.id === 'fig'));
});
test('水は、用事の名前の上を通らない', () => {
  const {state, view} = read();
  const size = {w: 168, h: 76};
  const boxes = {
    fig: {x: -444, y: -38},
    book: {x: -252, y: -38},
    draft: {x: 84, y: -38},
    fix: {x: 276, y: -38},
    read: {x: -84, y: -296},
    reply: {x: -84, y: 220},
    sign: {x: -84, y: 130},
  };
  const tasks = new Map(
    Object.entries(boxes).map(([id, box]) => [
      id,
      {...box, ...size, name: {read: '乙さん', reply: '甲さん'}[id] ?? ''},
    ]),
  );
  const {river, leaning} = buildRelay(state, view, {
    people: new Map([
      ['', {x: -70, y: -44, w: 140, h: 88}],
      ['乙さん', {x: -70, y: -398, w: 140, h: 88}],
      ['甲さん', {x: -70, y: 310, w: 140, h: 88}],
    ]),
    tasks,
    pairs: new Map([
      ['read', 'fig'],
      ['reply', 'sign'],
    ]),
    toPondId: (name) => `near/${name}`,
    countBehind: () => 1,
    isHolding: (name) => name !== '乙さん',
  });
  // 滝は、わたしと、上にいて今その番の人にだけ落ちる
  assert.ok(river.hasCliff);
  assert.deepEqual(
    river.channels.filter((c) => c.isFall).map((c) => c.to),
    ['near/'],
  );
  assert.equal(river.pools.get('near/乙さん').fill, 0);
  assert.equal(river.pools.get('near/甲さん').fill, 1);
  for (const {from, to, line} of river.channels) {
    for (const {x, y} of line) {
      const hit = [...tasks].find(([id, box]) => {
        const left = box.x + (leaning.has(id) ? 0 : 44);
        return (
          x > left &&
          x < left + box.w - 44 &&
          y > box.y + 4 &&
          y < box.y + box.h - 4
        );
      });
      assert.ok(!hit, `${from}から${to}への水が、${hit?.[0]}の名前を通る`);
    }
  }
});

/**
 * 甲野の動画→甲野から引き継ぎ→動画を判断。引き継ぎの担当だけを変えて試す。
 * @param {string} owner
 * @param {boolean} isMade 動画が終わっているか。
 * @param {string=} title
 */
const readHandover = (owner, isMade, title = '甲野から引き継ぎ') => {
  const book = createBook(
    [
      ['video', {own: '甲野', ...(isMade ? {done: true} : {})}],
      ['take', {own: owner, name: {title}}],
      ['judge'],
    ],
    [
      ['video', 'take'],
      ['take', 'judge'],
    ],
  );
  const state = book.s;
  const view = core.buildView(state, TEST_DAY);
  const {places, mine} = groupByPerson(state, view);
  const arranged = arrangeHandovers(
    state,
    view,
    [...places, mine],
    () => false,
  );
  return listHandovers(state, view, {
    people: new Map([...places, mine].map(({name}) => [name, true])),
    tasks: new Map(
      arranged.places.flatMap(({name, items}) =>
        items.map((node) => [node.id, {name}]),
      ),
    ),
    pairs: arranged.pairs,
  }).map(({from, to, isWet}) => `${from}${isWet ? '=' : '-'}${to}`);
};
test('相手から受け取る用事は、相手からわたしへ流れる。だれの担当でも、前が終わった後でも、逆に見せない', () => {
  for (const owner of ['本人', '甲野', '未定']) {
    for (const isMade of [false, true]) {
      const edges = readHandover(owner, isMade);
      assert.ok(
        !edges.some((edge) => /[-=]@甲野$/.test(edge)),
        `${owner} ${isMade}: 相手へ流れている ${edges}`,
      );
    }
  }
  assert.ok(readHandover('本人', true).includes('@甲野=take'));
  assert.ok(readHandover('本人', true).includes('take-@'));
  // 相手に渡す用事は、今までどおり相手へ
  const give = createBook([['give', {name: {title: '甲野に台本を送る'}}]]).s;
  assert.deepEqual(
    listHandovers(give, core.buildView(give, TEST_DAY), {
      people: new Map([
        ['甲野', true],
        ['', true],
      ]),
      tasks: new Map([['give', {name: '甲野'}]]),
      pairs: new Map(),
    }).map(({from, to}) => `${from}>${to}`),
    ['@>give', 'give>@甲野'],
  );
});
test('担当未定の用事は、だれの水も来ない「担当未定」の池に、全部集まる', () => {
  const book = createBook(
    [
      ['shoot', {own: '未定'}],
      ['submit', {own: ''}],
      ['review', {own: '未定'}],
      ['draft'],
      ['box', {own: '未定'}],
      ['inner', {own: '未定', in: 'box'}],
      ['ended', {own: '未定', done: true}],
    ],
    [['draft', 'review']],
  );
  const state = book.s;
  const view = core.buildView(state, TEST_DAY);
  const {places, mine} = groupByPerson(state, view);
  const unset = places.find(({name}) => name === core.UNSET);
  const ids = (nodes) => nodes.map((node) => node.id).toSorted();
  assert.deepEqual(ids(unset.items), ['inner', 'review', 'shoot', 'submit']);
  // どの画面でも、同じ数
  assert.deepEqual(ids(view.unset.map((x) => x.node)), ids(unset.items));
  assert.deepEqual(ids(mine.items), ['draft']);
  const arranged = arrangeHandovers(
    state,
    view,
    [...places, mine],
    () => false,
  );
  const edges = listHandovers(state, view, {
    people: new Map([...places, mine].map(({name}) => [name, true])),
    tasks: new Map(
      arranged.places.flatMap(({name, items}) =>
        items.map((node) => [node.id, {name}]),
      ),
    ),
    pairs: arranged.pairs,
  });
  assert.ok(!edges.some((edge) => edge.to === `@${core.UNSET}`));
  assert.ok(edges.every((edge) => !(edge.from.includes('未定') && edge.isWet)));
});
