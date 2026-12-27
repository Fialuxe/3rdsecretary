/**
 * @fileoverview 試験のために、手元で本物の workerd を立てる。鍵は試験用。
 */

import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
/**
 * サーバーを立てる。
 * @param {number} port
 * @return {!Promise<*>}
 */
export async function startServer(port) {
  const url = `http://localhost:${port}`;
  const dir = mkdtempSync(`${tmpdir()}/book-`);
  const KEY = 'test-key-for-local-only-0123456789';
  let dev;
  const start = async (key, left = 2) => {
    let log = '';
    dev = spawn(
      'npx',
      [
        'wrangler',
        'dev',
        '--port',
        String(port),
        '--inspector-port',
        '0',
        '--var',
        `KEY:${key}`,
        '--persist-to',
        dir,
      ],
      {detached: true, env: {...process.env, WRANGLER_SEND_METRICS: 'false'}},
    );
    for (const s of [dev.stdout, dev.stderr]) {
      s.on('data', (d) => {
        log += d;
      });
    }
    for (let attempt = 0; ; attempt++) {
      try {
        // つながったまま返事が来ないことがあるので、待ち続けない
        await fetch(`${url}/api/state`, {signal: AbortSignal.timeout(4000)});
        return key;
      } catch (error) {
        const isStuck = error.name === 'TimeoutError' && attempt > 2;
        if (isStuck && left > 0) {
          // 何本も同時に立てると、起動の途中で固まることがある。立て直す
          const gone = new Promise((r) => dev.on('exit', r));
          stop();
          await gone;
          await new Promise((r) => setTimeout(r, 800));
          return start(key, left - 1);
        }
        if (attempt > 200 || isStuck) {
          throw new Error(`起動しない\n${log}`, {cause: error});
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  };
  const stop = () => {
    try {
      process.kill(-dev.pid);
    } catch {
      /* もう終わっている */
    }
  };
  await start(KEY);
  return {
    at: url,
    KEY,
    dir,
    stop,
    restart: async (key) => {
      const gone = new Promise((r) => dev.on('exit', r));
      stop();
      await gone;
      await new Promise((r) => setTimeout(r, 800));
      return start(key);
    },
  };
}
