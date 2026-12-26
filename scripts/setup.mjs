// これ1つ: npm run setup。Cloudflareに置き、前の2つから取り込み、リンクを出す
// もう一度動かすと、記録はそのままで、リンクだけが新しくなる（前のリンクは使えなくなる）
import {randomBytes} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import QR from 'qrcode';
import {ask, stop} from './ask.mjs';
import {move} from './move.mjs';
const run = (args, o = {}) =>
  spawnSync('npx', ['wrangler', ...args], {
    stdio: ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
    ...o,
  });
const fail = (r, m) => {
  console.error(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  stop(m);
};
const [a, b] = process.versions.node.split('.').map(Number);
if (a < 22 || (a === 22 && b < 19)) {
  stop(`Node.js 22.19以上が要ります（今は ${process.versions.node}）。`);
}
console.log('Cloudflareに置いています…');
if (
  /not authenticated/i.test(run(['whoami']).stdout ?? '') &&
  run(['login'], {stdio: 'inherit'}).status !== 0
) {
  stop('Cloudflareに入れませんでした。');
}
const put = run(['deploy']);
if (put.status !== 0) {
  fail(put, '置けませんでした。上の理由を見てください。');
}
const url =
  process.env.BOOK_URL ??
  /https:\/\/[\w.-]+\.workers\.dev/.exec(put.stdout)?.[0] ??
  fail(put, '住所が読み取れませんでした。');
const key = randomBytes(18).toString('base64url');
const set = run(['secret', 'put', 'KEY'], {
  input: key,
  stdio: ['pipe', 'pipe', 'pipe'],
});
if (set.status !== 0) {
  fail(set, 'リンクを作れませんでした。');
}
for (let i = 0, good = 0; good < 3; i++) {
  // 新しいリンクが行き渡るまで待つ
  if (i > 60) {
    stop(
      '置けましたが、まだつながりません。少し待って、もう一度 npm run setup を動かしてください。',
    );
  }
  good = (
    await fetch(`${url}/api/state`, {
      headers: {authorization: `Bearer ${key}`},
    }).catch(() => null)
  )?.ok
    ? good + 1
    : 0;
  await new Promise((r) => setTimeout(r, good ? 300 : 1000));
}
console.log(`置けました: ${url}`);
await move(url, key);

// 最後の1枚。この端末の中だけで見せ、ファイルには書かない
const screen = `${url}/#key=${key}`;
const muse = `${url}/m/${key}`;
const path = `/${randomBytes(12).toString('hex')}`;
const html = `<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><title>できました</title><style>body{margin:0 auto;padding:24px;max-width:560px;background:#fff;color:#111;font:18px/1.6 sans-serif}svg{display:block;width:300px;margin:-12px}h2{font-size:20px;margin:28px 0 4px}button,a.b{display:inline-block;font:inherit;font-weight:700;padding:10px 18px;border:0;border-radius:10px;background:#24408f;color:#fff;text-decoration:none;cursor:pointer}p{margin:6px 0}</style>
<h1>できました</h1><h2>スマホ</h2><p>カメラで読むと開きます。</p>${await QR.toString(screen, {type: 'svg', margin: 4})}<h2>Muse</h2><p>MCPの追加で、写したリンクを貼ります。鍵の欄は空のままです。</p><button data-c="${muse}">Museに渡すリンクを写す</button><h2>このMac</h2><p><a class="b" href="${screen}">開く</a></p><p>リンクを知っている人は中身を読めます。後からは、画面の「記録」で写せます。</p><script>document.querySelector('button').onclick=async e=>{await navigator.clipboard.writeText(e.target.dataset.c);e.target.textContent='写しました'}</script></html>`;
const server = createServer((q, r) => {
  const ok = q.url === path;
  r.writeHead(ok ? 200 : 404, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  });
  r.end(ok ? html : '');
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const at = `http://127.0.0.1:${server.address().port}${path}`;
const [cmd, ...rest] = {
  darwin: ['open', at],
  win32: ['cmd', '/c', 'start', at],
}[process.platform] ?? ['xdg-open', at];
spawn(cmd, rest, {stdio: 'ignore'}).on('error', () => {});
console.log(
  `\nブラウザに、スマホ用のQRとMuse用のリンクを出しました。開かない時は ${at}`,
);
await ask('終わったら Enter。');
server.close();
server.closeAllConnections();
