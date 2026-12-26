// 試験の材料。実在の人や予定ではない
import * as C from '../web/core.js';
export const NOW = Date.parse('2026-12-26T03:00:00Z');
export const T = C.today(NOW);
export const ago = (n) => C.addDays(T, -n);
export const SRC = {
  by: 'Muse',
  certainty: 'record',
  happened: T,
  source: {type: 'mail', ref: '試験のメール'},
};
/** [[番号, 名前以外の中身], …] と [[前, 次, 条件], …] からAcasicを作る */
export function book(items, links = [], now = NOW) {
  let ev = [];
  const put = (ops, src = {}) => {
    const r = C.add(ev, ops, {...SRC, ...src}, {now});
    if (!r.ok) {
      throw new Error(r.message);
    }
    ev = [...ev, ...r.events];
  };
  for (const [id, o = {}] of items) {
    const {in: into, kind, who, at = T, own = '本人', ...rest} = o;
    put(
      [
        {
          kind: 'make',
          item: id,
          data: {title: id, in: into ?? null, kind, who, owner: own},
        },
      ],
      {happened: at},
    );
    for (const [k, v] of Object.entries(rest)) {
      put([{kind: k, item: id, data: v === true ? {} : v}], {happened: at});
    }
  }
  for (const [a, b, when] of links) {
    put([{kind: 'link', item: a, data: {to: b, ...(when ? {when} : {})}}]);
  }
  return {
    get ev() {
      return ev;
    },
    get s() {
      return C.build(ev);
    },
    put,
    st: (id) => {
      const s = C.build(ev);
      return C.status(s, C.find(s, id), C.today(now));
    },
  };
}
export function big(n = 200) {
  let r = 7;
  const rnd = (k) => (r = (r * 48271) % 2147483647) % k;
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
  const ev = (d, kind, item, data = {}) =>
    out.push({
      id: `b-${out.length}`,
      batch: `b${out.length}`,
      happened: ago(d),
      recorded: `${ago(d)}T09:00`,
      kind,
      item,
      data,
      by: '本人',
      source: {type: 'chat', ref: '試験の会話'},
      certainty: 'record',
    });
  areas.forEach((a, i) =>
    ev(40, 'make', `a${i}`, {title: a, in: null, owner: '本人'}),
  );
  for (let i = 0; i < n - 8; i++) {
    const id = `n${i}`;
    const d = 1 + rnd(30);
    const kind =
      i % 11 === 3
        ? 'wait'
        : i % 29 === 5
          ? 'habit'
          : i % 23 === 7
            ? 'wish'
            : 'task';
    ev(d, 'make', id, {
      title: `${things[rnd(10)]}${verbs[rnd(7)]} ${i + 1}`,
      in: `a${i % 8}`,
      kind,
    });
    if (kind === 'wait') {
      ev(Math.max(0, d - 1), 'ask', id, {who: who[rnd(4)]});
    }
    if (kind !== 'task') {
      continue;
    }
    if (i % 9 === 1) {
      ev(1, 'by', id, {day: C.addDays(T, 1 + rnd(40))});
    }
    if (i % 16 === 2) {
      ev(1, 'on', id, {days: [C.addDays(T, 1 + rnd(9))]});
    }
    if (i % 37 === 4) {
      ev(1, 'maybe', id, {spans: [[C.addDays(T, 3 + rnd(9)), '']]});
    }
    if (i > 24 && i % 3 === 0) {
      ev(1, 'link', `n${i - 24}`, {to: id});
    }
    if (i % 7 === 0) {
      ev(0, 'done', id);
    }
  }
  ev(3, 'top', 'a0', {yes: true});
  return out
    .sort((a, b) =>
      a.happened < b.happened ? -1 : a.happened > b.happened ? 1 : 0,
    )
    .map((e, i) => ({...e, seq: i + 1}));
}
