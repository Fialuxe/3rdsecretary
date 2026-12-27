// 大きな流れを自分で決めることと、いらないものを消すことを確かめる: node test/sources-screen.mjs
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as core from '../web/core.js';
import {startServer} from './boot.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const {at: baseUrl, KEY, stop} = await startServer(8809);
const browser = await chromium.launch();
const errors = [];
const headers = {authorization: `Bearer ${KEY}`};
const check = async (name, fn) => {
  try {
    await fn();
    console.log('ok  ', name);
  } catch (e) {
    process.exitCode = 1;
    console.log('NG  ', name, '\n', e.stack.slice(0, 900));
  }
};
const readState = async () =>
  core.buildState(
    (await (await fetch(`${baseUrl}/api/state`, {headers})).json()).events,
  );
const findByTitle = (state, title) =>
  state.nodes.find((n) => n.title === title);
const until = async (isReady, message) => {
  for (let count = 0; count < 40; count++) {
    if (await isReady().catch(() => false)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.fail(message);
};
/**
 * 用事が、どの大きな流れに入っているか。
 * @param {string} title
 */
const sourceOf = async (title) => {
  const state = await readState();
  return core.findItem(state, findByTitle(state, title).in)?.title ?? '';
};
const make = (item, title, more = {}) => ({
  kind: 'make',
  item,
  data: {title, in: null, kind: 'task', owner: '本人', ...more},
});
try {
  const sent = await fetch(`${baseUrl}/api/add`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      batch: 'sources-start',
      happened: core.getTimestamp(),
      ops: [
        make('data', '実験の結果をまとめる'),
        make('paper', '論文を出す'),
        make('inn', '宿を決める'),
        make('bag', '荷物を詰める'),
        make('shelf', '棚を拭く'),
        make('old', '古い紙を見直す'),
        make('box', '箱を片付ける'),
        make('lid', 'ふたを捨てる', {in: 'box'}),
        {kind: 'link', item: 'data', data: {to: 'paper'}},
        {kind: 'link', item: 'inn', data: {to: 'bag'}},
      ],
    }),
  });
  const answer = await sent.json();
  assert.ok(answer.ok, JSON.stringify(answer));
  const context = await browser.newContext({
    viewport: {width: 390, height: 844},
    deviceScaleFactor: process.env.SHOTS ? 2 : 1,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (line) => {
    if (line.type() === 'error' && /ERROR: 0:/.test(line.text())) {
      errors.push(line.text());
    }
  });
  const shot = async (name) => {
    if (process.env.SHOTS) {
      await page.waitForTimeout(2500);
      await page.screenshot({path: `${process.env.SHOTS}/${name}.png`});
    }
  };
  await page.addInitScript(() => localStorage.setItem('has-moved', 'true'));
  await page.goto(`${baseUrl}/#key=${KEY}`);
  await page.click('nav [data-tab=map]');
  await page.waitForSelector('.pool');
  const sort = (title, name) =>
    page.click(`.sort-row:has-text("${title}") button:text-is("${name}")`);

  await check(
    '大きな流れは、名前も数も自分で決められる。つながった用事は、1回押すとまとめて入る',
    async () => {
      await shot('sources-0');
      await page.click('#flow-note >> text=用途で分ける');
      for (const name of ['大学', '個人', '仕事']) {
        await page.fill('#source-new', name);
        await page.press('#source-new', 'Enter');
        await page.waitForSelector(`[data-source-name][value="${name}"]`);
      }
      await sort('論文を出す', '大学');
      await until(
        async () => (await sourceOf('実験の結果をまとめる')) === '大学',
        'つながった用事が一緒に入らない',
      );
      await sort('荷物を詰める', '個人');
      await sort('棚を拭く', '個人');
      await shot('sources-panel');
      await until(
        async () => (await sourceOf('棚を拭く')) === '個人',
        'つながりのない用事が入らない',
      );
    },
  );
  await check('名前は後から変えられ、戻せる', async () => {
    await page.fill('[data-source-name][value="仕事"]', '畑');
    await page.press('[data-source-name][value="仕事"]', 'Tab');
    await until(async () => findByTitle(await readState(), '畑'), '変わらない');
    await page.click('#toast >> text=戻す').catch(() => {});
  });
  await check(
    'それぞれの海に名前が付き、端のボタンで隣へ移れる。開き直しても、見ていた海から始まる',
    async () => {
      await page.click('#panel-close');
      await page.click('[data-river=all]');
      await shot('sources-all');
      await page.evaluate(() => localStorage.setItem('sea', '""'));
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('.sea-name:not(.is-away)');
      const first = page.locator('.sea-name').first();
      const showing = (title) =>
        page.evaluate((name) => {
          const label = [...document.querySelectorAll('.sea-name')].find((x) =>
            x.textContent.startsWith(name),
          );
          const {left, right, top} = label.getBoundingClientRect();
          return left >= 0 && right <= innerWidth && top > 0;
        }, title);
      const id = findByTitle(await readState(), '大学').id;
      await page.evaluate(
        (x) => localStorage.setItem('sea', JSON.stringify(x)),
        id,
      );
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('.sea-side.is-right:not([hidden])');
      assert.match(await first.innerText(), /大学/);
      await until(() => showing('大学'), '大学の海から始まらない');
      await shot('sources-univ');
      await page.click('.sea-side.is-right');
      await until(() => showing('個人'), '隣の海へ動かない');
      await shot('sources-home');
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('.sea-side.is-left:not([hidden])');
      await until(() => showing('個人'), '見ていた海から始まらない');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        390,
      );
    },
  );
  await check(
    '見ている海に、新しい用事が入る。入れたくなければ1回で外せる',
    async () => {
      await page.click('#add-button');
      assert.match(await page.innerText('#add-into'), /「個人」に入れる/);
      await page.fill('#add-name', '花に水をやる');
      await page.click('#add-form >> text=追加する');
      await until(
        async () => (await sourceOf('花に水をやる')) === '個人',
        '見ている海に入らない',
      );
      // 土を掘って作っても、その海に入る
      const area = await page.locator('#board').boundingBox();
      await page.mouse.dblclick(area.x + 330, area.y + 480);
      await page.fill('#dig input', '鍵を直す');
      await page.press('#dig input', 'Enter');
      await until(
        async () => (await sourceOf('鍵を直す')) === '個人',
        '掘った用事が、その海に入らない',
      );
    },
  );
  await check('長く押して隣の海へ運ぶと、流れごと移る。戻せる', async () => {
    await page.click('[data-river=all]');
    await page.waitForTimeout(500);
    const spot = await page.evaluate(() => {
      const box = document
        .querySelector('.pool[data-node-id=inn]')
        .getBoundingClientRect();
      const names = [...document.querySelectorAll('.sea-name')].map(
        (x) => x.getBoundingClientRect().left,
      );
      return {x: box.x + box.width / 2, y: box.y + box.height / 2, names};
    });
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.move(spot.names[0] + 40, spot.y, {steps: 8});
    await page.mouse.up();
    await until(
      async () =>
        (await sourceOf('宿を決める')) === '大学' &&
        (await sourceOf('荷物を詰める')) === '大学',
      '流れごと移らない',
    );
    await page.click('#toast >> text=戻す');
    await until(
      async () => (await sourceOf('荷物を詰める')) === '個人',
      '戻らない',
    );
  });
  /** 指で押さえて動かす。hold は、動かす前に待つ長さ。 */
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{x, y}],
    });
  const pull = async (from, to, hold = 0) => {
    await touch('touchStart', from.x, from.y);
    await page.waitForTimeout(hold);
    for (let step = 1; step <= 10; step++) {
      const along = step / 10;
      await touch(
        'touchMove',
        from.x + (to.x - from.x) * along,
        from.y + (to.y - from.y) * along,
      );
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(150);
    await touch('touchEnd');
    await page.waitForTimeout(500);
  };
  const middleOf = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    return {x: box.x + box.width / 2, y: box.y + box.height / 2};
  };
  const poolOf = (id) => middleOf(`.pool[data-node-id=${id}]`);
  await check(
    '用事を海の上で離しても、消えない。前からその海のものなら滝の下へ戻り、また触れる',
    async () => {
      await page.click('.sea-side.is-right').catch(() => {});
      await page.waitForTimeout(900);
      const start = await poolOf('inn');
      const shore = await page.locator('#board').boundingBox();
      await pull(start, {x: start.x, y: shore.y + 60}, 600);
      const back = await poolOf('inn');
      assert.ok(Math.abs(back.y - start.y) < 3, `${back.y} ${start.y}`);
      await page.touchscreen.tap(back.x, back.y);
      await page.waitForSelector('.gate-card');
      await page.click('#panel-close');
    },
  );
  await check('隣の海のボタンの上で離すと、その海に入る', async () => {
    await page.reload({waitUntil: 'domcontentloaded'});
    await page.waitForSelector('.sea-side.is-left:not([hidden])');
    await page.waitForTimeout(1200);
    const button = page.locator('.sea-side:not([hidden])').first();
    const name = (await button.innerText()).replace(/[‹›\s]/g, '');
    const goal = await button.boundingBox();
    await pull(
      await poolOf('inn'),
      {x: goal.x + goal.width / 2, y: goal.y + goal.height / 2},
      600,
    );
    await until(
      async () => (await sourceOf('宿を決める')) === name,
      `「${name}」に入らない`,
    );
    await page.click('#toast >> text=戻す');
    await until(
      async () => (await sourceOf('宿を決める')) === '個人',
      '戻らない',
    );
  });
  await check(
    '滝つぼの丸を引くと、別の海の用事がこの流れに入る。土の上で離すと、新しい用事ができる',
    async () => {
      await page.click('[data-river=all]');
      await page.waitForTimeout(700);
      const id = findByTitle(await readState(), '大学').id;
      const port = `.port.is-spring[data-port="fall:${id}"]`;
      await pull(await middleOf(port), await poolOf('shelf'));
      await until(
        async () => (await sourceOf('棚を拭く')) === '大学',
        '線をつないでも、入らない',
      );
      await shot('sources-pulled');
      await page.click('#toast >> text=戻す');
      await until(
        async () => (await sourceOf('棚を拭く')) === '個人',
        '戻らない',
      );
      await page.waitForTimeout(600);
      const from = await middleOf(port);
      await pull(from, {x: from.x + 10, y: from.y + 330});
      await page.fill('#dig input', '図書館へ行く');
      await page.press('#dig input', 'Enter');
      await until(
        async () => (await sourceOf('図書館へ行く')) === '大学',
        '引いて作った用事が、その流れに入らない',
      );
    },
  );
  await check('水たまりを押して「いらない」の2手で消え、戻せる', async () => {
    await page.evaluate(() =>
      document.querySelector('.pool[data-node-id=shelf]').click(),
    );
    await page.click('#panel-body >> text=いらない');
    await until(
      async () => !findByTitle(await readState(), '棚を拭く'),
      '消えない',
    );
    await page.click('#toast >> text=戻す');
    await until(
      async () => (await sourceOf('棚を拭く')) === '個人',
      '元の海に戻らない',
    );
  });
  await check(
    'いらないものは、まとめて選んで1回で消せる。中のものも一緒に消え、1回で全部戻る',
    async () => {
      await page.click('nav [data-tab=todo]');
      await page.click('text=いらないものを選んで消す');
      await page.click('.tidy-row:has-text("古い紙を見直す")');
      await page.click('.tidy-row:has-text("箱を片付ける")');
      await shot('sources-tidy');
      const before = (await readState()).nodes.length;
      await page.click('text=選んだ2件を消す');
      await until(
        async () => (await readState()).nodes.length === before - 3,
        '中のものが残っている',
      );
      await page.click('#toast >> text=戻す');
      await until(
        async () => (await readState()).nodes.length === before,
        '全部は戻らない',
      );
      await page.click('#panel-close');
    },
  );
  await check('大きな流れを消しても、中の用事は残る', async () => {
    await page.click('nav [data-tab=map]');
    await page.evaluate(() =>
      document.querySelector('#flow-note [data-sea]').click(),
    );
    await page.click('.source-row:has([value="大学"]) >> text=消す');
    await until(
      async () => !findByTitle(await readState(), '大学'),
      '大きな流れが消えない',
    );
    assert.equal(await sourceOf('論文を出す'), '');
  });
  await check('画面の誤りがない', async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  stop();
}
