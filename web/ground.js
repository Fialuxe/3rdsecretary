/**
 * @fileoverview 今日、予定、人の画面の下に敷く土と水。川の画面と同じ描き方を使い、
 * 文字の置かれた場所から形を作る。文字は動かさず、水のほうが文字に合わせる。
 * 決めた理由は docs/09-ground.md にある。
 */

import {toJitter} from './river.js';
import {CLIFF} from './surface.js';

/** 1画面の中では、川の画面より少し引いて崖を見せる。帯が低いほど引き、海の幅を残す。 */
const MOST_SCALE = 0.6;
const STRIP_LAND = 190;
/** 行の左端から、上から来る水路と、水たまりまで。CSSの余白と合わせる。 */
const TRUNK_LEFT = 23;
const POOL_LEFT = 13;
const LEAST_POOL = 8;
const MOST_POOL = 15;
/** 今日の行に出す川底の太さ。先で待つ数で少し太くなる。 */
const OUT_HALF = 1.8;

/**
 * 点を通る、少し揺れた線にする。人が引いた直線に見せない。
 * @param {!Array<{x: number, y: number}>} points
 * @param {string} seed
 * @param {number} sway 揺れの幅。
 * @param {number=} pitch 点の間。
 * @return {!Array<{x: number, y: number}>}
 */
export function wander(points, seed, sway, pitch = 9) {
  const out = [];
  let passed = toJitter(seed, 8) * 90;
  points.slice(1).forEach((to, index) => {
    const from = points[index];
    const long = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const count = Math.max(2, Math.ceil(long / pitch));
    for (let part = index ? 1 : 0; part <= count; part++) {
      const along = part / count;
      // 両端は決めた場所に着ける
      const free = Math.min(1, along * 4, (1 - along) * 4);
      const away =
        free *
        sway *
        (Math.sin((passed + along * long) / 23) * 0.7 +
          Math.sin((passed + along * long) / 9.5 + 1) * 0.3);
      out.push({
        x: from.x + (to.x - from.x) * along - ((to.y - from.y) / long) * away,
        y: from.y + (to.y - from.y) * along + ((to.x - from.x) / long) * away,
      });
    }
    passed += long;
  });
  return out;
}

/**
 * 角を丸めた線にする。
 * @param {!Array<{x: number, y: number}>} points
 * @param {number} radius
 * @return {!Array<{x: number, y: number}>}
 */
function round(points, radius) {
  const out = [points[0]];
  for (let index = 1; index < points.length - 1; index++) {
    const [before, corner, after] = points.slice(index - 1, index + 2);
    const toward = (to) => {
      const long = Math.hypot(to.x - corner.x, to.y - corner.y) || 1;
      const part = Math.min(radius, long / 2) / long;
      return {
        x: corner.x + (to.x - corner.x) * part,
        y: corner.y + (to.y - corner.y) * part,
      };
    };
    const [start, end] = [toward(before), toward(after)];
    for (let step = 0; step <= 5; step++) {
      const along = step / 5;
      const rest = 1 - along;
      out.push({
        x:
          rest * rest * start.x +
          2 * rest * along * corner.x +
          along * along * end.x,
        y:
          rest * rest * start.y +
          2 * rest * along * corner.y +
          along * along * end.y,
      });
    }
  }
  return [...out, points.at(-1)];
}

/**
 * 画面の部品から、水の形を作る。
 * @param {!HTMLElement} page 下敷きを置く、送られる枠。
 * @param {{
 *   look: function(string): {gate: import('./river.js').Gate, behind: number},
 *   today: string,
 * }} options look は、項目の水門と、先で待つ件数を返す。
 * @return {!import('./river.js').River}
 */
