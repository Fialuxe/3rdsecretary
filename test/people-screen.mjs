// 人の地図を、本物の workerd とブラウザで確かめる: node test/people-screen.mjs（ほかの画面の試験と同時に動かせる）
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as core from '../web/core.js';
import {startServer} from './boot.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const {at: baseUrl, KEY, stop} = await startServer(8793);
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
const make = (item, title, more = {}) => ({
  kind: 'make',
  item,
  data: {title, in: null, kind: 'task', owner: '本人', ...more},
});
try {
  await fetch(`${baseUrl}/api/add`, {
    method: 'POST',
    headers: {authorization: `Bearer ${KEY}`},
    body: JSON.stringify({
      batch: 'people-1',
      happened: core.getTimestamp(),
      ops: [
        make('read', '下書きを読んでもらう', {kind: 'wait', who: '甲さん'}),
        make('mail', '甲さんに図を送る'),
        {kind: 'by', item: 'mail', data: {day: day(3)}},
        make('room', '会場を押さえる', {owner: '乙山'}),
        {kind: 'by', item: 'room', data: {day: day(9)}},
        make('talk', '乙山と日程を決める'),
        make('sign', '契約書の返事', {kind: 'wait', who: '丙川'}),
        make('book', '本を返す'),
        make('rent', '家賃を払う'),
        {kind: 'by', item: 'rent', data: {day: day(5)}},
        ...Array.from({length: 7}, (_, i) =>
          make(`box${i}`, `箱${i + 1}を詰める`),
        ),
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
    await page.click('[data-tab=map]');
    await page.waitForSelector('.place');
    return page;
  };
  const snap = (page, n) =>
    shots &&
    page
      .waitForTimeout(250)
      .then(() => page.screenshot({path: `${shots}/${n}.png`}));
  const near = (page, name) =>
    page.locator(`.place[data-near="${name}"] [data-item] b`).allTextContents();
  const centerOf = async (locator) => {
    const box = await locator.boundingBox();
    return {x: box.x + box.width / 2, y: box.y + box.height / 2};
  };
  const phone = await open(
    {width: 360, height: 640},
    {hasTouch: true, isMobile: true},
  );
  await check(
    'だれが何に関わるか分からない時: 地図を開くと、人ごとに、近くへタスクと日付が出る。横にはみ出さない',
    async () => {
      await snap(phone, 'people');
      assert.deepEqual(
        await phone
          .locator('.place')
          .evaluateAll((all) => all.map((e) => e.dataset.near)),
        ['甲さん', '乙山', '丙川', '本人'],
      );
      assert.deepEqual(await near(phone, '甲さん'), [
        '甲さんに図を送る',
        '下書きを読んでもらう',
      ]);
      assert.match(
        await phone.innerText('.place[data-near="甲さん"]'),
        /わたしがやる1・相手の番1[^]*あと3日[^]*返事待ち0日/,
      );
      assert.match(
        await phone.innerText('.place[data-near="本人"]'),
        /ほか3件/,
      );
      assert.ok(
        await phone.evaluate(() => {
          const page = document.querySelector('#path');
          return (
            page.scrollWidth <= page.clientWidth &&
            document.querySelector('#map-tools').scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.place button')].every((e) => {
              const box = e.getBoundingClientRect();
              return (
                box.height >= 44 && box.left >= 0 && box.right <= innerWidth
              );
            })
          );
        }),
      );
      await phone.click('[data-open-place]');
      assert.equal((await near(phone, '本人')).length, 9);
    },
  );
  await check(
    'スマホで整理する時: 長く押すと人が全部上に並び、置いた人の近くへ移り、読み直しても残る',
    async () => {
      const cdp = await phone.context().newCDPSession(phone);
      const touch = (type, ...touchPoints) =>
        cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
      const task = phone.locator('.place [data-item=book]');
      await task.scrollIntoViewIfNeeded();
      const from = await centerOf(task);
      await touch('touchStart', from);
      await phone.waitForSelector('#drop-bar span');
      const to = await centerOf(phone.locator('#drop-bar [data-near="丙川"]'));
      await touch('touchMove', {x: from.x, y: from.y - 30});
      await touch('touchMove', to);
      await phone.waitForSelector('#drop-bar .is-target');
      await snap(phone, 'people-lift');
      await touch('touchEnd');
      await phone.waitForSelector('.place[data-near="丙川"] [data-item=book]');
      assert.match(await phone.innerText('#toast'), /丙川の近くに置いた/);
      assert.ok(!(await phone.isVisible('#panel.is-open')));
      assert.ok(!(await phone.isVisible('#drop-bar')));
      await phone.waitForTimeout(600);
      await phone.reload();
      await phone.click('[data-tab=map]');
      await phone.waitForSelector('.place[data-near="丙川"] [data-item=book]');
    },
  );
  await check(
    '指を動かせない時: 開いて人を選ぶだけでも移せる。返事待ちは、わたしには移さない',
    async () => {
      await phone.click('.place [data-item=book]');
      await phone.waitForSelector('#panel.is-open');
      await snap(phone, 'people-pick');
      await phone.click('[data-put-near="乙山"]');
      await phone.waitForSelector('.place[data-near="乙山"] [data-item=book]');
      await phone.click('[data-put-near="本人"]');
      await phone.waitForSelector('.place[data-near="本人"] [data-item=book]');
      await phone.click('#panel-close');
      await phone.click('.place [data-item=sign]');
      await phone.click('[data-put-near="本人"]');
      assert.match(await phone.innerText('#toast'), /待つ相手の近く/);
      await phone.click('#panel-close');
      assert.deepEqual(await near(phone, '丙川'), ['契約書の返事']);
    },
  );
  await check(
    '新しい人が出てきた時: 名前を足し、その人の＋から足したタスクは、その人の近くに出る',
    async () => {
      await phone.fill('#person-name', '丁さん');
      await phone.press('#person-name', 'Enter');
      await phone.click('.place[data-near="丁さん"] [data-add-near]');
      assert.match(await phone.innerText('#panel-body'), /丁さんの近くに置く/);
      await phone.fill('#add-name', 'お礼を書く');
      await phone.press('#add-name', 'Enter');
      await phone.waitForSelector('.place[data-near="丁さん"] [data-item]');
      assert.deepEqual(await near(phone, '丁さん'), ['お礼を書く']);
    },
  );
  await check('広い画面: マウスでも、人の場所へ直に置ける', async () => {
    const desktop = await open({width: 1280, height: 860});
    await snap(desktop, 'people-wide');
    const from = await centerOf(desktop.locator('.place [data-item=rent]'));
    await desktop.mouse.move(from.x, from.y);
    await desktop.mouse.down();
    await desktop.mouse.move(from.x + 20, from.y);
    const to = await centerOf(
      desktop.locator('.place[data-near="丙川"] .place-head'),
    );
    await desktop.mouse.move(to.x, to.y);
    await desktop.mouse.up();
    await desktop.waitForSelector('.place[data-near="丙川"] [data-item=rent]');
    const dark = await open({width: 360, height: 640}, {colorScheme: 'dark'});
    await snap(dark, 'people-dark');
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  stop();
}
