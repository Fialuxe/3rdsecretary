// 要望を自動で直してよいかの関門。ここを通らない変更は置けない。関門そのものの変更は、本人の承認が要る
const FREE =
  /^(web\/(core\.js|app\.js|index\.html)|worker\/(muse|about)\.js|test\/(core|convert|worker|screen)(\.test)?\.m?js|test\/data\.js|README\.md|docs\/[\w-]+\.md)$/;
const TEST = /^test\/.*\.(test\.js|mjs)$/;
const MOST = 150;
// files: [{ path, add, del }]。通れば空、通らなければ理由
export function gate(files, {failedBefore, approved = false}) {
  const no = [];
  const code = files.filter((f) => !/^test\/|\.md$/.test(f.path));
  const size = code.reduce((n, f) => n + f.add + f.del, 0);
  if (!files.some((f) => TEST.test(f.path) && f.add)) {
    no.push('受け入れ確認がない。要望の実例を、先に試験に書く');
  } else if (!failedBefore) {
    no.push('足した試験が、直す前でも通る。要望の問題を再現していない');
  }
  if (approved) {
    return no;
  }
  for (const f of files) {
    if (!FREE.test(f.path)) {
      no.push(`${f.path} は、本人の承認が要る`);
    }
  }
  for (const f of files) {
    if (/^test\//.test(f.path) && f.del) {
      no.push(
        `${f.path} の今ある試験を書き換えている。決まりが変わるので、本人の承認が要る`,
      );
    }
  }
  for (const f of files) {
    if (f.path === 'worker/about.js' && f.del) {
      no.push('Museへの今ある説明を書き換えているので、本人の承認が要る');
    }
  }
  if (size > MOST) {
    no.push(
      `大きい（コード${size}行、自動は${MOST}行まで）。小さく分けるか、本人の承認が要る`,
    );
  }
  return no;
}
// 手で書ける返事は、却下、質問、承認待ちだけ。「直した」は、関門を通って置けた時に ship が書く
export function reply(state, text = '') {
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
