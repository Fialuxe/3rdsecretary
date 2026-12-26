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
    await page.waitForSelector('.person');
    return page;
  };
  const snap = (page, n) =>
    shots &&
    page
      .waitForTimeout(250)
      .then(() => page.screenshot({path: `${shots}/${n}.png`}));
  const near = (page, name) =>
    page.locator(`.node[data-near="${name}"] b`).allTextContents();
  const card = (page, id) => page.locator(`.node[data-node-id="${id}"]`);
  const person = (page, name) => page.locator(`.person[data-near="${name}"]`);
  const centerOf = async (locator) => {
    await locator.waitFor();
    // 探すのと測るのを1回で済ませる。間に描き直しが入ると、外れた札を測って 0 になる
    const spot = await locator.evaluateAll(([element]) => {
      const box = element.getBoundingClientRect();
      return {x: box.x + box.width / 2, y: box.y + box.height / 2};
    });
    assert.ok(spot.x || spot.y, '外れた札を測った');
    return spot;
  };
  // 2つの差。地図を動かしても変わらない
  const gapOf = async (first, second) => {
    const [a, b] = [await centerOf(first), await centerOf(second)];
    return [Math.round(b.x - a.x), Math.round(b.y - a.y)];
  };
  const countOverlaps = (page) =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('.person, .node')].map((e) =>
        e.getBoundingClientRect(),
      );
      return all.flatMap((a, i) =>
        all
          .slice(i + 1)
          .filter(
            (b) =>
              a.right > b.left &&
              b.right > a.left &&
              a.bottom > b.top &&
              b.bottom > a.top,
          ),
      ).length;
    });
  const phone = await open(
    {width: 360, height: 640},
    {hasTouch: true, isMobile: true},
  );
  const cdp = await phone.context().newCDPSession(phone);
  const touch = (type, ...touchPoints) =>
    cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
  // 長く押してから動かす
  const carry = async (from, to, shot) => {
    await touch('touchStart', from);
    await phone.waitForSelector('.is-dragging');
    await touch('touchMove', {
      x: (from.x + to.x) / 2,
      y: (from.y + to.y) / 2,
    });
    await touch('touchMove', to);
    if (shot) {
      await snap(phone, shot);
    }
    await touch('touchEnd');
    await phone.waitForTimeout(80);
  };
  await check(
    'だれが何に関わるか分からない時: 人が丸で出て、関わるタスクが近くに線でつながる。重ならない',
    async () => {
      await snap(phone, 'people');
      assert.deepEqual(await phone.locator('.person b').allTextContents(), [
        '甲さん',
        '乙山',
        '丙川',
        'わたし',
      ]);
      assert.deepEqual((await near(phone, '甲さん')).sort(), [
        '下書きを読んでもらう',
        '甲さんに図を送る',
      ]);
      assert.match(await card(phone, 'mail').innerText(), /あと3日/);
      assert.match(await card(phone, 'read').innerText(), /返事待ち0日/);
      assert.equal(await phone.locator('.near-line').count(), 14);
      assert.equal(await countOverlaps(phone), 0);
      assert.ok(
        await phone.evaluate(
          () => document.querySelector('#map-tools').scrollWidth <= innerWidth,
        ),
      );
      await phone.click('#fit-button');
      await snap(phone, 'people-whole');
    },
  );
  await check(
    '自由に置く時: 人を動かすと近くのタスクも付いてきて、置いた所に、読み直しても、ほかの端末でも残る',
    async () => {
      const mail = card(phone, 'mail');
      const before = await gapOf(person(phone, '甲さん'), mail);
      const other = await gapOf(person(phone, '乙山'), person(phone, '丙川'));
      const from = await centerOf(person(phone, '甲さん'));
      await carry(from, {x: from.x + 100, y: from.y + 4});
      const now = await centerOf(person(phone, '甲さん'));
      assert.ok(
        Math.hypot(now.x - from.x - 100, now.y - from.y - 4) < 3,
        JSON.stringify([from, now]),
      );
      assert.deepEqual(await gapOf(person(phone, '甲さん'), mail), before);
      assert.deepEqual(
        await gapOf(person(phone, '乙山'), person(phone, '丙川')),
        other,
      );
      // タスクだけを、同じ人の近くで動かす
      const start = await centerOf(mail);
      await carry(start, {x: start.x - 30, y: start.y - 24});
      const placed = await gapOf(person(phone, '甲さん'), mail);
      assert.notDeepEqual(placed, before);
      assert.ok((await near(phone, '甲さん')).includes('甲さんに図を送る'));
      const wide = await gapOf(person(phone, '甲さん'), person(phone, '乙山'));
      const isSame = (a, b, scale) =>
        assert.ok(
          a.every((v, k) => Math.abs(v * scale - b[k]) < 3),
          `${a} ${b}`,
        );
      await phone.waitForTimeout(500);
      const desktop = await open({width: 1280, height: 860});
      const scaleOf = async (page) =>
        (await person(page, '甲さん').boundingBox()).width;
      const scale = (await scaleOf(desktop)) / (await scaleOf(phone));
      isSame(
        placed,
        await gapOf(person(desktop, '甲さん'), card(desktop, 'mail')),
        scale,
      );
      isSame(
        wide,
        await gapOf(person(desktop, '甲さん'), person(desktop, '乙山')),
        scale,
      );
      await desktop.close();
    },
  );
  await check(
    '人ごとに整理する時: タスクをほかの人の近くに置くと、線が付け替わる。返事待ちは、わたしには移らない',
    async () => {
      await phone.click('#fit-button');
      const to = await centerOf(person(phone, '丙川'));
      const from = await centerOf(card(phone, 'room'));
      await carry(from, {x: to.x + 30, y: to.y + 40}, 'people-lift');
      assert.deepEqual((await near(phone, '丙川')).sort(), [
        '会場を押さえる',
        '契約書の返事',
      ]);
      assert.match(await phone.innerText('#toast'), /丙川の近くに置いた/);
      const placed = await centerOf(card(phone, 'room'));
      // 札や人の上に落としても、近くの空いた所にずれて、重ならない
      assert.ok(Math.hypot(placed.x - to.x, placed.y - to.y) < 120);
      assert.equal(await countOverlaps(phone), 0);
      assert.ok(!(await phone.isVisible('#panel.is-open')));
      await carry(
        await centerOf(card(phone, 'sign')),
        await centerOf(person(phone, '')),
      );
      assert.match(await phone.innerText('#toast'), /待つ相手の近く/);
      assert.ok((await near(phone, '丙川')).includes('契約書の返事'));
    },
  );
  await check('指を動かせない時: 開いて人を選ぶだけでも移せる', async () => {
    const spot = await centerOf(card(phone, 'talk'));
    await phone.touchscreen.tap(spot.x, spot.y);
    await phone.waitForSelector('#panel.is-open');
    await snap(phone, 'people-pick');
    await phone.click('[data-put-near="丙川"]');
    await phone.waitForSelector('.node[data-near="丙川"][data-node-id=talk]');
    await phone.click('#panel-close');
    // タスクがなくなっても、本人が外すまで、その人の場所は残る。題に名前があれば、点線が残る
    assert.match(await person(phone, '乙山').textContent(), /今はなし/);
    assert.ok((await phone.locator('.near-line.is-other').count()) >= 1);
  });
  await check(
    '新しい人が出てきた時: 名前を足すと、見えている所に出る。その人から足したタスクは近くに出る',
    async () => {
      await phone.click('#person-button');
      await phone.fill('#person-name', '丁さん');
      await phone.press('#person-name', 'Enter');
      const spot = await centerOf(person(phone, '丁さん'));
      assert.ok(
        spot.x > 0 && spot.x < 360 && spot.y > 100 && spot.y < 580,
        JSON.stringify(spot),
      );
      await phone.touchscreen.tap(spot.x, spot.y);
      await phone.click('text=近くにタスクを足す');
      assert.match(await phone.innerText('#panel-body'), /丁さんの近くに置く/);
      await phone.fill('#add-name', 'お礼を書く');
      await phone.press('#add-name', 'Enter');
      await phone.waitForSelector('.node[data-near="丁さん"]');
      assert.deepEqual(await near(phone, '丁さん'), ['お礼を書く']);
    },
  );
  await check('広い画面: マウスでも、人とタスクを動かせる', async () => {
    const desktop = await open({width: 1280, height: 860});
    await desktop.click('#fit-button');
    await snap(desktop, 'people-wide');
    const from = await centerOf(card(desktop, 'rent'));
    const to = await centerOf(person(desktop, '乙山'));
    await desktop.mouse.move(from.x, from.y);
    await desktop.mouse.down();
    await desktop.mouse.move(from.x + 20, from.y);
    await desktop.mouse.move(to.x + 50, to.y + 50);
    await desktop.mouse.up();
    await desktop.waitForSelector('.node[data-near="乙山"][data-node-id=rent]');
    await desktop.click('#person-button');
    await desktop.fill('#person-name', '戊田');
    await desktop.press('#person-name', 'Enter');
    await person(desktop, '戊田').press('Enter');
    await desktop.click('text=地図から外す');
    assert.equal(await person(desktop, '戊田').count(), 0);
    const dark = await open({width: 360, height: 640}, {colorScheme: 'dark'});
    await snap(dark, 'people-dark');
    assert.equal(await countOverlaps(dark), 0);
    assert.deepEqual(errors, []);
  });
} finally {
  await browser.close();
  stop();
}
