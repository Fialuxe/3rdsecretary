/**
 * @fileoverview 端末で聞く。鍵は画面に出さず、ファイルにも残さない。
 */

import {createInterface} from 'node:readline/promises';
/**
 * 理由を出して終わる。
 * @param {string} m
 * @return {never}
 */
export const exitWithError = (m) => {
  console.error(m);
  process.exit(1);
};
/**
 * 1行の答えを聞く。
 * @param {string} q
 * @return {!Promise<string>}
 */
export async function askLine(q) {
  const r = createInterface({input: process.stdin, output: process.stdout});
  try {
    return (await r.question(q)).trim();
  } finally {
    r.close();
  }
}
/**
 * 鍵を聞く。入れた文字は画面に出さない。
 * @param {string} question
 * @return {!Promise<string>}
 */
export function askSecret(question) {
  if (!process.stdin.isTTY) {
    return exitWithError(
      '鍵は、端末で直接入れてください（ほかのコマンドからは渡せません）。',
    );
  }
  return new Promise((done) => {
    let typed = '';
    const {stdin} = process;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    process.stdout.write(question);
    const onData = (chunk) => {
      for (const char of chunk.replace(/\u001b\[20[01]~/g, '')) {
        if (char === '\u0003') {
          stdin.setRawMode(false);
          process.exit(130);
        }
        if (char === '\r' || char === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          return done(typed.trim());
        }
        typed =
          char === '\u007f' || char === '\b'
            ? typed.slice(0, -1)
            : typed + char;
      }
    };
    stdin.on('data', onData);
  });
}
