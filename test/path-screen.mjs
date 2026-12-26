// 道すじ（有向グラフ）を、本物の workerd とブラウザで確かめる: node test/path-screen.mjs（ほかの画面の試験と同時に動かせる）
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as core from '../web/core.js';
import {startServer} from './boot.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const {at: baseUrl, KEY, stop} = await startServer(8792);
const browser = await chromium.launch();
const errors = [];
const check = async (name, fn) => {
  try {
    await fn();
    console.log('ok  ', name);
  } catch (e) {
    process.exitCode = 1;
    console.log('NG  ', name, '\n', e.stack.slice(0, 900));
  }
};
const day = (n) => core.addDays(core.getToday(), n);
const make = (item, title, into = null, more = {}) => ({
  kind: 'make',
  item,
  data: {title, in: into, kind: 'task', owner: '本人', ...more},
});
const link = (item, to, when) => ({
  kind: 'link',
  item,
  data: {to, ...(when ? {when} : {})},
});
try {
  await fetch(`${baseUrl}/api/add`, {
    method: 'POST',
    headers: {authorization: `Bearer ${KEY}`},
    body: JSON.stringify({
      batch: 'path-1',
      happened: core.getTimestamp(),
      ops: [
        make('talk', '学会で発表する'),
        {kind: 'by', item: 'talk', data: {day: day(24)}},
        make('data', '実験の記録をまとめる', 'talk'),
        make('fig', '図を作る', 'talk'),
        make('draft', '予稿の下書き', 'talk'),
        make('check', '甲さんに読んでもらう', 'talk', {
          kind: 'wait',
          who: '甲さん',
        }),
        make('send', '予稿を出す', 'talk'),
        {kind: 'by', item: 'send', data: {day: day(9)}},
        make('slide', 'スライドを作る', 'talk'),
        make('trip', '旅費の申請', 'talk'),
        make('hotel', '宿を取る', 'talk'),
        make('room', '乙さんの返事', 'talk', {kind: 'wait', who: '乙さん'}),
        link('data', 'fig'),
        link('fig', 'draft'),
        link('draft', 'check'),
        link('check', 'send'),
        link('send', 'slide'),
        link('data', 'send'),
        link('trip', 'hotel'),
        link('room', 'hotel'),
        make('home', '引っ越しを終える'),
        ...Array.from({length: 12}, (_, i) =>
          make(`box${i}`, `箱${i + 1}を詰める`, 'home'),
        ),
        make('move', '来年の住まいを決める'),
        make('pick', '更新するか、引っ越すか', 'move'),
        make('renew', '大家さんに更新を伝える', 'move'),
        make('look', '部屋を探す', 'move'),
        make('sign', '契約する', 'move'),
        link('pick', 'renew', '更新する'),
        link('pick', 'look', '引っ越す'),
        link('look', 'sign'),
        make('solo', '本を返す'),
      ],
    }),
  });
  const open = async (viewport, options = {}) => {
    const context = await browser.newContext({
      viewport,
      locale: 'ja-JP',
      timezoneId: 'Asia/Tokyo',
      ...options,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${baseUrl}/#key=${KEY}`, {waitUntil: 'domcontentloaded'});
    await page.waitForSelector('#page .item-row');
    return page;
  };
  const phone = await open(
    {width: 360, height: 640},
    {hasTouch: true, isMobile: true},
  );
  const snap = (page, n) =>
    shots &&
    page
      .waitForTimeout(250)
      .then(() => page.screenshot({path: `${shots}/${n}.png`}));
  const boxOf = (page, title) =>
    page
      .locator('.stop', {hasText: title})
      .first()
      .evaluate((e) => ({
        x: e.offsetLeft,
        y: e.offsetTop,
        w: e.offsetWidth,
        h: e.offsetHeight,
      }));
  await check(
    '先が見えない時: 今できることから行き先まで、前のものが必ず上に来る。交差がなく、横にはみ出さない',
    async () => {
      await snap(phone, 'path-home');
      await phone.click('[data-tab=map]');
      await phone.click('[data-map-mode=path]');
      await phone.waitForSelector('.stop');
      await snap(phone, 'path');
      const before = [
        ['実験の記録', '図を作る'],
        ['図を作る', '予稿の下書き'],
        ['予稿の下書き', '甲さんに読んで'],
        ['甲さんに読んで', '予稿を出す'],
        ['予稿を出す', 'スライド'],
        ['スライド', '学会で発表する'],
        ['旅費の申請', '宿を取る'],
        ['宿を取る', '学会で発表する'],
      ];
      for (const [a, b] of before) {
        const [first, second] = [await boxOf(phone, a), await boxOf(phone, b)];
        assert.ok(first.y + first.h < second.y, `${a} → ${b}`);
      }
      assert.equal(
        await phone.getAttribute('.path-graph', 'data-crossings'),
        '0',
      );
      assert.ok(
        await phone.evaluate(() => {
          const page = document.querySelector('#path');
          const all = [...document.querySelectorAll('.stop')].map((e) =>
            e.getBoundingClientRect(),
          );
          return (
            page.scrollWidth <= page.clientWidth &&
            all.every((r) => r.left >= 0 && r.right <= innerWidth) &&
            all.every((r) => r.height >= 44) &&
            all.every((r, i) =>
              all
                .slice(i + 1)
                .every(
                  (q) =>
                    r.right <= q.left ||
                    q.right <= r.left ||
                    r.bottom <= q.top ||
                    q.bottom <= r.top,
                ),
            )
          );
        }),
        'はみ出すか、重なる',
      );
      assert.equal(
        await phone.evaluate(
          () =>
            [...document.querySelectorAll('.stop b')].filter(
              (e) => e.scrollHeight > e.clientHeight + 1,
            ).length,
        ),
        0,
        '名前が切れる',
      );
      await phone.evaluate(() =>
        document.querySelector('.stop.is-goal').scrollIntoView(false),
      );
      await snap(phone, 'path-end');
    },
  );
  await check(
    'どれが何に効くか分からない時: 1つ押すと、その前と先だけが濃く残る',
    async () => {
      await phone.click('.stop >> text=旅費の申請');
      await phone.waitForSelector('#panel.is-open');
      await snap(phone, 'path-pick');
      const lit = await phone.locator('.stop:not(.is-dim) b').allTextContents();
      assert.deepEqual(lit.sort(), [
        '学会で発表する',
        '宿を取る',
        '旅費の申請',
      ]);
      await phone.click('#panel-close');
      assert.equal(await phone.locator('.stop.is-dim').count(), 0);
    },
  );
  await check(
    '数が多い時: 同じ向きのものは3件と「ほか9件」にまとまり、1手で全部開く。つながりのないものは分かれる',
    async () => {
      await phone.click('[data-goal=home]');
      assert.equal(await phone.locator('.stop:not(.is-loose)').count(), 5);
      assert.match(await phone.innerText('.stop.more'), /ほか9件/);
      await snap(phone, 'path-more');
      await phone.click('.stop.more');
      assert.equal(await phone.locator('.stop:not(.is-loose)').count(), 13);
      assert.match(await phone.innerText('#path'), /つながりのないもの 1件/);
      await phone.click('[data-map-mode=free]');
      await phone.waitForSelector('.ridge, .node');
      await phone.click('[data-map-mode=path]');
      await phone.waitForSelector('.stop');
    },
  );
  await check(
    '分かれ道: 決める所に印が付き、どちらの道にも条件の言葉が出て、札に重ならない',
    async () => {
      await phone.click('[data-goal=move]');
      await snap(phone, 'path-choice');
      assert.match(await phone.innerText('.stop.is-choice'), /決める/);
      assert.deepEqual(
        (
          await phone.locator('.path-graph .link-label').allTextContents()
        ).sort(),
        ['引っ越す', '更新する'].sort(),
      );
      assert.ok(
        await phone.evaluate(() => {
          const rects = (sel) =>
            [...document.querySelectorAll(sel)].map((e) =>
              e.getBoundingClientRect(),
            );
          return rects('.path-graph .link-label').every((r) =>
            rects('.stop').every(
              (q) =>
                r.right <= q.left ||
                q.right <= r.left ||
                r.bottom <= q.top + 1 ||
                q.bottom <= r.top + 1,
            ),
          );
        }),
        '言葉が札に重なる',
      );
    },
  );
  await check('広い画面でも、道すじが中央に収まる', async () => {
    const desktop = await open({width: 1280, height: 860});
    await desktop.click('[data-tab=map]');
    await desktop.click('[data-map-mode=path]');
    await desktop.waitForSelector('.stop');
    await snap(desktop, 'path-wide');
    assert.equal(
      await desktop.getAttribute('.path-graph', 'data-crossings'),
      '0',
    );
    const dark = await open({width: 360, height: 640}, {colorScheme: 'dark'});
    await dark.click('[data-tab=map]');
    await dark.click('[data-map-mode=path]');
    await dark.waitForSelector('.stop');
    await snap(dark, 'path-dark');
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  stop();
}
