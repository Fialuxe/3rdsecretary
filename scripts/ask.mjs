// 手元の端末で聞く。鍵は画面に出さず、ファイルにも残さない
import { createInterface } from 'node:readline/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
export const stop = m => { console.error(m); process.exit(1); };
export async function ask(q) { const r = createInterface({ input: process.stdin, output: process.stdout }); try { return (await r.question(q)).trim(); } finally { r.close(); } }
export function secret(q) {
  if (!process.stdin.isTTY) return stop('鍵は、端末で直接入れてください（ほかのコマンドからは渡せません）。');
  process.stdout.write(q);
  return new Promise(done => {
    let v = ''; const { stdin } = process; stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const on = t => { for (const c of t.replace(/\u001b\[20[01]~/g, '')) {
      if (c === '\u0003') { stdin.setRawMode(false); process.exit(130); }
      if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', on); process.stdout.write('\n'); return done(v.trim()); }
      v = c === '\u007f' || c === '\b' ? v.slice(0, -1) : v + c;
    } };
    stdin.on('data', on);
  });
}
// 住所は秘密ではない。次から聞かないように、git に入らない所へ置く
const FILE = '.wrangler/address';
export const remember = url => { mkdirSync('.wrangler', { recursive: true }); writeFileSync(FILE, url); };
export const address = () => process.argv.slice(2).find(a => /^https?:\/\//.test(a))?.replace(/\/+$/, '') ?? (existsSync(FILE) ? readFileSync(FILE, 'utf8').trim() : null) ?? stop('公開した住所が分かりません。https:// から後ろに付けてください。');
export function copy(text) {
  const by = { darwin: [['pbcopy']], win32: [['clip']] }[process.platform] ?? [['wl-copy'], ['xclip', '-selection', 'clipboard']];
  return by.some(([c, ...a]) => spawnSync(c, a, { input: text, stdio: ['pipe', 'ignore', 'ignore'] }).status === 0);
}
