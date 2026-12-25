// 今の鍵のQRを、ブラウザに大きく出す: npm run qr。鍵は作り直さない。ファイルには書かず、この端末の中だけで1枚の紙を見せる
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import QR from 'qrcode';
import { address, ask, secret, stop } from './ask.mjs';
export async function show(url, value) {
  const svg = await QR.toString(`${url}/#key=${value}`, { type: 'svg', margin: 4 }), path = `/${randomBytes(16).toString('hex')}`;
  const html = `<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><title>スマホで読む</title><style>body{margin:0;background:#fff;color:#000;font:18px/1.6 sans-serif;text-align:center}svg{width:min(80vmin,560px)}</style>${svg}<p>スマホのカメラで読んでください。<br>このQRは鍵そのものです。写真に残さず、読んだらこのタブを閉じてください。</p></html>`;
  const server = createServer((q, r) => { const ok = q.url === path; r.writeHead(ok ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); r.end(ok ? html : ''); });
  await new Promise(done => server.listen(0, '127.0.0.1', done)); const at = `http://127.0.0.1:${server.address().port}${path}`;
  const [cmd, ...a] = { darwin: ['open', at], win32: ['cmd', '/c', 'start', at] }[process.platform] ?? ['xdg-open', at];
  spawn(cmd, a, { stdio: 'ignore' }).on('error', () => {}); console.log(`\nQRをブラウザに出しました。開かない時は、このMacのブラウザで ${at} を開いてください。`);
  return () => { server.close(); server.closeAllConnections(); };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = address(), value = await secret('今の鍵を貼ってください（画面には出ません）: '); if (!/^[\w-]{20,200}$/.test(value)) stop('鍵の形が違います。クリップボードに別のものが入っていませんか。');
  const r = await fetch(`${url}/api/state`, { headers: { authorization: `Bearer ${value}` } }).catch(() => stop('通帳に届きませんでした。')); if (!r.ok) stop(r.status === 401 ? '今の鍵ではありません。クリップボードに別のものが入っていませんか。' : `通帳が ${r.status} を返しました。`);
  const close = await show(url, value); await ask('読めたら Enter。QRを消します。'); close();
}
