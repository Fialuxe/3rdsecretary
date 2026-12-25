// 地図とAiroから取り込む: npm run move。元の2つは読むだけ。見せて、良いと言われてから、1度だけ入れる
import { address, ask, secret, stop } from './ask.mjs';
import { fromAiro, fromMap, match, toEvents } from './convert.js';
import * as C from '../web/core.js';
const MAP = process.env.MAP_URL ?? 'https://secretary-muse.secretary-muse.workers.dev', AIRO = process.env.AIRO_URL ?? 'https://airo.secretary-muse.workers.dev', to = address();
const get = async (name, url, key, body) => {
  let r; try { r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); } catch { return stop(`${name}に届きませんでした。何も入れていません。`); }
  if (r.status === 401 || r.status === 403) return stop(`${name}の鍵が違います。何も入れていません。`); if (!r.ok) return stop(`${name}が ${r.status} を返しました。何も入れていません。`); return r.json();
};
console.log('鍵は画面に出ません。無いものは、何も入れずに Enter を押すと飛ばします。');
// 新しい鍵はクリップボードにあるので、ほかの鍵を写して消える前に聞く
const k3 = await secret('新しい通帳の鍵: '); if (!k3) stop('新しい通帳の鍵が要ります。');
await get('新しい通帳', `${to}/api/state`, k3);
const k1 = await secret('地図の合言葉: '), k2 = await secret('Airoの画面用の鍵: ');
if (!k1 && !k2) stop('取り込み元がありません。');
const m = k1 ? (await get('地図', `${MAP}/api/map`, k1)).state : null, g = k2 ? (await get('Airo', `${AIRO}/api/graph`, k2)).graph : null;
if (k1 && !m?.nodes?.length) stop('地図が空か、形が違います。何も入れていません。'); if (k2 && !g?.nodes) stop('Airoの形が違います。何も入れていません。');
const map = fromMap(m), airo = fromAiro(g), { sure, ask: maybe } = match(map, airo), same = [...sure];
console.log(`\n地図 ${map.items.length}件${k1 ? '' : '（飛ばした）'}、Airo ${airo.items.length}件${k2 ? '' : '（飛ばした）'}。名前が同じ ${sure.length}件は、1つにまとめます。`);
for (const [a, b] of maybe) if (!same.some(([x, y]) => x === a || y === b) && /^y/i.test(await ask(`同じものですか？ 地図「${a.title}」 / Airo「${b.title}」 [y/N] `))) same.push([a, b]);
let r = toEvents(map, airo, same), s = C.build(r.events.map((e, i) => ({ ...e, seq: i + 1, recorded: C.stamp() })));
const waits = s.nodes.filter(n => n.kind === 'wait' && !C.isClosed(s, n)), replies = {};
if (waits.length) {
  console.log('\n待ち:'); waits.forEach((n, i) => console.log(`${i + 1}. ${n.who || '相手は未記入'} ${C.waited(s, n)}日 ${n.title}`));
  for (const i of (await ask('もう返事が来ているものの番号（例: 1 3。無ければ Enter）: ')).split(/\D+/).filter(Boolean)) {
    const n = waits[i - 1]; if (!n) { console.log(`${i} はありません。`); continue; }
    let day; do day = await ask(`「${n.title}」の返事が来た日 [YYYY-MM-DD]: `); while (!C.isDay(day) || day > C.today());
    let ref; do ref = await ask('どこで分かったか（例: Mainチャット）: '); while (!ref || ref.length > 200); replies[n.id] = { day, ref };
  }
  r = toEvents(map, airo, same, replies); s = C.build(r.events.map((e, i) => ({ ...e, seq: i + 1, recorded: C.stamp() })));
}
const w = C.view(s); console.log(`\n入れるもの: 項目${s.nodes.length}件、出来事${r.events.length}件\n今できること ${w.now.length}件、待ち ${w.waits.length}件、確かめること ${w.asks.length}件`);
w.waits.forEach(x => console.log(`- 待ち: ${x.who} ${x.days}日 ${x.n.title}`)); r.notes.forEach(t => console.log(`- ${t}`));
if (airo.lost) console.log(`- Airoの細かな情報（完了の判定方法、メモなど）がある${airo.lost}件は、元の形のまま記録に残し、画面には出ません。`);
if (airo.off) console.log(`- 人ごとの動けない日（${airo.off}人分）は、置き場がないので移りません。Airoには残ります。`);
const body = { events: r.events }, t = await get('新しい通帳', `${to}/api/import`, k3, { ...body, dry: true }); if (!t.ok) stop(t.message);
if (!/^y/i.test(await ask('\nこれで入れますか？ 入れられるのは1度だけです [y/N] '))) stop('入れていません。');
const done = await get('新しい通帳', `${to}/api/import`, k3, body); console.log(done.ok ? `入れました（出来事${done.count}件）。元の2つは変えていません。` : done.message); if (!done.ok) process.exitCode = 1;
