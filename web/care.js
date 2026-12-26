/**
 * @fileoverview 調子の控え。調子のよい時に本人が書いておく文と、その日のようす。
 * 項目とは別の所に置き、Museの道具（look）には出さない。つながらなくても、この端末の写しで読める。
 * 病気かどうかは判定しない。比べる相手は、本人の「いつも」だけ。
 */

import {addDays, formatMonthDay} from './core.js';

/** 控えの欄。順番は、調子が悪い時に読む順。 */
export const PLAN_FIELDS = [
  ['who', '連絡する人と電話', '例: 姉 090-0000-0000、通っている病院'],
  ['help', '楽になること', '例: 部屋を暗くする。温かいものを飲む'],
  [
    'signs',
    'いつもと違う時のしるし',
    '例: 眠れない日が2日続く。返事が怖くなる',
  ],
  ['ask', 'まわりの人に頼みたいこと', '例: 責めずに、予定を1つ減らしてほしい'],
];
/** その日のようす。 */
export const DAY_LABELS = {
  usual: 'いつもどおり',
  bit: '少し違う',
  far: 'だいぶ違う',
};
/** 続いていると見る回数と、さかのぼる日数。仮の値で、根拠になる調査はない。 */
const RUN_COUNT = 3;
const RUN_DAYS = 5;
const PLAN_ID = 'care-plan';
const DAY_PREFIX = 'care-day-';

/**
 * いつもと違う日が続いているかどうか。「だいぶ違う」は1日でも当てはまる。
 * 書いていない日は数えず、責めもしない。
 * @param {function(string): string} read 日付から、その日のようす。
 * @param {string} today
 * @return {boolean}
 */
export function isUnusual(read, today) {
  const now = read(today);
  if (now === 'far') {
    return true;
  }
  const marks = Array.from({length: RUN_DAYS}, (_, i) =>
    read(addDays(today, -i)),
  ).filter(Boolean);
  return (
    now === 'bit' &&
    marks.length >= RUN_COUNT &&
    marks.slice(0, RUN_COUNT).every((x) => x !== 'usual')
  );
}

/**
 * 電話番号を、押すとかけられる形にする。
 * @param {string} html もうHTMLに埋め込める形にした文字。
 * @return {string}
 */
export const linkPhones = (html) =>
  html.replace(
    /(?<![\d#-])0\d{1,4}-?\d{1,4}-?\d{3,4}(?![\d-])/g,
    (n) => `<a href="tel:${n.replace(/-/g, '')}">${n}</a>`,
  );

/**
 * 控えを読み書きできるようにする。同じ欄が2台で変わった時は、後から書いた方が残る。
 * @param {{
 *   localStore: {get: function(string): *, set: function(string, *): void},
 *   load: function(): !Promise<?Array<*>>,
 *   send: function(*): !Promise<*>,
 *   changed: function(): void,
 * }} options load は、つながらなければ null を返す。
 */
export function createCare({localStore, load, send, changed}) {
  /** @type {!Object<string, *>} */
  const records = localStore.get('care') ?? {};
  let isSynced = false;
  let isBusy = false;
  const keep = () => localStore.set('care', records);
  const write = (id, data) => {
    records[id] = {
      id,
      at: Math.max(Date.now(), (records[id]?.at ?? 0) + 1),
      ...data,
    };
    keep();
    isSynced = false;
  };
  const getPlan = () => records[PLAN_ID]?.text ?? {};
  const getDay = (day) => records[DAY_PREFIX + day]?.mark ?? '';
  return {
    getPlan,
    getDay,
    /**
     * 控えの1つの欄を書き換える。
     * @param {string} field
     * @param {string} text
     */
    setPlan: (field, text) =>
      write(PLAN_ID, {text: {...getPlan(), [field]: text}}),
    /**
     * その日のようすを決める。同じものをもう一度押すと、消える。
     * @param {string} day
     * @param {string} mark
     */
    setDay: (day, mark) =>
      write(DAY_PREFIX + day, {mark: getDay(day) === mark ? '' : mark}),
    /**
     * 人に見せるための文にする。
     * @param {string} today
     * @return {string}
     */
    toText(today) {
      const plan = getPlan();
      const days = Array.from({length: 14}, (_, i) => addDays(today, i - 13))
        .filter(getDay)
        .map((d) => `${formatMonthDay(d)} ${DAY_LABELS[getDay(d)]}`);
      return [
        ...PLAN_FIELDS.filter(([k]) => plan[k]?.trim()).map(
          ([k, label]) => `■${label}\n${plan[k].trim()}`,
        ),
        ...(days.length ? [`■この2週間のようす\n${days.join('\n')}`] : []),
      ].join('\n\n');
    },
    /** 手元とサーバーを揃える。揃っていれば何もしない。 */
    async sync() {
      if (isSynced || isBusy) {
        return;
      }
      isBusy = true;
      isSynced = true;
      try {
        const list = await load();
        if (!list) {
          isSynced = false;
          return;
        }
        const there = new Map(
          list.filter((r) => /^care-/.test(r?.id ?? '')).map((r) => [r.id, r]),
        );
        let hasNew = false;
        for (const [id, r] of there) {
          if (r.at > (records[id]?.at ?? 0)) {
            records[id] = r;
            hasNew = true;
          }
        }
        if (hasNew) {
          keep();
          changed();
        }
        for (const r of Object.values(records)) {
          if (r.at > (there.get(r.id)?.at ?? 0) && !(await send(r))?.ok) {
            isSynced = false;
          }
        }
      } finally {
        isBusy = false;
      }
    },
  };
}
