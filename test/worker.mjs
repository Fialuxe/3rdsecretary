// 本物の workerd の上で、公式のMCPクライアントを使って通しで確かめる: npm run test:worker
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {spawnSync} from 'node:child_process';
import * as core from '../web/core.js';
import {convertAiro, convertMap, toEvents} from '../scripts/convert.js';
import {EXAMPLES} from '../worker/examples.js';
import {startServer} from './boot.mjs';
const {at: baseUrl, KEY, dir, stop, restart} = await startServer(8787);
const bearer = {
  authorization: `Bearer ${KEY}`,
  'content-type': 'application/json',
};
const TODAY = core.getToday();
const check = async (name, fn) => {
  try {
    await fn();
    console.log('ok  ', name);
  } catch (e) {
    process.exitCode = 1;
    console.log('NG  ', name, '\n', e.stack);
  }
};
const api = async (path, body, headers = bearer) => {
  const r = await fetch(`${baseUrl}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body && JSON.stringify(body),
  });
  return {status: r.status, ...(await r.json())};
};
const connect = async (opt) => {
  const c = new Client({name: 'muse-test', version: '1'});
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), opt),
  );
  return c;
};
const call = async (c, name, args = {}) => {
  const r = await c.callTool({name, arguments: args});
  return {error: !!r.isError, text: r.content[0].text};
};
const seen = (t) => +/seen (\d+)/.exec(t)[1];
const note = (client, events, options = {}) =>
  call(client, 'look').then((l) =>
    call(client, 'change', {
      events,
      source: {type: 'mail', ref: '試験のメール'},
      certainty: 'record',
      happened: TODAY,
      seen: seen(l.text),
      ...options,
    }),
  );
let batchCount = 0;
const tap = (ops, batch = `test-${++batchCount}`) =>
  api('/add', {batch, ops, happened: core.getTimestamp()});
try {
  let client;
  await check('鍵が無い・違うと、読めも書けもしない', async () => {
    assert.equal((await api('/state', null, {})).status, 401);
    assert.equal(
      (await api('/add', {ops: []}, {authorization: 'Bearer x'})).status,
      401,
    );
    assert.equal(
      (await fetch(`${baseUrl}/mcp`, {method: 'POST', body: '{}'})).status,
      401,
    );
    await assert.rejects(
      connect({requestInit: {headers: {authorization: 'Bearer wrong'}}}),
    );
    const result = await fetch(baseUrl);
    assert.equal(result.status, 200);
    assert.ok(!(await result.text()).includes(KEY));
    assert.match(
      result.headers.get('content-security-policy'),
      /connect-src 'self'/,
    );
  });
  await check('移行: 1度だけ入り、返信済みは待ちに残らない', async () => {
    const mapItems = convertMap({
      nodes: [
        {
          id: 'w',
          title: '返事',
          kind: 'wait',
          who: '甲さん',
          touched: Date.now() - 9 * 864e5,
        },
        {
          id: 'v',
          title: '待つもの',
          kind: 'wait',
          who: '乙さん',
          touched: Date.now() - 8 * 864e5,
          x: 10,
          y: 20,
        },
      ],
      links: [],
    });
    const result = toEvents(mapItems, convertAiro(null), [], {
      'g-w': {day: TODAY, ref: 'Mainチャット'},
    });
    const body = {events: result.events, layout: {'g-v': {x: 10, y: 20}}};
    assert.equal((await api('/import', {...body, dry: true})).ok, true);
    assert.equal((await api('/state')).seq, 0);
    assert.equal((await api('/import', body)).ok, true);
    assert.equal((await api('/import', body)).ok, false);
    const snapshot = await api('/state');
    assert.equal(snapshot.events.length, result.events.length);
    assert.deepEqual(snapshot.layout, [{item: 'g-v', x: 10, y: 20}]);
  });
  await check('鍵をそのまま使ってつながり、道具は5つ', async () => {
    client = await connect({
      requestInit: {headers: {authorization: `Bearer ${KEY}`}},
    });
    assert.match(client.getInstructions(), /決めるのは本人/);
    assert.deepEqual(
      (await client.listTools()).tools.map((t) => t.name),
      ['look', 'add', 'change', 'undo', 'request'],
    );
    const text = (await call(client, 'look')).text;
    assert.match(text, /乙さん 8日 待つもの/);
    assert.ok(!/甲さん \d+日 返事/.test(text));
    const result = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {...bearer, accept: 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list'}),
    });
    assert.equal((await result.json()).result.tools.length, 5);
  });
  await check('道具の説明にある例は、どれもそのまま通る', async () => {
    const {tools} = await client.listTools();
    for (const {when, tool, args} of EXAMPLES) {
      const about = tools.find((t) => t.name === tool).description;
      assert.ok(about.includes(JSON.stringify(args)), when);
      const now = seen((await call(client, 'look')).text);
      const result = await call(
        client,
        tool,
        'seen' in args ? {...args, seen: now} : args,
      );
      assert.equal(result.error, false, `${when}\n${result.text}`);
    }
    const state = core.buildState((await api('/state')).events);
    const find = (title) => state.nodes.find((n) => n.title === title);
    assert.ok(find('申請書を書く').done && find('申請書を見てもらう').done);
    assert.equal(core.getTitle(state, find('本を返す').in), '大学');
    assert.ok(!find('牛乳を買う'));
    assert.equal(state.links.length, 2);
    // ほかの確かめに影響しないように、例で足したものを消す
    const made = state.nodes.filter((n) => !/返事|待つもの/.test(n.title));
    await tap(made.map((n) => ({kind: 'drop', item: n.id, data: {}})));
  });
  await check('Museが積み、試し、戻す', async () => {
    const events = [
      {what: 'make', item: 'a', title: '決める'},
      {what: 'make', item: 'b', title: '行く'},
      {what: 'link', item: 'a', to: 'b'},
      {what: 'maybe', item: 'b', spans: ['2027-12-28..']},
    ];
    assert.match(
      (await note(client, events, {try: true})).text,
      /保存していません/,
    );
    assert.ok(!(await call(client, 'look')).text.includes('決める'));
    const result = await note(client, events);
    assert.equal(result.error, false, result.text);
    assert.match(
      (await call(client, 'look')).text,
      /決める［[\w-]+］ 日付も印もない/,
    );
    assert.equal(
      (
        await note(client, [{what: 'done', item: '決める'}], {
          source: {type: 'mail', ref: ''},
        })
      ).error,
      true,
    );
    const done = await note(client, [{what: 'done', item: '決める'}]);
    const batch = /"(b[\w]+)"/.exec(done.text)[1];
    assert.equal((await call(client, 'undo', {batch})).error, false);
    assert.match((await call(client, 'undo', {batch})).text, /もう取り消して/);
    assert.match(
      (await call(client, 'look', {item: '決める'})).text,
      /終わった.*※打ち消した/,
    );
  });
  await check('本人とMuseが同時に積んでも、どちらも消えない', async () => {
    await tap([
      {
        kind: 'make',
        item: 'k1',
        data: {title: '画面で作った', in: null, kind: 'task'},
      },
    ]);
    const lastSeen = seen((await call(client, 'look')).text);
    const muse = (events, o = {}) =>
      call(client, 'change', {
        events,
        source: {type: 'chat', ref: 'x'},
        certainty: 'said',
        happened: TODAY,
        seen: lastSeen,
        ...o,
      });
    const all = await Promise.all(
      [...Array(10)].flatMap((_, i) => [
        tap([
          {
            kind: 'make',
            item: `s${i}`,
            data: {title: `画面${i}`, in: null, kind: 'task'},
          },
        ]),
        muse([{what: 'make', title: `ミューズ${i}`}]),
      ]),
    );
    assert.ok(all.every((r) => r.ok || r.error === false));
    const state = core.buildState((await api('/state')).events);
    for (let i = 0; i < 10; i++) {
      for (const t of [`画面${i}`, `ミューズ${i}`]) {
        assert.ok(
          state.nodes.some((n) => n.title === t),
          t,
        );
      }
    }
    await tap([{kind: 'by', item: 'k1', data: {day: '2027-12-01'}}]);
    const refused = await muse([{what: 'by', item: 'k1', day: '2027-12-09'}]);
    assert.equal(refused.error, true);
    assert.match(refused.text, /締切を12\/1にした/);
    assert.equal(
      (await muse([{what: 'owner', item: 'k1', who: '乙さん'}])).error,
      false,
    );
    await tap([{kind: 'top', item: 'k1', data: {yes: true}}]);
    assert.match((await call(client, 'undo')).text, /戻していません.*最優先/);
  });
  await check(
    '同じ変更が2度届いても1度だけ。画面はMuseや相手を名乗れない',
    async () => {
      const operation = [
        {kind: 'did', item: 'k1', data: {}, by: '甲さん', certainty: 'guess'},
      ];
      const first = await tap(operation, 'same-batch');
      const second = await tap(operation, 'same-batch');
      assert.deepEqual(first.events, second.events);
      assert.deepEqual(
        [
          first.events[0].by,
          first.events[0].certainty,
          first.events[0].source.type,
        ],
        ['本人', 'said', 'screen'],
      );
      assert.equal((await tap([{kind: 'done', item: 'nai'}])).ok, false);
      assert.equal((await api('/add', {batch: 'xxxxxx', ops: 'x'})).ok, false);
      assert.equal((await api('/import', {})).ok, false);
    },
  );
  await check(
    '返事が切れたつもりで、同じ変更を同時に5回送っても1度だけ積む',
    async () => {
      const lastSeen = seen((await call(client, 'look')).text);
      const args = {
        events: [{what: 'make', title: '送り直し'}],
        source: {type: 'chat', ref: 'x'},
        certainty: 'said',
        happened: TODAY,
        seen: lastSeen,
      };
      const all = await Promise.all(
        [...Array(5)].map(() => call(client, 'change', args)),
      );
      assert.ok(all.every((r) => !r.error));
      assert.equal((await api('/state')).seq, lastSeen + 1);
      const keyedRequest = {
        ...args,
        events: [{what: 'make', title: '番号付き'}],
        batch: 'muse-1',
      };
      await call(client, 'change', keyedRequest);
      assert.match(
        (await call(client, 'change', {...keyedRequest, seen: lastSeen + 2}))
          .text,
        /もう積んであります/,
      );
      assert.equal((await api('/state')).seq, lastSeen + 2);
      assert.match((await call(client, 'look', {part: 'week'})).text, /枠の外/);
    },
  );
  await check('続きだけを読める。配置は出来事にならない', async () => {
    const snapshot = await api('/state');
    await api('/layout', {
      items: {k1: {x: 5, y: 6}, 'bad id': {x: 1, y: 1}, k2: {x: 'a', y: 1}},
    });
    const text = await api(
      `/state?after=${snapshot.seq}&moved=${snapshot.moved}`,
    );
    assert.deepEqual(
      [text.events, text.layout],
      [[], [{item: 'k1', x: 5, y: 6}]],
    );
    assert.equal((await api('/state?after=99999')).reset, true);
    await api('/recall', {id: 'recall-1', ms: 5});
    assert.equal((await api('/recall')).list.length, 1);
  });
  await check(
    'Museが要望を出すと、作る側が読め、返事がMuseに届く。同じ要望は増えず、項目にも入らない',
    async () => {
      const seq = (await api('/state')).seq;
      const result = {
        title: '月で見たい',
        text: '今日と7日しかない。\n「時間規模で見れない」',
      };
      const first = await call(client, 'request', result);
      const id = /［([\w-]+)］/.exec(first.text)[1];
      assert.equal(first.error, false);
      assert.match(
        (await call(client, 'request', result)).text,
        /もう届いています/,
      );
      assert.equal(
        (await call(client, 'request', {title: 'だけ'})).error,
        true,
      );
      assert.equal((await api('/state')).seq, seq);
      const run = (...x) => {
        const p = spawnSync('node', ['scripts/requests.mjs', ...x], {
          encoding: 'utf8',
          env: {...process.env, REQUESTS_LOCAL: dir},
        });
        return p.stdout + p.stderr;
      };
      assert.match(run(), /題: 月で見たい\n今日と7日しかない。\n「時間規模/);
      assert.match(
        run('answer', id, 'done', '30日の枠を足した'),
        /手では書けません/,
      );
      assert.match(
        run('answer', id, 'wont', '今ある30日の枠で同じことができるため'),
        /返事を書きました/,
      );
      assert.match(
        (await call(client, 'request')).text,
        /月で見たい.*直さない.*今ある30日の枠/,
      );
      assert.match(run(), /ありません/);
    },
  );
  await check(
    'Museはリンクだけでつながり、リンクを作り直すと前のは切れて、記録は残る',
    async () => {
      const via = async (key) => {
        const m = new Client({name: 'link', version: '1'});
        await m.connect(
          new StreamableHTTPClientTransport(new URL(`${baseUrl}/m/${key}`)),
        );
        return m;
      };
      assert.match((await call(await via(KEY), 'look')).text, /seen/);
      for (const p of [
        '/m/',
        '/m/chigau',
        '/register',
        '/authorize',
        '/.well-known/oauth-protected-resource',
      ]) {
        assert.equal((await fetch(baseUrl + p)).status, 404, p);
      }
      const before = (await api('/state')).seq;
      const next = await restart('another-key-for-local-only-9876543210');
      await assert.rejects(via(KEY));
      assert.equal((await api('/state')).status, 401);
      assert.equal(
        (await api('/state', null, {authorization: `Bearer ${next}`})).seq,
        before,
      );
    },
  );
} finally {
  stop();
}
