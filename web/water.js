/**
 * @fileoverview 水を描く。river.js の形を受け取り、水面、川底、水門、名前を出す。
 * 人が水だと分かる手がかりは、上の滝と、川筋に沿って下へ動く筋。そこだけは計算を惜しまない。
 * 根拠は docs/07-river.md にある。
 */

import {wander} from './ground.js';
import {CAPE_WIDTH, isYours, toJitter} from './river.js';
import {CLIFF, VERTEX_SIZE, createSurface} from './surface.js';

/** 触らない間、これだけたったら水面を止める。短いと、見ている間に流れが止まる。 */
const REST_AFTER_MS = 90000;
/** 触っていない時に描く間。半分のこま数で足り、熱と電池を減らす。 */
const CALM_FRAME_MS = 31;
/** 横へ動かす間は名前をまとめてずらし、止まってから並べ直す。 */
const SETTLE_NAMES_MS = 130;
const LEAST_TOUCH = 44;
/** 川が始まる、滝つぼの高さ。 */
const SPRING_Y = CLIFF.foot + 8;
const SEA_WIDTH = 1.62;

/**
 * 点をなめらかにつなぐ。両端は真下を向けて、水門から落ち、水たまりへ注ぐ形にする。
 * @param {!Array<{x: number, y: number}>} points
 * @param {string} seed
 * @return {!Array<{x: number, y: number}>}
 */
function smooth(points, seed) {
  const out = [];
  for (let index = 0; index < points.length - 1; index++) {
    const [start, finish] = [points[index], points[index + 1]];
    const reach = Math.max(14, Math.abs(finish.y - start.y) * 0.5);
    const sway = toJitter(seed, index + 3) * 11;
    const count = Math.max(
      10,
      Math.ceil(Math.hypot(finish.x - start.x, finish.y - start.y) / 16),
    );
    for (let part = index ? 1 : 0; part <= count; part++) {
      const along = part / count;
      const rest = 1 - along;
      const [first, second, third, fourth] = [
        rest * rest * rest,
        3 * rest * rest * along,
        3 * rest * along * along,
        along * along * along,
      ];
      out.push({
        x:
          (first + second) * start.x +
          (third + fourth) * finish.x +
          Math.sin(along * Math.PI) * Math.sin(along * Math.PI * 2) * sway,
        y:
          first * start.y +
          second * (start.y + reach) +
          third * (finish.y - reach) +
          fourth * finish.y,
      });
    }
  }
  return out;
}

const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(high, x));
const isCut = (first, second) =>
  first.x < second.x + second.w &&
  second.x < first.x + first.w &&
  first.y < second.y + second.h &&
  second.y < first.y + first.h;

/**
 * 水の画面を作る。
 * @param {{
 *   area: !HTMLElement,
 *   water: !HTMLCanvasElement,
 *   gates: !HTMLCanvasElement,
 *   names: !HTMLElement,
 *   describe: function(!import('./river.js').Pool): {title: string, sub: string, label: string},
 *   escapeHtml: function(*): string,
 * }} parts
 */