export function buildGround(page, {look, today}) {
  const frame = page.getBoundingClientRect();
  const measure = (element) => {
    const box = element.getBoundingClientRect();
    const x = box.left - frame.left - page.clientLeft;
    const y = box.top - frame.top + page.scrollTop;
    return {x, y, w: box.width, h: box.height};
  };
  const strip = page.querySelector('.falls');
  const hasFalls = !!strip;
  const scale = strip
    ? Math.min(MOST_SCALE, strip.offsetHeight / STRIP_LAND)
    : MOST_SCALE;
  /** 土の座標で0になる、画面の高さ。崖の足元を、滝の帯の下の端に合わせる。 */
  const base = strip
    ? measure(strip).y + measure(strip).h - CLIFF.foot * scale
    : 0;
  const toLand = ({x, y}) => ({x: x / scale, y: (y - base) / scale});
  const spring = base + (CLIFF.foot + 8) * scale;
  const pools = new Map();
  const channels = [];
  const addPool = (id, spot, radius, more = {}) => {
    const {x, y} = toLand(spot);
    const gate = more.gate ?? 'none';
    pools.set(id, {
      id,
      node: null,
      more: [],
      gate,
      fill: gate === 'none' ? 0 : gate === 'open' ? 0.72 : 1,
      behind: 0,
      isSea: false,
      isLoose: false,
      goal: '',
      ...more,
      x,
      y,
      r: radius / scale,
    });
  };
  const addChannel = (name, points, half, more = {}) => {
    const line = wander(
      round(points, 16).map(toLand),
      name,
      more.sway ?? 3.2,
      14,
    );
    channels.push({
      from: '',
      to: '',
      when: name,
      isWet: true,
      isOff: false,
      isFall: false,
      ...more,
      half: half / scale,
      points: [],
      line,
    });
  };
  // 閉じた折りたたみの中にも場所はあるので、見えているかで選ぶ
  const isSeen = (element) => element.checkVisibility();
  /** @type {!Array<{x: number, points: !Array<number>, name: string}>} */
  const trunks = [];
  const joinTrunk = (x, y, name) => {
    const own = trunks.find((trunk) => Math.abs(trunk.x - x) < 12);
    if (own) {
      own.points.push(y);
      return own;
    }
    const made = {x, points: [y], name};
    trunks.push(made);
    return made;
  };

  /* 今日とプロジェクト。1行が、1つの水門 */
  const rows = [...page.querySelectorAll('[data-flow]')].filter(isSeen);
  const joins = [];
  for (const row of rows) {
    const id = row.dataset.flow;
    if (pools.has(id)) {
      continue;
    }
    const box = measure(row);
    const {gate, behind} = look(id);
    const radius = Math.min(MOST_POOL, LEAST_POOL + 2.6 * Math.sqrt(behind));
    const spot = {x: box.x + POOL_LEFT, y: box.y + box.h / 2 - 5};
    addPool(id, spot, radius, {gate, behind});
    const trunk = joinTrunk(box.x - TRUNK_LEFT, spot.y - 12, 'trunk');
    joins.push({id, trunk, spot});
    if (behind) {
      // 門の先の川底が、行の下の縁になる。終えると、ここを水が走る
      const low = box.y + box.h - 1;
      addChannel(
        `out ${id}`,
        [
          {x: spot.x, y: spot.y + radius},
          {x: spot.x, y: low},
          {x: box.x + box.w - 8, y: low},
        ],
        OUT_HALF + Math.min(1.4, behind * 0.2),
        {from: id, isWet: gate === 'open'},
      );
    }
  }

  /* 1つずつ見る時。滝がそのまま、1つの水たまりに落ちる */
  const single = page.querySelector('[data-flow-one]');
  if (single && isSeen(single)) {
    const box = measure(single);
    const id = single.dataset.flowOne;
    const spot = {x: box.x + 32, y: box.y + 44};
    addPool(id, spot, 28, look(id));
    addChannel(
      'one',
      [
        {x: spot.x, y: spring},
        {x: spot.x, y: spot.y - 14},
      ],
      6,
      {to: id, isFall: hasFalls},
    );
    addChannel(
      'one out',
      [
        {x: spot.x, y: spot.y + 24},
        {x: spot.x, y: box.y + box.h + 8},
        {x: page.clientWidth + 20, y: box.y + box.h + 8},
      ],
      3,
      {from: id, isWet: false},
    );
  }

  /* 予定。日が、川筋に並ぶ。今日まで水が来ている */
  const days = [...page.querySelectorAll('[data-day]')].filter(isSeen);
  const isAcross =
    days.length > 1 && measure(days[1]).x > measure(days[0]).x + 40;
  let before = null;
  days.forEach((day, index) => {
    const box = measure(day);
    const count = +day.dataset.count;
    const radius = count ? Math.min(16, 9 + count * 1.6) : 6;
    const spot = isAcross
      ? {x: box.x + 16, y: box.y - 20}
      : {x: box.x - TRUNK_LEFT, y: box.y + 16};
    const isWet = day.dataset.day <= today;
    addPool(`day ${day.dataset.day}`, spot, radius, {fill: +isWet});
    before ??= {x: spot.x, y: hasFalls ? spring : -20};
    addChannel(`day ${index}`, [before, spot], 4, {
      to: `day ${day.dataset.day}`,
      isWet,
      isFall: !index && hasFalls,
    });
    before = spot;
    const marks = [...day.querySelectorAll('[data-time]')];
    if (days.length > 1 || !marks.length) {
      return;
    }
    // 1日だけを見る時は、今の時刻まで水が来ている
    const now = day.querySelector('.now-line');
    const end = measure(marks.at(-1));
    const stops = now ? [measure(now)] : [];
    stops.push({y: end.y, h: end.h});
    const [reach, last] = stops.map(({y, h}) => ({
      x: spot.x,
      y: y + h / 2,
    }));
    if (last && reach.y < last.y) {
      addChannel('later', [reach, last], 4, {isWet: false});
    }
    addChannel('so far', [spot, reach], 4, {isWet});
  });
  if (before && !isAcross && days.length > 1) {
    const box = measure(days.at(-1));
    if (box.h > 50) {
      addChannel('day end', [before, {x: before.x, y: box.y + box.h - 8}], 4, {
        isWet: false,
      });
    }
  }

  /* 長い期間。左の端が今。始められるものまで、水が来ている */
  const bars = [...page.querySelectorAll('.timeline-bar')].filter(isSeen);
  for (const bar of bars) {
    const box = measure(bar.querySelector('i'));
    const style = bar.querySelector('i').style;
    const toWidth = (key) =>
      (parseFloat(style.getPropertyValue(key)) / 100) * box.w;
    const id = bar.dataset.item;
    const y = box.y + box.h / 2;
    const [start, end] = [
      box.x + toWidth('--a'),
      box.x +
        Math.min(box.w - 16, Math.max(toWidth('--b'), toWidth('--a') + 12)),
    ];
    const {gate, behind} = look(id);
    const isHere = gate !== 'none' && gate !== 'off';
    addPool(id, {x: end, y}, 7, {gate, behind, turn: -Math.PI / 2});
    const isFromNow = toWidth('--a') < 3;
    const trunk =
      isFromNow && hasFalls && joinTrunk(box.x - TRUNK_LEFT, y - 8, 'trunk');
    addChannel(
      `bar ${id}`,
      [
        ...(trunk
          ? [
              {x: trunk.x, y: y - 10},
              {x: trunk.x, y},
            ]
          : [{x: start, y}]),
        {x: end, y},
      ],
      2.6,
      {to: id, isWet: isHere && !!trunk, sway: 2},
    );
  }

  /* 幹。滝から、いちばん下の行まで */
  for (const trunk of trunks) {
    const low = Math.max(...trunk.points);
    const top = hasFalls ? spring : Math.min(...trunk.points) - 60;
    addChannel(
      `${trunk.name} ${Math.round(trunk.x)}`,
      [
        {x: trunk.x, y: top},
        {x: trunk.x, y: low},
      ],
      4,
      {isFall: hasFalls},
    );
    trunk.key = `||${channels.at(-1).when}`;
    trunk.top = top;
    trunk.low = low;
  }
  for (const {id, trunk, spot} of joins) {
    const y = spot.y - 12;
    addChannel(
      `in ${id}`,
      [{x: trunk.x, y: y - 6}, {x: trunk.x + 5, y: y + 4}, spot],
      3.4,
      {
        to: id,
        after: {
          key: trunk.key,
          part: (y - trunk.top) / Math.max(1, trunk.low - trunk.top) - 0.02,
        },
        sway: 0,
      },
    );
  }
  return {
    pools,
    channels,
    lake: {left: -200, right: page.clientWidth / scale + 200, top: 0},
    loose: null,
    hasCliff: hasFalls,
    isPinned: true,
    bank: 4,
    gateSize: 0.82,
    base,
    scale,
  };
}

