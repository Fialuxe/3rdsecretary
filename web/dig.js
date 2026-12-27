/**
 * @fileoverview 穴を掘る。川の土を2回押した所か、水を引き伸ばした先に、新しい用事を作る紙。
 * 名前、だれの番、いつまでを、その場で決める。書いた文から読み取れたものは、先に選んでおく。
 */

import * as core from './core.js';
import {readLine} from './quick.js';

/** 紙の幅と、穴との間。 */
const PAPER_WIDTH = 304;
const HOLE_GAP = 34;
/** 選べる日。今日から何日後か。 */
const DAYS = [
  [0, '今日'],
  [1, '明日'],
  [7, '1週間後'],
];

/**
 * @typedef {{x: number, y: number, near: string, isAfter: boolean}} Hole near は、つなぐ相手。なければ空。
 * @typedef {{title: string, day: string, who: string, isWait: boolean, isGoal: boolean, hole: !Hole}} Found
 */

/**
 * 穴を掘る紙を用意する。
 * @param {{
 *   form: !HTMLFormElement,
 *   getState: function(): !core.State,
 *   getDay: function(): string,
 *   listNames: function(): !Array<string>,
 *   escapeHtml: function(*): string,
 *   say: function(string): void,
 *   finish: function(?Found): void,
 * }} actions finish は、できた時は中身を、埋めた時は null を受け取る。
 */
export function createDig({
  form,
  getState,
  getDay,
  listNames,
  escapeHtml,
  say,
  finish,
}) {
  const input = /** @type {!HTMLInputElement} */ (
    form.querySelector('#dig-name')
  );
  const choices = form.querySelector('#dig-choices');
  /** @type {*} */
  let hole = null;
  /** 本人が選んだもの。null は、まだ選んでいないので、文から読む。 */
  let chosen = {isWait: null, isGoal: false, day: null, who: null};
  let isPicking = false;
  const namePlaceholder = input.placeholder;

  const read = () => {
    const found = readLine(input.value, getState(), getDay());
    return {
      title: found.by ? found.title : input.value.replace(/\s+/g, ' ').trim(),
      day: chosen.day ?? found.by,
      who: chosen.who ?? found.who,
      isWait: !chosen.isGoal && (chosen.isWait ?? found.isWait),
      isGoal: chosen.isGoal,
    };
  };
  const render = () => {
    const {day, who, isWait, isGoal} = read();
    input.placeholder = isGoal
      ? '終わった時、どうなっている？'
      : namePlaceholder;
    const button = (key, value, text, isOn) =>
      `<button type="button" data-dig="${key}:${escapeHtml(value)}" aria-pressed="${isOn}">${escapeHtml(text)}</button>`;
    const near = DAYS.map(([after, text]) => [
      core.addDays(getDay(), +after),
      text,
    ]);
    const isOther = !!day && !near.some(([date]) => date === day);
    const html = `<div class="dig-row" role="group" aria-label="だれの番か、ゴールか">${button('turn', 'mine', 'わたしの番', !isWait && !isGoal)}${button('turn', 'wait', '返事を待つ', isWait)}${button('turn', 'goal', 'ゴール', isGoal)}</div>${
      isWait
        ? `<div class="dig-row" role="group" aria-label="だれを待つ">${listNames()
            .slice(0, 6)
            .map((name) => button('who', name, name, name === who))
            .join(
              '',
            )}<input id="dig-who" aria-label="待つ相手の名前" placeholder="ほかの人" maxlength="40" value="${listNames().includes(who) ? '' : escapeHtml(who)}"></div>`
        : ''
    }<div class="dig-row" role="group" aria-label="いつまで">${near.map(([date, text]) => button('day', date, text, date === day)).join('')}${button('pick', '', isOther ? `${core.formatDateTime(day)}` : '日を選ぶ', isOther)}</div>${isPicking ? `<input id="dig-day" type="date" aria-label="いつまで" value="${escapeHtml(day.slice(0, 10))}">` : ''}`;
    if (choices.innerHTML !== html) {
      choices.innerHTML = html;
    }
  };
  const close = (found) => {
    const from = hole;
    hole = null;
    form.hidden = true;
    input.blur();
    finish(found && {...found, hole: from});
  };
  const submit = () => {
    const found = read();
    if (!found.title) {
      input.focus();
      return;
    }
    if (found.isWait && !found.who) {
      say('だれを待っているかを選んでください。');
      form.querySelector('#dig-who')?.focus();
      return;
    }
    close(found);
  };

  input.addEventListener('input', render);
  choices.addEventListener('change', (event) => {
    const {id, value} = /** @type {!HTMLInputElement} */ (event.target);
    if (id === 'dig-day') {
      chosen.day = value;
    } else {
      chosen.who = value.trim();
    }
    render();
  });
  // 押しても名前の欄から離れない。スマホのキーボードが、押すたびに閉じ開きしないように
  choices.addEventListener('pointerdown', (event) => {
    if (/** @type {!Element} */ (event.target).closest('button')) {
      event.preventDefault();
    }
  });
  choices.addEventListener('click', (event) => {
    const button = /** @type {?HTMLElement} */ (
      /** @type {!Element} */ (event.target).closest('[data-dig]')
    );
    if (!button) {
      return;
    }
    const [key, value] = button.dataset.dig.split(':');
    const isOn = button.getAttribute('aria-pressed') === 'true';
    if (key === 'turn') {
      chosen.isWait = value === 'wait';
      chosen.isGoal = value === 'goal';
    } else if (key === 'who') {
      chosen.who = isOn ? '' : value;
    } else if (key === 'day') {
      // もう一度押すと、日を外す
      chosen.day = isOn ? '' : value;
      isPicking = false;
    } else {
      isPicking = !isPicking;
    }
    render();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  form
    .querySelector('#dig-cancel')
    .addEventListener('click', () => close(null));
  form.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      close(null);
    }
  });

  return {
    isOpen: () => !!hole,
    /**
     * 紙を開く。
     * @param {!Hole} next
     * @param {{x: number, y: number}} spot 穴の、地図の枠の中での場所。
     * @param {{wide: number, high: number}} room 地図の枠の大きさ。
     */
    open(next, spot, room) {
      hole = next;
      chosen = {isWait: null, isGoal: false, day: null, who: null};
      isPicking = false;
      input.value = '';
      render();
      form.hidden = false;
      const wide = Math.min(PAPER_WIDTH, room.wide - 16);
      form.style.width = `${wide}px`;
      form.style.left = `${Math.max(8, Math.min(room.wide - wide - 8, spot.x - wide / 2))}px`;
      const low = spot.y + HOLE_GAP;
      // 地図は動かさない。キーボードが出る端末では、出た後も見える上の方に紙を置く
      const seen = matchMedia('(pointer:coarse)').matches
        ? room.high * 0.62
        : room.high;
      const isAbove = low + form.offsetHeight > seen - 8;
      form.style.top = `${isAbove ? Math.max(8, Math.min(seen - form.offsetHeight - 8, spot.y - HOLE_GAP - form.offsetHeight)) : low}px`;
      // ここで焦点を当てないと、スマホのキーボードが開かない
      input.focus({preventScroll: true});
    },
    /**
     * 外を押した時。名前があれば作り、なければ埋める。
     * @param {boolean=} isGone ほかの画面へ移る時。相手が決まっていなくても、書いたものをなくさない。
     */
    leave(isGone = false) {
      const found = read();
      if (!found.title) {
        close(null);
      } else if (isGone && found.isWait && !found.who) {
        close({...found, isWait: false});
      } else {
        submit();
      }
    },
  };
}
