// 地図とAiroから取り込む。npm run setup の途中で動く。元の2つは読むだけ。見せて、良いと言われてから、1度だけ入れる
import {existsSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {ask, secret} from './ask.mjs';
import {fromAiro, fromMap, match, toEvents} from './convert.js';
import * as C from '../web/core.js';
const MAP =
  process.env.MAP_URL ?? 'https://secretary-muse.secretary-muse.workers.dev';
const AIRO = process.env.AIRO_URL ?? 'https://airo.secretary-muse.workers.dev';
const NOTE = process.env.AIRO_ENV ?? `${homedir()}/Developer/Airo/.airo.env`;
class Stop extends Error {}
const halt = (m) => {
  throw new Stop(m);
};
const call = (url, key, body) =>
  fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${key}`,
      ...(body ? {'content-type': 'application/json'} : {}),
    },
    body: body && JSON.stringify(body),
  }).catch(() => ({status: 0}));
// 取り込み元を読む。だめなら、入れ直すか飛ばすかを選べる
async function source(name, read, key) {
  for (;;) {
    key ||= await secret(`${name}（入れなければ飛ばす）: `);
    if (!key) {
      return null;
    }
    const r = await read(/^[\x21-\x7e]+$/.test(key) ? key : 'x');
    if (r.data) {
      return r.data;
    }
    console.log(
      r.status === 401
        ? `受け付けられませんでした（受け取ったのは${key.length}文字）。作り直す前の古い鍵か、途中で切れています。`
        : `読めませんでした（${r.status || '届かない'}）。`,
    );
    key = '';
  }
}
const readMap = async (key) => {
  const r = await call(`${MAP}/api/map`, key);
  return r.ok ? {data: (await r.json()).state} : r;
};
// 画面用の鍵でも、Museに渡した鍵でも読める。Museの鍵では、道具の「graph」から同じ中身が届く
async function readAiro(key) {
  let r = await call(`${AIRO}/api/graph`, key);
  if (r.ok) {
    return {data: (await r.json()).graph};
  }
  if (r.status !== 403) {
    return r;
  }
  r = await call(`${AIRO}/v1/look?view=graph`, key);
  if (!r.ok) {
    return r;
  }
  const {text} = await r.json();
  try {
    return {data: JSON.parse(text.slice(text.indexOf('\n') + 1))};
  } catch {
    return {status: '形が違う'};
  }
}
const send = async (to, key, body) => {
  const r = await call(`${to}/api/import`, key, body);
  return r.ok ? r.json() : halt(`新しいAcasicが ${r.status} を返しました。`);
};

export async function move(to, k3) {
  try {
    await run(to, k3);
  } catch (e) {
    if (!(e instanceof Stop)) {
      throw e;
    }
    console.log(
      `移行はしていません。${e.message}もう一度するなら npm run setup。`,
    );
  }
}
async function run(to, k3) {
  const state = await call(`${to}/api/state`, k3);
  if (!state.ok) {
    halt('新しいAcasicに届きませんでした。');
  }
  if ((await state.json()).events.some((e) => e.source.type === 'import')) {
    return console.log('移行はもう済んでいます。');
  }
  console.log(
    '\n前の2つから取り込みます。読むだけで、元は変えません。入れた文字は画面に出ません。',
  );
  const old = existsSync(NOTE)
    ? /^AIRO_KEY=(.+)$/m.exec(readFileSync(NOTE, 'utf8'))?.[1].trim()
    : '';
  if (old) {
    console.log('Airoの鍵は、このMacにあるもの（.airo.env）を試します。');
  }
  const g = await source('Airoの鍵（airo_ で始まるもの）', readAiro, old);
  const m = await source('地図の合言葉', readMap);
  if (!g && !m) {
    return console.log('取り込むものがないので、空のまま始めます。');
  }
  if (m && !m.nodes?.length) {
    halt('地図が空か、形が違います。');
  }
  if (g && !g.nodes) {
    halt('Airoの形が違います。');
  }
  const map = fromMap(m);
  const airo = fromAiro(g);
  const {sure, ask: maybe} = match(map, airo);
  const same = [...sure];
  console.log(
    `\n地図 ${map.items.length}件${m ? '' : '（飛ばした）'}、Airo ${airo.items.length}件${g ? '' : '（飛ばした）'}。名前が同じ ${sure.length}件は、1つにまとめます。`,
  );
  for (const [a, b] of maybe) {
    if (
      !same.some(([x, y]) => x === a || y === b) &&
      /^y/i.test(
        await ask(
          `同じものですか？ 地図「${a.title}」 / Airo「${b.title}」 [y/N] `,
        ),
      )
    ) {
      same.push([a, b]);
    }
  }
  let r = toEvents(map, airo, same);
  let s = C.build(
    r.events.map((e, i) => ({...e, seq: i + 1, recorded: C.stamp()})),
  );
  const waits = s.nodes.filter((n) => n.kind === 'wait' && !C.isClosed(s, n));
  const replies = {};
  if (waits.length) {
    console.log('\n待ち:');
    waits.forEach((n, i) =>
      console.log(
        `${i + 1}. ${n.who || '相手は未記入'} ${C.waited(s, n)}日 ${n.title}`,
      ),
    );
    for (const i of (
      await ask('もう返事が来ているものの番号（例: 1 3。無ければ Enter）: ')
    )
      .split(/\D+/)
      .filter(Boolean)) {
      const n = waits[i - 1];
      if (!n) {
        console.log(`${i} はありません。`);
        continue;
      }
      let day;
      do {
        day =
          (await ask(
            `「${n.title}」の返事が来た日 [YYYY-MM-DD。Enter なら今日]: `,
          )) || C.today();
      } while (!C.isDay(day) || day > C.today());
      const ref = (
        (await ask('どこで分かったか [Enter なら Mainチャット]: ')) ||
        'Mainチャット'
      ).slice(0, 200);
      replies[n.id] = {day, ref};
    }
    r = toEvents(map, airo, same, replies);
    s = C.build(
      r.events.map((e, i) => ({...e, seq: i + 1, recorded: C.stamp()})),
    );
  }
  const w = C.view(s);
  console.log(
    `\n入れるもの: 項目${s.nodes.length}件、出来事${r.events.length}件\n今できること ${w.now.length}件、待ち ${w.waits.length}件、確かめること ${w.asks.length}件`,
  );
  w.waits.forEach((x) =>
    console.log(`- 待ち: ${x.who} ${x.days}日 ${x.n.title}`),
  );
  r.notes.forEach((t) => console.log(`- ${t}`));
  if (airo.lost) {
    console.log(
      `- Airoの細かな情報（完了の判定方法、メモなど）がある${airo.lost}件は、元の形のまま記録に残し、画面には出ません。`,
    );
  }
  if (airo.off) {
    console.log(
      `- 人ごとの動けない日（${airo.off}人分）は、置き場がないので移りません。Airoには残ります。`,
    );
  }
  const body = {events: r.events};
  const t = await send(to, k3, {...body, dry: true});
  if (!t.ok) {
    halt(t.message);
  }
  if (
    !/^y/i.test(
      await ask(
        `\nこれで入れますか？ 入れられるのは1度だけです${m && g ? '' : `。${m ? 'Airo' : '地図'}は飛ばしたので、後からは入りません`} [y/N] `,
      ),
    )
  ) {
    halt('');
  }
  const done = await send(to, k3, body);
  console.log(
    done.ok
      ? `入れました（出来事${done.count}件）。元の2つは変えていません。`
      : done.message,
  );
}
