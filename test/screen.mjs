// 本物の workerd と、スマホの幅のブラウザで、指の操作を通しで確かめる: npm run test:screen（Playwright が要る。実機の代わりにはならない）
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import * as core from '../web/core.js';
import {openView, startServer} from './boot.mjs';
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
const openFreeMap = async (target) => {
  await openView(target, 'free');
  await target.click('.levels >> text=項目');
};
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
  const context = await browser.newContext({
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    ...opt,
  });
  const newPage = await context.newPage();
  newPage.setDefaultTimeout(5000);
  newPage.on('pageerror', (e) => errors.push(e.message));
  return newPage;
};
const snap = (p, n) => shots && p.screenshot({path: `${shots}/${n}.png`});
try {
  const page = await open(devices['Pixel 7']);
  const cdp = await page.context().newCDPSession(page);
  const sendTouch = (type, ...touchPoints) =>
    cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
  const wait = (ms) => page.waitForTimeout(ms);
  const tap = async (x, y) => {
    await sendTouch('touchStart', {x, y});
    await sendTouch('touchEnd');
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
      b = await page
        .locator(sel, text ? {hasText: text} : {})
        .first()
        .boundingBox();
    }
    return {x: b.x + b.width / 2, y: b.y + b.height / 2};
  };
  const pull = async (from, to, hold = 0) => {
    await sendTouch('touchStart', from);
    await wait(hold);
    for (let i = 1; i <= 6; i++) {
      await sendTouch('touchMove', {
        x: from.x + ((to.x - from.x) * i) / 6,
        y: from.y + ((to.y - from.y) * i) / 6,
      });
    }
    await sendTouch('touchEnd');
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
  await check(
    '鍵がない時: Welcomeの画面にリンクを貼る欄だけがあり、違えば断る',
    async () => {
      await page.goto(baseUrl, {waitUntil: 'domcontentloaded'});
      await page.waitForSelector('#key-input');
      assert.match(await page.textContent('#welcome'), /Welcome!/);
      assert.ok(!(await page.isVisible('nav')));
      await snap(page, 'key');
      await page.fill('#key-input', 'chigau-kagi-chigau-kagi');
      await page.click('#welcome button.primary');
      await until(
        async () => /もう使えません/.test(await page.textContent('#toast')),
        '断らない',
      );
    },
  );
  await check(
    'はじめて開いた時: 名前、最初の1つ、Museの3つを順に聞く。閉じても続きから。終わると使え、もう出ない',
    async () => {
      const step = async (n) =>
        until(
          async () => (await page.textContent('#welcome')).includes(`${n} / 3`),
          `${n}つ目が出ない`,
        );
      await page.fill('#key-input', `${baseUrl}/#key=${KEY}`);
      await page.click('#welcome button.primary');
      await step(1);
      await snap(page, 'welcome1');
      await page.keyboard.type('甲野');
      await page.keyboard.press('Enter');
      await step(2);
      await page.keyboard.type('申請書を');
      await page.reload({waitUntil: 'domcontentloaded'});
      await step(2);
      assert.equal(await page.inputValue('#welcome input'), '申請書を');
      await page.fill('#welcome input', '申請書を送る');
      await snap(page, 'welcome2');
      await page.keyboard.press('Enter');
      await step(3);
      await page
        .context()
        .grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.click('#welcome [data-action=copy-muse-link]');
      await until(
        async () => /写しました/.test(await page.textContent('#toast')),
        '写せない',
      );
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        `${baseUrl}/m/${KEY}`,
      );
      await snap(page, 'welcome3');
      await page.click('#welcome button.primary');
      await page.waitForSelector('#page .item-row >> text=申請書を送る');
      assert.ok(!(await page.isVisible('#welcome')));
      const state = await saved();
      assert.equal(state.me.show, '甲野');
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.click('[data-tab=todo]');
      await page.waitForSelector('#page .item-row >> text=申請書を送る');
      assert.ok(!(await page.isVisible('#welcome')));
      // もう一度見られる。全部とばしても、何も積まない
      await page.click('#settings-button');
      await page.click('[data-fold=guide] summary');
      await page.click('[data-action=welcome]');
      await step(1);
      for (const n of [1, 2, 3]) {
        await step(n);
        if (n < 3) {
          await page.click('#welcome [data-action=skip]');
        }
      }
      await page.click('#welcome button.primary');
      assert.equal((await saved()).all.length, state.all.length);
      // 後の試験のために、積んだものを打ち消す
      await fetch(`${baseUrl}/api/add`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          batch: 'welcome-undo',
          happened: core.getTimestamp(),
          ops: state.all.map((e) => ({
            kind: 'void',
            item: e.item,
            data: {ids: [e.id]},
          })),
        }),
      });
      await until(
        async () => (await saved()).nodes.length === 0,
        '打ち消せない',
      );
      await page.reload({waitUntil: 'domcontentloaded'});
      await openFreeMap(page);
    },
  );
  await check('ダブルタップした場所に項目が生え、名前を書ける', async () => {
    await twice(200, 280);
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      'naming-input',
    );
    await page.keyboard.type('一つ目');
    await page.keyboard.press('Enter');
    await wait(100);
    const spotPoint = await spot('.node', '一つ目');
    assert.ok(
      Math.hypot(spotPoint.x - 200, spotPoint.y - 280) < 4,
      JSON.stringify(spotPoint),
    );
    await twice(200, 500);
    await page.keyboard.type('二つ目');
    await page.keyboard.press('Enter');
    await wait(100);
    await twice(90, 640);
    await page.keyboard.type('三つ目');
    await page.keyboard.press('Enter');
    await until(async () => (await saved()).nodes.length === 3, '保存されない');
    const node = (await saved()).nodes[0];
    assert.deepEqual(
      [node.made.source.ref, node.made.by],
      ['画面操作', '本人'],
    );
  });
  await check(
    '丸から線を引くと順番、線に条件、長押しで重ねると中に入る',
    async () => {
      const id = (await saved()).nodes.find((n) => n.title === '一つ目').id;
      await pull(
        await spot(`.port.is-out[data-port="${id}"]`),
        await spot('.node', '二つ目'),
      );
      await page.click('#toast button');
      await page.click('[data-action="condition:続ける"]');
      await until(
        async () => (await saved()).links[0]?.when === '続ける',
        '条件がない',
      );
      await page.click('#panel-close');
      await wait(400);
      await pull(
        await spot('.node', '三つ目'),
        await spot('.node', '二つ目'),
        450,
      );
      await until(async () => {
        const s = await saved();
        return (
          s.nodes.find((n) => n.title === '三つ目').in ===
          s.nodes.find((n) => n.title === '二つ目').id
        );
      }, '中に入らない');
      await snap(page, 'map');
    },
  );
  const client = new Client({name: 't', version: '1'});
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {headers: {authorization: `Bearer ${KEY}`}},
    }),
  );
  const muse = async (events, options = {}) => {
    const text = (await client.callTool({name: 'look', arguments: {}}))
      .content[0].text;
    const result = await client.callTool({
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
        seen: +/seen (\d+)/.exec(text)[1],
        ...options,
      },
    });
    assert.ok(!result.isError, result.content[0].text);
  };
  await check(
    'Museが積むと画面に届き、押すと最後の出来事と出典が見える',
    async () => {
      await muse([{what: 'by', item: '一つ目', day: '2027-12-28'}]);
      await muse([{what: 'owner', item: '一つ目', who: '甲さん'}], {
        certainty: 'guess',
      });
      await until(async () => {
        await page.evaluate(() =>
          document.dispatchEvent(new Event('visibilitychange')),
        );
        return /12\/28まで/.test(await page.textContent('#world'));
      }, '届かない');
      const spotPoint = await spot('.node', '一つ目');
      await tap(spotPoint.x, spotPoint.y);
      await wait(100);
      const text = await page.textContent('#panel-body');
      assert.match(text, /締切を12\/28にした/);
      assert.match(text, /メール[\s\S]*試験のメール「日程」/);
      assert.match(text, /照合はしていません/);
      await snap(page, 'item');
      await page.click('[data-action^="yes:"]');
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === '一つ目').owner ===
          '甲さん',
        '「そう」が効かない',
      );
      await page.click('#panel-close');
    },
  );
  await check(
    'つながらない間に置いたものは、つながったら送られ、開き直しても残る',
    async () => {
      await page.context().setOffline(true);
      await twice(300, 195);
      await page.keyboard.type('圏外で置いた');
      await page.keyboard.press('Enter');
      await until(
        async () =>
          /つながったら送ります/.test(
            await page.textContent('#connection-status'),
          ),
        '知らせない',
      );
      await page.context().setOffline(false);
      await until(
        async () =>
          (await saved()).nodes.some((n) => n.title === '圏外で置いた'),
        '送られない',
      );
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.click('[data-tab=todo]');
      await page.waitForSelector('#page .item-row >> text=圏外で置いた');
      await openFreeMap(page);
      await page.waitForSelector('.node >> text=圏外で置いた');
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
        await page.evaluate(() =>
          document.dispatchEvent(new Event('visibilitychange')),
        );
        return /休憩/.test(await page.textContent('#world'));
      }, '届かない');
      await page.click('[data-tab=plan]');
      assert.match(
        await page.textContent('#page'),
        /16:00-17:00会議予定.*重なり: 会議と休憩/s,
      );
      await snap(page, 'week');
      await page.click('[data-action="span:1"]');
      assert.match(await page.textContent('#page'), /重なり: 会議と休憩/);
      await snap(page, 'day');
      await page.click('.item-row >> text=会議');
      await page.click('[data-fold=edit] summary');
      await page.fill('#due-time', '07:59');
      await page.fill('#due-date', near);
      await page.locator('#due-date').blur();
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === '会議').by ===
          `${near}T07:59`,
        '時刻が残らない',
      );
      await page.click('#panel-close');
      await page.click('#ask-button');
      await page.click('[data-action^="ask-yes:"]');
      await until(
        async () => (await saved()).nodes.some((n) => n.title === '推測の項目'),
        '「そう」で項目にならない',
      );
      await page.click('#settings-button');
      for (let i = 0; i < 2; i++) {
        const s = await saved();
        await page.click('#toast button');
        await until(async () => (await saved()).seq > s.seq, '戻らない');
      }
      await page.reload({waitUntil: 'domcontentloaded'});
      await openFreeMap(page);
      await page.waitForSelector('.node');
    },
  );
  await check(
    '30日と締切までの1枚が開き、名前を設定に書くと担当が揃い、ほかの人の番は分かれる',
    async () => {
      const dayAfter = (n) => core.addDays(core.getToday(), n);
      await muse([
        {what: 'make', item: 'q1', title: '遠い締切', owner: 'Taro'},
        {what: 'by', item: 'q1', day: dayAfter(65)},
        {what: 'make', item: 'q2', title: '動画', owner: '甲さん'},
        {what: 'by', item: 'q2', day: dayAfter(2)},
        {what: 'make', item: 'q3', title: '閉まる', kind: 'block'},
        {what: 'on', item: 'q3', days: [`${dayAfter(5)}..${dayAfter(12)}`]},
      ]);
      await until(async () => {
        await page.evaluate(() =>
          document.dispatchEvent(new Event('visibilitychange')),
        );
        return /遠い締切/.test(await page.textContent('#world'));
      }, '届かない');
      await page.click('[data-tab=todo]');
      assert.ok(
        !/あなたの名前/.test(await page.textContent('#page')),
        '最初の画面で名前を聞かない',
      );
      await page.click('#settings-button');
      await page.click('details[data-fold=name] summary');
      await page.fill('#my-aliases', 'Taro');
      await page.locator('#my-aliases').blur();
      await page.click('#panel-close');
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === '遠い締切').owner ===
          '本人',
        '揃わない',
      );
      assert.match(await page.textContent('#page'), /ほかの人の番.*動画/s);
      await page.click('[data-tab=plan]');
      await page.click('[data-action="span:30"]');
      assert.ok(!/遠い締切2\//.test(await page.textContent('.timeline')));
      await snap(page, 'month');
      await page.click('[data-action="shift:1"]');
      assert.match(await page.textContent('#page'), /今日へ/);
      await page.click('[data-action="span:0"]');
      assert.match(
        await page.textContent('.timeline'),
        /遠い締切.*あと65日、使える日58日/,
      );
      await snap(page, 'until');
      assert.ok(
        await page.evaluate(
          () =>
            document.querySelector('#page').scrollWidth <=
            document.querySelector('#page').clientWidth,
        ),
      );
      const state = await saved();
      await page.click('#settings-button');
      await page.click('#toast button');
      await until(async () => (await saved()).seq > state.seq, '戻らない');
      await page.click('#panel-close');
      await openFreeMap(page);
    },
  );
  await check(
    '項目を開いた時、何に効くか分からない「別の日に起きたなら」の日付欄が出ない。終わったは今日で積まれる',
    async () => {
      const id = (await saved()).nodes.find((n) => n.title === '動画').id;
      await page.evaluate(
        (i) =>
          document
            .querySelector(`.node[data-node-id="${i}"]`)
            .dispatchEvent(
              new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
            ),
        id,
      );
      await page.waitForSelector('[data-action=done]');
      assert.ok(!/別の日に起きた/.test(await page.textContent('#panel-body')));
      await page.click('[data-action=done]');
      await until(
        async () => core.findItem(await saved(), id).doneAt === core.getToday(),
        '今日で積まれない',
      );
      await page.click('#toast button');
      await until(
        async () => !core.findItem(await saved(), id).done,
        '戻らない',
      );
    },
  );
  await check(
    '実例: 項目を開くと背景が日付順で最初に出て、書いた人が付く。画面からも足せて、「詳しく」の言葉は残っていない',
    async () => {
      const node = (await saved()).nodes.find((n) => n.title === '動画');
      const day = core.addDays(core.getToday(), -3);
      await muse([
        {
          what: 'why',
          item: '動画',
          text: '前の動画の音が小さいと分かった。対処のために撮り直す',
          happened: day,
        },
      ]);
      await page.reload({waitUntil: 'domcontentloaded'});
      await openFreeMap(page);
      await page.evaluate(
        (i) =>
          document
            .querySelector(`.node[data-node-id="${i}"]`)
            .dispatchEvent(
              new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
            ),
        node.id,
      );
      await page.waitForSelector('.background');
      await page.click('text=背景を足す');
      await page.fill('#why-text', 'マイクが届いた');
      await page.click('#why-form button');
      await page.waitForSelector('.background li:nth-child(2)');
      // 描き直しの途中で読まない
      await wait(400);
      const lines = await page.locator('.background li').allTextContents();
      assert.match(
        lines[0],
        new RegExp(`${core.formatFullDate(day)}\\s*前の動画の.*（Muse）`),
      );
      assert.match(lines[1], /マイクが届いた（.+）/);
      assert.ok(await page.isHidden('#why-form'), '欄が開いたまま');
      const [box, view] = await Promise.all([
        page.locator('.background li').nth(1).boundingBox(),
        page.locator('#panel-body').boundingBox(),
      ]);
      assert.ok(box.y >= view.y, '足した行が見えない');
      const top = (selector) =>
        page.$eval(selector, (e) => e.getBoundingClientRect().top);
      assert.ok((await top('.background')) < (await top('[data-fold=past]')));
      assert.doesNotMatch(await page.textContent('body'), /詳しく|くわしく/);
      await snap(page, 'background');
      await page.click('#panel-close');
      // 足した背景も「戻す」で消え、Museの分は残る
      await page.click('#settings-button');
      await page.click('#toast button');
      await page.click('#panel-close');
      await until(
        async () => (await saved()).whys.get(node.id)?.length === 1,
        '背景が戻らない',
      );
    },
  );
  await check(
    '実例: 項目を開き、最後の出来事のすぐ下にメモを書くと、開き直しても残る',
    async () => {
      const id = (await saved()).nodes.find((n) => n.title === '動画').id;
      const show = async () => {
        await page.evaluate(
          (i) =>
            document
              .querySelector(`.node[data-node-id="${i}"]`)
              .dispatchEvent(
                new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}),
              ),
          id,
        );
        await page.waitForSelector('#item-note');
      };
      await show();
      await page.fill('#item-note', '音が小さい\n先に3本だけ見る');
      await snap(page, 'note');
      await page.click('#panel-close');
      await until(
        async () =>
          core.findItem(await saved(), id).note ===
          '音が小さい\n先に3本だけ見る',
        '残らない',
      );
      await page.reload({waitUntil: 'domcontentloaded'});
      await openFreeMap(page);
      await page.waitForSelector('.node');
      await show();
      assert.equal(
        await page.inputValue('#item-note'),
        '音が小さい\n先に3本だけ見る',
      );
      await page.click('#panel-close');
      await page.click('#settings-button');
      await page.click('#toast button');
      await page.click('#panel-close');
      await until(
        async () => !core.findItem(await saved(), id).note,
        '戻らない',
      );
    },
  );
  await check(
    '設定から書き出せて、直前の操作を戻せる。この端末から消す時は、もう一度確かめる',
    async () => {
      await page.click('#settings-button');
      await page.click('[data-fold=files] summary');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.click('[data-action=export-json]'),
      ]);
      assert.match(download.suggestedFilename(), /\.json$/);
      await page.click('#toast button');
      await until(
        async () =>
          !(await saved()).nodes.some((n) => n.title === '圏外で置いた'),
        '戻らない',
      );
      await page.click('[data-fold=bye] summary');
      await page.click('[data-action=forget]');
      assert.match(await page.textContent('#toast'), /消しますか/);
      assert.ok(
        await page.evaluate(
          () =>
            localStorage.length > 0 && !document.querySelector('#key-input'),
        ),
      );
      await snap(page, 'set');
      await page.click('#panel-close');
    },
  );
  await check(
    'リンクで開くだけで使え、鍵は住所には残らない。パソコンの幅でも開く',
    async () => {
      const desktop = await open({
        viewport: {width: 1280, height: 800},
        colorScheme: 'dark',
      });
      await desktop.goto(`${baseUrl}/#key=${KEY}`, {
        waitUntil: 'domcontentloaded',
      });
      await desktop.waitForSelector('#page .item-row');
      assert.equal(desktop.url(), `${baseUrl}/`);
      await snap(desktop, 'wide');
      await desktop.click('[data-tab=plan]');
      await snap(desktop, 'wide-plan');
      await openFreeMap(desktop);
      await desktop.waitForSelector('.node');
      const cam = () =>
        desktop.evaluate(
          () => document.querySelector('#world').style.transform,
        );
      const nums = (t) => t.match(/-?[\d.]+/g).map(Number);
      const first = nums(await cam());
      await desktop.mouse.move(500, 400);
      await desktop.mouse.wheel(30, 60);
      await until(
        async () => nums(await cam())[1] === first[1] - 60,
        '2本指で動かない',
      );
      const second = nums(await cam());
      assert.deepEqual([second[0], second[2]], [first[0] - 30, first[2]]);
      await desktop.keyboard.down('Control');
      await desktop.mouse.wheel(0, -40);
      await desktop.keyboard.up('Control');
      await until(
        async () => nums(await cam())[2] > first[2],
        'つまんでも大きくならない',
      );
      await snap(desktop, 'wide-map');
    },
  );
  // docs/acceptance.md の基準。項目60件、80文字の名前、悪意のある名前でも崩れないことを見る
  const inView = (sel) =>
    page.evaluate((x) => {
      const v = document.querySelector('#page').getBoundingClientRect();
      return [...document.querySelectorAll(x)]
        .map((e) => e.getBoundingClientRect())
        .every((b) => b.top >= v.top - 1 && b.bottom <= v.bottom + 1);
    }, sel);
  await check(
    '集中が続かない時: 開いてすぐ、60件あっても、今日やること・待っていること・決めることが1画面に入る',
    async () => {
      const dayAfter = (n) => core.addDays(core.getToday(), n);
      const long = '<img src=x onerror=alert(1)>とても長い名前'.padEnd(
        80,
        'あ',
      );
      const events = [
        {what: 'make', item: 'w0', title: '学会の発表', owner: '本人'},
        {what: 'make', item: 'w1', title: '予稿', in: 'w0'},
      ];
      for (let index = 0; index < 40; index++) {
        events.push(
          {
            what: 'make',
            item: `t${index}`,
            title: index ? `資料${index}を直す` : long,
            in: index % 3 ? 'w1' : 'w0',
          },
          ...(index < 6
            ? [{what: 'by', item: `t${index}`, day: dayAfter(0)}]
            : index < 12
              ? [{what: 'by', item: `t${index}`, day: dayAfter(index)}]
              : []),
        );
      }
      for (let i = 0; i < 9; i++) {
        events.push({
          what: 'make',
          item: `u${i}`,
          title: `返事待ち${i}`,
          kind: 'wait',
          who: '乙さん',
          in: 'w0',
        });
      }
      await muse(events);
      await muse(
        Array.from({length: 5}, (_, i) => ({what: 'make', title: `推測${i}`})),
        {certainty: 'guess'},
      );
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.click('[data-tab=todo]');
      await page.waitForSelector('#page .item-row >> text=返事待ち0');
      await wait(300);
      await snap(page, 'todo');
      assert.deepEqual(
        await page.locator('.three-columns h3').allTextContents(),
        ['今日やること', '待っていること', '決めること'],
      );
      assert.match(await page.innerText('.ask-entry'), /確かめること 6件/);
      assert.ok(
        await inView(
          '.three-columns h3, .three-columns section > .item-row, .three-columns .check-row, .three-columns section > .highlight',
        ),
        'はみ出す',
      );
      assert.equal(
        await page
          .locator('.three-columns section')
          .first()
          .locator(':scope > .check-row')
          .count(),
        3,
      );
      assert.equal(await page.locator('#page img').count(), 0);
    },
  );
  await check(
    '追加できない時: どの画面からも、押す、書く、決定の3手で入る。中断される時: 書きかけが残る',
    async () => {
      for (const t of ['todo', 'map', 'plan', 'people']) {
        await page.click(`[data-tab=${t}]`);
        assert.ok(await page.isVisible('#add-button'));
      }
      await page.click('[data-tab=todo]');
      await page.click('#add-button');
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        'add-name',
      );
      await page.keyboard.type('書きかけ');
      await snap(page, 'add');
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('#page .item-row');
      await page.click('#add-button');
      assert.equal(await page.inputValue('#add-name'), '書きかけ');
      await page.keyboard.press('Enter');
      await until(
        async () => (await saved()).nodes.some((n) => n.title === '書きかけ'),
        '入らない',
      );
      assert.match(await page.textContent('#toast'), /追加しました/);
      await page.click('#toast button');
      await until(
        async () => !(await saved()).nodes.some((n) => n.title === '書きかけ'),
        '戻らない',
      );
      await page.click('#add-button');
      assert.equal(await page.inputValue('#add-name'), '');
      await page.click('#panel-close');
      await page.click('#page .item-row >> text=資料1を直す');
      await page.fill('#item-note', '途中のメモ');
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.click('#page .item-row >> text=資料1を直す');
      assert.equal(await page.inputValue('#item-note'), '途中のメモ');
      await snap(page, 'item');
      await page.click('#panel-close');
    },
  );
  await check(
    'プロジェクトは、どの段でも同じ3つの欄で見え、中へ1段ずつ入って戻れる',
    async () => {
      await openView(page, 'project');
      await snap(page, 'project');
      await page.click('.card >> text=学会の発表');
      assert.deepEqual(
        await page.locator('.three-columns h3').allTextContents(),
        ['今日やること', '待っていること'],
      );
      await snap(page, 'project1');
      await page.click('.card >> text=予稿');
      assert.equal(await page.locator('.three-columns h3').count(), 2);
      assert.match(
        await page.textContent('.breadcrumbs'),
        /プロジェクト›学会の発表/,
      );
      await page.click('.breadcrumbs >> text=学会の発表');
      assert.match(await page.textContent('#page h2'), /学会の発表/);
    },
  );
  await check(
    '言葉を推測できない時: 押す所は言葉で書かれ、地図には見かたがある。押し間違える時: 縦44px以上',
    async () => {
      const words = async () =>
        (
          await page
            .locator(
              'nav button, header button, #map-tools button, #add-button',
            )
            .allTextContents()
        ).map((t) => t.trim());
      for (const text of ['todo', 'project', 'plan']) {
        if (text === 'project') {
          await openView(page, text);
        } else {
          await page.click(`[data-tab=${text}]`);
        }
        assert.ok(!/枠|見る前に/.test(await page.textContent('#page')), text);
        assert.deepEqual(
          await page.evaluate(() =>
            [...document.querySelectorAll('button, summary, input, select')]
              .filter(
                (e) =>
                  e.offsetParent && e.getBoundingClientRect().height < 43.5,
              )
              .map((e) => e.textContent),
          ),
          [],
          text,
        );
      }
      await openFreeMap(page);
      assert.deepEqual(
        (await words()).sort(),
        [
          '設定',
          '使い方',
          '人',
          '順番',
          '人を足す',
          '確かめること6件',
          '全体',
          '今日',
          '予定',
          '川',
          '＋ 追加',
        ].sort(),
      );
      assert.deepEqual(
        await page.evaluate(() => {
          const second = document
            .querySelector('#board')
            .getBoundingClientRect();
          const over = [...document.querySelectorAll('nav button')].filter(
            (e) => {
              const r = document.createRange();
              r.selectNodeContents(e);
              return r.getBoundingClientRect().width > e.clientWidth;
            },
          );
          return [
            document.querySelector('#map-tools').getBoundingClientRect()
              .bottom <=
              second.top + 1,
            over.map((e) => e.textContent),
          ];
        }),
        [true, []],
        '字か、ボタンが重なる',
      );
      await page.click('.levels >> text=次にやること');
      await wait(100);
      await snap(page, 'far');
      assert.ok(
        await page.evaluate(() =>
          [...document.querySelectorAll('.group b, .group span')].every(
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
      await page.click('#legend-button');
      assert.match(
        await page.textContent('#panel-body'),
        /線を引いて、次の札.*点線: ほかの人の番/s,
      );
      await snap(page, 'help');
      await page.click('#panel-close');
    },
  );
  const phone = await open({viewport: {width: 360, height: 640}});
  /** 今日の欄の行。終えた行には ✓ が付く。 */
  const rows = () =>
    phone.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.three-columns section:first-child .check-row',
        ),
      ].map(
        (e) =>
          (e.classList.contains('is-done') ? '✓' : '') +
          e.querySelector('.item-row span').textContent,
      ),
    );
  const arrive = async (events, extra) => {
    await muse(events, extra);
    await phone.evaluate(() => dispatchEvent(new Event('online')));
    await wait(600);
  };
  const day = (n) => core.addDays(core.getToday(), n);
  const isPanelOpen = () => phone.isVisible('#panel.is-open');
  await phone.goto(`${baseUrl}/#key=${KEY}`);
  await phone.waitForSelector('.check-row');
  await wait(500);
  await check(
    'ためた時: 前の日付のものが溜まっても、今日の約束と今日の締切が先に出て、責める言葉がない',
    async () => {
      await arrive([
        ...Array.from({length: 6}, (_, i) => [
          {
            what: 'make',
            item: `late${i}`,
            title: `前のこと${i}`,
            owner: '本人',
          },
          {what: 'by', item: `late${i}`, day: day(-20 + i)},
        ]).flat(),
        {what: 'make', item: 'talk', title: '面談', owner: '本人'},
        {what: 'on', item: 'talk', days: [`${day(0)}T00:01-23:59`]},
      ]);
      const now = await rows();
      assert.equal(now[0], '面談');
      assert.ok(!now.some((x) => /前のこと/.test(x)), now.join());
      const text = await phone.innerText('#page');
      assert.ok(!/過ぎている/.test(text));
      assert.match(text, /ほかに今できること/);
      assert.ok(
        await phone.evaluate(() => {
          // 下の帯の裏に隠れたものは、見えていない
          const end = document
            .querySelector('#page')
            .getBoundingClientRect().bottom;
          return [...document.querySelectorAll('.three-columns h3')].every(
            (e) => e.getBoundingClientRect().bottom <= end,
          );
        }),
        '幅360、高さ640で、3つの見出しが見えない',
      );
      await snap(phone, 'small-today');
    },
  );
  await check(
    '一覧の丸を1度押すと終わる。行はずれず、続けて押しても取り消されず、戻せる。終わったものは後で見られる',
    async () => {
      const before = await rows();
      const mark = phone.locator('.check').nth(1);
      await mark.click();
      await mark.click();
      await wait(200);
      const after = await rows();
      assert.deepEqual(after.slice(0, 3), [
        before[0],
        `✓${before[1]}`,
        before[2],
      ]);
      assert.equal(after.length, 4);
      assert.match(await phone.innerText('#page'), /今日終わったもの \d+件/);
      await wait(700);
      await mark.click();
      await wait(200);
      assert.equal((await rows())[1], before[1]);
    },
  );
  await check(
    '予定で項目を開いて終えると、紙はひとりでに閉じ、同じ場所に終わった形で残る。丸でも終わり、どちらも戻せる',
    async () => {
      await phone.click('nav [data-tab=plan]');
      const line = phone.locator('#page .check-row').first();
      const title = await line.locator('.item-row span').first().innerText();
      const place = () =>
        phone
          .locator('#page .check-row', {hasText: title})
          .first()
          .evaluate((e) => Math.round(e.getBoundingClientRect().top));
      const top = await place();
      const size = await line.locator('.check').boundingBox();
      assert.ok(size.width >= 44 && size.height >= 44, '丸が小さい');
      await line.locator('.item-row').click();
      await phone.click('#panel-body [data-action=done]');
      await wait(300);
      assert.ok(!(await phone.isVisible('#panel.is-open')), '紙が開いたまま');
      assert.equal(await phone.getAttribute('body', 'data-tab'), 'plan');
      assert.ok(
        (await phone.locator('#page .is-done').first().innerText()).includes(
          title,
        ),
      );
      assert.ok(Math.abs((await place()) - top) < 4, '行がずれた');
      await phone.click('#toast button');
      await wait(300);
      assert.equal(await phone.locator('#page .is-done').count(), 0);
      await phone
        .locator('#page .check-row', {hasText: title})
        .first()
        .locator('.check')
        .click();
      await wait(300);
      assert.equal(await phone.locator('#page .is-done').count(), 1);
      await wait(700);
      await phone.locator('#page .is-done .check').click();
      await wait(300);
      assert.equal(await phone.locator('#page .is-done').count(), 0);
      await phone.click('nav [data-tab=todo]');
    },
  );
  await check(
    'Museが変えたことが行に出て、開くと前と今が見え、戻せる。見た後は消える',
    async () => {
      await arrive([{what: 'by', item: 't1', day: day(1)}], {
        source: {type: 'mail', ref: '試験', quote: '明日で'},
      });
      await phone.click('#page summary >> text=ほかに今できること');
      const row = phone
        .locator('#page .item-row', {hasText: '資料1を直す'})
        .first();
      assert.match(await row.innerText(), /Museが「.+」から変えた/);
      await row.click();
      assert.match(await phone.innerText('#panel-body'), /→.*「明日で」/s);
      await phone.click('#panel-body >> text=前に戻す');
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === '資料1を直す').by ===
          day(0),
        '戻らない',
      );
      await phone.click('#panel-close');
      await arrive([{what: 'by', item: 't2', day: day(1)}]);
      const other = phone
        .locator('#page .item-row', {hasText: '資料2を直す'})
        .first();
      await other.click();
      await phone.goBack();
      await wait(200);
      assert.ok(!/Museが/.test(await other.innerText()));
    },
  );
  await check(
    'Museが片付けて消えたものは上に出る。本人が言ったことなら出ない',
    async () => {
      await arrive([{what: 'done', item: 't3'}], {
        certainty: 'said',
        source: {type: 'chat', ref: '試験', quote: '資料3終わった'},
      });
      assert.equal(await phone.locator('#news-button').count(), 0);
      await arrive([{what: 'drop', item: 't4'}]);
      assert.match(await phone.innerText('#news-button'), /1件/);
      await phone.click('#news-button');
      await phone.click('text=まだ残す');
      await until(
        async () =>
          (await saved()).nodes.some((n) => n.title === '資料4を直す'),
        '残らない',
      );
      await phone.click('#panel-close');
      assert.equal(await phone.locator('#news-button').count(), 0);
    },
  );
  await check('戻るボタンは1段ずつ戻り、途中でアプリの外へ出ない', async () => {
    await openView(phone, 'project');
    await phone.click('.card >> text=学会の発表');
    await phone.click('#page [data-item]');
    assert.ok(await isPanelOpen());
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await phone.goBack();
      await wait(200);
      seen.push(
        `${await phone.evaluate(() => document.body.dataset.tab)} ${await phone.locator('.three-columns').count()} ${await isPanelOpen()}`,
      );
    }
    assert.deepEqual(seen, [
      'project 1 false',
      'project 0 false',
      'todo 1 false',
    ]);
  });
  await check(
    '今日は無理な時は「明日にする」、始められない時は「中に足す」、思いつきが多い時は「続けて追加」',
    async () => {
      const first = phone.locator('.check-row .item-row >> text=とても長い');
      const title = await first.first().textContent();
      await first.first().click();
      await phone.click('text=明日にする');
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === title).by === day(1),
        '延びない',
      );
      await phone.click('#toast button');
      await wait(300);
      await phone.locator('.check-row .item-row >> text=面談').click();
      await phone.click('text=中に足す');
      await phone.keyboard.type('最初の一歩');
      await phone.click('#add-form .primary');
      await phone.click('#add-button');
      for (const x of ['思いつき1', '思いつき2']) {
        await phone.keyboard.type(x);
        await phone.click('[name=more]');
      }
      await until(async () => {
        const {nodes} = await saved();
        return (
          nodes.find((n) => n.title === '最初の一歩')?.in ===
            nodes.find((n) => n.title === '面談').id &&
          nodes.some((n) => n.title === '思いつき2')
        );
      }, '入らない');
      await phone.click('#panel-close');
    },
  );
  await check(
    'どこにあるか忘れた時は探せる。引っぱらなくても、次にやることと入れ先を選べる',
    async () => {
      await openView(phone, 'project');
      await phone.fill('#find', '面談');
      await phone.click('#found .item-row');
      await phone.click('details[data-fold=edit] summary');
      await phone.selectOption('#item-next', {label: '思いつき1'});
      await wait(200);
      await phone.selectOption('#item-parent', {label: '学会の発表'});
      await until(async () => {
        const {nodes, links} = await saved();
        const get = (title) => nodes.find((n) => n.title === title);
        return (
          links.some((l) => l.from === get('面談').id) &&
          get('面談').in === get('学会の発表').id
        );
      }, 'つながらない');
      await phone.click('#panel-close');
    },
  );
  const setup = await fetch(`${baseUrl}/api/add`, {
    method: 'POST',
    headers: {authorization: `Bearer ${KEY}`},
    body: JSON.stringify({
      batch: 'forget-setup',
      happened: core.getTimestamp(),
      ops: [
        ...(await saved()).nodes.map((n) => ({
          kind: 'drop',
          item: n.id,
          data: {},
        })),
        ...[
          ['study', '企画', null, 'task'],
          ['idea1', '考え1', 'study', 'wish'],
          ['idea2', '考え2', 'study', 'wish'],
          ['tidy', '片付け', null, 'task'],
          ['tidy1', '棚を拭く', 'tidy', 'task'],
          ['tidy2', '紙を捨てる', 'tidy', 'task'],
          ['tidy3', '床を掃く', 'tidy', 'task'],
        ].map(([item, title, into, kind]) => ({
          kind: 'make',
          item,
          data: {title, in: into, kind, owner: '本人'},
        })),
        {kind: 'by', item: 'tidy2', data: {day: day(5)}},
      ],
    }),
  });
  assert.ok((await setup.clone().json()).ok !== false, await setup.text());
  const lost = await open({viewport: {width: 360, height: 640}});
  await lost.goto(`${baseUrl}/#key=${KEY}`);
  await lost.waitForSelector('#page .item-row >> text=紙を捨てる');
  const read = () => lost.innerText('#page');
  await check(
    '注意が逸れた時: 1件ずつ見ていて、何件目かが分かり、前のものに戻れる',
    async () => {
      await lost.click('text=1つずつ見る');
      const first = await lost.innerText('.one h2');
      assert.match(await read(), /3件中の1件目/);
      await lost.click('text=ほかのものを見る');
      assert.match(await read(), /3件中の2件目/);
      await lost.click('text=前のものへ');
      assert.equal(await lost.innerText('.one h2'), first);
      await lost.click('text=全部見る');
      await lost.waitForSelector('.three-columns');
    },
  );
  await check(
    '注意が逸れた時: 予定が空でも、今できることが3件あると言う。プロジェクトの札は、中の件数と締切を隠さない',
    async () => {
      await lost.click('[data-tab=plan]');
      await lost.click('[data-action="span:1"]');
      assert.match(await read(), /なし・今できる 3件/);
      await openView(lost, 'project');
      const card = (name) =>
        lost.innerText(`.card >> text=${name} >> xpath=..`);
      assert.match(await card('企画'), /中に2件/);
      assert.match(await card('企画'), /締切なし/);
      assert.match(await card('片付け'), /紙を捨てる/);
      await lost.click('.card >> text=企画');
      assert.match(await read(), /締切なし/);
    },
  );
  await check(
    '注意が逸れた時: ほかの画面を見て戻っても、見ていたプロジェクトのまま。もう一度押すと一覧に戻る',
    async () => {
      await lost.click('[data-tab=todo]');
      await openView(lost, 'project');
      assert.equal(await lost.innerText('#page h2'), '企画');
      await openView(lost, 'project');
      assert.equal(await lost.innerText('#page h2'), 'プロジェクト');
    },
  );
  await check(
    '注意が逸れた時: 追加の途中で離れても「わたし」に書きかけが出て、続きから書くか、消せる',
    async () => {
      await lost.click('[data-tab=todo]');
      await lost.click('#add-button');
      await lost.fill('#add-name', '窓を拭く');
      await lost.click('#panel-close');
      assert.match(await read(), /書きかけ.*窓を拭く/s);
      await lost.click('text=続きを書く');
      assert.equal(await lost.inputValue('#add-name'), '窓を拭く');
      await lost.click('text=書きかけを消す');
      assert.equal(await lost.inputValue('#add-name'), '');
      await lost.click('#panel-close');
      assert.ok(!/書きかけ/.test(await read()));
    },
  );
  await check(
    '思わぬ所に入る時: 「中に足す」を途中でやめても、次の追加は、どのプロジェクトにも入らない。選んだ時は、外せる形で見える',
    async () => {
      await lost.click('#page .item-row >> text=紙を捨てる');
      await lost.click('#panel-body >> text=中に足す');
      await lost.fill('#add-name', '途中でやめる');
      await lost.click('#panel-close');
      await lost.click('#add-button');
      assert.equal(await lost.inputValue('#add-place'), '');
      assert.equal(await lost.innerText('#add-into'), '');
      await lost.click('[data-fold=add-more] summary');
      await lost.selectOption('#add-place', {index: 1});
      assert.match(await lost.innerText('#add-into'), /」に入れる/);
      await lost.click('#add-into button');
      assert.equal(await lost.inputValue('#add-place'), '');
      assert.equal(await lost.innerText('#add-into'), '');
      await lost.click('text=書きかけを消す');
      await lost.click('#panel-close');
    },
  );
  await check(
    '間違って作った時: 紙の一番下の「消す」で消え、終わった扱いにならない。開き直した後でも、探すか設定から元の場所に戻せる',
    async () => {
      const shot = async (name) =>
        process.env.SHOTS &&
        lost.screenshot({path: `${process.env.SHOTS}/${name}.png`});
      const has = async (title) =>
        core
          .buildState((await api('/state')).events)
          .nodes.find((n) => n.title === title);
      await lost.click('#page .item-row >> text=棚を拭く');
      const button = lost.locator('#panel-body [data-action=drop]');
      assert.ok(await button.isVisible(), '折りたたみの中に隠れている');
      await button.scrollIntoViewIfNeeded();
      await shot('drop');
      await button.click();
      assert.match(
        await lost.innerText('#toast'),
        /「棚を拭く」を消しました。終わった扱いにはしていません/,
      );
      await until(async () => !(await has('棚を拭く')), '消えない');
      assert.ok(!/棚を拭く/.test(await lost.innerText('#page')));
      await lost.reload({waitUntil: 'domcontentloaded'});
      await lost.waitForSelector('#page .item-row >> text=紙を捨てる');
      assert.match(await lost.innerText('#toast'), /「棚を拭く」\s*消した/);
      await lost.fill('#find', '棚を');
      assert.match(await lost.innerText('#found'), /消したもの[\s\S]*棚を拭く/);
      await shot('drop-found');
      await lost.click('#found >> text=元に戻す');
      await until(
        async () => (await has('棚を拭く'))?.in === 'tidy',
        '元の場所に戻らない',
      );
      assert.equal((await has('棚を拭く')).done, false);
      // 中身がある時だけ、どうするかを聞く
      await lost.click('nav [data-tab=todo]');
      await lost.fill('#find', '片付け');
      await lost.click('#found .item-row >> text=片付け');
      await lost.click('#panel-body [data-action=drop]');
      assert.match(await lost.innerText('#panel-body'), /中に3件あります/);
      await shot('drop-inside');
      await lost.click('text=消さない');
      assert.ok(await has('片付け'));
      await lost.click('#panel-body [data-action=drop]');
      await lost.click('text=中身も一緒に消す');
      await until(
        async () => !(await has('片付け')) && !(await has('床を掃く')),
        '中身が残っている',
      );
      await lost.click('#settings-button');
      await lost.click('[data-fold=dropped] summary');
      assert.match(
        await lost.innerText('[data-fold=dropped]'),
        /片付け[\s\S]*中の3件も/,
      );
      await shot('drop-settings');
      await lost.click('[data-fold=dropped] >> text=元に戻す');
      await until(
        async () => (await has('床を掃く'))?.in === 'tidy',
        '中身が戻らない',
      );
      await lost.click('#panel-close');
      await lost.waitForSelector('#page .item-row >> text=紙を捨てる');
    },
  );
  await check(
    '注意が逸れた時: メモが保存されたか、直前に何をいつしたかが、言葉で分かる',
    async () => {
      await lost.click('#page .item-row >> text=紙を捨てる');
      await lost.fill('#item-note', '青い袋');
      assert.match(await lost.innerText('#note-state'), /まだ保存していません/);
      await lost.locator('#item-note').blur();
      await until(
        async () => /保存しました/.test(await lost.innerText('#note-state')),
        '保存の合図がない',
      );
      await lost.click('#panel-close');
      assert.match(
        await lost.innerText('#toast'),
        /^\d\d:\d\d\s*「紙を捨てる」/,
      );
    },
  );
  await check('幅360でも横にはみ出さず、画面に誤りは出ていない', async () => {
    await page.setViewportSize({width: 360, height: 700});
    for (const second of [
      '[data-tab=todo]',
      '[data-tab=map]',
      '[data-tab=plan]',
      '#add-button',
      '#settings-button',
    ]) {
      await page.click(second);
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            ['#panel-body', '#page'].every(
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
