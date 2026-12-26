// 改善の要望と、自動で直す時の関門。例は 2026-12-26 に本当にあったこと（人の名前は除いた）
import test from 'node:test';
import assert from 'node:assert/strict';
import {ask} from '../worker/request.js';
import {findGateProblems, validateReply} from '../scripts/gate.js';
// 書いた直後の一覧と読み出しが、古いままのKV。本番で起きる
function lazy() {
  const now = new Map();
  const old = new Map();
  return {
    now,
    settle() {
      for (const [k, v] of now) {
        old.set(k, v);
      }
    },
    async put(k, v) {
      now.set(k, v);
    },
    async get(k) {
      return old.has(k) ? JSON.parse(old.get(k)) : null;
    },
    async list({prefix}) {
      return {
        keys: [...old.keys()]
          .filter((k) => k.startsWith(prefix))
          .map((name) => ({name})),
      };
    },
  };
}
const shelf = () => {
  const entries = new Map();
  return {
    m: entries,
    keep: async (r) => {
      if (!entries.has(r.id)) {
        entries.set(r.id, r);
      }
    },
    all: async () => [...entries.values()],
  };
};
const one = {title: 'Cronで直す', text: '却下できる構造で'};
const idOf = (t) => /［([\w-]+)］/.exec(t)[1];

test('実例: 要望を出した直後に読み戻すと、返事がなくても出る', async () => {
  const lazyStore = lazy();
  const bookStore = shelf();
  const sent = await ask(lazyStore, bookStore, one);
  const back = await ask(lazyStore, bookStore, {});
  assert.match(back.text, /要望 1件/);
  assert.match(back.text, /Cronで直す.*まだ返事はない/);
  assert.ok(lazyStore.now.has(`r:${idOf(sent.text)}`));
  assert.match((await ask(lazyStore, bookStore, one)).text, /もう届いています/);
  assert.equal(bookStore.m.size, 1);
});
test('前の版で出した要望（KVにだけある）も読め、同じ中身は増えない', async () => {
  const first = lazy();
  const id = idOf((await ask(first, shelf(), one)).text);
  first.settle();
  const db = shelf();
  assert.match((await ask(first, db, {})).text, /要望 1件/);
  assert.equal(idOf((await ask(first, db, one)).text), id);
});
test('却下の理由、承認待ち、何をどう確かめたかが、Museから読める', async () => {
  const lazyStore = lazy();
  const bookStore = shelf();
  const id = idOf((await ask(lazyStore, bookStore, one)).text);
  const see = async (a) => {
    await lazyStore.put(
      `a:${id}`,
      JSON.stringify({at: '2026-12-26T00:00:00Z', ...a}),
    );
    lazyStore.settle();
    return (await ask(lazyStore, bookStore, {})).text;
  };
  assert.match(
    await see({state: 'wont', text: '今の7日の枠で足りる'}),
    /直さない.*今の7日の枠で足りる/,
  );
  assert.match(
    await see({state: 'hold', text: '保存の形が変わる'}),
    /本人の承認待ち.*保存の形/,
  );
  assert.match(
    await see({state: 'done', text: '足した', checked: '試験3件'}),
    /直した.*足した。確かめたこと: 試験3件/,
  );
});
test('返事: 却下には理由が要り、「直した」は手では書けない', () => {
  assert.ok(validateReply('wont', '不要').bad);
  assert.ok(validateReply('done', '直しました。試験も通っています').bad);
  assert.ok(validateReply('nani', 'x'.repeat(30)).bad);
  for (const s of ['wont', 'ask', 'hold']) {
    assert.equal(
      validateReply(s, '実例がなく、今ある7日の枠で同じことができる').bad,
      undefined,
    );
  }
});
const small = [
  {path: 'web/core.js', add: 12, del: 3},
  {path: 'test/core.test.js', add: 6, del: 0},
];
test('関門: 小さく、先に受け入れ確認があり、直す前は落ちる時だけ自動で通る', () => {
  assert.deepEqual(findGateProblems(small, {failedBefore: true}), []);
  assert.match(
    findGateProblems(small, {failedBefore: false}).join(),
    /直す前でも通る/,
  );
  assert.match(
    findGateProblems([small[0]], {failedBefore: true}).join(),
    /受け入れ確認がない/,
  );
});
test('関門: 鍵、保存、設定、関門そのもの、今ある試験の書き換え、大きな変更は、本人の承認待ちになる', () => {
  for (const path of [
    'worker/index.js',
    'worker/request.js',
    'web/remote.js',
    'wrangler.jsonc',
    'package.json',
    'package-lock.json',
    'scripts/gate.js',
    'scripts/ship.mjs',
    'CLAUDE.md',
    '.claude/settings.json',
    'test/request.test.js',
    'atarashii.js',
  ]) {
    assert.match(
      findGateProblems([...small, {path, add: 1, del: 0}], {
        failedBefore: true,
      }).join(),
      /承認/,
      path,
    );
  }
  assert.match(
    findGateProblems([small[0], {path: 'test/core.test.js', add: 6, del: 1}], {
      failedBefore: true,
    }).join(),
    /今ある試験/,
  );
  assert.match(
    findGateProblems([{path: 'web/app.js', add: 200, del: 0}, small[1]], {
      failedBefore: true,
    }).join(),
    /大きい/,
  );
});
test('本人が承認した時は、範囲と大きさの関門だけが開く。試験がない変更は承認があっても通らない', () => {
  const big = [{path: 'worker/index.js', add: 300, del: 20}, small[1]];
  assert.deepEqual(
    findGateProblems(big, {failedBefore: true, approved: true}),
    [],
  );
  assert.equal(
    findGateProblems([big[0]], {failedBefore: true, approved: true}).length,
    1,
  );
  assert.equal(
    findGateProblems(big, {failedBefore: false, approved: true}).length,
    1,
  );
});
test('要望を出した時の返事が、実際に見る回数（週1回）と合っている', async () => {
  const {text} = await ask(lazy(), shelf(), one);
  assert.match(text, /週1回（月曜の朝）/);
  assert.doesNotMatch(text, /1日1回/);
});