export function createWater({
  area,
  water,
  gates,
  names,
  note,
  describe,
  escapeHtml,
}) {
  /** 今いる場面。変わったら、前の場面の水は捨てる。 */
  let scene = '';
  const surface = createSurface(water);
  const plain = surface ? null : water.getContext('2d');
  const ink = gates.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  /** @type {?import('./river.js').River} */
  let river = null;
  let camera = {x: 0, y: 0, z: 1};
  let selected = null;
  let colors = null;
  /** 今の水の様子。場所、水の量、水門の開き、水路のどこまで水が来たか。 */
  const pools = new Map();
  const streams = new Map();
  /** 形が変わった時と、見る所が変わった時。形が同じなら、点を送り直さない。 */
  let isStale = true;
  let isMoved = true;
  let drawnAt = 0;
  let busyUntil = 0;
  /** 名前を並べた時のカメラ。 */
  let placedAt = {x: 0, y: 0, z: 0};
  let settleTimer = 0;
  /** まだ名前のない、掘ったばかりの穴。 */
  let hole = null;
  let isShown = false;
  let frame = 0;
  let last = 0;
  let clock = 4;
  let touchedAt = 0;
  /** 水面の細かさ。描くのが間に合わない端末では下げて、動きを優先する。 */
  let fineness = 1.5;
  let pace = 16;
  let ring = {x: 0, y: 0, start: -9};
  /** 滝と、その滝つぼの丸。 */
  let springs = [];
  /** @type {!Array<!HTMLElement>} */
  let springPorts = [];
  /** 持ち上げて動かしている水たまり。 */
  let held = null;

  const readColors = () => {
    const probe = document.createElement('i');
    names.append(probe);
    const read = (name) => {
      probe.style.color = `var(--${name})`;
      return getComputedStyle(probe).color;
    };
    const toParts = (text) =>
      text
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map((x) => +x / 255);
    colors = {
      isDark: toParts(read('land'))[1] < 0.5,
      land: toParts(read('land')),
      bank: toParts(read('bank')),
      stone: toParts(read('stone')),
      shallow: toParts(read('shallow')),
      deep: toParts(read('deep')),
      light: toParts(read('foam')),
      gold: read('gold'),
      wait: read('wait'),
      post: read('post'),
      line: read('line'),
      rock: toParts(read('rock')),
    };
    probe.remove();
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    colors = null;
    isMoved = true;
    wake();
  });

  /**
   * 崖のまわりの高さを、今の場面の土の座標にする。
   * @param {number} y
   * @return {number}
   */
  const toLand = (y) => (river.top ?? 0) + y * (river.tall ?? 1);
  const keyOf = (c) => `${c.from}|${c.to}|${c.when}`;

  /**
   * 1こま進める。まだ変わり続けていれば true。
   * @param step
   */
  function advance(step) {
    let isMoving = false;
    const approach = (now, goal, rate) => {
      const next =
        now < goal
          ? Math.min(goal, now + rate * step)
          : Math.max(goal, now - rate * step);
      // 着いたこまも描く。描かずに止まると、水が少し残って見える
      isMoving ||= now !== goal;
      return next;
    };
    for (const pool of river.pools.values()) {
      const now = pools.get(pool.id);
      const ease = 1 - Math.exp(-step * 9);
      for (const axis of ['x', 'y', 'r']) {
        if (river.isPinned && axis !== 'r') {
          // 文字に合わせた場所なので、遅れて付いてこさせない
          now[axis] = pool[axis];
          continue;
        }
        const goal =
          pool[axis] + (held?.ids.has(pool.id) ? (held[axis] ?? 0) : 0);
        const gap = goal - now[axis];
        if (Math.abs(gap) > 0.4) {
          now[axis] += held?.ids.has(pool.id) ? gap : gap * ease;
          isMoving = true;
        } else {
          now[axis] = goal;
        }
      }
      const into = river.channels.filter((c) => c.to === pool.id);
      const wet = into.filter((c) => c.isWet);
      const came = wet.length
        ? wet.filter((c) => streams.get(keyOf(c)).reach >= 0.97).length /
          wet.length
        : 1;
      now.fill = approach(now.fill, Math.min(pool.fill, pool.fill * came), 1.5);
      const isOpen = pool.gate === 'open';
      now.open = approach(now.open, isOpen && now.fill > 0.5 ? 1 : 0, 3.2);
      isMoving ||= isOpen !== now.open > 0.99;
    }
    for (const channel of river.channels) {
      const now = streams.get(keyOf(channel));
      const from = pools.get(channel.from);
      const isReached =
        !channel.after ||
        (streams.get(channel.after.key)?.reach ?? 1) >= channel.after.part;
      const isFlowing =
        channel.isWet &&
        isReached &&
        (!from || from.open > 0.55 || (channel.isFree && from.fill > 0.5));
      const long = Math.max(140, now.length ?? 200);
      now.reach = approach(
        now.reach,
        isFlowing ? 1 : 0,
        clamp(620 / long, 0.75, 3.4),
      );
      isMoving ||= channel.isWet !== now.reach > 0.99;
    }
    if (hole && hole.r < hole.goal) {
      hole.r = Math.min(hole.goal, hole.r + step * 110);
      isMoving = true;
    }
    return isMoving;
  }

  /**
   * 決まった道のある水路。持ち上げている間は、両端に付いてくる。
   * @param channel
   * @param from
   * @param to
   * @return {!Array<{x: number, y: number}>}
   */
  function carryLine(channel, from, to) {
    const ends = [channel.from, channel.to].filter((id) => held?.ids.has(id));
    if (!ends.length || !to) {
      return channel.line;
    }
    return ends.length > 1
      ? channel.line.map(({x, y}) => ({x: x + held.x, y: y + held.y}))
      : wander([from ?? channel.line[0], to], keyOf(channel), 4);
  }

  /**
   * 水路の中心の線を、今の水たまりの場所から引き直す。
   * @param channel
   */
  function trace(channel) {
    const now = streams.get(keyOf(channel));
    const from = pools.get(channel.from);
    const to = pools.get(channel.to);
    const stamp = [from?.x, from?.y, from?.r, to?.x, to?.y, to?.r].join();
    if (now.stamp !== stamp) {
      now.stamp = stamp;
      const mid = channel.points.slice(1, -1);
      now.line = channel.line && carryLine(channel, from, to);
      now.line ||= smooth(
        [
          from
            ? {x: from.x, y: from.y + from.r * 0.6}
            : (channel.points[0] ?? {x: to.x, y: toLand(SPRING_Y)}),
          ...mid,
          to ? {x: to.x, y: to.y - to.r * 0.4} : channel.points.at(-1),
        ],
        keyOf(channel),
      );
      now.length = now.line
        .slice(1)
        .reduce(
          (t, p, i) => t + Math.hypot(p.x - now.line[i].x, p.y - now.line[i].y),
          0,
        );
    }
    return now;
  }

  const drawLine = (pen, line, reach = 1) => {
    const end = (line.length - 1) * reach;
    pen.beginPath();
    pen.moveTo(line[0].x, line[0].y);
    for (let i = 1; i <= end; i++) {
      pen.lineTo(line[i].x, line[i].y);
    }
    const rest = end - Math.floor(end);
    if (rest) {
      const [a, b] = [line[Math.floor(end)], line[Math.ceil(end)]];
      pen.lineTo(a.x + (b.x - a.x) * rest, a.y + (b.y - a.y) * rest);
    }
  };
  /**
   * 水たまりの輪郭。用事ごとに決まった、いびつな形にする。
   * @param pen
   * @param id
   * @param x
   * @param y
   * @param radius
   * @param wide
   */
  const drawBlob = (pen, id, x, y, radius, wide = 1) => {
    pen.beginPath();
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const own =
        radius *
        (1 +
          0.05 * Math.sin(a * 2 + toJitter(id, 1) * 3) +
          0.035 * Math.sin(a * 3 + toJitter(id, 2) * 3));
      pen.lineTo(x + Math.cos(a) * own * wide, y + Math.sin(a) * own * 0.92);
    }
    pen.closePath();
  };
  /**
   * 川の帯を、三角形の点にする。
   * @param {!Array<number>} out
   * @param {!Array<{x: number, y: number}>} line
   * @param {{half: number, reach: number, isTip: boolean, powerAt: function({x: number, y: number}): number, seed: number}} options isTip なら、先を丸く閉じる。
   */
  const addRibbon = (out, line, {half, reach, isTip, powerAt, seed}) => {
    const end = (line.length - 1) * reach;
    const spots = line.slice(0, Math.floor(end) + 1);
    const rest = end - Math.floor(end);
    if (rest > 0.02) {
      const [from, to] = [line[Math.floor(end)], line[Math.ceil(end)]];
      spots.push({
        x: from.x + (to.x - from.x) * rest,
        y: from.y + (to.y - from.y) * rest,
      });
    }
    if (spots.length < 2) {
      return;
    }
    let along = 0;
    const sides = spots.map((spot, index) => {
      const ahead = spots[Math.min(index + 1, spots.length - 1)];
      const behind = spots[Math.max(index - 1, 0)];
      const long = Math.hypot(ahead.x - behind.x, ahead.y - behind.y) || 1;
      along += index
        ? Math.hypot(spot.x - spots[index - 1].x, spot.y - spots[index - 1].y)
        : 0;
      return {
        spot,
        outX: -(ahead.y - behind.y) / long,
        outY: (ahead.x - behind.x) / long,
        along,
        power: powerAt(spot),
      };
    });
    const add = ({spot, outX, outY, along: passed, power}, side) =>
      out.push(
        spot.x,
        spot.y,
        outX,
        outY,
        half,
        side,
        passed + seed,
        isTip ? along - passed : 9999,
        power,
      );
    for (let index = 1; index < sides.length; index++) {
      const [before, after] = [sides[index - 1], sides[index]];
      add(before, -1);
      add(before, 1);
      add(after, -1);
      add(after, -1);
      add(before, 1);
      add(after, 1);
    }
  };
  /**
   * 水たまりを、中心から広がる三角形の点にする。
   * @param {!Array<number>} out
   * @param {{id: string, x: number, y: number, r: number, wide: number, power: number}} blob
   */
  const addBlob = (out, {id, x, y, r: radius, wide, power}) => {
    const count = 30;
    const rimAt = (index) => {
      const a = (index / count) * Math.PI * 2;
      const own =
        1 +
        0.05 * Math.sin(a * 2 + toJitter(id, 1) * 3) +
        0.035 * Math.sin(a * 3 + toJitter(id, 2) * 3);
      return [Math.cos(a) * own * wide, Math.sin(a) * own * 0.92];
    };
    for (let index = 0; index < count; index++) {
      const [first, second] = [rimAt(index), rimAt(index + 1)];
      out.push(x, y, ...first, radius, 0, 0, 9999, power);
      out.push(x, y, ...first, radius, 1, 0, 9999, power);
      out.push(x, y, ...second, radius, 1, 0, 9999, power);
    }
  };
  /** 今の様子を、描くための点にする。 */
  function buildShape() {
    const bed = [];
    const ribbons = [];
    const blobs = [];
    const falls = [];
    const wideOf = (p) => p.wide ?? (p.isSea ? SEA_WIDTH : 1);
    const springs = new Set();
    for (const channel of river.channels) {
      const now = trace(channel);
      const from = pools.get(channel.from);
      const to = pools.get(channel.to);
      const seed = toJitter(keyOf(channel), 5) * 400 + 400;
      addRibbon(bed, now.line, {
        half: channel.half,
        reach: 1,
        isTip: false,
        powerAt: () => (channel.isOff ? -1 : 0),
        seed,
      });
      if (now.reach > 0.01) {
        // 相手の水門で止まっている水は、流れずにたまっている
        const isFlowing =
          now.reach < 1 || !from || from.open > 0.5 || channel.isFree;
        addRibbon(ribbons, now.line, {
          half: channel.half,
          reach: now.reach,
          isTip: now.reach < 1,
          // 水たまりに入ると、流れは広がって静まる
          powerAt: (spot) =>
            (isFlowing ? 1 : 0.12) *
            Math.min(
              ...[from, to].map((p) =>
                p
                  ? clamp(
                      (Math.hypot(spot.x - p.x, spot.y - p.y) - p.r * 0.55) /
                        12,
                    )
                  : 1,
              ),
            ),
          seed,
        });
      }
      const mouth = channel.to || channel.when;
      if (
        !channel.from &&
        channel.isWet &&
        channel.isFall !== false &&
        !springs.has(mouth)
      ) {
        springs.add(mouth);
        const tall = river.tall ?? 1;
        const half = channel.half + 13;
        const {x} = now.line[0];
        const spring = {
          id: mouth,
          x,
          y: toLand(SPRING_Y),
          r: (half + 6) * tall,
          wide: 1.7,
        };
        addBlob(bed, {...spring, power: 0});
        addBlob(blobs, {...spring, power: 2});
        // 海から落ち口までの、短い流れ
        addRibbon(
          ribbons,
          [CLIFF.shore - 36, CLIFF.shore, CLIFF.lip].map((y) => ({
            x,
            y: toLand(y),
          })),
          {
            half: half * tall * 1.05,
            reach: 1,
            isTip: false,
            // 海の中ほどから、少しずつ速くなる
            powerAt: ({y}) =>
              0.7 * clamp((y - toLand(CLIFF.shore - 30)) / (34 * tall)),
            seed,
          },
        );
        for (const kind of [0, 1]) {
          const corners = kind
            ? [-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]
            : [-1, 0, 1, 0, -1, 1, -1, 1, 1, 0, 1, 1];
          for (let index = 0; index < corners.length; index += 2) {
            falls.push(x, half, corners[index], corners[index + 1], seed, kind);
          }
        }
      }
    }
    for (const pool of river.pools.values()) {
      const now = pools.get(pool.id);
      const blob = {id: pool.id, x: now.x, y: now.y, wide: wideOf(pool)};
      addBlob(bed, {...blob, r: now.r, power: 0});
      if (now.fill > 0.01) {
        const isFed = river.channels.some(
          (c) => c.to === pool.id && streams.get(keyOf(c)).reach > 0.95,
        );
        addBlob(blobs, {
          ...blob,
          r: now.r * (0.3 + 0.7 * Math.sqrt(now.fill)),
          power: isFed ? 1 : 0,
        });
      }
    }
    if (hole) {
      addBlob(bed, {
        id: 'hole',
        x: hole.x,
        y: hole.y,
        r: hole.r,
        wide: 1,
        power: 0,
      });
      const near = pools.get(hole.near);
      if (near) {
        const ends = [near, hole];
        const [from, to] = hole.isAfter ? ends : ends.reverse();
        addRibbon(bed, smooth([from, to], 'hole'), {
          half: 5,
          reach: 1,
          isTip: false,
          powerAt: () => 0,
          seed: 0,
        });
      }
    }
    return {
      bed,
      water: ribbons.concat(blobs),
      ribbons: ribbons.length / VERTEX_SIZE,
      falls,
    };
  }

  /**
   * 水面を使えない端末では、平らな色で塗る。
   * @param ratio
   */
  function drawPlain(ratio) {
    const toCss = (c) => `rgb(${c.map((x) => x * 255).join()})`;
    plain.setTransform(1, 0, 0, 1, 0, 0);
    plain.fillStyle = toCss(colors.land);
    plain.fillRect(0, 0, water.width, water.height);
    plain.setTransform(
      camera.z * ratio,
      0,
      0,
      camera.z * ratio,
      camera.x * ratio,
      camera.y * ratio,
    );
    plain.lineCap = 'round';
    for (const isWet of [false, true]) {
      plain.fillStyle = plain.strokeStyle = toCss(
        isWet ? colors.deep : colors.stone,
      );
      for (const c of river.channels) {
        const now = trace(c);
        if (!isWet || now.reach > 0.01) {
          plain.lineWidth = (c.half + (isWet ? 0 : 4)) * 2;
          drawLine(plain, now.line, isWet ? now.reach : 1);
          plain.stroke();
        }
      }
      for (const pool of river.pools.values()) {
        const now = pools.get(pool.id);
        if (!isWet || now.fill > 0.01) {
          const radius = isWet
            ? now.r * (0.3 + 0.7 * Math.sqrt(now.fill))
            : now.r + 5;
          const wide = pool.wide ?? (pool.isSea ? SEA_WIDTH : 1);
          drawBlob(plain, pool.id, now.x, now.y, radius, wide);
          plain.fill();
        }
      }
    }
    if (river.hasCliff === false) {
      return;
    }
    // 海は、岬の所で切れる
    const {left, right} = river.lake;
    const cuts = (river.capes ?? []).flatMap((x) => [
      x - CAPE_WIDTH / 2,
      x + CAPE_WIDTH / 2,
    ]);
    const ends = [left, ...cuts, right];
    for (let index = 0; index < ends.length; index += 2) {
      plain.fillRect(
        ends[index],
        -2000,
        ends[index + 1] - ends[index],
        toLand(CLIFF.shore) + 2000,
      );
    }
    for (const channel of river.channels.filter(
      (x) => !x.from && x.isWet && x.isFall !== false,
    )) {
      const {x} = trace(channel).line[0];
      plain.fillRect(
        x - channel.half - 9,
        toLand(CLIFF.shore),
        channel.half * 2 + 18,
        toLand(SPRING_Y) - toLand(CLIFF.shore),
      );
    }
  }

  /**
   * 水門を描く。閉じた板は番の人の色。開く時は、両側へ引き込む。
   * @param ratio
   */
  function drawGates(ratio) {
    ink.setTransform(ratio, 0, 0, ratio, 0, 0);
    ink.clearRect(0, 0, area.clientWidth, area.clientHeight);
    const slipX = camera.x - placedAt.x;
    const slipY = camera.y - placedAt.y;
    for (const pool of river.pools.values()) {
      const now = pools.get(pool.id);
      const x = now.x * camera.z + camera.x;
      const y = now.y * camera.z + camera.y;
      const radius = now.r * camera.z;
      if (
        x < -radius * 2 ||
        y < -radius * 2 ||
        x > area.clientWidth + radius * 2 ||
        y > area.clientHeight + radius * 2
      ) {
        continue;
      }
      if (now.lead) {
        ink.strokeStyle = colors.line;
        ink.lineWidth = 1.5;
        ink.beginPath();
        ink.moveTo(now.lead.x + slipX, now.lead.y + slipY);
        ink.lineTo(now.lead.x + slipX, now.lead.to + slipY);
        ink.stroke();
      }
      if (pool.id === selected) {
        ink.strokeStyle = colors.gold;
        ink.lineWidth = 3;
        drawBlob(ink, pool.id, x, y, radius + 11, pool.isSea ? 1.62 : 1);
        ink.stroke();
      }
      const isMine = isYours(pool.gate);
      const isTheirs = pool.gate === 'other';
      const isLeaving = pool.gate === 'open' && now.open < 1 && now.fill > 0.3;
      if (!isMine && !isTheirs && !isLeaving) {
        continue;
      }
      const size = river.gateSize ?? clamp(camera.z * 1.15, 0.5, 1.25);
      const outs = river.channels.filter((c) => c.from === pool.id);
      const half = Math.max(
        12 * size,
        ...outs.map((c) => (c.half + 7) * camera.z),
      );
      const isTurned = pool.turn !== undefined;
      drawGate({
        x,
        y,
        away: radius * 0.92 + 4 * size,
        turn: isTurned ? pool.turn : 0,
        half: isTurned ? 9 * size : half,
        size,
        open: now.open,
        color: isTheirs ? colors.wait : colors.gold,
      });
    }
  }
  /**
   * 水門を1つ描く。
   * @param {{x: number, y: number, away: number, turn: number, half: number, size: number, open: number, color: string}} gate 場所は水たまりの真ん中。away だけ離れた所に、turn の向きで置く。
   */
  const drawGate = ({x, y, away, turn, half, size, open, color}) => {
    const thick = 8 * size;
    const post = 6 * size;
    ink.save();
    ink.translate(x, y);
    ink.rotate(turn);
    ink.fillStyle = color;
    ink.strokeStyle = colors.post;
    ink.lineWidth = 1.6 * size;
    for (const side of [-1, 1]) {
      const wide = half * (1 - open);
      if (wide > 0.5) {
        ink.beginPath();
        ink.rect(side < 0 ? -half : half - wide, away - thick / 2, wide, thick);
        ink.fill();
        ink.stroke();
      }
    }
    ink.fillStyle = colors.post;
    for (const side of [-1, 1]) {
      ink.beginPath();
      ink.roundRect(
        side * half - post / 2,
        away - thick * 0.95,
        post,
        thick * 1.9,
        2 * size,
      );
      ink.fill();
    }
    ink.restore();
  };

  const ruler = document.createElement('canvas').getContext('2d');
  /**
   * 名前を何行に折るかを、描かずに見積もる。
   * @param text
   * @param size
   * @param weight
   * @param most
   */
  const measure = (text, size, weight, most) => {
    ruler.font = `${weight} ${size}px ${getComputedStyle(names).fontFamily}`;
    const wide = ruler.measureText(text).width;
    const lines = Math.max(1, Math.ceil((wide * 1.06) / most));
    return {w: Math.min(most, Math.ceil(wide) + 2), lines};
  };

  /** 名前を作り直す。 */
  function writeNames() {
    names.innerHTML = [...river.pools.values()]
      .toSorted((a, b) => a.y - b.y || a.x - b.x)
      .map((pool) => {
        const {title, sub, label} = describe(pool);
        const id = escapeHtml(pool.id);
        const now = pools.get(pool.id);
        const most = pool.isSea ? 210 : 128;
        const head = measure(title, pool.isSea ? 20 : 15, 700, most);
        const tail = sub ? measure(sub, 13, 500, most) : {w: 0, lines: 0};
        const rows = Math.min(3, head.lines);
        now.box = {
          w: Math.max(head.w, tail.w),
          h: rows * (pool.isSea ? 25 : 19) + (sub ? 18 : 0),
        };
        return `<button class="pool ${pool.isSea ? 'is-sea' : ''} is-${pool.gate} ${pool.id === selected ? 'is-selected' : ''}" data-node-id="${id}" ${pool.more.length ? '' : `data-wire-card="${id}"`} aria-label="${escapeHtml(label)}"><span style="width:${now.box.w}px"><b>${escapeHtml(title)}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</span></button>${
          pool.more.length
            ? ''
            : `<i class="port is-in" data-port="${id}" data-source="${escapeHtml(river.channels.find((c) => c.to === pool.id)?.from ?? '')}"></i><i class="port is-out" data-port="${id}"></i>`
        }`;
      })
      .join('');
    // 滝つぼの丸。ここから引くと、用事がその大きな流れに入る
    springs = river.channels.filter((c) => c.isFall);
    names.insertAdjacentHTML(
      'beforeend',
      springs
        .map(
          ({when}) =>
            `<i class="port is-out is-spring" data-port="${escapeHtml(when)}" data-wire-card="${escapeHtml(when)}"></i>`,
        )
        .join(''),
    );
    springPorts = [...names.querySelectorAll('.port.is-spring')];
    for (const element of names.querySelectorAll('.pool')) {
      pools.get(element.dataset.nodeId).element = element;
    }
    for (const element of names.querySelectorAll('.port:not(.is-spring)')) {
      const now = pools.get(element.dataset.port);
      now[element.classList.contains('is-in') ? 'inPort' : 'outPort'] = element;
    }
  }

  const lakeName = document.createElement('b');
  lakeName.className = 'lake-name';
  lakeName.textContent = '今';
  names.before(lakeName);
  const placeLakeName = () => {
    const shore = camera.y + toLand(CLIFF.shore) * camera.z;
    const isSplit = !!river.seas?.length;
    // 分けた海には、「今」の代わりに、それぞれの名前が付く
    lakeName.hidden = shore < 20 || !river.pools.size || isSplit;
    lakeName.style.transform = `translateY(${Math.max(2, shore - 42)}px)`;
    note.hidden =
      shore < 20 || (!river.pools.size && !isSplit) || !note.textContent;
    note.style.transform = lakeName.style.transform;
  };
  /** 名前を置く。文字の大きさは変えず、重なる時は大事でない方をしまう。 */
  function placeNames() {
    if (scene !== 'river') {
      placedAt = {...camera};
      if (scene === 'people') {
        placeLakeName();
      }
      return;
    }
    const taken = [];
    // 滝の上の名前は、横へ動いても左に残す
    placedAt = {...camera};
    names.style.transform = '';
    placeLakeName();
    placeSprings();
    const rank = (pool) =>
      pool.id === selected
        ? 0
        : pool.isSea || pool.flows
          ? 1
          : isYours(pool.gate)
            ? 2 - pool.behind / 1000
            : pool.gate === 'other'
              ? 3
              : pool.gate === 'none'
                ? 4 - pool.fill
                : 5;
    const list = [...river.pools.values()].map((p) => {
      const now = pools.get(p.id);
      return {
        p,
        now,
        x: now.x * camera.z + camera.x,
        y: now.y * camera.z + camera.y,
        r: now.r * camera.z,
      };
    });
    const discs = list.map(({p, x, y, r}) => {
      const wide = r * (p.isSea ? 1.55 : 0.92);
      return {id: p.id, x: x - wide, y: y - r * 0.85, w: wide * 2, h: r * 1.9};
    });
    const beds = river.channels.flatMap((c) =>
      trace(c).line.map((b) => ({
        x: b.x * camera.z + camera.x,
        y: b.y * camera.z + camera.y,
      })),
    );
    for (const {p: pool, now, x, y, r: radius} of list.toSorted(
      (a, b) => rank(a.p) - rank(b.p),
    )) {
      const {element, box} = now;
      const touch = Math.max(LEAST_TOUCH, radius * 2);
      const wide = pool.isSea ? Math.max(touch, radius * 3) : touch;
      element.style.width = `${wide}px`;
      element.style.height = `${touch}px`;
      element.style.transform = `translate(${x - wide / 2}px,${y - touch / 2}px)`;
      const gap = pool.id === selected ? 15 : 9;
      const spots = pool.isSea
        ? [
            {x: x - box.w / 2, y: y - box.h / 2},
            // 引いて混み合ったら、下の空いた土に段をずらして出す
            ...[0, 1, 2, 3, 4, 5].map((step) => ({
              x: clamp(x - box.w / 2, 4, area.clientWidth - box.w - 4),
              y: y + radius + 12 + step * (box.h + 6),
            })),
          ]
        : [
            {x: x + radius + gap, y: y - box.h / 2},
            {x: x - radius - gap - box.w, y: y - box.h / 2},
            {x: x + radius * 0.8 + gap, y: y + radius * 0.55},
          ];
      const free = spots.filter((s, i) => {
        const own = {x: s.x - 2, y: s.y - 1, w: box.w + 4, h: box.h + 2};
        return (
          (!i || s.x > 4) &&
          !taken.some((b) => isCut(own, b)) &&
          !discs.some((d) => d.id !== pool.id && isCut(own, d))
        );
      });
      // 水路に重ならない所があれば、そこを選ぶ
      const spot =
        free.find(
          (s) =>
            pool.isSea ||
            !beds.some(
              (b) =>
                b.x > s.x - 6 &&
                b.x < s.x + box.w + 6 &&
                b.y > s.y - 2 &&
                b.y < s.y + box.h + 2,
            ),
        ) ?? free[0];
      const isNamed = !!spot || pool.id === selected;
      now.lead = null;
      element.classList.toggle('is-nameless', !isNamed);
      if (isNamed) {
        const chosen = spot ?? spots[0];
        now.lead = pool.isSea && chosen.y > y ? {x, y, to: chosen.y + 2} : null;
        taken.push({x: chosen.x, y: chosen.y, w: box.w, h: box.h});
        element.firstChild.style.transform = `translate(${chosen.x - x + wide / 2}px,${chosen.y - y + touch / 2}px)`;
      }
      // 先へ伸ばす丸は、初めから見せる。手前の丸は、寄った時か押した時だけ。引いた時は、水の形を隠さない
      const reach = Math.max(radius, LEAST_TOUCH / 2);
      const isChosen = pool.id === selected;
      for (const [port, top, least] of [
        [now.inPort, y - reach - 24, 1.15],
        [
          now.outPort,
          y + reach + (isYours(pool.gate) || pool.gate === 'other' ? 12 : 2),
          0.6,
        ],
      ]) {
        if (port) {
          port.classList.toggle('is-quiet', camera.z < least && !isChosen);
          port.classList.toggle('is-shut', camera.z < 0.3);
          port.style.transform = `translate(${x - 28}px,${top}px)`;
        }
      }
    }
  }

  /** 滝つぼの丸を、川の始まりに置く。 */
  function placeSprings() {
    springs.forEach(({points}, index) => {
      const {x, y} = points.at(-1);
      const port = springPorts[index];
      port.style.transform = `translate(${x * camera.z + camera.x - 28}px,${y * camera.z + camera.y - 22}px)`;
    });
  }

  function draw() {
    const ratio = Math.min(devicePixelRatio || 1, fineness);
    const sharp = Math.min(devicePixelRatio || 1, 2);
    for (const [canvas, part] of [
      [water, ratio],
      [gates, sharp],
    ]) {
      const width = Math.round(area.clientWidth * part);
      const height = Math.round(area.clientHeight * part);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        isStale = true;
      }
    }
    if (!water.width || !water.height) {
      return;
    }
    if (!colors) {
      readColors();
    }
    const isFresh = isStale || isMoved;
    if (isStale && surface) {
      surface.setShape(buildShape());
    }
    // 名前は、水と同じこまで動かす。横へ動く間はまとめてずらし、並べ直しは止まってから
    if (isStale || camera.z !== placedAt.z) {
      placeNames();
    } else if (isMoved && scene === 'river') {
      names.style.transform = `translate(${camera.x - placedAt.x}px,${camera.y - placedAt.y}px)`;
      placeLakeName();
    } else if (isMoved && scene === 'people') {
      placeLakeName();
    }
    if (isFresh) {
      drawGates(sharp);
    }
    isStale = false;
    isMoved = false;
    if (surface) {
      const age = clock - ring.start;
      surface.draw({
        camera,
        wide: area.clientWidth,
        high: area.clientHeight,
        ratio,
        time: clock,
        colors,
        isFresh,
        hasCliff: river.hasCliff !== false,
        top: river.top ?? 0,
        tall: river.tall ?? 1,
        bank: river.bank ?? 0,
        capes: river.capes ?? [],
        capeHalf: CAPE_WIDTH / 2 - 8,
        ring: {x: ring.x, y: ring.y, age, power: age < 1.2 ? 1 : 0},
      });
    } else if (isFresh) {
      drawPlain(ratio);
    }
  }

  function tick(now) {
    frame = 0;
    if (!isShown || !river) {
      return;
    }
    const gap = now - last;
    last = now;
    pace += (Math.min(200, gap) - pace) * 0.08;
    if (pace > 26 && fineness > 0.75) {
      fineness = Math.max(
        0.75,
        Math.min(devicePixelRatio || 1, fineness) * 0.75,
      );
      pace = 16;
    }
    if (now > busyUntil && now - drawnAt < CALM_FRAME_MS && !isStale) {
      frame = requestAnimationFrame(tick);
      return;
    }
    // 重い時は、こまの時刻が描き始めより前になる。水を後ろへ進めない
    const step = clamp((now - drawnAt) / 1000 || 0.016, 0, 0.1);
    drawnAt = now;
    let isMoving = false;
    if (calm.matches) {
      // 動きを減らす設定では、水を運ばず、結果だけを見せる
      settle();
    } else {
      isMoving = advance(step);
      // 止める前に、ゆっくりにする
      const idle = now - touchedAt - REST_AFTER_MS;
      clock += step * clamp(1 - idle / 4000);
    }
    isStale ||= isMoving;
    if (isMoving) {
      busyUntil = now + 100;
    }
    draw();
    if (
      !document.hidden &&
      !calm.matches &&
      (isMoving || now - touchedAt < REST_AFTER_MS + 4000)
    ) {
      frame = requestAnimationFrame(tick);
    }
  }
  /** 描き始める。すでに描いていれば、止める時を延ばすだけ。 */
  function wake() {
    touchedAt = performance.now();
    if (isShown && !frame) {
      last = performance.now();
      drawnAt = last - 16;
      frame = requestAnimationFrame(tick);
    }
  }
  /** 途中を飛ばして、今の状態にする。 */
  function settle() {
    for (const pool of river.pools.values()) {
      Object.assign(pools.get(pool.id), {
        x: pool.x + (held?.ids.has(pool.id) ? held.x : 0),
        y: pool.y + (held?.ids.has(pool.id) ? held.y : 0),
        r: pool.r,
        fill: pool.fill,
        open: +(pool.gate === 'open'),
      });
    }
    for (const c of river.channels) {
      streams.get(keyOf(c)).reach = +c.isWet;
    }
    isStale = true;
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      wake();
    }
  });
  const watcher = new ResizeObserver(() => {
    if (isShown) {
      isStale = true;
      wake();
    }
  });
  watcher.observe(area);

  return {
    /**
     * 新しい形を渡す。前の様子から、今の様子へ水が動く。
     * @param {!import('./river.js').River} next
     * @param {{selectedId: ?string, isFirst: boolean, place: string, host: !HTMLElement}} options isFirst なら、滝から水を流して見せる。place は場面の名前、host は水を敷く枠。
     */
    show(next, {selectedId, isFirst, place, host}) {
      const isMovedIn = place !== scene;
      river = next;
      if (host !== area) {
        watcher.unobserve(area);
        area = host;
        area.prepend(water, gates);
        watcher.observe(area);
      }
      if (isMovedIn) {
        scene = place;
        held = null;
        hole = null;
        pools.clear();
        streams.clear();
        names.innerHTML = '';
      }
      selected = selectedId;
      for (const id of pools.keys()) {
        if (!next.pools.has(id)) {
          pools.delete(id);
        }
      }
      for (const pool of next.pools.values()) {
        if (!pools.has(pool.id) || isFirst) {
          pools.set(pool.id, {
            x: pool.x,
            y: pool.y,
            // 穴を掘った所なら、その大きさから。ほかは小さい所からふくらむ
            r: isFirst || isMovedIn || next.isPinned ? pool.r : 6,
            fill: 0,
            open: 0,
          });
        }
      }
      const keys = new Set(next.channels.map(keyOf));
      for (const key of streams.keys()) {
        if (!keys.has(key)) {
          streams.delete(key);
        }
      }
      for (const channel of next.channels) {
        const key = keyOf(channel);
        if (!streams.has(key) || isFirst) {
          streams.set(key, {reach: 0});
        }
        // 途中の通り道が変わることがあるので、線は引き直す
        streams.get(key).stamp = '';
      }
      if (scene === 'river') {
        writeNames();
      }
      if (isMovedIn && !isFirst) {
        // 見慣れた場所へ戻った時は、流し直さず、続きから見せる
        settle();
      }
      isStale = true;
      isShown = true;
      wake();
    },
    hide() {
      isShown = false;
    },
    move(next) {
      camera = {...next};
      isMoved = true;
      if (!isShown || !river) {
        return;
      }
      busyUntil = performance.now() + 300;
      wake();
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        placeNames();
        isMoved = true;
        wake();
      }, SETTLE_NAMES_MS);
    },
    /**
     * 触った所から、輪が広がる。
     * @param clientX
     * @param clientY
     */
    ripple(clientX, clientY) {
      const box = area.getBoundingClientRect();
      ring = {
        x: clientX - box.left,
        y: clientY - box.top,
        start: clock,
      };
      busyUntil = performance.now() + 1200;
      wake();
    },
    /**
     * 水たまりを持ち上げて動かす。null で離す。
     * @param id
     * @param x
     * @param y
     */
    hold(id, x = 0, y = 0) {
      held = id ? {ids: new Set([id].flat()), x, y} : null;
      isStale = true;
      wake();
    },
    /**
     * 名前を付ける前の穴を、土に掘る。null で埋める。
     * @param {?{x: number, y: number, near: string, isAfter: boolean}} next near は、つなぐ相手。
     */
    dig(next) {
      hole = next && {...next, r: hole ? hole.r : 3, goal: 17};
      isStale = true;
      wake();
    },
    settle() {
      if (river) {
        settle();
        wake();
      }
    },
  };
}
