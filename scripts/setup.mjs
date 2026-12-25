// 初めに1度だけ: npm run setup。Cloudflareに置いて、鍵を作る
import { spawnSync } from 'node:child_process';
import { remember, stop } from './ask.mjs';
import { key } from './key.mjs';
const run = (args, out = 'inherit') => spawnSync('npx', ['wrangler', ...args], { stdio: ['inherit', out, 'inherit'], encoding: 'utf8' });
if (run(['whoami'], 'pipe').stdout?.includes('not authenticated') && run(['login']).status !== 0) stop('Cloudflareに入れませんでした。');
const r = run(['deploy'], 'pipe'); process.stdout.write(r.stdout ?? '');
if (r.status !== 0) stop('置けませんでした。上の理由を見てください。');
const url = /https:\/\/[\w.-]+\.workers\.dev/.exec(r.stdout)?.[0] ?? stop('置けましたが、住所が読み取れませんでした。上の住所を付けて npm run key -- https://… を動かしてください。');
remember(url); await key(url);
