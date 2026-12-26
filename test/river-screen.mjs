// 水路を、本物の workerd とブラウザで確かめる: node test/river-screen.mjs（ほかの画面の試験と同時に動かせる）
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import * as core from '../web/core.js';
import {startServer} from './boot.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const {at: baseUrl, KEY, stop} = await startServer(8803);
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
const make = (item, title, more = {}) => ({
  kind: 'make',
  item,
  data: {title, in: null, kind: 'task', owner: '本人', ...more},
});
const link = (item, to, when) => ({
  kind: 'link',
  item,
  data: {to, ...(when ? {when} : {})},
});
const readEvents = async () =>
  (
    await (
      await fetch(`${baseUrl}/api/state`, {
        headers: {authorization: `Bearer ${KEY}`},
      })
    ).json()
  ).events;
const open = async (options) => {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  // 水の計算式が読めない時は、ここに出る
  page.on('console', (line) => {
    if (line.type() === 'error' && /ERROR: 0:/.test(line.text())) {
      errors.push(line.text());
    }
  });
  await page.addInitScript(() => localStorage.setItem('has-moved', 'true'));
  await page.goto(`${baseUrl}/#key=${KEY}`);
  await page.click('[data-tab=map]');
  await page.click('[data-map-mode=river]');
  await page.waitForSelector('.pool');
  await page.waitForTimeout(600);
  return page;
};
const hasWater = async (page, id) =>
  (await countWater(page, await aroundPool(page, id))) > 0.6;
const phoneSize = {
  viewport: {width: 390, height: 844},
  hasTouch: true,
  isMobile: true,
};
/**
 * 画面に見えている水の青の割合。
 * @param {*} page
 * @param {{x: number, y: number, width: number, height: number}} clip
 * @return {!Promise<number>}
 */
