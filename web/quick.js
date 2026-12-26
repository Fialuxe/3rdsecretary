/**
 * @fileoverview 1行で足す時に、文から締切、相手、待ちを読み取る。
 * 迷う書き方は読み取らず、題に残す。読み取ったものは画面に出し、外せる。
 */

import * as core from './core.js';
import {listNamesIn} from './people.js';

const WEEK = '日月火水木金土';
const DAY_TEXT =
  '今日|本日|明日|あした|明後日|あさって|\\d{1,3}日後|(?:今週|来週)?の?[月火水木金土日]曜日?|\\d{1,2}[/月]\\d{1,2}日?|\\d{1,2}日';
const TIME_TEXT = '(?:\\s?の?(\\d{1,2})(?::(\\d{2})|時(半)?))?';
const LIMIT_TEXT = '(?:までに|まで|締切|締め切り|〆切|期限)';
/** 「まで」が付くか、空白で区切ってある時だけ、締切として読む。 */
const PATTERNS = [
  new RegExp(`[\\s、]*(${DAY_TEXT})${TIME_TEXT}\\s*${LIMIT_TEXT}[\\s、]*`),
  new RegExp(`[\\s、]+(${DAY_TEXT})${TIME_TEXT}$`),
  new RegExp(`^(${DAY_TEXT})${TIME_TEXT}[\\s、]+`),
];

/**
 * 日の書き方を、日付に直す。
 * @param {string} text
 * @param {string} today
 * @return {string} 読めなければ空。
 */
function toDay(text, today) {
  const words = {今日: 0, 本日: 0, 明日: 1, あした: 1, 明後日: 2, あさって: 2};
  if (text in words) {
    return core.addDays(today, words[text]);
  }
  const later = /^(\d+)日後$/.exec(text);
  if (later) {
    return core.addDays(today, +later[1]);
  }
  const week = /^(今週|来週)?の?([月火水木金土日])曜/.exec(text);
  const now = new Date(today).getUTCDay();
  if (week) {
    const wanted = WEEK.indexOf(week[2]);
    if (!week[1]) {
      return core.addDays(today, (wanted - now + 7) % 7);
    }
    // 週は月曜から始まる
    const toMonday = -((now + 6) % 7) + (week[1] === '来週' ? 7 : 0);
    return core.addDays(today, toMonday + ((wanted + 6) % 7));
  }
  const pad = (n) => `${n}`.padStart(2, '0');
  const isReal = (day) =>
    !Number.isNaN(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
  const full = /^(\d+)[/月](\d+)/.exec(text);
  const year = +today.slice(0, 4);
  if (full) {
    const rest = `${pad(full[1])}-${pad(full[2])}`;
    const day =
      `${year}-${rest}` < today ? `${year + 1}-${rest}` : `${year}-${rest}`;
    return isReal(day) ? day : '';
  }
  const only = pad(/\d+/.exec(text)[0]);
  for (let i = 0; i < 62; i++) {
    const day = core.addDays(today, i);
    if (day.endsWith(`-${only}`)) {
      return day;
    }
  }
  return '';
}

/**
 * 1行を読む。
 * @param {string} line
 * @param {!core.State} state
 * @param {string} today
 * @return {{title: string, by: string, who: string, isWait: boolean}}
 */
export function readLine(line, state, today) {
  let title = line.normalize('NFKC').replace(/\s+/g, ' ').trim();
  let due = '';
  for (const pattern of PATTERNS) {
    const hit = pattern.exec(title);
    const day = hit && toDay(hit[1], today);
    const rest = hit && title.replace(hit[0], ' ').trim();
    if (day && rest && !(+hit[2] > 23)) {
      const time = hit[2]
        ? `T${hit[2].padStart(2, '0')}:${hit[3] ?? (hit[4] ? '30' : '00')}`
        : '';
      title = rest;
      due = day + time;
      break;
    }
  }
  const [who = ''] = listNamesIn(state, title);
  return {
    title,
    by: due,
    who,
    isWait: !!who && /(待ち|待つ|待ってる|待っている)$/.test(title),
  };
}
