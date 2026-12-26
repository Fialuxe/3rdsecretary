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
  const entry = keys.includes(`r:${id}`)
    ? validateReply(state, words.join(' '))
    : {bad: 'その番号の要望はありません。'};
  if (entry.bad) {
    console.error(entry.bad);
    process.exit(1);
  }
  writeAnswer(id, entry);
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
  for (const entry of verb === 'next' ? list.slice(0, 1) : list) {
    console.log(
      `\n===== ${entry.k}　${entry.at}　${entry.kind}\n題: ${entry.title}\n${entry.text}`,
    );
    if (done.has(entry.k)) {
      const a = readEntry(`a:${entry.k}`);
      console.log(
        `--- 返事（${a.state}）: ${a.text}${a.checked ? `\n確かめたこと: ${a.checked}` : ''}`,
      );
    }
  }
}