const countWater = async (page, clip) => {
  const image = (await page.screenshot({clip})).toString('base64');
  return page.evaluate(async (text) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${text}`;
    await picture.decode();
    const copy = document.createElement('canvas');
    copy.width = picture.width;
    copy.height = picture.height;
    const pen = copy.getContext('2d');
    pen.drawImage(picture, 0, 0);
    const {data} = pen.getImageData(0, 0, copy.width, copy.height);
    let blue = 0;
    for (let index = 0; index < data.length; index += 4) {
      blue += data[index + 2] > data[index] + 20 ? 1 : 0;
    }
    return blue / (data.length / 4);
  }, image);
};
/**
 * 水の動きが終わって、条件が整うまで待つ。
 * @param {function(): !Promise<boolean>} isReady
 * @param {string} message
 */
const until = async (isReady, message) => {
  for (let count = 0; count < 40; count++) {
    if (await isReady().catch(() => false)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail(message);
};
const aroundPool = async (page, id) => {
  const pool = await page.locator(`.pool[data-node-id=${id}]`).boundingBox();
  return {
    x: pool.x + pool.width / 2 - 10,
    y: pool.y + pool.height / 2 - 10,
    width: 20,
    height: 20,
  };
};
try {
  await fetch(`${baseUrl}/api/add`, {
    method: 'POST',
    headers: {authorization: `Bearer ${KEY}`},
    body: JSON.stringify({
      batch: 'river-1',
      happened: core.getTimestamp(),
      ops: [
        make('fig', '図を作る'),
        make('draft', '予稿の下書き'),
        make('read', '読んでもらう', {kind: 'wait', who: '乙さん'}),
        make('form', '口頭かポスターか'),
        make('slide', 'スライドを作る'),
        make('poster', 'ポスターを刷る'),
        make('talk', '学会で発表する'),
        make('book', '本を返す'),
        link('fig', 'draft'),
        link('draft', 'read'),
        link('read', 'form'),
        link('form', 'slide', '口頭'),
        link('form', 'poster', 'ポスター'),
        link('slide', 'talk'),
        link('poster', 'talk'),
      ],
    }),
  });
  const phone = await open(phoneSize);
  const answer = async (id, action) => {
    await phone.locator(`.pool[data-node-id=${id}]`).tap();
    await phone.waitForTimeout(700);
    await phone.click(`[data-action="${action}"]`);
    await phone.waitForSelector('.gate-card.is-open');
    await phone.waitForTimeout(900);
  };

  await check('水のある所は青く、水が来ていない所は青くない', async () => {
    await until(() => hasWater(phone, 'fig'), '水が来ない');
    assert.ok(
      (await countWater(phone, await aroundPool(phone, 'draft'))) < 0.1,
    );
  });
  await check('流れは、滝から下へ動いて見える', async () => {
    const pool = await phone.locator('.pool[data-node-id=fig]').boundingBox();
    const shift = await phone.evaluate(
      async ({x, bottom}) => {
        const canvas = document.querySelector('#gates');
        const ratio = canvas.width / canvas.clientWidth;
        const top = canvas.getBoundingClientRect().top;
        const high = Math.round(70 * ratio);
        const wide = Math.round(50 * ratio);
        // 水たまりのすぐ上の川で、段ごとの筋の濃さを読む
        const read = () => {
          const {data} = canvas
            .getContext('2d')
            .getImageData(
              Math.round(x * ratio - wide / 2),
              Math.round((bottom - top) * ratio) - high,
              wide,
              high,
            );
          return Array.from({length: high}, (_, row) => {
            let sum = 0;
            for (let spot = 0; spot < wide; spot++) {
              sum += data[(row * wide + spot) * 4 + 3];
            }
            return sum;
          });
        };
        const nextFrame = () => new Promise(requestAnimationFrame);
        const reach = Math.round(14 * ratio);
        let total = 0;
        let before = read();
        for (let turn = 0; turn < 20; turn++) {
          await nextFrame();
          const now = read();
          let best = {gap: Infinity, move: 0};
          for (let move = -reach; move <= reach; move++) {
            let gap = 0;
            for (let row = reach; row < high - reach; row++) {
              gap += Math.abs(now[row] - before[row - move]);
            }
            if (gap < best.gap) {
              best = {gap, move};
            }
          }
          total += best.move / ratio;
          before = now;
        }
        return total;
      },
      {x: pool.x + pool.width / 2, bottom: pool.y},
    );
    assert.ok(shift > 15, `下へ動いた長さ: ${shift}`);
  });
  await check('聞くことは1つ。答えると、次の水たまりまで水が来る', async () => {
    await phone.locator('.pool[data-node-id=fig]').tap();
    await phone.waitForTimeout(700);
    assert.equal(await phone.locator('.gate-ask').count(), 1);
    assert.match(
      await phone.locator('#panel-body').innerText(),
      /「予稿の下書き」へ水が行く/,
    );
    await phone.click('[data-action=done]');
    await until(async () => {
      const paper = await phone.locator('#panel').boundingBox();
      const next = await aroundPool(phone, 'draft');
      return next.y + 10 < paper.y;
    }, '水が着く所が紙に隠れた');
    await until(() => hasWater(phone, 'draft'), '水が来ない');
  });
  await check('「戻す」で、水も戻る', async () => {
    await phone.click('#toast button');
    // 答える前の紙は背が高く、水たまりを隠す
    await phone.click('#panel-close');
    await until(
      async () =>
        (await countWater(phone, await aroundPool(phone, 'draft'))) < 0.1,
      '水が戻らない',
    );
    assert.equal((await readEvents()).at(-1).kind, 'void');
  });
  await check('分かれ道と相手の返事も、その場で答えられる', async () => {
    await answer('fig', 'done');
    await answer('draft', 'done');
    await answer('read', 'reply');
    await answer('form', 'decide:口頭');
    await phone.waitForTimeout(500);
    const kinds = (await readEvents()).slice(-4).map((e) => e.kind);
    assert.deepEqual(kinds, ['done', 'done', 'reply', 'decide']);
    assert.match(
      await phone
        .locator('.pool[data-node-id=poster]')
        .getAttribute('aria-label'),
      /通らない/,
    );
    await phone.click('#panel-close');
  });
  await check(
    '名前は重ならず、押す所は44px以上、横にはみ出さない',
    async () => {
      await phone.click('[data-river=all]');
      await phone.waitForTimeout(600);
      const {names, sizes, wide} = await phone.evaluate(() => ({
        names: [
          ...document.querySelectorAll('.pool:not(.is-nameless) span'),
        ].map((e) => e.getBoundingClientRect().toJSON()),
        sizes: [...document.querySelectorAll('.pool, .river-bar button')].map(
          (e) => e.getBoundingClientRect().height,
        ),
        wide: document.documentElement.scrollWidth,
      }));
      assert.ok(names.length > 1);
      names.forEach((one, index) => {
        for (const other of names.slice(index + 1)) {
          assert.ok(
            one.right <= other.left ||
              other.right <= one.left ||
              one.bottom <= other.top ||
              other.bottom <= one.top,
            JSON.stringify([one, other]),
          );
        }
      });
      assert.ok(Math.min(...sizes) >= 43.5, `${Math.min(...sizes)}`);
      assert.equal(wide, 390);
    },
  );
  if (shots) {
    await phone.screenshot({path: `${shots}/river-phone.png`});
  }

  const desktop = await open({viewport: {width: 1280, height: 800}});
  await check('空いた所を2回押すと、そこに用事ができる', async () => {
    const board = await desktop.locator('#board').boundingBox();
    const [x, y] = [board.x + board.width - 260, board.y + 420];
    await desktop.mouse.dblclick(x, y);
    await desktop.fill('#naming-input', '宿を取る');
    await desktop.keyboard.press('Enter');
    await desktop.waitForTimeout(900);
    const pool = desktop.locator('.pool', {hasText: '宿を取る'});
    assert.equal(await pool.count(), 1);
  });
  await check(
    '引いて動かした水たまりは、開き直しても同じ所にある',
    async () => {
      const pool = desktop.locator('.pool[data-node-id=book]');
      const read = () =>
        desktop.evaluate(
          async (key) =>
            (
              await (
                await fetch('api/state', {headers: {authorization: key}})
              ).json()
            ).layout.filter((l) => l.item.startsWith('river-')).length,
          `Bearer ${KEY}`,
        );
      const before = await read();
      const box = await pool.boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await desktop.mouse.move(x, y);
      await desktop.mouse.down();
      await desktop.mouse.move(x + 30, y + 60, {steps: 4});
      await desktop.mouse.move(x + 60, y + 90, {steps: 4});
      await desktop.mouse.up();
      await desktop.waitForTimeout(900);
      const after = await pool.boundingBox();
      assert.ok(Math.abs(after.x - box.x - 60) < 4, `${after.x - box.x}`);
      assert.ok(Math.abs(after.y - box.y - 90) < 4, `${after.y - box.y}`);
      assert.equal(await read(), before + 1);
    },
  );
  await check('端子から線を引くと、つながって水路ができる', async () => {
    await desktop.click('[data-river=all]');
    await desktop.waitForTimeout(300);
    await desktop.locator('.pool[data-node-id=book]').hover();
    const port = await desktop
      .locator('.port.is-out[data-port=book]')
      .boundingBox();
    const target = await desktop
      .locator('.pool[data-node-id=slide]')
      .boundingBox();
    await desktop.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await desktop.mouse.down();
    await desktop.mouse.move(
      target.x + target.width / 2,
      target.y + target.height / 2,
      {steps: 12},
    );
    await desktop.mouse.up();
    await desktop.waitForTimeout(600);
    if (shots) {
      await desktop.screenshot({path: `${shots}/river-desk.png`});
    }
    const last = (await readEvents()).at(-1);
    assert.equal(last.kind, 'link');
    assert.deepEqual([last.item, last.data.to], ['book', 'slide']);
  });
  await check(
    'キーボードで選べる。動きを減らす設定でも、結果が出る',
    async () => {
      const still = await open({
        viewport: {width: 900, height: 700},
        reducedMotion: 'reduce',
        colorScheme: 'dark',
      });
      await still.locator('.pool[data-node-id=book]').focus();
      await still.keyboard.press('Enter');
      assert.match(await still.locator('#panel-title').innerText(), /本を返す/);
      await still.click('#panel [data-action=done]');
      await still.waitForTimeout(300);
      assert.ok(
        (await countWater(still, await aroundPool(still, 'book'))) > 0.6,
      );
      if (shots) {
        await still.screenshot({path: `${shots}/river-dark.png`});
      }
    },
  );
  await check('水の動きを計算できない端末でも、水が見える', async () => {
    const context = await browser.newContext({
      viewport: {width: 900, height: 700},
    });
    await context.addInitScript(() => {
      const {getContext} = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind === 'webgl2' ? null : getContext.call(this, kind, ...rest);
      };
    });
    const old = await context.newPage();
    await old.addInitScript(() => localStorage.setItem('has-moved', 'true'));
    old.on('pageerror', (error) => errors.push(error.message));
    await old.goto(`${baseUrl}/#key=${KEY}`);
    await old.click('[data-tab=map]');
    await old.click('[data-map-mode=river]');
    await old.waitForSelector('.pool[data-node-id=book]');
    await until(() => hasWater(old, 'book'), '水が見えない');
    await context.close();
  });
  await check('画面の誤りがない', async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  stop();
}
