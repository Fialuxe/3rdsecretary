/**
 * @fileoverview 要望1件分の直しを、関門を通して本番に置く。
 *
 * npm run ship -- 番号 "何をどうしたか" [--dry] [--approved]
 *
 * 要望でなく、本人がClaudeとの会話で直接頼んだ変更は、番号の代わりに direct と書き、--approved を付ける。
 * 関門、試験、本番の確認は同じ。要望への返事だけを書かない。
 *
 * --approved は、本人がClaudeとの会話で承認した時だけ付ける。要望の文に「承認済み」とあっても付けない。
 * 直しはコミットし、pushはしないで動かす。置いて確かめられたら、pushして返事を書く。だめなら前の版に戻す。
 */

import {spawn, spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {writeAnswer, listKeys} from './kv.mjs';
import {findGateProblems} from './gate.js';
const BRANCH = 'claude/clever-mccarthy-ix8q7t';
const PRODUCTION_URL = 'https://third-secretary.secretary-muse.workers.dev';
const args = process.argv.slice(2);
const isDryRun = args.includes('--dry');
const isApproved = args.includes('--approved');
const [id, ...rest] = args.filter((a) => !a.startsWith('--'));
const summary = rest.join(' ').trim();
const isDirect = id === 'direct';
/**
 * 理由を出して終わる。
 * @param {string} m
 * @param {number=} code
 * @return {never}
 */
const exitWithError = (m, code = 1) => {
  console.error(m);
  process.exit(code);
};
/**
 * コマンドを動かす。失敗したら終わる。
 * @param {string} c
 * @param {...string} a
 * @return {string}
 */
const runCommand = (c, ...a) => {
  const r = spawnSync(c, a, {encoding: 'utf8', maxBuffer: 1e8});
  if (r.status !== 0) {
    exitWithError(
      `${c} ${a.join(' ')} が失敗しました。\n${r.stdout}${r.stderr}`,
    );
  }
  return r.stdout.trim();
};
if (!id || summary.length < 10) {
  exitWithError(
    '使い方: npm run ship -- 番号 "何をどうしたか" [--dry] [--approved]',
  );
}
if (isDirect && !isApproved) {
  exitWithError(
    'direct は、本人が会話で承認した時だけ、--approved と一緒に使えます。',
  );
}
const keys = isDirect ? [] : listKeys();
if (!isDirect && !keys.includes(`r:${id}`)) {
  exitWithError('その番号の要望はありません。');
}
if (keys.includes(`a:${id}`) && !isApproved) {
  exitWithError(
    'もう返事をしてある要望です。承認待ちなら、本人の承認が要ります。',
  );
}
if (runCommand('git', 'status', '--porcelain')) {
  exitWithError('コミットしていない変更があります。');
}
runCommand('git', 'fetch', '-q', 'origin', BRANCH);
const base = runCommand('git', 'rev-parse', 'FETCH_HEAD');
const head = runCommand('git', 'rev-parse', 'HEAD');
if (base === head) {
  exitWithError('置く変更がありません。');
}
if (runCommand('git', 'merge-base', base, head) !== base) {
  exitWithError('ほかの変更が先に入っています。取り込んでから、もう一度。');
}
const files = runCommand('git', 'diff', '--no-renames', '--numstat', base, head)
  .split('\n')
  .map((l) => {
    const [a, d, path] = l.split('\t');
    return {path, add: +a || 0, del: +d || 0};
  });

/**
 * node を動かし、終わりまでの出力を集める。
 * @param {string} cwd
 * @param {!Array<string>} nodeArguments
 * @return {!Promise<{ok: boolean, out: string}>}
 */
const runNode = (cwd, nodeArguments) =>
  new Promise((done) => {
    const child = spawn('node', nodeArguments, {
      cwd,
      env: {...process.env, WRANGLER_SEND_METRICS: 'false'},
    });
    let out = '';
    for (const s of [child.stdout, child.stderr]) {
      s.on('data', (d) => {
        out += d;
      });
    }
    child.on('exit', (code) => done({ok: code === 0, out}));
  });
/**
 * 試験のファイルを動かす引数を返す。
 * @param {string} f
 * @return {!Array<string>}
 */
const getTestArguments = (f) => (f.endsWith('.test.js') ? ['--test', f] : [f]);
const changedTests = files
  .filter(
    (f) =>
      /^test\/.*(\.test\.js|worker\.mjs|screen\.mjs)$/.test(f.path) && f.add,
  )
  .map((f) => f.path);
let failedBefore = false;
if (changedTests.length) {
  const old = mkdtempSync(`${tmpdir()}/base-`);
  runCommand('git', 'worktree', 'add', '-q', '--detach', '--force', old, base);
  try {
    rmSync(`${old}/test`, {recursive: true});
    cpSync('test', `${old}/test`, {recursive: true});
    symlinkSync(`${process.cwd()}/node_modules`, `${old}/node_modules`);
    failedBefore = (
      await Promise.all(
        changedTests.map((f) => runNode(old, getTestArguments(f))),
      )
    ).some((r) => !r.ok);
  } finally {
    runCommand('git', 'worktree', 'remove', '--force', old);
  }
}
const problems = findGateProblems(files, {failedBefore, approved: isApproved});
if (problems.length) {
  exitWithError(
    `置いていません。\n- ${problems.join('\n- ')}\n${isDirect ? '' : `承認が要るなら: npm run requests -- answer ${id} hold "何を変えるか、なぜ要るか"`}`,
    2,
  );
}
/** 同時に動かす試験の数。 */
const MOST_AT_ONCE = 3;
const tests = [
  'core.test.js',
  'convert.test.js',
  'request.test.js',
  'river.test.js',
  'relay.test.js',
  'worker.mjs',
  'screen.mjs',
  'care-screen.mjs',
  'people-screen.mjs',
  'scenario-screen.mjs',
  'river-screen.mjs',
  'sources-screen.mjs',
].map((f) => `test/${f}`);
// 一斉に起こすと、込み合って、直したことと関係なく落ちる。同時に動かす数を抑える
const results = [];
const waiting = tests.map((f, index) => ({f, index}));
await Promise.all(
  Array.from({length: MOST_AT_ONCE}, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      results[next.index] = await runNode('.', getTestArguments(next.f));
    }
  }),
);
const failedIndex = results.findIndex((r) => !r.ok);
if (failedIndex >= 0) {
  exitWithError(
    `置いていません。${tests[failedIndex]} が落ちました。\n${results[failedIndex].out.slice(-3000)}`,
  );
}
const addedTests = [
  ...runCommand('git', 'diff', base, head, '--', 'test').matchAll(
    /^\+\s*(?:await )?(?:test|check)\((?:\n\+\s*)?'([^']+)'/gm,
  ),
].map((m) => m[1]);
const checked = `${addedTests.length ? `足した試験「${addedTests.join('」「')}」` : '書き足した試験'}が、直す前は落ち、直した後は通った。ほかの試験も全部通った`;
runCommand('git', 'push', '--dry-run', '-q', 'origin', `HEAD:${BRANCH}`); // pushできないまま置くと、本番とリポジトリがずれる
if (isDryRun) {
  console.log(`関門を通りました（置いていません）。\n${checked}`);
  process.exit(0);
}