/**
 * 人の画面の水。1人が1つの池。だれの番で止まっているかを、間の水門で見せる。
 * @param {!Array<{id: string, x: number, y: number, w: number, h: number, isWaiting: boolean, isOwed: boolean, isMe: boolean}>} people
 * @return {!import('./river.js').River}
 */
export function buildPonds(people) {
  const pools = new Map();
  const channels = [];
  const marks = [];
  const mine = people.find((person) => person.isMe);
  for (const {id, isWaiting, isOwed, isMe, ...box} of people) {
    const isClear = !isWaiting && !isOwed;
    pools.set(id, {
      id,
      node: null,
      more: [],
      gate: 'none',
      // 相手の番なら、水は相手の池にある。わたしの番なら、まだ届いていない
      fill: isMe || isWaiting || isClear ? 1 : 0,
      behind: 0,
      isSea: false,
      isLoose: false,
      goal: '',
      wide: 1.62,
      x: box.x + box.w / 2,
      y: box.y + box.h / 2,
      r: box.h / 2 - 1,
    });
    if (isMe || !mine) {
      continue;
    }
    channels.push({
      from: isWaiting && !isOwed ? id : mine.id,
      to: isWaiting && !isOwed ? mine.id : id,
      when: 'pond',
      isWet: isClear,
      isOff: false,
      isFall: false,
      isFree: true,
      half: 5,
      points: [],
    });
    if (isWaiting) {
      marks.push({at: id, toward: mine.id, gate: 'other'});
    }
    if (isOwed) {
      marks.push({at: mine.id, toward: id, gate: 'mine'});
    }
  }
  return {
    pools,
    channels,
    marks,
    lake: {left: 0, right: 0, top: 0},
    loose: null,
    hasCliff: false,
  };
}
