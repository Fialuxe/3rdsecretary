/**
 * @fileoverview Cloudflareに置き、前の2つから取り込み、リンクを出す（npm run setup）。
 * もう一度動かすと、記録はそのままで、リンクだけが新しくなる。前のリンクは使えなくなる。
 */

import {randomBytes} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import qrCode from 'qrcode';
import {askLine, exitWithError} from './ask.mjs';
import {migrate} from './move.mjs';
/**
 * wrangler を動かす。
 * @param {!Array<string>} args
 * @param {*=} o
 * @return {*}
 */
const runWrangler = (args, o = {}) =>
  spawnSync('npx', ['wrangler', ...args], {
    stdio: ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
    ...o,
  });
/**
 * 動かした結果と理由を出して終わる。
 * @param {*} r
 * @param {string} m
 * @return {never}
 */
const exitWithResult = (r, m) => {
  console.error(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  exitWithError(m);
};
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 19)) {
  exitWithError(
    `Node.js 22.19以上が要ります（今は ${process.versions.node}）。`,
  );
}
console.log(`
Welcome to Acasic!  ようこそ、Acasicへ。

  1 / 3  自分のCloudflareに置く（無料の範囲で動く。入っていなければブラウザが開く）
  2 / 3  前の道具から取り込む（なければとばす）
  3 / 3  スマホとMuseで開くリンクを出す

1 / 3  Cloudflareに置いています…`);
if (
  /not authenticated/i.test(runWrangler(['whoami']).stdout ?? '') &&
  runWrangler(['login'], {stdio: 'inherit'}).status !== 0
) {
  exitWithError('Cloudflareに入れませんでした。');
}
const deployed = runWrangler(['deploy']);
if (deployed.status !== 0) {
  exitWithResult(deployed, '置けませんでした。上の理由を見てください。');
}
const url =
  process.env.BOOK_URL ??
  /https:\/\/[\w.-]+\.workers\.dev/.exec(deployed.stdout)?.[0] ??
  exitWithResult(deployed, '住所が読み取れませんでした。');
const key = randomBytes(18).toString('base64url');
const savedKey = runWrangler(['secret', 'put', 'KEY'], {
  input: key,
  stdio: ['pipe', 'pipe', 'pipe'],
});
if (savedKey.status !== 0) {
  exitWithResult(savedKey, 'リンクを作れませんでした。');
}
for (let attempt = 0, good = 0; good < 3; attempt++) {
  // 新しいリンクが行き渡るまで待つ
  if (attempt > 60) {
    exitWithError(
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
console.log('\n2 / 3  前の道具から取り込む');
if (/^y/i.test(await askLine('地図かAiroを使っていましたか？ [y/N] '))) {
  await migrate(url, key);
}
console.log('\n3 / 3  リンクを出す');

// 最後の1枚。この端末の中だけで見せ、ファイルには書かない
const screen = `${url}/#key=${key}`;
const muse = `${url}/m/${key}`;
const pagePath = `/${randomBytes(12).toString('hex')}`;
const html = `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<title>Welcome! | Acasic</title>
<style>
  body { margin: 0 auto; padding: 24px; max-width: 560px; background: #fff; color: #111; font: 18px/1.6 sans-serif; }
  h1 { font-size: 34px; margin: 0; }
  h2 { font-size: 20px; margin: 28px 0 4px; }
  p { margin: 6px 0; }
  svg { display: block; width: 300px; margin: -12px; }
  button, .open { display: inline-block; padding: 10px 18px; border: 0; border-radius: 10px; background: #24408f; color: #fff; font: inherit; font-weight: 700; text-decoration: none; cursor: pointer; }
</style>
<h1>Welcome!</h1>
<p>あなたのAcasicができました。使う端末で開くと、はじめの案内が出ます。</p>
<h2>スマホで開く</h2>
<p>カメラで読みます。</p>
${await qrCode.toString(screen, {type: 'svg', margin: 4})}
<h2>この端末で開く</h2>
<p><a class="open" href="${screen}">開く</a></p>
<h2>Museとつなぐ</h2>
<p>MCPの追加で、写したリンクを貼ります。鍵の欄は空のままです。</p>
<button data-link="${muse}">Museに渡すリンクを写す</button>
<p>リンクを知っている人は、中身を読んで変えられます。後からは、画面の「設定」の「ほかの端末とMuse」で写せます。</p>
<script>
  document.querySelector('button').onclick = async (event) => {
    await navigator.clipboard.writeText(event.target.dataset.link);
    event.target.textContent = '写しました';
  };
</script>
</html>`;
const server = createServer((q, r) => {
  const ok = q.url === pagePath;
  r.writeHead(ok ? 200 : 404, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  });
  r.end(ok ? html : '');
});
await new Promise((done) => {
  server.listen(0, '127.0.0.1', () => done(null));
});
const {port} = /** @type {{port: number}} */ (server.address());
const pageUrl = `http://127.0.0.1:${port}${pagePath}`;
const [command, ...commandArguments] = {
  darwin: ['open', pageUrl],
  win32: ['cmd', '/c', 'start', pageUrl],
}[process.platform] ?? ['xdg-open', pageUrl];
spawn(command, commandArguments, {stdio: 'ignore'}).on('error', () => {});
console.log(
  `\nブラウザに、スマホ用のQRとMuse用のリンクを出しました。開かない時は ${pageUrl}`,
);
await askLine('終わったら Enter。');
server.close();
server.closeAllConnections();
