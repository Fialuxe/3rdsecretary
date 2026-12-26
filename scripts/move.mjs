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
    const result = await read(/^[\x21-\x7e]+$/.test(key) ? key : 'x');
    if (result.data) {
      return result.data;
    }
    console.log(
      result.status === 401
        ? `受け付けられませんでした（受け取ったのは${key.length}文字）。作り直す前の古い鍵か、途中で切れています。`
        : `読めませんでした（${result.status || '届かない'}）。`,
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
  let result = await request(`${AIRO_URL}/api/graph`, key);
  if (result.ok) {
    return {data: (await result.json()).graph};
  }
  if (result.status !== 403) {
    return result;
  }
  result = await request(`${AIRO_URL}/v1/look?view=graph`, key);
  if (!result.ok) {
    return result;
  }
  const {text} = await result.json();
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
 * @param {string} acasicKey Acasicの鍵。
 */
export async function migrate(to, acasicKey) {
  try {
    await runMigration(to, acasicKey);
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
 * @param {string} acasicKey
 */
async function runMigration(to, acasicKey) {
  const state = await request(`${to}/api/state`, acasicKey);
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
  const airoGraph = await readSource(
    'Airoの鍵（airo_ で始まるもの）',
    readAiroGraph,
    old,
  );
  const mapState = await readSource('地図の合言葉', readMapState);
  if (!airoGraph && !mapState) {
    return console.log('取り込むものがないので、空のまま始めます。');
  }
  if (mapState && !mapState.nodes?.length) {
    stopMigration('地図が空か、形が違います。');
  }
  if (airoGraph && !airoGraph.nodes) {
    stopMigration('Airoの形が違います。');
  }
  const map = convertMap(mapState);
  const airo = convertAiro(airoGraph);
  const {sure, ask: maybe} = findSameItems(map, airo);
  const same = [...sure];
  console.log(
    `\n地図 ${map.items.length}件${mapState ? '' : '（飛ばした）'}、Airo ${airo.items.length}件${airoGraph ? '' : '（飛ばした）'}。名前が同じ ${sure.length}件は、1つにまとめます。`,
  );
  for (const [mapItem, airoItem] of maybe) {
    if (
      !same.some(([x, y]) => x === mapItem || y === airoItem) &&
      /^y/i.test(
        await askLine(
          `同じものですか？ 地図「${mapItem.title}」 / Airo「${airoItem.title}」 [y/N] `,
        ),
      )
    ) {
      same.push([mapItem, airoItem]);
    }
  }
  let result = toEvents(map, airo, same);
  let targetState = core.buildState(
    result.events.map((e, i) => ({
      ...e,
      seq: i + 1,
      recorded: core.getTimestamp(),
    })),
  );
  const waits = targetState.nodes.filter(
    (n) => n.kind === 'wait' && !core.isClosed(targetState, n),
  );
  /** @type {!Object<string, {day: string, ref: string}>} */
  const replies = {};
  if (waits.length) {
    console.log('\n待ち:');
    waits.forEach((n, i) =>
      console.log(
        `${i + 1}. ${n.who || '相手は未記入'} ${core.countWaitingDays(targetState, n)}日 ${n.title}`,
      ),
    );
    for (const answerIndex of (
      await askLine('もう返事が来ているものの番号（例: 1 3。無ければ Enter）: ')
    )
      .split(/\D+/)
      .filter(Boolean)) {
      const node = waits[Number(answerIndex) - 1];
      if (!node) {
        console.log(`${answerIndex} はありません。`);
        continue;
      }
      let day;
      do {
        day =
          (await askLine(
            `「${node.title}」の返事が来た日 [YYYY-MM-DD。Enter なら今日]: `,
          )) || core.getToday();
      } while (!core.isDate(day) || day > core.getToday());
      const ref = (
        (await askLine('どこで分かったか [Enter なら Mainチャット]: ')) ||
        'Mainチャット'
      ).slice(0, 200);
      replies[node.id] = {day, ref};
    }
    result = toEvents(map, airo, same, replies);
    targetState = core.buildState(
      result.events.map((e, i) => ({
        ...e,
        seq: i + 1,
        recorded: core.getTimestamp(),
      })),
    );
  }
  const summary = core.buildView(targetState);
  console.log(
    `\n入れるもの: 項目${targetState.nodes.length}件、出来事${result.events.length}件\n今できること ${summary.now.length}件、待ち ${summary.waits.length}件、確かめること ${summary.asks.length}件`,
  );
  summary.waits.forEach((x) =>
    console.log(`- 待ち: ${x.who} ${x.days}日 ${x.node.title}`),
  );
  result.notes.forEach((t) => console.log(`- ${t}`));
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
  const body = {events: result.events};
  const trial = await sendImport(to, acasicKey, {...body, dry: true});
  if (!trial.ok) {
    stopMigration(trial.message);
  }
  if (
    !/^y/i.test(
      await askLine(
        `\nこれで入れますか？ 入れられるのは1度だけです${mapState && airoGraph ? '' : `。${mapState ? 'Airo' : '地図'}は飛ばしたので、後からは入りません`} [y/N] `,
      ),
    )
  ) {
    stopMigration('');
  }
  const done = await sendImport(to, acasicKey, body);
  console.log(
    done.ok
      ? `入れました（出来事${done.count}件）。元の2つは変えていません。`
      : done.message,
  );
}
