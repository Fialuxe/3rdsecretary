/**
 * @fileoverview 試験の材料。実在の人や予定ではない。
 */

import * as core from '../web/core.js';
export const TEST_NOW = Date.parse('2026-12-26T03:00:00Z');
export const TEST_DAY = core.getToday(TEST_NOW);
/**
 * 試験の「今日」から n 日前の日付を返す。
 * @param {number} n
 * @return {string}
 */
export const daysAgo = (n) => core.addDays(TEST_DAY, -n);
export const TEST_SOURCE = {
  by: 'Muse',
  certainty: 'record',
  happened: TEST_DAY,
  source: {type: 'mail', ref: '試験のメール'},
};
/**
 * [[番号, 名前以外の中身], …] と [[前, 次, 条件], …] からAcasicを作る
 * @param items
 * @param links
 * @param now
 */
export function createBook(items, links = [], now = TEST_NOW) {
  let events = [];
  const put = (ops, src = {}) => {
    const r = core.addEvents(events, ops, {...TEST_SOURCE, ...src}, {now});
    if (!r.ok) {
      throw new Error(r.message);
    }
    events = [...events, ...r.events];
  };
  for (const [id, options = {}] of items) {
    const {
      in: into,
      kind,
      who,
      at: createdAt = TEST_DAY,
      own = '本人',
      ...rest
    } = options;
    put(
      [
        {
          kind: 'make',
          item: id,
          data: {title: id, in: into ?? null, kind, who, owner: own},
        },
      ],
      {happened: createdAt},
    );
    for (const [k, v] of Object.entries(rest)) {
      put([{kind: k, item: id, data: v === true ? {} : v}], {
        happened: createdAt,
      });
    }
  }
  for (const [a, b, when] of links) {
    put([{kind: 'link', item: a, data: {to: b, ...(when ? {when} : {})}}]);
  }
  return {
    get ev() {
      return events;
    },
    get s() {
      return core.buildState(events);
    },
    put,
    st: (id) => {
      const s = core.buildState(events);
      return core.getStatus(s, core.findItem(s, id), core.getToday(now));
    },
  };
}
/**
 * 項目の多い記録を作る。毎回同じ中身になる。
 * @param {number=} count 項目の数。
 * @return {!Array<*>}
 */
export function createLargeBook(count = 200) {
  let seed = 7;
  const rnd = (k) => (seed = (seed * 48271) % 2147483647) % k;
  const areas = [
    '論文',
    '授業',
    '共同研究',
    '学会',
    '研究室',
    '生活',
    '手続き',
    '制作',
  ];
  const things = [
    '図',
    '資料',
    '予算',
    '日程',
    '参考文献',
    '申請書',
    '実験の記録',
    '発表',
    '写真',
    '計測',
  ];
  const verbs = [
    'を調べる',
    'の下書き',
    'を直す',
    'を頼む',
    'を確かめる',
    'の準備',
    'をまとめる',
  ];
  const who = ['甲さん', '乙さん', '丙さん', '丁さん'];
  const out = [];
  const addEvent = (daysBefore, kind, item, data = {}) =>
    out.push({
      id: `b-${out.length}`,
      batch: `b${out.length}`,
      happened: daysAgo(daysBefore),
      recorded: `${daysAgo(daysBefore)}T09:00`,
      kind,
      item,
      data,
      by: '本人',
      source: {type: 'chat', ref: '試験の会話'},
      certainty: 'record',
    });
  areas.forEach((a, i) =>
    addEvent(40, 'make', `a${i}`, {title: a, in: null, owner: '本人'}),
  );
  for (let itemIndex = 0; itemIndex < count - 8; itemIndex++) {
    const id = `n${itemIndex}`;
    const daysBefore = 1 + rnd(30);
    const kind =
      itemIndex % 11 === 3
        ? 'wait'
        : itemIndex % 29 === 5
          ? 'habit'
          : itemIndex % 23 === 7
            ? 'wish'
            : 'task';
    addEvent(daysBefore, 'make', id, {
      title: `${things[rnd(10)]}${verbs[rnd(7)]} ${itemIndex + 1}`,
      in: `a${itemIndex % 8}`,
      kind,
    });
    if (kind === 'wait') {
      addEvent(Math.max(0, daysBefore - 1), 'ask', id, {who: who[rnd(4)]});
    }
    if (kind !== 'task') {
      continue;
    }
    if (itemIndex % 9 === 1) {
      addEvent(1, 'by', id, {day: core.addDays(TEST_DAY, 1 + rnd(40))});
    }
    if (itemIndex % 16 === 2) {
      addEvent(1, 'on', id, {days: [core.addDays(TEST_DAY, 1 + rnd(9))]});
    }
    if (itemIndex % 37 === 4) {
      addEvent(1, 'maybe', id, {
        spans: [[core.addDays(TEST_DAY, 3 + rnd(9)), '']],
      });
    }
    if (itemIndex > 24 && itemIndex % 3 === 0) {
      addEvent(1, 'link', `n${itemIndex - 24}`, {to: id});
    }
    if (itemIndex % 7 === 0) {
      addEvent(0, 'done', id);
    }
  }
  addEvent(3, 'top', 'a0', {yes: true});
  return out
    .sort((a, b) =>
      a.happened < b.happened ? -1 : a.happened > b.happened ? 1 : 0,
    )
    .map((e, i) => ({...e, seq: i + 1}));
}
