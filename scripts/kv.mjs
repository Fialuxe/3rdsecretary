/**
 * @fileoverview 改善の要望と返事を、wrangler で KV から読み書きする。
 */

import {spawnSync} from 'node:child_process';
const storageOptions = process.env.REQUESTS_LOCAL
  ? ['--local', '--persist-to', process.env.REQUESTS_LOCAL]
  : ['--remote'];
/**
 * wrangler の kv key を動かす。
 * @param {...string} commandArguments
 * @return {string}
 */
const runKv = (...commandArguments) => {
  const result = spawnSync(
    'npx',
    [
      'wrangler',
      'kv',
      'key',
      ...commandArguments,
      '--binding',
      'REQUESTS',
      ...storageOptions,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        WRANGLER_HIDE_BANNER: 'true',
        WRANGLER_SEND_METRICS: 'false',
      },
      maxBuffer: 1e8,
    },
  );
  if (result.status !== 0) {
    console.error(result.stdout + result.stderr);
    process.exit(1);
  }
  return result.stdout;
};
/**
 * 置いてあるものの番号を全部返す。
 * @return {!Array<string>}
 */
export const listKeys = () => JSON.parse(runKv('list')).map((k) => k.name);
/**
 * 1件を読む。
 * @param {string} k
 * @return {*}
 */
export const readEntry = (k) => JSON.parse(runKv('get', k, '--text'));
/**
 * 要望に返事を書く。
 * @param {string} id
 * @param {*} a
 */
export const writeAnswer = (id, a) =>
  runKv('put', `a:${id}`, JSON.stringify({...a, at: new Date().toISOString()}));
