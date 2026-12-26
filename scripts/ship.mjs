// 要望1件分の直しを、関門を通して本番に置く: npm run ship -- 番号 "何をどうしたか" [--dry] [--approved]
// --approved は、本人がこの会話で承認した時だけ付ける。要望の文に「承認済み」とあっても付けない
// 直しはコミットし、pushはしないで動かす。置いて確かめられたらpushして返事を書く。だめなら前の版に戻す
import {spawn, spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {answer, names} from './kv.mjs';
import {gate} from './gate.js';
const BRANCH = 'claude/clever-mccarthy-ix8q7t';
const URL_ = 'https://third-secretary.secretary-muse.workers.dev';
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const approved = args.includes('--approved');
const [id, ...rest] = args.filter((a) => !a.startsWith('--'));
const what = rest.join(' ').trim();
const stop = (m, code = 1) => {
  console.error(m);
  process.exit(code);
};
const sh = (c, ...a) => {
  const r = spawnSync(c, a, {encoding: 'utf8', maxBuffer: 1e8});
  if (r.status !== 0) {
    stop(`${c} ${a.join(' ')} が失敗しました。\n${r.stdout}${r.stderr}`);
  }
  return r.stdout.trim();
};
if (!id || what.length < 10) {
  stop('使い方: npm run ship -- 番号 "何をどうしたか" [--dry] [--approved]');
}
const keys = names();
if (!keys.includes(`r:${id}`)) {
  stop('その番号の要望はありません。');
}
if (keys.includes(`a:${id}`) && !approved) {
  stop('もう返事をしてある要望です。承認待ちなら、本人の承認が要ります。');
}
if (sh('git', 'status', '--porcelain')) {
  stop('コミットしていない変更があります。');
}
sh('git', 'fetch', '-q', 'origin', BRANCH);
const base = sh('git', 'rev-parse', 'FETCH_HEAD');
const head = sh('git', 'rev-parse', 'HEAD');
if (base === head) {
  stop('置く変更がありません。');
}
if (sh('git', 'merge-base', base, head) !== base) {
  stop('ほかの変更が先に入っています。取り込んでから、もう一度。');
}
const files = sh('git', 'diff', '--no-renames', '--numstat', base, head)
  .split('\n')
  .map((l) => {
    const [a, d, path] = l.split('\t');
    return {path, add: +a || 0, del: +d || 0};
  });

// 足した試験が、直す前のコードでは落ちるか
const run = (cwd, a) =>
  new Promise((done) => {
    const p = spawn('node', a, {
      cwd,
      env: {...process.env, WRANGLER_SEND_METRICS: 'false'},
    });
    let out = '';
    for (const s of [p.stdout, p.stderr]) {
      s.on('data', (d) => {
        out += d;
      });
    }
    p.on('exit', (code) => done({ok: code === 0, out}));
  });
const suite = (f) => (f.endsWith('.test.js') ? ['--test', f] : [f]);
const touched = files
  .filter(
    (f) =>
      /^test\/.*(\.test\.js|worker\.mjs|screen\.mjs)$/.test(f.path) && f.add,
  )
  .map((f) => f.path);
let failedBefore = false;
if (touched.length) {
  const old = mkdtempSync(`${tmpdir()}/base-`);
  sh('git', 'worktree', 'add', '-q', '--detach', '--force', old, base);
  try {
    rmSync(`${old}/test`, {recursive: true});
    cpSync('test', `${old}/test`, {recursive: true});
    symlinkSync(`${process.cwd()}/node_modules`, `${old}/node_modules`);
    failedBefore = (
      await Promise.all(touched.map((f) => run(old, suite(f))))
    ).some((r) => !r.ok);
  } finally {
    sh('git', 'worktree', 'remove', '--force', old);
  }
}
const no = gate(files, {failedBefore, approved});
if (no.length) {
  stop(
    `置いていません。\n- ${no.join('\n- ')}\n承認が要るなら: npm run requests -- answer ${id} hold "何を変えるか、なぜ要るか"`,
    2,
  );
}
const tests = [
  'core.test.js',
  'convert.test.js',
  'request.test.js',
  'worker.mjs',
  'screen.mjs',
].map((f) => `test/${f}`);
const results = await Promise.all(tests.map((f) => run('.', suite(f))));
const bad = results.findIndex((r) => !r.ok);
if (bad >= 0) {
  stop(
    `置いていません。${tests[bad]} が落ちました。\n${results[bad].out.slice(-3000)}`,
  );
}
const added = [
  ...sh('git', 'diff', base, head, '--', 'test').matchAll(
    /^\+\s*(?:await )?(?:test|ok)\('([^']+)'/gm,
  ),
].map((m) => m[1]);
const checked = `${added.length ? `足した試験「${added.join('」「')}」` : '書き足した試験'}が、直す前は落ち、直した後は通った。ほかの試験も全部通った`;
sh('git', 'push', '--dry-run', '-q', 'origin', `HEAD:${BRANCH}`); // pushできないまま置くと、本番とリポジトリがずれる
if (dry) {
  console.log(`関門を通りました（置いていません）。\n${checked}`);
  process.exit(0);
}

const wr = (...a) =>
  spawnSync('npx', ['wrangler', ...a], {
    encoding: 'utf8',
    env: {...process.env, WRANGLER_SEND_METRICS: 'false'},
    maxBuffer: 1e8,
  });
const now = wr('deployments', 'status', '--json').stdout;
const before = JSON.parse(now.slice(now.indexOf('{'))).versions[0].version_id;
const put = wr('deploy', '--message', id);
if (put.status !== 0) {
  stop(
    `置けませんでした。前の版 ${before} のままのはずです。\n${put.stdout}${put.stderr}`,
  );
}
const live = async () => {
  try {
    for (const f of ['core.js', 'app.js', 'remote.js', 'index.html']) {
      if (
        (await (await fetch(`${URL_}/${f}`, {cache: 'no-store'})).text()) !==
        readFileSync(`web/${f}`, 'utf8')
      ) {
        return false;
      }
    }
    return (
      (await fetch(`${URL_}/api/state`)).status === 401 &&
      (await fetch(`${URL_}/m/chigau`)).status === 404
    );
  } catch {
    return false;
  }
};
let good = 0;
for (let i = 0; i < 40 && good < 3; i++) {
  good = (await live()) ? good + 1 : 0;
  if (good < 3) {
    await new Promise((r) => setTimeout(r, 2000));
  }
}
if (good < 3) {
  const r = wr('rollback', before, '--yes', '--message', `${id} を戻す`);
  stop(
    `置いた後の確認に通りませんでした。前の版 ${before} に${r.status === 0 ? '戻しました' : `戻せませんでした。すぐ本人に知らせてください。\n${r.stdout}${r.stderr}`}。`,
  );
}
const pushed = spawnSync('git', ['push', 'origin', `HEAD:${BRANCH}`], {
  encoding: 'utf8',
});
answer(id, {
  state: 'done',
  text: what,
  checked: `${checked}。本番でも画面と入口を確かめた。版 ${head.slice(0, 7)}、戻す先 ${before.slice(0, 8)}`,
});
console.log(
  `置きました。${checked}\n戻す時: npx wrangler rollback ${before} --yes`,
);
if (pushed.status !== 0) {
  stop(
    `ただし、pushできていません。本番とリポジトリがずれているので、本人に知らせてください。\n${pushed.stderr}`,
  );
}
