// 本物の workerd と、スマホの幅のブラウザで、指の操作を通しで確かめる: npm run test:screen（Playwright が要る。実機の代わりにはならない）
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import * as core from '../web/core.js';
import {startServer} from './boot.mjs';
const {chromium, devices} = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const {at: baseUrl, KEY, stop} = await startServer(8788);
const browser = await chromium.launch();
const errors = [];
const api = async (p) =>
  (
    await fetch(`${baseUrl}/api${p}`, {
      headers: {authorization: `Bearer ${KEY}`},
    })
  ).json();
const check = async (name, fn) => {
  try {
    await fn();
    console.log('ok  ', name);
  } catch (e) {
    process.exitCode = 1;
    console.log('NG  ', name, '\n', e.stack.slice(0, 900));
  }
};
const open = async (opt) => {
  const c = await browser.newContext({
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    ...opt,
  });
  const p = await c.newPage();
  p.setDefaultTimeout(5000);
  p.on('pageerror', (e) => errors.push(e.message));
  return p;
};
const snap = (p, n) => shots && p.screenshot({path: `${shots}/${n}.png`});
try {
  const p = await open(devices['Pixel 7']);
  const cdp = await p.context().newCDPSession(p);
  const T = (type, ...touchPoints) =>
    cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
  const wait = (ms) => p.waitForTimeout(ms);
  const tap = async (x, y) => {
    await T('touchStart', {x, y});
    await T('touchEnd');
  };
  const twice = async (x, y) => {
    await tap(x, y);
    await wait(90);
    await tap(x, y);
    await wait(80);
  };
  const spot = async (sel, text) => {
    let b;
    for (let i = 0; !b && i < 10; i++) {
      b = await p
        .locator(sel, text ? {hasText: text} : {})
        .first()
        .boundingBox();
    }
    return {x: b.x + b.width / 2, y: b.y + b.height / 2};
  };
  const pull = async (a, b, hold = 0) => {
    await T('touchStart', a);
    await wait(hold);
    for (let i = 1; i <= 6; i++) {
      await T('touchMove', {
        x: a.x + ((b.x - a.x) * i) / 6,
        y: a.y + ((b.y - a.y) * i) / 6,
      });
    }
    await T('touchEnd');
    await wait(100);
  };
  const until = async (f, what) => {
    for (let i = 0; i < 30; i++) {
      if (await f()) {
        return;
      }
      await wait(100);
    }
    assert.fail(what);
  };
  const saved = async () => core.buildState((await api('/state')).events);
  await check('リンクを貼る欄があり、違えば断り、合えば開く', async () => {
    await p.goto(baseUrl, {waitUntil: 'domcontentloaded'});
    await p.waitForSelector('#f-key');
    await snap(p, 'key');
    await p.fill('#f-key', 'chigau-kagi-chigau-kagi');
    await p.click('#keyform button');
    await until(
      async () => /もう使えません/.test(await p.textContent('#toast')),
      '断らない',
    );
    await p.fill('#f-key', `${baseUrl}/#key=${KEY}`);
    await p.click('#keyform button');
    await until(async () => !(await p.isVisible('#side')), '開かない');
    await p.click('[data-tab=map]');
  });
  await check('ダブルタップした場所に項目が生え、名前を書ける', async () => {
    await twice(200, 280);
    assert.equal(await p.evaluate(() => document.activeElement.id), 'newname');
    await p.keyboard.type('一つ目');
    await p.keyboard.press('Enter');
    await wait(100);
    const s = await spot('.n', '一つ目');
    assert.ok(Math.hypot(s.x - 200, s.y - 280) < 4, JSON.stringify(s));
    await twice(200, 500);
    await p.keyboard.type('二つ目');
    await p.keyboard.press('Enter');
    await wait(100);
    await twice(90, 640);
    await p.keyboard.type('三つ目');
    await p.keyboard.press('Enter');
    await until(async () => (await saved()).nodes.length === 3, '保存されない');
    const n = (await saved()).nodes[0];
    assert.deepEqual([n.made.source.ref, n.made.by], ['画面操作', '本人']);
  });
  await check(
    '丸から線を引くと順番、線に条件、長押しで重ねると中に入る',
    async () => {
      const id = (await saved()).nodes.find((n) => n.title === '一つ目').id;
      await pull(
        await spot(`.dot[data-dot="${id}"]`),
        await spot('.n', '二つ目'),
      );
      await p.click('#toast button');
      await p.click('[data-a="cond:続ける"]');
      await until(
        async () => (await saved()).links[0]?.when === '続ける',
        '条件がない',
      );
      await p.click('#close');
      await wait(400);
      await pull(await spot('.n', '三つ目'), await spot('.n', '二つ目'), 450);
      await until(async () => {
        const s = await saved();
        return (
          s.nodes.find((n) => n.title === '三つ目').in ===
          s.nodes.find((n) => n.title === '二つ目').id
        );
      }, '中に入らない');
      await snap(p, 'map');
    },
  );
  const c = new Client({name: 't', version: '1'});
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {headers: {authorization: `Bearer ${KEY}`}},
    }),
  );
  const muse = async (events, o = {}) => {
    const t = (await c.callTool({name: 'look', arguments: {}})).content[0].text;
    const r = await c.callTool({
      name: 'change',
      arguments: {
        events,
        source: {
          type: 'mail',
          ref: '試験のメール「日程」',
          quote: '28日でお願いします',
        },
        certainty: 'record',
        happened: core.getToday(),
        seen: +/seen (\d+)/.exec(t)[1],
        ...o,
      },
    });
    assert.ok(!r.isError, r.content[0].text);
  };
  await check(
    'Museが積むと画面に届き、押すと最後の出来事と出典が見える',
    async () => {
      await muse([{what: 'by', item: '一つ目', day: '2027-12-28'}]);
      await muse([{what: 'owner', item: '一つ目', who: '甲さん'}], {
        certainty: 'guess',
      });
      await until(async () => {
        await p.evaluate(() =>
          document.dispatchEvent(new Event('visibilitychange')),
        );
        return /12\/28まで/.test(await p.textContent('#world'));
      }, '届かない');
      const s = await spot('.n', '一つ目');
      await tap(s.x, s.y);
      await wait(100);
      const t = await p.textContent('#body');
      assert.match(t, /締切を12\/28にした/);
      assert.match(t, /メール 試験のメール「日程」/);
      assert.match(t, /照合はしていません/);
      await snap(p, 'item');
      await p.click('[data-a^="yes:"]');
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === '一つ目').owner ===
          '甲さん',
        '「そう」が効かない',
      );
      await p.click('#close');
    },
  );
  await check(
    'つながらない間に置いたものは、つながったら送られ、開き直しても残る',
    async () => {
      await p.context().setOffline(true);
      await twice(300, 160);
      await p.keyboard.type('圏外で置いた');
      await p.keyboard.press('Enter');
      await until(
        async () => /つながったら送ります/.test(await p.textContent('#net')),
        '知らせない',
      );
      await p.context().setOffline(false);
      await until(
        async () =>
          (await saved()).nodes.some((n) => n.title === '圏外で置いた'),
        '送られない',
      );
      await p.reload({waitUntil: 'domcontentloaded'});
      await p.waitForSelector('#page .pick >> text=圏外で置いた');
      await p.click('[data-tab=map]');
      await p.waitForSelector('.n >> text=圏外で置いた');
    },
  );
  await check(
    '今日と7日の枠が開き、推測の項目に答えられ、締切の時刻を書ける',
    async () => {
      const near = core.addDays(core.getToday(), 3);
      await muse([
        {what: 'make', item: 'm1', title: '会議', owner: '本人'},
        {what: 'on', item: 'm1', day: `${core.getToday()}T16:00-17:00`},
        {what: 'make', item: 'm2', title: '休憩', kind: 'block'},
        {
          what: 'weekly',
          item: 'm2',
          week: '日月火水木金土',
          time: '16:30-16:45',
        },
      ]);
      await muse([{what: 'make', title: '推測の項目'}], {certainty: 'guess'});
      await until(async () => {
        await p.evaluate(() =>
          document.dispatchEvent(new Event('visibilitychange')),
        );
        return /休憩/.test(await p.textContent('#world'));
      }, '届かない');
      await p.click('[data-tab=plan]');
      assert.match(
        await p.textContent('#page'),
        /16:00-17:00会議予定.*重なり: 会議と休憩/s,
      );
      await snap(p, 'week');
      await p.click('[data-a="span:1"]');
      assert.match(await p.textContent('#page'), /重なり: 会議と休憩/);
      await snap(p, 'day');
      await p.click('.pick >> text=会議');
      await p.click('[data-f=edit] summary');
      await p.fill('#f-byt', '07:59');
      await p.fill('#f-by', near);
      await p.locator('#f-by').blur();
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === '会議').by ===
          `${near}T07:59`,
        '時刻が残らない',
      );
      await p.click('#close');
      await p.click('[data-tab=todo]');
      await p.click('[data-f=decide] summary');
      await p.click('[data-a^="yes:"]');
      await until(
        async () => (await saved()).nodes.some((n) => n.title === '推測の項目'),
        '「そう」で項目にならない',
      );
      await p.click('#b-set');
      for (let i = 0; i < 2; i++) {
        const s = await saved();
        await p.click('[data-a=undo]');
        await until(async () => (await saved()).seq > s.seq, '戻らない');
      }
      await p.reload({waitUntil: 'domcontentloaded'});
      await p.click('[data-tab=map]');
      await p.waitForSelector('.n');
    },
  );
  await check(
    '30日と締切までの1枚が開き、名前を1度押すと担当が揃い、ほかの人の番は分かれる',
    async () => {
      const d = (n) => core.addDays(core.getToday(), n);
      await muse([
        {what: 'make', item: 'q1', title: '遠い締切', owner: 'Taro'},
        {what: 'by', item: 'q1', day: d(65)},
        {what: 'make', item: 'q2', title: '動画', owner: '甲さん'},
        {what: 'by', item: 'q2', day: d(2)},
        {what: 'make', item: 'q3', title: '閉まる', kind: 'block'},
        {what: 'on', item: 'q3', days: [`${d(5)}..${d(12)}`]},
      ]);
      await until(async () => {
        await p.evaluate(() =>
          document.dispatchEvent(new Event('visibilitychange')),
        );
        return /遠い締切/.test(await p.textContent('#world'));
      }, '届かない');
      await p.click('[data-tab=todo]');
      await p.click('[data-a="me:Taro"]');
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === '遠い締切').owner ===
          '本人',
        '揃わない',
      );
      assert.match(await p.textContent('#page'), /ほかの人の番.*動画/s);
      await p.click('[data-tab=plan]');
      await p.click('[data-a="span:30"]');
      assert.ok(!/遠い締切2\//.test(await p.textContent('.axis')));
      await snap(p, 'month');
      await p.click('[data-a="shift:1"]');
      assert.match(await p.textContent('#page'), /今日へ/);
      await p.click('[data-a="span:0"]');
      assert.match(
        await p.textContent('.axis'),
        /遠い締切.*あと65日、使える日58日/,
      );
      await snap(p, 'until');
      assert.ok(
        await p.evaluate(
          () =>
            document.querySelector('#page').scrollWidth <=
            document.querySelector('#page').clientWidth,
        ),
      );
      const s = await saved();
      await p.click('#b-set');
      await p.click('[data-a=undo]');
      await until(async () => (await saved()).seq > s.seq, '戻らない');
      await p.click('#close');
      await p.click('[data-tab=map]');
    },
  );
  await check(
    '項目を開いた時、何に効くか分からない「別の日に起きたなら」の日付欄が出ない。終わったは今日で積まれる',
    async () => {
      const id = (await saved()).nodes.find((n) => n.title === '動画').id;
      await p.evaluate(
        (i) =>
          document
            .querySelector(`.n[data-id="${i}"]`)
            .dispatchEvent(
              new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
            ),
        id,
      );
      await p.waitForSelector('[data-a=done]');
      assert.ok(!/別の日に起きた/.test(await p.textContent('#body')));
      await p.click('[data-a=done]');
      await until(
        async () => core.findItem(await saved(), id).doneAt === core.getToday(),
        '今日で積まれない',
      );
      await p.click('#toast button');
      await until(
        async () => !core.findItem(await saved(), id).done,
        '戻らない',
      );
    },
  );
  await check(
    '実例: 項目を開き、最後の出来事のすぐ下にメモを書くと、開き直しても残る',
    async () => {
      const id = (await saved()).nodes.find((n) => n.title === '動画').id;
      const show = async () => {
        await p.evaluate(
          (i) =>
            document
              .querySelector(`.n[data-id="${i}"]`)
              .dispatchEvent(
                new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
              ),
          id,
        );
        await p.waitForSelector('#f-note');
      };
      await show();
      await p.fill('#f-note', '音が小さい\n先に3本だけ見る');
      await snap(p, 'note');
      await p.click('#close');
      await until(
        async () =>
          core.findItem(await saved(), id).note ===
          '音が小さい\n先に3本だけ見る',
        '残らない',
      );
      await p.reload({waitUntil: 'domcontentloaded'});
      await p.click('[data-tab=map]');
      await p.waitForSelector('.n');
      await show();
      assert.equal(
        await p.inputValue('#f-note'),
        '音が小さい\n先に3本だけ見る',
      );
      await p.click('#close');
      await p.click('#b-set');
      await p.click('[data-a=undo]');
      await p.click('#close');
      await until(
        async () => !core.findItem(await saved(), id).note,
        '戻らない',
      );
    },
  );
  await check(
    '設定から書き出せて、直前の操作を戻せる。この端末から消す時は、もう一度確かめる',
    async () => {
      await p.click('#b-set');
      await p.click('[data-f=files] summary');
      const [f] = await Promise.all([
        p.waitForEvent('download'),
        p.click('[data-a=o-json]'),
      ]);
      assert.match(f.suggestedFilename(), /\.json$/);
      await p.click('[data-a=undo]');
      await until(
        async () =>
          !(await saved()).nodes.some((n) => n.title === '圏外で置いた'),
        '戻らない',
      );
      await p.click('[data-f=bye] summary');
      await p.click('[data-a=forget]');
      assert.match(await p.textContent('#toast'), /消しますか/);
      assert.ok(
        await p.evaluate(
          () => localStorage.length > 0 && !document.querySelector('#f-key'),
        ),
      );
      await snap(p, 'set');
      await p.click('#close');
    },
  );
  await check(
    'リンクで開くだけで使え、鍵は住所には残らない。パソコンの幅でも開く',
    async () => {
      const q = await open({
        viewport: {width: 1280, height: 800},
        colorScheme: 'dark',
      });
      await q.goto(`${baseUrl}/#key=${KEY}`, {waitUntil: 'domcontentloaded'});
      await q.waitForSelector('#page .pick');
      assert.equal(q.url(), `${baseUrl}/`);
      await snap(q, 'wide');
      await q.click('[data-tab=plan]');
      await snap(q, 'wide-plan');
      await q.click('[data-tab=map]');
      await q.waitForSelector('.n');
      const cam = () =>
        q.evaluate(() => document.querySelector('#world').style.transform);
      const nums = (t) => t.match(/-?[\d.]+/g).map(Number);
      const a = nums(await cam());
      await q.mouse.move(500, 400);
      await q.mouse.wheel(30, 60);
      await until(
        async () => nums(await cam())[1] === a[1] - 60,
        '2本指で動かない',
      );
      const b = nums(await cam());
      assert.deepEqual([b[0], b[2]], [a[0] - 30, a[2]]);
      await q.keyboard.down('Control');
      await q.mouse.wheel(0, -40);
      await q.keyboard.up('Control');
      await until(
        async () => nums(await cam())[2] > a[2],
        'つまんでも大きくならない',
      );
      await snap(q, 'wide-map');
    },
  );
  // docs/04-acceptance.md の基準。項目60件、80文字の名前、悪意のある名前でも崩れないことを見る
  const inView = (sel) =>
    p.evaluate((x) => {
      const v = document.querySelector('#page').getBoundingClientRect();
      return [...document.querySelectorAll(x)]
        .map((e) => e.getBoundingClientRect())
        .every((b) => b.top >= v.top - 1 && b.bottom <= v.bottom + 1);
    }, sel);
  await check(
    '集中が続かない時: 開いてすぐ、60件あっても、今日やること・待っていること・決めることが1画面に入る',
    async () => {
      const d = (n) => core.addDays(core.getToday(), n);
      const long = '<img src=x onerror=alert(1)>とても長い名前'.padEnd(
        80,
        'あ',
      );
      const ev = [
        {what: 'make', item: 'w0', title: '学会の発表', owner: '本人'},
        {what: 'make', item: 'w1', title: '予稿', in: 'w0'},
      ];
      for (let i = 0; i < 40; i++) {
        ev.push(
          {
            what: 'make',
            item: `t${i}`,
            title: i ? `資料${i}を直す` : long,
            in: i % 3 ? 'w1' : 'w0',
          },
          ...(i < 6
            ? [{what: 'by', item: `t${i}`, day: d(0)}]
            : i < 12
              ? [{what: 'by', item: `t${i}`, day: d(i)}]
              : []),
        );
      }
      for (let i = 0; i < 9; i++) {
        ev.push({
          what: 'make',
          item: `u${i}`,
          title: `返事待ち${i}`,
          kind: 'wait',
          who: '乙さん',
          in: 'w0',
        });
      }
      await muse(ev);
      await muse(
        Array.from({length: 5}, (_, i) => ({what: 'make', title: `推測${i}`})),
        {certainty: 'guess'},
      );
      await p.reload({waitUntil: 'domcontentloaded'});
      await p.waitForSelector('#page .pick >> text=返事待ち0');
      await wait(300);
      await snap(p, 'todo');
      assert.deepEqual(await p.locator('.three h3').allTextContents(), [
        '今日やること',
        '待っていること',
        '決めること',
      ]);
      assert.ok(
        await inView(
          '.three h3, .three section > .pick, .three section > .last',
        ),
        'はみ出す',
      );
      assert.equal(
        await p
          .locator('.three section')
          .first()
          .locator(':scope > .pick')
          .count(),
        3,
      );
      assert.equal(await p.locator('#page img').count(), 0);
    },
  );
  await check(
    '追加できない時: どの画面からも、押す、書く、決定の3手で入る。中断される時: 書きかけが残る',
    async () => {
      for (const t of ['todo', 'project', 'plan', 'map']) {
        await p.click(`[data-tab=${t}]`);
        assert.ok(await p.isVisible('#b-add'));
      }
      await p.click('[data-tab=todo]');
      await p.click('#b-add');
      assert.equal(await p.evaluate(() => document.activeElement.id), 'a-name');
      await p.keyboard.type('書きかけ');
      await snap(p, 'add');
      await p.reload({waitUntil: 'domcontentloaded'});
      await p.waitForSelector('#page .pick');
      await p.click('#b-add');
      assert.equal(await p.inputValue('#a-name'), '書きかけ');
      await p.keyboard.press('Enter');
      await until(
        async () => (await saved()).nodes.some((n) => n.title === '書きかけ'),
        '入らない',
      );
      assert.match(await p.textContent('#toast'), /追加しました。戻す/);
      await p.click('#toast button');
      await until(
        async () => !(await saved()).nodes.some((n) => n.title === '書きかけ'),
        '戻らない',
      );
      await p.click('#b-add');
      assert.equal(await p.inputValue('#a-name'), '');
      await p.click('#close');
      await p.click('#page .pick >> text=資料1を直す');
      await p.fill('#f-note', '途中のメモ');
      await p.reload({waitUntil: 'domcontentloaded'});
      await p.click('#page .pick >> text=資料1を直す');
      assert.equal(await p.inputValue('#f-note'), '途中のメモ');
      await snap(p, 'item');
      await p.click('#close');
    },
  );
  await check(
    'プロジェクトは、どの段でも同じ3つの欄で見え、中へ1段ずつ入って戻れる',
    async () => {
      await p.click('[data-tab=project]');
      await snap(p, 'project');
      await p.click('.card >> text=学会の発表');
      assert.deepEqual(await p.locator('.three h3').allTextContents(), [
        '今日やること',
        '待っていること',
        '決めること',
      ]);
      await snap(p, 'project1');
      await p.click('.card >> text=予稿');
      assert.equal(await p.locator('.three h3').count(), 3);
      assert.match(await p.textContent('.way'), /プロジェクト›学会の発表/);
      await p.click('.way >> text=学会の発表');
      assert.match(await p.textContent('#page h2'), /学会の発表/);
    },
  );
  await check(
    '言葉を推測できない時: 押す所は言葉で書かれ、地図には見かたがある。押し間違える時: 縦44px以上',
    async () => {
      const words = async () =>
        (
          await p
            .locator('nav button, header button, #tools button')
            .allTextContents()
        ).map((t) => t.trim());
      for (const t of ['todo', 'project', 'plan']) {
        await p.click(`[data-tab=${t}]`);
        assert.ok(!/枠|見る前に/.test(await p.textContent('#page')), t);
        assert.deepEqual(
          await p.evaluate(() =>
            [...document.querySelectorAll('button, summary, input, select')]
              .filter(
                (e) =>
                  e.offsetParent && e.getBoundingClientRect().height < 43.5,
              )
              .map((e) => e.textContent),
          ),
          [],
          t,
        );
      }
      await p.click('[data-tab=map]');
      assert.deepEqual(
        (await words()).sort(),
        [
          '設定',
          '全体を見る',
          '見かた',
          'わたし',
          'プロジェクト',
          '予定',
          '地図',
          '＋ 追加',
        ].sort(),
      );
      assert.deepEqual(
        await p.evaluate(() => {
          const b = document.querySelector('#board').getBoundingClientRect();
          const over = [...document.querySelectorAll('nav button')].filter(
            (e) => {
              const r = document.createRange();
              r.selectNodeContents(e);
              return r.getBoundingClientRect().width > e.clientWidth;
            },
          );
          return [
            document.querySelector('#tools').getBoundingClientRect().bottom <=
              b.top + 1,
            over.map((e) => e.textContent),
          ];
        }),
        [true, []],
        '字か、ボタンが重なる',
      );
      await p.click('#fit');
      await wait(100);
      await snap(p, 'far');
      assert.ok(
        await p.evaluate(() =>
          [...document.querySelectorAll('.n b, .box b')].every(
            (e) =>
              parseFloat(getComputedStyle(e).fontSize) *
                new DOMMatrix(
                  getComputedStyle(document.querySelector('#world')).transform,
                ).a >=
              9.9,
          ),
        ),
        '読めない',
      );
      await p.click('#legend');
      assert.match(await p.textContent('#body'), /点線: ほかの人の番.*矢印/s);
      await snap(p, 'help');
      await p.click('#close');
    },
  );
  await check('幅360でも横にはみ出さず、画面に誤りは出ていない', async () => {
    await p.setViewportSize({width: 360, height: 700});
    for (const b of [
      '[data-tab=todo]',
      '[data-tab=project]',
      '[data-tab=plan]',
      '#b-add',
      '#b-set',
    ]) {
      await p.click(b);
      assert.ok(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            ['#body', '#page'].every(
              (x) =>
                document.querySelector(x).scrollWidth <=
                document.querySelector(x).clientWidth,
            ),
        ),
      );
    }
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  stop();
}
