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
        {kind: 'link', item: 'room', data: {to: 'talk'}},
        make('list', '名簿を作る', {owner: '乙山'}),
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
  const add = async (batch, ops) => {
    const result = await fetch(`${baseUrl}/api/add`, {
      method: 'POST',
      headers: {authorization: `Bearer ${KEY}`},
      body: JSON.stringify({
        batch: `people-${batch}`,
        happened: core.getTimestamp(),
        ops,
      }),
    });
    assert.ok(result.ok, await result.text());
  };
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
    await page.click('[data-tab=people]');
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
    // 描き直しと重なると、外れた札を測って 0 になるので、測り直す
    for (let turn = 0; turn < 5; turn++) {
      await locator.waitFor();
      const spot = await locator.evaluateAll(([element]) => {
        const box = element?.getBoundingClientRect();
        return box && {x: box.x + box.width / 2, y: box.y + box.height / 2};
      });
      if (spot?.x || spot?.y) {
        return spot;
      }
    }
    throw new Error('測れない');
  };
  // 2つの差。地図を動かしても変わらない
  const gapOf = async (first, second) => {
    const [a, b] = [await centerOf(first), await centerOf(second)];
    // -0 を 0 にそろえる
    return [Math.round(b.x - a.x) + 0, Math.round(b.y - a.y) + 0];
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
    await phone.waitForSelector('.person.is-dragging, .node.is-dragging');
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
    'だれが何に関わるか分からない時: わたしが真ん中で、待っているものは相手寄り、わたしの番はわたし寄りに出る。その人がやるだけのことは出さない',
    async () => {
      await snap(phone, 'people');
      assert.deepEqual(
        (await phone.locator('.person b').allTextContents()).sort(),
        ['丙川', '乙山', '本人', '甲さん'],
      );
      // 何も押さなくても、全員と全部の札が、最初の画面に入る
      const board = await phone.locator('#board').boundingBox();
      for (const box of await phone
        .locator('.person, .node')
        .evaluateAll((all) =>
          all.map((e) => {
            const {left, right, top, bottom} = e.getBoundingClientRect();
            return {left, right, top, bottom};
          }),
        )) {
        assert.ok(
          box.left >= 0 &&
            box.right <= 360 &&
            box.top >= board.y &&
            box.bottom <= board.y + board.height,
          JSON.stringify(box),
        );
      }
      const [self, them, wait, mine] = await Promise.all(
        [
          person(phone, ''),
          person(phone, '甲さん'),
          card(phone, 'read'),
          card(phone, 'mail'),
        ].map(centerOf),
      );
      const reach = (spot) => Math.hypot(spot.x - self.x, spot.y - self.y);
      assert.ok(reach(mine) < reach(wait) && reach(wait) < reach(them));
      assert.equal(await card(phone, 'list').count(), 0);
      assert.match(
        await card(phone, 'mail').innerText(),
        /甲さんに図を送る\s+あと3日/,
      );
      // 場所や枠で分かることは書かない。読み上げには残す
      assert.doesNotMatch(
        await phone.innerText('#world'),
        /返事待ち|相手の番|今はなし/,
      );
      assert.match(
        await card(phone, 'read').getAttribute('aria-label'),
        /甲さん。待ち/,
      );
      assert.equal(await countOverlaps(phone), 0);
      assert.ok(
        await phone.evaluate(
          () => document.querySelector('#map-tools').scrollWidth <= innerWidth,
        ),
      );
      await phone.click('[data-tab=people]');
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
      // 隣の人に当たらない、空いた上へ
      await carry(from, {x: from.x + 4, y: from.y - 40});
      const now = await centerOf(person(phone, '甲さん'));
      assert.ok(
        Math.hypot(now.x - from.x - 4, now.y - from.y + 40) < 3,
        JSON.stringify([from, now]),
      );
      assert.deepEqual(await gapOf(person(phone, '甲さん'), mail), before);
      // 一度動かせたら、案内は消える。人も「戻す」で元の所へ戻る
      assert.match(await phone.innerText('#toast'), /動かした/);
      await phone.click('#toast button');
      const back = await centerOf(person(phone, '甲さん'));
      assert.ok(Math.hypot(back.x - from.x, back.y - from.y) < 2);
      await carry(from, {x: from.x + 4, y: from.y - 20});
      assert.deepEqual(
        await gapOf(person(phone, '乙山'), person(phone, '丙川')),
        other,
      );
      // タスクだけを、同じ人の近くで動かす
      const start = await centerOf(mail);
      await carry(start, {x: start.x - 24, y: start.y + 6});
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
      await phone.click('[data-tab=people]');
      const to = await centerOf(person(phone, '丙川'));
      const from = await centerOf(card(phone, 'room'));
      const home = await gapOf(person(phone, '乙山'), card(phone, 'room'));
      await carry(from, {x: to.x + 30, y: to.y + 40}, 'people-lift');
      await phone.click('#toast button');
      await phone.waitForSelector('.node[data-near="乙山"][data-node-id=room]');
      // 「戻す」で、相手だけでなく、場所も元に戻る
      assert.deepEqual(
        await gapOf(person(phone, '乙山'), card(phone, 'room')),
        home,
      );
      await carry(from, {x: to.x + 30, y: to.y + 40});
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
    assert.equal(await person(phone, '乙山').count(), 1);
    assert.ok((await phone.locator('.near-line.is-other').count()) >= 1);
  });
  await check(
    '人のことを思い出す時: 人を押すと、抱えていることと、この先ありそうなことが分かれて出る',
    async () => {
      await person(phone, '乙山').press('Enter');
      const text = await phone.innerText('#panel-body');
      assert.match(text, /乙山のタスク[\s\S]*名簿を作る/);
      await snap(phone, 'people-person');
      await phone.click('text=乙山に任せたタスクを足す');
      await phone.fill('#add-name', '鍵を受け取る');
      await phone.press('#add-name', 'Enter');
      await phone.waitForTimeout(300);
      if (await phone.isVisible('#panel-close')) {
        await phone.click('#panel-close');
      }
      await person(phone, '乙山').press('Enter');
      assert.match(await phone.innerText('#panel-body'), /鍵を受け取る/);
      await phone.click('#panel-close');
    },
  );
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
      await phone.click('text=丁さんとのタスクを足す');
      assert.match(await phone.innerText('#panel-body'), /丁さんとのこと/);
      await phone.fill('#add-name', 'お礼を書く');
      await phone.press('#add-name', 'Enter');
      await phone.waitForSelector('.node[data-near="丁さん"]');
      assert.deepEqual(await near(phone, '丁さん'), ['お礼を書く']);
    },
  );
  await check(
    '終わった時: 紙はひとりでに閉じ、地図は元の場所に戻る。今の番の人の池にだけ水がある',
    async () => {
      const own = await open({width: 390, height: 844}, {isMobile: true});
      assert.ok(!(await person(own, '').evaluate((e) => e.matches('.is-dry'))));
      assert.ok(
        !(await person(own, '甲さん').evaluate((e) => e.matches('.is-dry'))),
      );
      const start = await centerOf(person(own, ''));
      await card(own, 'rent').click();
      await own.click('#panel-body [data-action=done]');
      await own.waitForSelector('#panel:not(.is-open)', {state: 'attached'});
      await own.waitForTimeout(400);
      assert.equal(await card(own, 'rent').count(), 0);
      const end = await centerOf(person(own, ''));
      assert.ok(Math.hypot(end.x - start.x, end.y - start.y) < 60);
      await own.click('#toast button');
      await card(own, 'rent').waitFor();
      // 川と同じ向き: 上が今。今その番の人は、わたしより上にいる
      assert.ok((await centerOf(person(own, '甲さん'))).y < start.y);
      assert.ok(await own.locator('.lake-name').isVisible(), '「今」がない');
      await own.context().close();
    },
  );
  await check('広い画面: マウスでも、人とタスクを動かせる', async () => {
    const desktop = await open({width: 1280, height: 860});
    await desktop.click('[data-tab=people]');
    await snap(desktop, 'people-wide');
    const from = await centerOf(card(desktop, 'rent'));
    const to = await centerOf(person(desktop, '乙山'));
    await desktop.mouse.move(from.x, from.y);
    await desktop.mouse.down();
    await desktop.mouse.move(from.x + 20, from.y);
    await desktop.mouse.move(to.x, to.y);
    await desktop.mouse.up();
    await desktop.waitForSelector('.node[data-near="乙山"][data-node-id=rent]');
    await desktop.click('#person-button');
    await desktop.fill('#person-name', '戊田');
    await desktop.press('#person-name', 'Enter');
    // 地図が描き直されても、キーボードで選んでいた所は外れない
    await person(desktop, '戊田').focus();
    await person(desktop, '戊田').evaluate((e) => (e.dataset.isOld = '1'));
    await desktop.setViewportSize({width: 1270, height: 860});
    await desktop.waitForFunction(
      () => !document.querySelector('[data-is-old]'),
    );
    await desktop.keyboard.press('Enter');
    await desktop.click('text=地図から外す');
    assert.equal(await person(desktop, '戊田').count(), 0);
    const dark = await open({width: 360, height: 640}, {colorScheme: 'dark'});
    await snap(dark, 'people-dark');
    assert.equal(await countOverlaps(dark), 0);
    assert.deepEqual(errors, []);
  });
  await check(
    '担当が決まっていない時: 人の画面に「担当未定」があり、件数は「今日」と同じ。人の近くへ動かすと担当が決まる',
    async () => {
      await add('unset', [
        make('shoot', '撮影する', {owner: '未定'}),
        make('review', '初回の確認', {owner: '未定'}),
        {kind: 'link', item: 'mail', data: {to: 'review'}},
      ]);
      const page = await open({width: 1280, height: 860});
      const pond = person(page, '担当未定');
      assert.match(await pond.innerText(), /担当未定\s*2件/);
      assert.match(await pond.getAttribute('class'), /is-dry/);
      await snap(page, 'people-unset');
      await page.click('[data-tab=todo]');
      await page.waitForSelector('text=担当が決まっていない 2件');
      await page.click('[data-tab=people]');
      const from = await centerOf(card(page, 'shoot'));
      const to = await centerOf(person(page, '丙川'));
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 20, from.y);
      await page.mouse.move(to.x, to.y);
      await page.mouse.up();
      await page.waitForFunction(() =>
        /担当は丙川/.test(document.querySelector('#toast').innerText),
      );
      assert.match(await pond.innerText(), /1件/);
      await page.context().close();
    },
  );
  await check(
    '相手から受け取る時: 開き直しても、相手は滝の下に出て、水は相手からわたしへ下りる',
    async () => {
      await add('take', [
        make('video', '戊野の動画', {owner: '戊野'}),
        make('take', '戊野から引き継ぎ'),
        {kind: 'link', item: 'video', data: {to: 'take'}},
        {kind: 'done', item: 'video'},
      ]);
      const page = await open({width: 390, height: 844});
      const isAbove = async () => {
        const [from, to] = [
          await centerOf(person(page, '戊野')),
          await centerOf(person(page, '')),
        ];
        return from.y < to.y;
      };
      await page.waitForSelector('.person[data-near="戊野"]:not(.is-dry)');
      assert.ok(await isAbove(), '開いた時に下にいる');
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('.person[data-near="戊野"]:not(.is-dry)');
      assert.ok(await isAbove(), '開き直すと下にいる');
      await page.context().close();
    },
  );
  await check(
    '名前の書き方が混ざった時: 1か所で決めると、どの画面からも前の書き方が消え、1回で戻せる',
    async () => {
      await add('names', [
        make('film', '丁原の動画', {kind: 'wait', who: '丁原一郎'}),
        make('cut', '丁原一郎と編集'),
      ]);
      const page = await open({width: 390, height: 844});
      await page.locator('.person[data-near="丁原一郎"]').press('Enter');
      await page.click('[data-fold=same] summary');
      await page.fill('#person-show', '丁原');
      await page.press('#person-show', 'Tab');
      await page.waitForSelector('.person[data-near="丁原"]');
      await snap(page, 'people-names');
      const text = () => page.locator('#world').innerText();
      assert.doesNotMatch(await text(), /一郎/);
      await page.click('#panel-close');
      // 名だけでは当たらない。前の書き方の全部なら、揃えた名前で当たる
      await page.fill('#find', '一郎');
      assert.match(await page.locator('#found').innerText(), /ありません/);
      await page.fill('#find', '丁原一郎');
      await page.waitForSelector('#found .item-row');
      assert.doesNotMatch(await page.locator('#found').innerText(), /一郎/);
      await page.fill('#find', '');
      await page.click('#toast button');
      await page.waitForFunction(() =>
        /一郎/.test(document.querySelector('#world').innerText),
      );
      assert.deepEqual(errors, []);
      await page.context().close();
    },
  );
} finally {
  await browser.close();
  stop();
}