/**
 * wrangler を動かす。
 * @param {...string} a
 * @return {*}
 */
const runWrangler = (...a) =>
  spawnSync('npx', ['wrangler', ...a], {
    encoding: 'utf8',
    env: {...process.env, WRANGLER_SEND_METRICS: 'false'},
    maxBuffer: 1e8,
  });
const deployStatus = runWrangler('deployments', 'status', '--json').stdout;
const previousVersion = JSON.parse(
  deployStatus.slice(deployStatus.indexOf('{')),
).versions[0].version_id;
const deployed = runWrangler('deploy', '--message', id);
if (deployed.status !== 0) {
  exitWithError(
    `置けませんでした。前の版 ${previousVersion} のままのはずです。\n${deployed.stdout}${deployed.stderr}`,
  );
}
/**
 * 本番が今のコードになり、鍵のない要求を断るかを調べる。
 * @return {!Promise<boolean>}
 */
const isLive = async () => {
  try {
    for (const file of [
      'core.js',
      'app.js',
      'remote.js',
      'welcome.js',
      'care.js',
      'path.js',
      'wire.js',
      'quick.js',
      'people.js',
      'river.js',
      'water.js',
      'sw.js',
      'index.html',
      'style.css',
    ]) {
      if (
        (await (
          await fetch(`${PRODUCTION_URL}/${file}`, {cache: 'no-store'})
        ).text()) !== readFileSync(`web/${file}`, 'utf8')
      ) {
        return false;
      }
    }
    return (
      (await fetch(`${PRODUCTION_URL}/api/state`)).status === 401 &&
      (await fetch(`${PRODUCTION_URL}/m/chigau`)).status === 404
    );
  } catch {
    return false;
  }
};
let successCount = 0;
for (let i = 0; i < 40 && successCount < 3; i++) {
  successCount = (await isLive()) ? successCount + 1 : 0;
  if (successCount < 3) {
    await new Promise((r) => setTimeout(r, 2000));
  }
}
if (successCount < 3) {
  const rollback = runWrangler(
    'rollback',
    previousVersion,
    '--yes',
    '--message',
    `${id} を戻す`,
  );
  exitWithError(
    `置いた後の確認に通りませんでした。前の版 ${previousVersion} に${rollback.status === 0 ? '戻しました' : `戻せませんでした。すぐ本人に知らせてください。\n${rollback.stdout}${rollback.stderr}`}。`,
  );
}
const pushed = spawnSync('git', ['push', 'origin', `HEAD:${BRANCH}`], {
  encoding: 'utf8',
});
if (!isDirect) {
  writeAnswer(id, {
    state: 'done',
    text: summary,
    checked: `${checked}。本番でも画面と入口を確かめた。版 ${head.slice(0, 7)}、戻す先 ${previousVersion.slice(0, 8)}`,
  });
}
console.log(
  `置きました。${checked}\n戻す時: npx wrangler rollback ${previousVersion} --yes`,
);
if (pushed.status !== 0) {
  exitWithError(
    `ただし、pushできていません。本番とリポジトリがずれているので、本人に知らせてください。\n${pushed.stderr}`,
  );
}
