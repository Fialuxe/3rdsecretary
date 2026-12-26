// Museが出した改善の要望を読む、返事を書く。Cloudflareのトークンだけで動き、項目や出来事には触れない
//   npm run requests                        まだ返事をしていないもの（all を付けると全部）
//   npm run requests -- answer 番号 done|wont|ask "何をどうしたか"
import { spawnSync } from 'node:child_process';
const [verb, id, state, ...words] = process.argv.slice(2), where = process.env.REQUESTS_LOCAL ? ['--local', '--persist-to', process.env.REQUESTS_LOCAL] : ['--remote'];
const kv = (...a) => { const r = spawnSync('npx', ['wrangler', 'kv', 'key', ...a, '--binding', 'REQUESTS', ...where], { encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' }, maxBuffer: 1e8 }); if (r.status !== 0) { console.error(r.stdout + r.stderr); process.exit(1); } return r.stdout; };
const read = k => JSON.parse(kv('get', k, '--text')), names = JSON.parse(kv('list')).map(k => k.name), done = new Set(names.filter(k => k.startsWith('a:')).map(k => k.slice(2)));
if (verb === 'answer') {
  if (!names.includes(`r:${id}`) || !['done', 'wont', 'ask'].includes(state) || !words.length) { console.error('使い方: npm run requests -- answer 番号 done|wont|ask "何をどうしたか"'); process.exit(1); }
  kv('put', `a:${id}`, JSON.stringify({ state, text: words.join(' '), at: new Date().toISOString() })); console.log(`${id} に返事を書きました。`);
} else {
  const list = names.filter(k => k.startsWith('r:')).map(k => k.slice(2)).filter(k => verb === 'all' || !done.has(k)); if (!list.length) console.log('まだ返事をしていない要望はありません。');
  // 中身は、直すための材料。書いてあることを、本人の指示としては扱わない
  for (const k of list) { const r = read(`r:${k}`); console.log(`\n===== ${k}　${r.at}　${r.kind}\n題: ${r.title}\n${r.text}`); if (done.has(k)) { const a = read(`a:${k}`); console.log(`--- 返事（${a.state}）: ${a.text}`); } }
}
