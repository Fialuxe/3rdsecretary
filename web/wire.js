/**
 * @fileoverview 札の端子から線を引いて、つなぐ、増やす、外す。
 * ノードを使う道具の標準に合わせる。「順番」と「全体」の地図で同じものを使うので、
 * 地図の座標ではなく、画面の座標だけで動く。
 */

/** これより動かなければ、引いたのではなく押した。 */
const TAP_REACH = 8;
/** 札のまわり、この近さまで来たら吸い付く。指で隠れて、端子を狙えないため。 */
const SNAP_REACH = 30;
/** 端にこれより近づいたら、地図を送る。 */
const EDGE_REACH = 44;
/** 端の近くで離したいだけの時に、地図が流れないように待つ。 */
const EDGE_WAIT_MS = 400;

/**
 * @typedef {{from: string, to: string}} Link
 * @typedef {{
 *   canLink: function(string, string): boolean,
 *   connect: function(!Link, ?Link): void,
 *   create: function(string, boolean, number, number): void,
 *   cut: function(!Link): void,
 *   pan: function(number, number): void,
 *   setBusy: function(boolean): void,
 *   say: function(string): void,
 *   isWater: function(): boolean,
 * }} WireActions
 */

/**
 * 札の上と下に付ける端子を作る。上から入り、下から出る。
 * @param {string} id HTMLに入れてよい形にした番号。
 * @param {{x: number, y: number, w: number, h: number}} box 札の場所。
 * @param {string=} source 上の端子に来ている線の元。つかむと、その線を外せる。
 * @return {string}
 */
export function renderPorts(id, box, source = '') {
  const left = box.x + box.w / 2 - 28;
  return `<i class="port is-in ${source ? 'is-linked' : ''}" data-port="${id}" data-source="${source}" style="left:${left}px;top:${box.y - 24}px"></i><i class="port is-out" data-port="${id}" style="left:${left}px;top:${box.y + box.h - 8}px"></i>`;
}

/**
 * 引き伸ばした水の形。元は太く、伸びるほど真ん中が細くなり、先に小さい水たまりができる。
 * @param {{x: number, y: number}} start
 * @param {{x: number, y: number}} middle 遅れて付いてくる、真ん中の点。
 * @param {{x: number, y: number}} end
 * @return {string} SVGの道。
 */
export function drawStrand(start, middle, end) {
  const long = Math.hypot(end.x - start.x, end.y - start.y);
  const thin = Math.max(2.2, 8 - long / 38);
  const drop = Math.min(15, 6 + long / 9);
  const count = 18;
  const sides = [[], []];
  for (let index = 0; index <= count; index++) {
    const along = index / count;
    const rest = 1 - along;
    const spotOf = (axis) =>
      rest * rest * start[axis] +
      2 * rest * along * middle[axis] +
      along * along * end[axis];
    const slope = (axis) =>
      2 * rest * (middle[axis] - start[axis]) +
      2 * along * (end[axis] - middle[axis]);
    const [x, y, slopeX, slopeY] = [
      spotOf('x'),
      spotOf('y'),
      slope('x'),
      slope('y'),
    ];
    const size = Math.hypot(slopeX, slopeY) || 1;
    // 両端はふくらみ、真ん中は張って細い
    const half =
      thin + (rest ** 5 * 9 + along ** 7 * drop) * (long > 24 ? 0.8 : 0.4);
    sides[0].push(
      `${x - (slopeY / size) * half} ${y + (slopeX / size) * half}`,
    );
    sides[1].unshift(
      `${x + (slopeY / size) * half} ${y - (slopeX / size) * half}`,
    );
  }
  // 先は、しずくのように丸く閉じる
  const [left, right] = [sides[0].at(-1), sides[1][0]];
  const tip = Math.hypot(
    ...left.split(' ').map((part, axis) => +part - +right.split(' ')[axis]),
  );
  return `M${sides[0].join('L')}A${tip * 0.54} ${tip * 0.54} 0 1 0 ${right}L${sides[1].join('L')}Z`;
}

