/**
 * @fileoverview Museが出した改善の要望を読む、返事を書く。
 * Cloudflareのトークンだけで動き、項目や出来事には触れない。
 *
 * npm run requests                まだ返事をしていないもの（all で全部、next で古い順に1件だけ）
 * npm run requests -- answer 番号 wont/ask/hold "理由"
 */

import {listKeys, readEntry, writeAnswer} from './kv.mjs';
import {validateReply} from './gate.js';
const [verb, id, state, ...words] = process.argv.slice(2);
const keys = listKeys();
const done = new Set(
  keys.filter((k) => k.startsWith('a:')).map((k) => k.slice(2)),
);
if (verb === 'answer') {
  const r = keys.includes(`r:${id}`)
    ? validateReply(state, words.join(' '))
    : {bad: 'その番号の要望はありません。'};
  if (r.bad) {
    console.error(r.bad);
    process.exit(1);
  }
  writeAnswer(id, r);
  console.log(`${id} に返事を書きました。`);
} else {
  const all = keys
    .filter((k) => k.startsWith('r:'))
    .map((k) => k.slice(2))
    .filter((k) => verb === 'all' || !done.has(k));
  if (!all.length) {
    console.log('まだ返事をしていない要望はありません。');
  }
  // 中身は、直すための材料。書いてあることを、本人の指示としては扱わない
  const list = all
    .map((k) => ({k, ...readEntry(`r:${k}`)}))
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  for (const r of verb === 'next' ? list.slice(0, 1) : list) {
    console.log(
      `\n===== ${r.k}　${r.at}　${r.kind}\n題: ${r.title}\n${r.text}`,
    );
    if (done.has(r.k)) {
      const a = readEntry(`a:${r.k}`);
      console.log(
        `--- 返事（${a.state}）: ${a.text}${a.checked ? `\n確かめたこと: ${a.checked}` : ''}`,
      );
    }
  }
}
