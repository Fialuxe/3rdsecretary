/**
 * @fileoverview 前の2つの道具から取り込む。npm run setup の途中で動く。
 * 元の2つは読むだけ。中身を見せて、良いと言われてから、1度だけ入れる。
 */

import {existsSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {askLine, askSecret} from './ask.mjs';
import {convertAiro, convertMap, findSameItems, toEvents} from './convert.js';
import * as core from '../web/core.js';
const MAP_URL =
  process.env.MAP_URL ?? 'https://secretary-muse.secretary-muse.workers.dev';
const AIRO_URL =
  process.env.AIRO_URL ?? 'https://airo.secretary-muse.workers.dev';
const AIRO_ENV_PATH =
  process.env.AIRO_ENV ?? `${homedir()}/Developer/Airo/.airo.env`;
/**
 * 移行をやめる理由。
 */
class MigrationStopped extends Error {}
/**
 * 理由を付けて移行をやめる。
 * @param {string} m
 * @return {never}
 */
const stopMigration = (m) => {
  throw new MigrationStopped(m);
};
/**
 * 鍵を付けて要求を送る。届かなければ status を0にする。
 * @param {string} url
 * @param {string} key
 * @param {*=} body
 * @return {!Promise<*>}
 */
const request = (url, key, body) =>
  fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${key}`,
      ...(body ? {'content-type': 'application/json'} : {}),
    },
    body: body && JSON.stringify(body),
  }).catch(() => ({status: 0}));
/**
 * 取り込み元を読む。だめなら、入れ直すか飛ばすかを選べる。
 * @param {string} name
 * @param {function(string): !Promise<*>} read
 * @param {string=} key
 * @return {!Promise<*>}
 */
async function readSource(name, read, key) {
  for (;;) {
    key ||= await askSecret(`${name}（入れなければ飛ばす）: `);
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
/**
 * 地図を読む。
 * @param {string} key
 * @return {!Promise<*>}
 */
const readMapState = async (key) => {
  const r = await request(`${MAP_URL}/api/map`, key);
  return r.ok ? {data: (await r.json()).state} : r;
};
/**
 * Airoを読む。
 * 画面用の鍵でも、Museに渡した鍵でも読める。Museの鍵では、道具の「graph」から同じ中身が届く。
 * @param {string} key
 * @return {!Promise<*>}
 */
async function readAiroGraph(key) {
  let r = await request(`${AIRO_URL}/api/graph`, key);
  if (r.ok) {
    return {data: (await r.json()).graph};
  }
  if (r.status !== 403) {
    return r;
  }
  r = await request(`${AIRO_URL}/v1/look?view=graph`, key);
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
/**
 * Acasicに取り込みを送る。
 * @param {string} to
 * @param {string} key
 * @param {*} body
 * @return {!Promise<*>}
 */
const sendImport = async (to, key, body) => {
  const r = await request(`${to}/api/import`, key, body);
  return r.ok
    ? r.json()
    : stopMigration(`新しいAcasicが ${r.status} を返しました。`);
};

/**
 * 移行する。途中でやめても、何も入らない。
 * @param {string} to Acasicの住所。
 * @param {string} k3 Acasicの鍵。
 */
export async function migrate(to, k3) {
  try {
    await runMigration(to, k3);
  } catch (e) {
    if (!(e instanceof MigrationStopped)) {
      throw e;
    }
    console.log(
      `移行はしていません。${e.message}もう一度するなら npm run setup。`,
    );
  }
}
/**
 * 読む、見せる、聞く、入れる、の順に進める。
 * @param {string} to
 * @param {string} k3
 */
async function runMigration(to, k3) {
  const state = await request(`${to}/api/state`, k3);
  if (!state.ok) {
    stopMigration('新しいAcasicに届きませんでした。');
  }
  if ((await state.json()).events.some((e) => e.source.type === 'import')) {
    return console.log('移行はもう済んでいます。');
  }
  console.log(
    '\n前の2つから取り込みます。読むだけで、元は変えません。入れた文字は画面に出ません。',
  );
  const old = existsSync(AIRO_ENV_PATH)
    ? /^AIRO_KEY=(.+)$/m.exec(readFileSync(AIRO_ENV_PATH, 'utf8'))?.[1].trim()
    : '';
  if (old) {
    console.log('Airoの鍵は、このMacにあるもの（.airo.env）を試します。');
  }
  const g = await readSource(
    'Airoの鍵（airo_ で始まるもの）',
    readAiroGraph,
    old,
  );
  const m = await readSource('地図の合言葉', readMapState);
  if (!g && !m) {
    return console.log('取り込むものがないので、空のまま始めます。');
  }
  if (m && !m.nodes?.length) {
    stopMigration('地図が空か、形が違います。');
  }
  if (g && !g.nodes) {
    stopMigration('Airoの形が違います。');
  }
  const map = convertMap(m);
  const airo = convertAiro(g);
  const {sure, ask: maybe} = findSameItems(map, airo);
  const same = [...sure];
  console.log(
    `\n地図 ${map.items.length}件${m ? '' : '（飛ばした）'}、Airo ${airo.items.length}件${g ? '' : '（飛ばした）'}。名前が同じ ${sure.length}件は、1つにまとめます。`,
  );
  for (const [a, b] of maybe) {
    if (
      !same.some(([x, y]) => x === a || y === b) &&
      /^y/i.test(
        await askLine(
          `同じものですか？ 地図「${a.title}」 / Airo「${b.title}」 [y/N] `,
        ),
      )
    ) {
      same.push([a, b]);
    }
  }
  let r = toEvents(map, airo, same);
  let s = core.buildState(
    r.events.map((e, i) => ({...e, seq: i + 1, recorded: core.getTimestamp()})),
  );
  const waits = s.nodes.filter(
    (n) => n.kind === 'wait' && !core.isClosed(s, n),
  );
  /** @type {!Object<string, {day: string, ref: string}>} */
  const replies = {};
  if (waits.length) {
    console.log('\n待ち:');
    waits.forEach((n, i) =>
      console.log(
        `${i + 1}. ${n.who || '相手は未記入'} ${core.countWaitingDays(s, n)}日 ${n.title}`,
      ),
    );
    for (const i of (
      await askLine('もう返事が来ているものの番号（例: 1 3。無ければ Enter）: ')
    )
      .split(/\D+/)
      .filter(Boolean)) {
      const n = waits[Number(i) - 1];
      if (!n) {
        console.log(`${i} はありません。`);
        continue;
      }
      let day;
      do {
        day =
          (await askLine(
            `「${n.title}」の返事が来た日 [YYYY-MM-DD。Enter なら今日]: `,
          )) || core.getToday();
      } while (!core.isDate(day) || day > core.getToday());
      const ref = (
        (await askLine('どこで分かったか [Enter なら Mainチャット]: ')) ||
        'Mainチャット'
      ).slice(0, 200);
      replies[n.id] = {day, ref};
    }
    r = toEvents(map, airo, same, replies);
    s = core.buildState(
      r.events.map((e, i) => ({
        ...e,
        seq: i + 1,
        recorded: core.getTimestamp(),
      })),
    );
  }
  const w = core.buildView(s);
  console.log(
    `\n入れるもの: 項目${s.nodes.length}件、出来事${r.events.length}件\n今できること ${w.now.length}件、待ち ${w.waits.length}件、確かめること ${w.asks.length}件`,
  );
  w.waits.forEach((x) =>
    console.log(`- 待ち: ${x.who} ${x.days}日 ${x.node.title}`),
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
  const t = await sendImport(to, k3, {...body, dry: true});
  if (!t.ok) {
    stopMigration(t.message);
  }
  if (
    !/^y/i.test(
      await askLine(
        `\nこれで入れますか？ 入れられるのは1度だけです${m && g ? '' : `。${m ? 'Airo' : '地図'}は飛ばしたので、後からは入りません`} [y/N] `,
      ),
    )
  ) {
    stopMigration('');
  }
  const done = await sendImport(to, k3, body);
  console.log(
    done.ok
      ? `入れました（出来事${done.count}件）。元の2つは変えていません。`
      : done.message,
  );
}
