// 手元の端末で聞く。鍵は画面に出さず、ファイルにも残さない
import {createInterface} from 'node:readline/promises';
export const stop = (m) => {
  console.error(m);
  process.exit(1);
};
export async function ask(q) {
  const r = createInterface({input: process.stdin, output: process.stdout});
  try {
    return (await r.question(q)).trim();
  } finally {
    r.close();
  }
}
export function secret(q) {
  if (!process.stdin.isTTY) {
    return stop(
      '鍵は、端末で直接入れてください（ほかのコマンドからは渡せません）。',
    );
  }
  return new Promise((done) => {
    let v = '';
    const {stdin} = process;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    process.stdout.write(q);
    const on = (t) => {
      for (const c of t.replace(/\u001b\[20[01]~/g, '')) {
        if (c === '\u0003') {
          stdin.setRawMode(false);
          process.exit(130);
        }
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', on);
          process.stdout.write('\n');
          return done(v.trim());
        }
        v = c === '\u007f' || c === '\b' ? v.slice(0, -1) : v + c;
      }
    };
    stdin.on('data', on);
  });
}