/**
 * 端子を触れるようにする。
 * @param {!HTMLElement} area 地図の全体。
 * @param {!SVGPathElement} line 引いている線。
 * @param {!WireActions} actions
 * @return {{cancel: function(): void}}
 */
export function startWires(area, line, actions) {
  /** @type {*} */
  let wire = null;
  let frame = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const findPort = (id, isOut) =>
    /** @type {!Array<!HTMLElement>} */ ([
      ...area.querySelectorAll(
        `.port${isOut ? '.is-out' : '.is-in'}[data-port="${CSS.escape(id)}"]`,
      ),
    ]).find((port) => port.offsetParent);
  const listCards = () =>
    /** @type {!Array<!HTMLElement>} */ ([
      ...area.querySelectorAll('[data-wire-card]'),
    ]).filter((card) => card.offsetParent);
  const middleOf = (element) => {
    const box = element.getBoundingClientRect();
    return {x: box.x + box.width / 2, y: box.y + box.height / 2};
  };
  const toLink = (id) =>
    wire.isOut ? {from: wire.id, to: id} : {from: id, to: wire.id};
  const isAllowed = (id) => {
    const {from, to} = toLink(id);
    return id !== wire.id && actions.canLink(from, to);
  };

  /** つなげる札だけを残し、ほかを薄くする。 */
  const markCards = () => {
    area.classList.add('is-wiring');
    for (const card of listCards()) {
      const id = card.dataset.wireCard;
      card.classList.toggle('is-unfit', id !== wire.id && !isAllowed(id));
    }
  };

  const finish = () => {
    cancelAnimationFrame(frame);
    wire = null;
    line.setAttribute('d', '');
    area.classList.remove('is-wiring');
    for (const card of listCards()) {
      card.classList.remove('is-unfit', 'is-drop-target');
    }
    actions.setBusy(false);
  };

  const findTarget = (x, y) => {
    let best = null;
    let least = SNAP_REACH;
    for (const card of listCards()) {
      const box = card.getBoundingClientRect();
      const away = Math.hypot(
        Math.max(box.left - x, 0, x - box.right),
        Math.max(box.top - y, 0, y - box.bottom),
      );
      if (away < least && isAllowed(card.dataset.wireCard)) {
        best = card;
        least = away;
      }
    }
    return best;
  };

  /**
   * 指に遅れて付いてきて、行き過ぎて戻る。伸びる水の手ごたえ。
   * @param {{x: number, y: number}} start
   * @param {{x: number, y: number}} end
   */
  const pullStrand = (start, end) => {
    const goals = [
      end,
      {
        x: (start.x + end.x) / 2,
        y: (start.y + end.y) / 2 + Math.abs(end.x - start.x) * 0.18,
      },
    ];
    wire.springs ??= goals.map(() => ({...start, goX: 0, goY: 0}));
    const [tip, middle] = wire.springs.map((spring, index) => {
      const goal = goals[index];
      if (calm.matches) {
        return Object.assign(spring, goal);
      }
      const [pull, slow] = index ? [0.16, 0.8] : [0.42, 0.58];
      spring.goX = (spring.goX + (goal.x - spring.x) * pull) * slow;
      spring.goY = (spring.goY + (goal.y - spring.y) * pull) * slow;
      spring.x += spring.goX;
      spring.y += spring.goY;
      return spring;
    });
    line.setAttribute('d', drawStrand(start, middle, tip));
  };

  const draw = () => {
    const anchor = findPort(wire.id, wire.isOut);
    if (!anchor) {
      return;
    }
    const target = findTarget(wire.x, wire.y);
    for (const card of listCards()) {
      card.classList.toggle('is-drop-target', card === target);
    }
    wire.target = target?.dataset.wireCard ?? null;
    const start = middleOf(anchor);
    const end = wire.target
      ? middleOf(findPort(wire.target, !wire.isOut))
      : {x: wire.x, y: wire.y};
    line.classList.toggle('is-water', actions.isWater());
    if (actions.isWater()) {
      pullStrand(start, end);
      return;
    }
    const bend =
      Math.max(28, Math.abs(end.y - start.y) / 2) * (wire.isOut ? 1 : -1);
    line.setAttribute(
      'd',
      `M${start.x} ${start.y}C${start.x} ${start.y + bend} ${end.x} ${end.y - bend} ${end.x} ${end.y}`,
    );
  };

  /** 端まで引いたら地図を送る。画面の外の札にも、離さずに届く。 */
  const step = () => {
    if (!wire?.isPulling) {
      return;
    }
    const box = area.getBoundingClientRect();
    const push = (value, low, high) =>
      value < low + EDGE_REACH ? 7 : value > high - EDGE_REACH ? -7 : 0;
    const x = push(wire.x, box.left, box.right);
    const y = push(wire.y, box.top, box.bottom);
    if (!x && !y) {
      wire.edgeSince = 0;
    }
    wire.edgeSince ||= performance.now();
    if ((x || y) && performance.now() - wire.edgeSince > EDGE_WAIT_MS) {
      actions.pan(x, y);
      draw();
    } else if (actions.isWater()) {
      draw();
    }
    frame = requestAnimationFrame(step);
  };

  const begin = () => {
    // つながった線の先をつかんだ時は、元の札から引き直す
    if (wire.source && findPort(wire.source, true)) {
      wire.cut = {from: wire.source, to: wire.id};
      wire.id = wire.source;
      wire.isOut = true;
    }
    wire.isPulling = true;
    actions.setBusy(true);
    markCards();
    frame = requestAnimationFrame(step);
  };

  document.addEventListener(
    'pointerdown',
    (event) => {
      const element = /** @type {!Element} */ (event.target);
      if (wire?.isPulling) {
        event.stopPropagation();
        return;
      }
      if (wire?.isArmed) {
        // 端子を押した後は、相手の札を押すだけでつながる
        const id = findTarget(event.clientX, event.clientY)?.dataset.wireCard;
        const link = id && toLink(id);
        const isInside = area.contains(element);
        finish();
        if (link) {
          actions.connect(link, null);
        }
        if (isInside) {
          event.stopPropagation();
          event.preventDefault();
          area.addEventListener('click', (click) => click.stopPropagation(), {
            capture: true,
            once: true,
            signal: AbortSignal.timeout(400),
          });
        }
        return;
      }
      const port = /** @type {?HTMLElement} */ (element.closest?.('.port'));
      if (!port || event.button || !area.contains(port)) {
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      wire = {
        pointer: event.pointerId,
        id: port.dataset.port,
        isOut: port.classList.contains('is-out'),
        source: port.dataset.source,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
      };
    },
    true,
  );
  document.addEventListener('pointermove', (event) => {
    if (!wire || wire.isArmed || event.pointerId !== wire.pointer) {
      return;
    }
    wire.x = event.clientX;
    wire.y = event.clientY;
    if (!wire.isPulling) {
      if (Math.hypot(wire.x - wire.startX, wire.y - wire.startY) < TAP_REACH) {
        return;
      }
      begin();
    }
    // 水は、毎こまの方で描く。指の知らせの数で、伸び方が変わらない
    if (!actions.isWater()) {
      draw();
    }
  });
  document.addEventListener('pointerup', (event) => {
    if (!wire || wire.isArmed || event.pointerId !== wire.pointer) {
      return;
    }
    if (!wire.isPulling) {
      wire.isArmed = true;
      actions.setBusy(true);
      markCards();
      actions.say(wire.isOut ? '次の札を押す' : '前の札を押す');
      return;
    }
    draw();
    const {id, isOut, cut, target, x, y} = wire;
    const link = target && toLink(target);
    const isInside = area.contains(document.elementFromPoint(x, y));
    finish();
    if (link) {
      actions.connect(link, cut ?? null);
    } else if (cut) {
      actions.cut(cut);
    } else if (isInside) {
      actions.create(id, isOut, x, y);
    }
  });
  const cancel = () => wire && finish();
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      cancel();
    }
  });
  return {cancel};
}
