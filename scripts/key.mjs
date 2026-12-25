// 鍵を作り直す: npm run key。前の鍵と、それでつないだ相手は使えなくなる
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import QR from 'qrcode';
import { address, ask, copy, stop } from './ask.mjs';
export async function key(url) {
  const value = randomBytes(32).toString('base64url');
  if (!copy(value)) stop('クリップボードに入れられないので、何も変えていません。');
  if (spawnSync('npx', ['wrangler', 'secret', 'put', 'KEY'], { input: value, stdio: ['pipe', 'inherit', 'inherit'] }).status !== 0) { copy(' '); stop('Cloudflareに入れられませんでした。前の鍵のままです。'); }
  console.log(`\nスマホのカメラで読むと、鍵の入った画面が開きます。このQRは鍵そのものなので、写真に撮ったり、人に見せたりしないでください。\n\n${await QR.toString(`${url}/#key=${value}`, { type: 'terminal', small: true })}`);
  console.log(`Museに使う住所: ${url}/mcp\n鍵はクリップボードにあります。Museの、鍵を入れる欄にだけ貼ってください。会話には貼らないでください。\n移行をまだしていなければ、Enter の前に、別のターミナルで npm run move を始めて、最初の欄にこの鍵を貼ってください。`);
  await ask('終わったら Enter。QRとクリップボードを消します。'); copy(' '); process.stdout.write('\u001b[2J\u001b[3J\u001b[H'); console.log(`消しました。画面: ${url}`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await key(address());
