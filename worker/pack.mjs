// 画面のファイルを worker/page.js に詰める。wrangler が dev と deploy の前に自動で動かす
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
const dir = new URL('../web/', import.meta.url);
const page = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => /\.(html|css|js)$/.test(f))
    .map((f) => [`/${f}`, readFileSync(new URL(f, dir), 'utf8')]),
);
writeFileSync(
  new URL('page.js', import.meta.url),
  `export default ${JSON.stringify(page)};\n`,
);
