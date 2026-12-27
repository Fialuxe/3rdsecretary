// 調子が悪い時の画面を、本物の workerd とブラウザで確かめる: node test/care-screen.mjs（screen.mjs と同時に動かせる）
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as core from '../web/core.js';
import {startServer} from './boot.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const {at: baseUrl, KEY, stop} = await startServer(8791);
const browser = await chromium.launch();
const errors = [];
const api = async (path, body) =>
  (
    await fetch(`${baseUrl}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {authorization: `Bearer ${KEY}`},
      body: body && JSON.stringify(body),
    })
  ).json();
const rpc = async (method, params) =>
  (
    await fetch(`${baseUrl}/m/${KEY}`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params}),
    })
  ).json();
const useTool = async (name, args = {}) =>
  (await rpc('tools/call', {name, arguments: args})).result.content[0].text;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('ok  ', name);
  } catch (e) {
    process.exitCode = 1;
    console.log('NG  ', name, '\n', e.stack.slice(0, 900));
  }
};
try {
  const day = core.getToday();
  await api('/add', {
    batch: 'first-batch',
    happened: core.getTimestamp(),
    ops: [
      {
        kind: 'make',
        item: 'a1',
        data: {title: '申請書を送る', in: null, kind: 'task'},
      },
      {kind: 'by', item: 'a1', data: {day}},
      {
        kind: 'make',
        item: 'a2',
        data: {title: '電話をかける', in: null, kind: 'task'},
      },
      {kind: 'by', item: 'a2', data: {day}},
      {
        kind: 'make',
        item: 'a3',
        data: {title: '本を返す', in: null, kind: 'task'},
      },
      {kind: 'make', item: 'a4', data: {title: '面談', in: null, kind: 'task'}},
      {kind: 'on', item: 'a4', data: {days: [`${day}T00:00-00:01`]}},
    ],
  });
  const context = await browser.newContext({
    viewport: {width: 360, height: 640},
    hasTouch: true,
    isMobile: true,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  const snap = (n) => shots && page.screenshot({path: `${shots}/${n}.png`});
  const until = async (f, what) => {
    for (let i = 0; i < 40; i++) {
      if (await f()) {
        return;
      }
      await page.waitForTimeout(100);
    }
    assert.fail(what);
  };
  const saved = async () => core.buildState((await api('/state')).events);
  const text = () => page.innerText('#page');
  await page.goto(`${baseUrl}/#key=${KEY}`, {waitUntil: 'domcontentloaded'});
  await page.waitForSelector('.three-columns');
  await check(
    '溢れている時: 一番上の1手で1件だけになる。しまった数が分かり、開き直しても続き、1手で戻る',
    async () => {
      await snap('normal');
      await page.click('text=1つずつ見る');
      await page.waitForSelector('.one');
      assert.equal(await page.locator('#page .item-row').count(), 0);
      assert.equal(await page.locator('.one h2').count(), 1);
      assert.match(
        await text(),
        /ほかに: 今日の分 2件、ほかにできること 1件。消えていません/,
      );
      await page.waitForTimeout(300);
      await snap('one');
      assert.ok(
        await page.evaluate(() => {
          const end = document.querySelector('nav').getBoundingClientRect().top;
          return [...document.querySelectorAll('.one button')].every(
            (e) =>
              e.getBoundingClientRect().height >= 44 &&
              e.getBoundingClientRect().bottom <= end,
          );
        }),
        'ボタンが1画面に入らない',
      );
      const first = await page.innerText('.one h2');
      assert.notEqual(first, '面談', 'もう終わった約束を先に出している');
      await page.click('text=ほかのものを見る');
      assert.notEqual(await page.innerText('.one h2'), first);
      const now = await page.innerText('.one h2');
      await page.click('.one >> text=明日にする');
      await until(
        async () =>
          (await saved()).nodes.find((n) => n.title === now).by ===
          core.addDays(day, 1),
        '明日にならない',
      );
      await until(async () => (await saved()).ease.on, '残らない');
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('.one');
      assert.match(await useTool('look'), /伝えるのは1件だけ/);
      // 見え方を切り替えても、「戻す」は直前の項目の変更を指したまま
      const readLast = async () => {
        await page.click('#settings-button');
        const shown = await page.innerText('#panel-body');
        await page.click('#panel-close');
        return shown.match(/最後にしたこと\s*(.+)/)?.[1];
      };
      const last = await readLast();
      assert.match(last, /締切/);
      await page.click('text=全部見る');
      await page.waitForSelector('.three-columns');
      assert.equal(await readLast(), last);
    },
  );
  await check(
    '自分で書いたか分からない時: Museが足したものは行で分かり、開くと誰が何を見て書いたかが出る。見た後は消える',
    async () => {
      const seen = +/seen (\d+)/.exec(await useTool('look'))[1];
      await useTool('change', {
        events: [
          {what: 'make', item: 'm', title: '会費を送る', owner: '本人'},
          {what: 'by', item: 'm', day},
        ],
        source: {type: 'mail', ref: '「会費」12/20 甲さん'},
        certainty: 'record',
        happened: day,
        seen,
      });
      await page.reload({waitUntil: 'domcontentloaded'});
      const row = page
        .locator('#page .item-row', {hasText: '会費を送る'})
        .first();
      await until(async () => (await row.count()) > 0, '届かない');
      if (!(await row.isVisible())) {
        await page.click('#page summary >> text=ほかに今できること');
      }
      assert.match(await row.innerText(), /Museが足した/);
      const mine = page.locator('#page .item-row', {hasText: '面談'}).first();
      assert.doesNotMatch(await mine.innerText(), /Museが/);
      await row.click();
      const origin = await page.innerText('.origin');
      assert.match(origin, /メールを読んで、Museが書きました/);
      assert.match(origin, /原文と同じかは、確かめていません/);
      assert.match(
        await page.textContent('#panel-body'),
        /「会費」12\/20 甲さん/,
      );
      await page.locator('.origin').scrollIntoViewIfNeeded();
      await snap('origin');
      await page.click('#panel-close');
      assert.doesNotMatch(await row.innerText(), /Museが足した/);
    },
  );
  await check(
    '調子が崩れかけた時: 前に書いた控えと電話がすぐ読める。病名は言わず、Museの道具には出ない',
    async () => {
      await page.click('#settings-button');
      await page.click('text=調子のメモを開く');
      await snap('care-empty');
      await page.fill('[data-care=who]', '姉 090-0000-0000');
      await page.fill('[data-care=signs]', 'ひみつのしるし');
      await page.click('text=書き終わった');
      assert.equal(
        await page.getAttribute('.care-text a', 'href'),
        'tel:09000000000',
      );
      assert.ok(!(await page.isVisible('[data-care=who]')));
      await page.click('#panel-body >> text=だいぶ違う');
      assert.match(
        await page.innerText('#panel-body'),
        /いつもと違うと、あなたが付けています/,
      );
      await snap('care');
      assert.ok(
        await page.evaluate(() => {
          const body = document.querySelector('#panel-body');
          return body.scrollWidth <= body.clientWidth;
        }),
      );
      await until(
        async () => (await api('/recall')).list.length === 2,
        'サーバーに残らない',
      );
      for (const args of [{}, {part: 'recent'}, {find: 'ひみつ'}]) {
        const said = await useTool('look', args);
        assert.doesNotMatch(
          said.replace('「ひみつ」 0件', ''),
          /ひみつ|だいぶ違う/,
        );
      }
      await page.click('#panel-close');
    },
  );
  await check(
    '圏外で開いた時: 画面も控えも出る。鍵の入った住所は写しに残らない',
    async () => {
      assert.ok(
        await page.evaluate(() =>
          Promise.race([
            navigator.serviceWorker.ready.then(() => true),
            new Promise((r) => setTimeout(() => r(false), 5000)),
          ]),
        ),
        '圏外の用意ができない',
      );
      await page.goto(`${baseUrl}/#key=${KEY}`);
      await page.reload();
      const kept = await page.evaluate(async () => {
        const urls = [];
        for (const name of await caches.keys()) {
          const cache = await caches.open(name);
          urls.push(...(await cache.keys()).map((r) => r.url));
        }
        return urls;
      });
      assert.ok(kept.length >= 7);
      assert.ok(
        !kept.some((u) => /key|\/api|\/m\//.test(u.replace(baseUrl, ''))),
      );
      await context.setOffline(true);
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.click('[data-tab=todo]');
      await page.waitForSelector('#page .item-row');
      await page.click('#settings-button');
      await page.click('text=調子のメモを開く');
      assert.match(await page.innerText('.care-text >> nth=0'), /姉/);
      await page.click('#panel-close');
      await context.setOffline(false);
    },
  );
  await check(
    '予定: 今がどこかが線で見え、1日は日付を1つだけ出す',
    async () => {
      await page.click('[data-tab=plan]');
      await page.click('text=1日');
      assert.match(await text(), /今 \d\d:\d\d/);
      assert.doesNotMatch(await text(), /〜/);
      await snap('day');
      await page.click('text=1か月');
      assert.doesNotMatch(await text(), /日過ぎ|あと0日/);
    },
  );
  await check(
    'この端末から消すと、控えもメモの書きかけも残らない',
    async () => {
      await page.click('#settings-button');
      await page.click('text=この端末で使うのをやめる');
      await page.click('text=この端末から消す');
      await page.click('#toast button');
      await page.waitForSelector('#key-input');
      assert.ok(
        !(
          await page.evaluate(() => JSON.stringify({...localStorage}))
        ).includes('姉'),
      );
      assert.deepEqual(errors, []);
    },
  );
} finally {
  await browser.close();
  stop();
}
