/**
 * @fileoverview 要望を自動で直してよいかの関門。
 * ここを通らない変更は置けない。関門そのものの変更は、本人の承認が要る。
 */

const FREE_PATHS =
  /^(web\/(core\.js|app\.js|index\.html)|worker\/(muse|about)\.js|test\/(core|convert|worker|screen)(\.test)?\.m?js|test\/data\.js|README\.md|docs\/[\w-]+\.md)$/;
const TEST_PATHS = /^test\/.*\.(test\.js|mjs)$/;
const MAX_CHANGED_LINES = 150;
/**
 * 変更を置いてよいかを調べる。
 * @param {!Array<{path: string, add: number, del: number}>} files
 * @param {{failedBefore: boolean, approved?: boolean}} options failedBefore は、足した試験が直す前のコードで落ちたかどうか。
 * @return {!Array<string>} 置けない理由。空なら置ける。
 */
export function findGateProblems(files, {failedBefore, approved = false}) {
  const problems = [];
  const code = files.filter((f) => !/^test\/|\.md$/.test(f.path));
  const size = code.reduce((n, f) => n + f.add + f.del, 0);
  if (!files.some((f) => TEST_PATHS.test(f.path) && f.add)) {
    problems.push('受け入れ確認がない。要望の実例を、先に試験に書く');
  } else if (!failedBefore) {
    problems.push('足した試験が、直す前でも通る。要望の問題を再現していない');
  }
  if (approved) {
    return problems;
  }
  for (const f of files) {
    if (!FREE_PATHS.test(f.path)) {
      problems.push(`${f.path} は、本人の承認が要る`);
    }
  }
  for (const f of files) {
    if (/^test\//.test(f.path) && f.del) {
      problems.push(
        `${f.path} の今ある試験を書き換えている。決まりが変わるので、本人の承認が要る`,
      );
    }
  }
  for (const f of files) {
    if (f.path === 'worker/about.js' && f.del) {
      problems.push('Museへの今ある説明を書き換えているので、本人の承認が要る');
    }
  }
  if (size > MAX_CHANGED_LINES) {
    problems.push(
      `大きい（コード${size}行、自動は${MAX_CHANGED_LINES}行まで）。小さく分けるか、本人の承認が要る`,
    );
  }
  return problems;
}
/**
 * 手で書ける返事かどうかを調べる。
 * 書けるのは、却下、質問、承認待ちだけ。「直した」は、関門を通って置けた時に ship が書く。
 * @param {string} state
 * @param {string=} text
 * @return {{bad?: string, state?: string, text?: string}}
 */
export function validateReply(state, text = '') {
  if (state === 'done') {
    return {
      bad: '「直した」は手では書けません。npm run ship が、置いた後に書きます。',
    };
  }
  if (!['wont', 'ask', 'hold'].includes(state)) {
    return {
      bad: 'wont（直さない）、ask（聞きたい）、hold（本人の承認待ち）のどれかです。',
    };
  }
  return text.trim().length < 15
    ? {
        bad: '理由を、15文字以上で書いてください。次に実例を付けて出し直せるように。',
      }
    : {state, text: text.trim()};
}
