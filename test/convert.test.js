import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../web/core.js';
import {
  convertAiro,
  convertMap,
  findSameItems,
  toEvents,
} from '../scripts/convert.js';
import {TEST_NOW, TEST_DAY, daysAgo} from './data.js';
const toMillis = (d) => Date.parse(`${d}T03:00:00Z`);
const state = (r) =>
  core.buildState(
    r.events.map((e, i) => ({
      ...e,
      seq: i + 1,
      recorded: core.getTimestamp(TEST_NOW),
    })),
  );
const MAP_STATE = {
  nodes: [
    {
      id: 'p',
      title: '共同研究',
      kind: 'task',
      touched: toMillis(daysAgo(3)),
      since: toMillis(daysAgo(9)),
    },
    {
      id: 'w',
      title: '甲さんの返事',
      kind: 'wait',
      who: '甲さん',
      in: 'p',
      touched: toMillis(daysAgo(3)),
      since: toMillis(daysAgo(9)),
    },
    {
      id: 'v',
      title: '訪問する',
      kind: 'task',
      in: 'p',
      maybe: ['2026-12-28', '2027-01-05..'],
      touched: toMillis(daysAgo(2)),
      since: toMillis(daysAgo(2)),
    },
    {
      id: 'd',
      title: '日程を決める',
      kind: 'task',
      in: 'p',
      touched: toMillis(daysAgo(2)),
      since: toMillis(daysAgo(2)),
    },
    {
      id: 'h',
      title: '散歩',
      kind: 'habit',
      did: TEST_DAY,
      touched: toMillis(TEST_DAY),
      since: toMillis(daysAgo(5)),
    },
    {
      id: 'r',
      title: '原稿を出す',
      kind: 'task',
      by: '2027-01-05',
      touched: toMillis(daysAgo(5)),
      since: toMillis(daysAgo(5)),
      x: 3,
      y: 4,
    },
  ],
  links: [{from: 'd', to: 'v', sure: true}],
};
const AIRO_GRAPH = {
  version: 2,
  projects: [{id: 'k', name: '学会'}],
  people: [{id: 'u1', name: '乙さん', off: [], ok: []}],
  nodes: [
    {
      id: 'a',
      project: 'k',
      kind: 'work',
      title: '原稿を出す',
      status: 'todo',
      who: ['u1'],
      cond: {by: '2027-01-07'},
      dur: {min: 2, max: 5},
      updatedAt: daysAgo(1),
    },
    {
      id: 'b',
      project: 'k',
      kind: 'branch',
      title: '出すか決める',
      status: 'todo',
      branch: {
        decided: false,
        options: [
          {id: 'x', label: '出す'},
          {id: 'y', label: '見送る'},
        ],
      },
      updatedAt: daysAgo(1),
    },
    {
      id: 'c',
      project: 'k',
      kind: 'work',
      title: '図を作る',
      status: 'unconfirmed',
      cond: {by: '2027-01-03'},
      guesses: ['日付の条件'],
      doneWhen: '3枚',
    },
    {
      id: 'e',
      project: 'k',
      kind: 'work',
      title: '散歩する',
      status: 'done',
      updatedAt: daysAgo(1),
    },
  ],
  edges: [
    {id: 'e1', from: 'b', to: 'a', option: 'x'},
    {id: 'e2', from: 'c', to: 'a', assumed: true},
  ],
};

test('地図とAiroを1つのAcasicへ。返信済みは待ちに残らず、候補は締切にならない', () => {
  const map = convertMap(MAP_STATE, TEST_NOW);
  const airo = convertAiro(AIRO_GRAPH, TEST_NOW);
  const {sure, ask} = findSameItems(map, airo);
  assert.deepEqual(
    sure.map(([x, y]) => [x.id, y.id]),
    [['g-r', 'a-a']],
  );
  assert.deepEqual(
    ask.map(([x, y]) => [x.title, y.title]),
    [['散歩', '散歩する']],
  ); // 似ているだけのものは、くっつけずに聞く
  const result = toEvents(
    map,
    airo,
    sure,
    {'g-w': {day: TEST_DAY, ref: 'Mainチャット'}},
    TEST_NOW,
  );
  const targetState = state(result);
  const byTitle = (t) => targetState.nodes.find((n) => n.title === t);
  assert.equal(core.validateImport(result.events, TEST_NOW), '');
  assert.equal(core.buildView(targetState, TEST_DAY).waits.length, 0);
  assert.deepEqual(
    [
      byTitle('甲さんの返事').last.kind,
      byTitle('甲さんの返事').last.by,
      byTitle('甲さんの返事').last.source.ref,
    ],
    ['reply', '甲さん', 'Mainチャット'],
  );
  assert.equal(
    core.findNearestDue(targetState, byTitle('日程を決める'), TEST_DAY),
    null,
  );
  assert.equal(byTitle('訪問する').maybe.length, 2);
  assert.equal(byTitle('散歩').did, TEST_DAY);
  assert.deepEqual(
    [
      byTitle('原稿を出す').by,
      byTitle('原稿を出す').owner,
      byTitle('原稿を出す').size,
    ],
    ['2027-01-07', '乙さん', [2, 5]],
  );
  assert.ok(
    targetState.all.some(
      (e) => e.kind === 'conflict' && /1\/7.*1\/5/.test(e.data.text),
    ),
  ); // 新しい方を採り、食い違いを残す
  assert.equal(byTitle('図を作る').by, '');
  assert.equal(targetState.guesses.length, 2);
  assert.deepEqual(
    core.getDecisionOptions(targetState, byTitle('出すか決める')),
    ['出す'],
  );
  assert.equal(core.countIdleDays(byTitle('日程を決める'), TEST_DAY), 2); // 取り込んでも、古さは元のまま
});
test('片方だけでも、壊れた入れ子や輪でも取り込め、直した所を知らせる', () => {
  const result = toEvents(
    convertMap(
      {
        nodes: [
          {id: 'a', title: 'a', in: 'b'},
          {id: 'b', title: 'b', in: 'a'},
          {id: 'c', title: 'c', in: 'nai'},
        ],
        links: [
          {from: 'a', to: 'c'},
          {from: 'c', to: 'a'},
          {from: 'c', to: 'c'},
        ],
      },
      TEST_NOW,
    ),
    convertAiro(null, TEST_NOW),
    [],
    {},
    TEST_NOW,
  );
  assert.equal(core.validateImport(result.events, TEST_NOW), '');
  assert.equal(state(result).nodes.length, 3);
  assert.equal(result.notes.length, 3);
  assert.equal(
    toEvents(
      convertMap(null),
      convertAiro(AIRO_GRAPH, TEST_NOW),
      [],
      {},
      TEST_NOW,
    ).events.filter((e) => e.kind === 'make').length,
    5,
  );
});
test('取り込みの形が違えば断る', () => {
  const [firstEvent] = toEvents(
    convertMap(MAP_STATE, TEST_NOW),
    convertAiro(null),
    [],
    {},
    TEST_NOW,
  ).events;
  for (const x of [
    {...firstEvent, happened: '2099-01-01'},
    {...firstEvent, source: {type: 'screen', ref: 'x'}},
    {...firstEvent, certainty: 'x'},
    {...firstEvent, kind: 'void'},
    {...firstEvent, data: {title: ''}},
    null,
  ]) {
    assert.ok(core.validateImport([x], TEST_NOW));
  }
  assert.ok(core.validateImport([], TEST_NOW));
});
