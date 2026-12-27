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
  await check('聞くことは1つ。答えると、次の水たまりまで水が来る', async () => {
    await phone.locator('.pool[data-node-id=fig]').tap();
    await phone.waitForTimeout(700);
    assert.equal(await phone.locator('.gate-ask').count(), 1);
    assert.match(
      await phone.locator('#panel-body').innerText(),
      /次は「予稿の下書き」/,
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
  await check('流れは、滝から下へ動いて見える', async () => {
    const pool = await desktop
      .locator('.pool[data-node-id=draft]')
      .boundingBox();
    // 2つの水たまりの間の川で、描いた直後の絵を読み、筋がどちらへずれたかを足す
    const shift = await desktop.evaluate(async (box) => {
      const canvas = document.querySelector('#water');
      const top = canvas.getBoundingClientRect().top;
      const ratio = canvas.width / canvas.clientWidth;
      const copy = document.createElement('canvas');
      [copy.width, copy.height] = [12, 46];
      const pen = copy.getContext('2d', {willReadFrequently: true});
      const read = () => {
        pen.clearRect(0, 0, 12, 46);
        pen.drawImage(
          canvas,
          (box.x + box.width / 2 - 6) * ratio,
          (box.y - top - 50) * ratio,
          12 * ratio,
          46 * ratio,
          0,
          0,
          12,
          46,
        );
        const {data} = pen.getImageData(0, 0, 12, 46);
        return Array.from({length: 46}, (_, row) => {
          let sum = 0;
          for (let spot = 0; spot < 12; spot++) {
            sum += data[(row * 12 + spot) * 4];
          }
          return sum / 12;
        });
      };
      const rows = [];
      const times = [];
      for (let turn = 0; turn < 150; turn++) {
        await new Promise(requestAnimationFrame);
        const now = read();
        // 描かなかったこまは、空か、前と同じ絵が返る
        if (now.some((v, row) => v > 0 && v !== rows.at(-1)?.[row])) {
          rows.push(now);
          times.push(performance.now());
        }
      }
      // 岸のように動かないものを引き、動く筋だけを残す
      const still = rows[0].map(
        (_, row) => rows.reduce((sum, one) => sum + one[row], 0) / rows.length,
      );
      const moving = rows.map((one) => one.map((v, row) => v - still[row]));
      // 流れは遅いので、0.07秒ほど離れたこま同士を比べる
      const pairs = moving.flatMap((_, turn) => {
        const later = times.findIndex((time) => time >= times[turn] + 70);
        return later < 0 ? [] : [[moving[turn], moving[later]]];
      });
      // 全部の組を通して、ずらした時に合わない量。まん中の8が、動かさない時
      const gaps = Array.from({length: 17}, (_, index) => {
        const move = index - 8;
        let gap = 0;
        for (const [before, after] of pairs) {
          for (let row = 8; row < 38; row++) {
            gap += (after[row] - before[row - move]) ** 2;
          }
        }
        return gap;
      });
      // 下へずらした時の合い方が、上へずらした時より、どれだけ良いか
      return Math.min(...gaps.slice(0, 8)) / Math.min(...gaps.slice(9));
    }, pool);
    console.log('     下への動きの強さ', shift.toFixed(2));
    // 測った値: 動かなければ1.0、筋を逆に流すと0.7、今の速さで1.4〜1.6
    assert.ok(shift > 1.25, `下への動きの強さ: ${shift}`);
  });
  await check(
    '土を2回押すと穴が掘れ、文から日を読み、決めると水が満ちる。書かずに外を押すと埋まる',
    async () => {
      // ほかの水たまりと名前から離れた、何もない土
      const {x, y} = await desktop.evaluate(() => {
        const board = document.querySelector('#board').getBoundingClientRect();
        const taken = [...document.querySelectorAll('.pool, .pool span')].map(
          (e) => e.getBoundingClientRect(),
        );
        for (let y = board.top + 330; y > board.top + 200; y -= 10) {
          for (let x = board.right - 180; x > board.left + 400; x -= 20) {
            const isFree = taken.every(
              (box) =>
                x < box.left - 160 ||
                x > box.right + 60 ||
                y < box.top - 60 ||
                y > box.bottom + 60,
            );
            if (isFree) {
              return {x, y};
            }
          }
        }
        return {};
      });
      assert.ok(x, '空いた土がない');
      const count = (await readEvents()).length;
      await desktop.mouse.dblclick(x, y);
      if (shots) {
        await desktop.screenshot({path: `${shots}/river-dig.png`});
      }
      await desktop.waitForSelector('#dig:not([hidden])', {timeout: 3000});
      await desktop.mouse.click(x - 300, y);
      assert.ok(!(await desktop.isVisible('#dig')));
      assert.equal((await readEvents()).length, count);
      await desktop.waitForTimeout(500);
      await desktop.mouse.dblclick(x, y);
      await desktop.keyboard.type('宿を取る 明日まで');
      assert.equal(
        await desktop
          .locator('[data-dig^="day:"]', {hasText: '明日'})
          .getAttribute('aria-pressed'),
        'true',
      );
      await desktop.keyboard.press('Enter');
      const pool = desktop.locator('.pool', {hasText: '宿を取る'});
      await pool.waitFor();
      await desktop.waitForTimeout(700);
      const box = await pool.boundingBox();
      assert.ok(Math.hypot(box.x + box.width / 2 - x, box.y + 22 - y) < 30);
      const id = await pool.getAttribute('data-node-id');
      await until(() => hasWater(desktop, id), '水が満ちない');
      const made = (await readEvents()).slice(-2);
      assert.deepEqual(
        made.map((e) => [e.kind, e.data.title ?? e.data.day]),
        [
          ['make', '宿を取る'],
          ['by', core.addDays(core.getToday(), 1)],
        ],
      );
    },
  );
  await check(
    '丸から水を引き、土の上で離すと、小さい水たまりができてつながる。相手を待つ設定もその場でできる',
    async () => {
      const pool = desktop.locator('.pool', {hasText: '宿を取る'});
      const id = await pool.getAttribute('data-node-id');
      const port = await desktop
        .locator(`.port.is-out[data-port="${id}"]`)
        .boundingBox();
      const [x, y] = [port.x + port.width / 2, port.y + port.height / 2];
      await desktop.mouse.move(x, y);
      await desktop.mouse.down();
      await desktop.mouse.move(x + 30, y + 90, {steps: 8});
      assert.ok(await desktop.locator('.wire path').isVisible());
      await desktop.mouse.up();
      await desktop.keyboard.type('予約の返事');
      await desktop.click('[data-dig="turn:wait"]');
      await desktop.click('#dig .primary');
      assert.ok(await desktop.isVisible('#dig'), '相手がないのに閉じた');
      await desktop.fill('#dig-who', '丙さん');
      await desktop.click('#dig .primary');
      await until(
        async () => (await readEvents()).at(-1).kind === 'link',
        'つながらない',
      );
      const [made, joined] = (await readEvents()).slice(-2);
      assert.deepEqual(
        [made.data.title, made.data.kind, made.data.who],
        ['予約の返事', 'wait', '丙さん'],
      );
      assert.deepEqual([joined.item, joined.data.to], [id, made.item]);
      assert.equal(await desktop.locator('.pool.is-sea').count(), 1);
    },
  );
  await check(
    '引いて動かした水たまりは、開き直しても同じ所にある',
    async () => {
      await desktop.click('[data-river=all]');
      await desktop.waitForTimeout(600);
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
    'つないだ水路に条件を書き、端をつかんで捨てると外れる。引かずに2回押しても、つながる。輪になる相手は選べない',
    async () => {
      const read = async () => core.buildState(await readEvents());
      const hasLink = async (from, to) =>
        (await read()).links.some((l) => l.from === from && l.to === to);
      const center = async (selector) => {
        const box = await desktop.locator(selector).boundingBox();
        return [box.x + box.width / 2, box.y + box.height / 2];
      };
      await desktop.click('#toast button');
      await desktop.click('[data-action="condition:続ける"]');
      await until(
        async () =>
          (await read()).links.find((l) => l.from === 'book').when === '続ける',
        '条件がない',
      );
      await desktop.click('#panel-close');
      // 後からでも、項目の紙から条件を書き直せる
      await desktop.fill('#find', '本を返す');
      await desktop.click('#found .item-row');
      await desktop.click('details[data-fold=edit] summary');
      await desktop.click('[data-action="link:book|slide"]');
      await desktop.click('[data-action="condition:"]');
      await until(
        async () =>
          (await read()).links.find((l) => l.from === 'book').when === '',
        '条件が残る',
      );
      await desktop.click('[data-action=unlink]');
      await until(async () => !(await hasLink('book', 'slide')), '外れない');

      // 押して、押す
      await desktop.click('[data-river=all]');
      await desktop.waitForTimeout(400);
      await desktop.locator('.pool[data-node-id=book]').hover();
      await desktop.mouse.click(
        ...(await center('.port.is-out[data-port=book]')),
      );
      await desktop.waitForSelector('.is-wiring');
      await desktop.mouse.click(...(await center('.pool[data-node-id=slide]')));
      await until(() => hasLink('book', 'slide'), '2回押してもつながらない');
      assert.ok(!(await desktop.isVisible('#panel.is-open')), '紙が開く');
      await desktop.waitForTimeout(600);
      await desktop.locator('.pool[data-node-id=slide]').hover();
      await desktop.mouse.click(
        ...(await center('.port.is-out[data-port=slide]')),
      );
      await desktop.waitForSelector('.is-wiring');
      assert.ok(
        await desktop
          .locator('.pool[data-node-id=book]')
          .evaluate((e) => e.classList.contains('is-unfit')),
        '輪になる相手が選べる',
      );
      await desktop.mouse.click(...(await center('.pool[data-node-id=book]')));
      assert.ok(!(await hasLink('slide', 'book')));

      // 先をつかんで、空いた所へ捨てる
      const reply = desktop.locator('.pool', {hasText: '予約の返事'});
      const id = await reply.getAttribute('data-node-id');
      const joined = (await read()).links.find((l) => l.to === id).from;
      await desktop.waitForTimeout(500);
      await reply.hover();
      const [x, y] = await center(`.port.is-in[data-port="${id}"]`);
      const board = await desktop.locator('#board').boundingBox();
      await desktop.mouse.move(x, y);
      await desktop.mouse.down();
      await desktop.mouse.move(board.x + 60, board.y + board.height - 60, {
        steps: 12,
      });
      await desktop.mouse.up();
      await until(async () => !(await hasLink(joined, id)), '捨てても外れない');
      await desktop.click('#toast button');
      await until(() => hasLink(joined, id), '戻らない');
    },
  );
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
    await old.waitForSelector('.pool[data-node-id=book]');
    await until(() => hasWater(old, 'book'), '水が見えない');
    await context.close();
  });
  await check(
    '今日の行にも同じ水と水門がある。終えると、先へ水が走り、何が動けるか言う。戻すと水も戻る',
    async () => {
      const today = await open(phoneSize);
      await today.click('[data-tab=todo]');
      await today.waitForSelector('.three-columns .check-row');
      const rows = today.locator('.three-columns .check-row');
      const id = await rows
        .last()
        .locator('[data-flow]')
        .getAttribute('data-flow');
      const line = today.locator(`[data-flow="${id}"]`).first();
      const pool = async () => {
        const box = await line.boundingBox();
        return {
          x: box.x + 5,
          y: box.y + box.height / 2 - 11,
          width: 12,
          height: 12,
        };
      };
      await until(
        async () => (await countWater(today, await pool())) > 0.6,
        '行の水たまりに水が来ない',
      );
      await today.locator(`[data-action="finish:${id}"]`).click();
      await today.waitForSelector(`[data-action="unfinish:${id}"]`);
      assert.match(await line.innerText(), /終わった/);
      await today.waitForTimeout(600);
      await today.locator(`[data-action="unfinish:${id}"]`).click();
      await today.waitForSelector(`[data-action="finish:${id}"]`);
      await today.context().close();
    },
  );
  await check('送っても、水と行がずれない', async () => {
    const small = await open({
      ...phoneSize,
      viewport: {width: 390, height: 480},
    });
    await small.click('[data-tab=todo]');
    await small.waitForSelector('.check-row');
    await small.waitForTimeout(1200);
    const isWet = async () => {
      await small.waitForTimeout(500);
      const row = small.locator('.three-columns .check-row [data-flow]');
      const box = await row.last().boundingBox();
      return (
        (await countWater(small, {
          x: box.x + 7,
          y: box.y + box.height / 2 - 9,
          width: 10,
          height: 8,
        })) > 0.6
      );
    };
    await until(isWet, '送る前の行に水がない');
    await small.evaluate(() => {
      document.querySelector('#page').scrollTop = 60;
    });
    assert.ok(await isWet(), '送ると、水が行から離れる');
    await small.context().close();
  });
  await check(
    '予定は今日まで水が来て、先の日は乾いている。人は池で、間の水門がだれの番かを示す',
    async () => {
      const seen = await open(phoneSize);
      await seen.click('[data-tab=plan]');
      await seen.waitForSelector('.falls');
      await seen.waitForTimeout(900);
      const days = seen.locator('[data-day]');
      const lookAt = async (index) => {
        const box = await days.nth(index).boundingBox();
        return countWater(seen, {
          x: box.x - 27,
          y: box.y + 12,
          width: 8,
          height: 8,
        });
      };
      assert.ok((await lookAt(0)) > 0.6, '今日に水がない');
      if ((await days.count()) > 1) {
        assert.ok((await lookAt(1)) < 0.2, '先の日に水がある');
      }
      await seen.click('[data-tab=people]');
      await seen.waitForSelector('.person.is-me');
      await seen.waitForTimeout(900);
      const mine = await seen.locator('.person.is-me').boundingBox();
      const water = await countWater(seen, {
        x: mine.x + mine.width / 2 - 20,
        y: mine.y + mine.height - 16,
        width: 40,
        height: 8,
      });
      assert.ok(water > 0.5, 'わたしの池に水がない');
      await seen.context().close();
    },
  );
  await check(
    '指で土を2回押しても、地図は動かない。紙は、キーボードの上に出る。書かずに埋めても動かない',
    async () => {
      const finger = await open(phoneSize);
      await finger.waitForTimeout(400);
      const readSpots = () =>
        finger.evaluate(() =>
          [...document.querySelectorAll('.pool')].map((e) => {
            const box = e.getBoundingClientRect();
            return [Math.round(box.x), Math.round(box.y)];
          }),
        );
      const spot = await finger.evaluate(() => {
        const board = document.querySelector('#board').getBoundingClientRect();
        for (let y = board.bottom - 60; y > board.top + 200; y -= 10) {
          for (let x = 20; x < board.right - 20; x += 10) {
            const isLand = [
              [0, 0],
              [14, 0],
              [-14, 0],
              [0, 14],
              [0, -14],
            ].every(([side, down]) => {
              const e = document.elementFromPoint(x + side, y + down);
              return (
                e?.closest('#board') &&
                !e.closest('.pool, .gate, .port, button, path')
              );
            });
            if (isLand) {
              return {x, y};
            }
          }
        }
        return null;
      });
      assert.ok(spot, '空いた土がない');
      const before = await readSpots();
      await finger.touchscreen.tap(spot.x, spot.y);
      await finger.touchscreen.tap(spot.x, spot.y);
      await finger.waitForSelector('#dig:not([hidden])', {timeout: 3000});
      await finger.waitForTimeout(600);
      assert.deepEqual(await readSpots(), before, '掘ると地図が動く');
      const paper = await finger.locator('#dig').boundingBox();
      assert.ok(
        paper.y + paper.height < 844 * 0.62,
        `紙がキーボードに隠れる: ${paper.y + paper.height}`,
      );
      await finger.click('#dig-cancel');
      await finger.waitForTimeout(600);
      assert.deepEqual(await readSpots(), before, '埋めると地図が動く');
      assert.equal(await finger.evaluate(() => visualViewport.scale), 1);
      await finger.context().close();
    },
  );
  await check(
    'ゴールを川で作ってつなぐと一番下に出て、手前を終えると、ひとりでに着く',
    async () => {
      const send = (batch, ops) =>
        fetch(`${baseUrl}/api/add`, {
          method: 'POST',
          headers: {authorization: `Bearer ${KEY}`},
          body: JSON.stringify({batch, happened: core.getTimestamp(), ops}),
        });
      await send('goal-1', [
        make('entry', '申込書を出す'),
        make('fee', '参加費を払う'),
      ]);
      const page = await open(phoneSize);
      await page.click('#add-button');
      await page.fill('#add-name', '3月末までに参加が決まっている');
      await page.click('summary:has-text("自分で選ぶ")');
      await page.check('#add-goal');
      await page.click('#add-form .primary');
      await page.waitForTimeout(500);
      const made = (await readEvents()).find(
        (e) => e.data?.title === '3月末までに参加が決まっている',
      );
      assert.equal(made.data.kind, 'goal');
      await send('goal-2', [link('entry', made.item), link('fee', made.item)]);
      await page.context().close();
      const seen = await open(phoneSize);
      const pool = seen.locator(`.pool[data-node-id="${made.item}"]`);
      assert.match(await pool.textContent(), /いつまで？/);
      const low = (await pool.boundingBox()).y;
      for (const id of ['entry', 'fee']) {
        const box = await seen
          .locator(`.pool[data-node-id=${id}]`)
          .boundingBox();
        assert.ok(box.y < low, id);
      }
      await seen.click('nav [data-tab=todo]');
      const today = seen.locator('#page-body');
      assert.ok(!(await today.innerText()).includes('参加が決まっている'));
      await send('goal-3', [
        {kind: 'done', item: 'entry', data: {}},
        {kind: 'done', item: 'fee', data: {}},
      ]);
      await seen.reload();
      await seen.click('nav [data-tab=todo]');
      const arrived = seen.locator('.arrived');
      await arrived.waitFor();
      assert.match(
        await arrived.innerText(),
        /たどり着いた\s*3月末までに参加が決まっている/,
      );
      if (shots) {
        await arrived.scrollIntoViewIfNeeded();
        await seen.screenshot({path: `${shots}/goal-today.png`});
      }
      await arrived.click();
      await seen.waitForSelector('#panel.is-open');
      assert.equal(await seen.locator('#panel [data-action=done]').count(), 0);
      if (shots) {
        await seen.waitForTimeout(500);
        await seen.screenshot({path: `${shots}/goal-panel.png`});
      }
      await seen.context().close();
    },
  );
  await check(
    '流れが多い時: 滝は1本で、いくつ並行しているかが言葉で分かる。残りは1つにまとまり、押すと出て、1手で戻る。番の数は変わらない',
    async () => {
      const ids = ['p', 'q', 'r', 's', 't', 'u'];
      const got = await fetch(`${baseUrl}/api/add`, {
        method: 'POST',
        headers: {authorization: `Bearer ${KEY}`},
        body: JSON.stringify({
          batch: 'river-many',
          happened: core.getTimestamp(),
          ops: ids.flatMap((id) => [
            make(`${id}1`, `${id}を始める`),
            make(`${id}2`, `${id}を終える`),
            link(`${id}1`, `${id}2`),
          ]),
        }),
      });
      const answer = await got.json();
      assert.ok(answer.ok, JSON.stringify(answer));
      const page = await open({viewport: {width: 360, height: 780}});
      const fold = '.pool[data-node-id="flows:more"]';
      await page.waitForSelector(fold, {state: 'attached'});
      const note = () => page.innerText('#flow-note');
      const turns = () => page.innerText('[data-river=mine] b');
      const all = Number((await note()).match(/^(\d+)つの流れ/)[1]);
      assert.ok(all >= 6);
      assert.match(await note(), /うち急ぐ3つ/);
      const before = await turns();
      await page.click('[data-river=all]');
      await page.waitForTimeout(500);
      const [box, view] = await Promise.all([
        page.locator(fold).boundingBox(),
        page.locator('#board').boundingBox(),
      ]);
      assert.ok(
        box.x > 0 && box.x < 360 && box.y > view.y,
        'まとめた所が見えない',
      );
      await page.evaluate((x) => document.querySelector(x).click(), fold);
      await page.waitForSelector('[data-flows=less]');
      assert.equal(await page.locator(fold).count(), 0);
      assert.equal(await turns(), before);
      await page.click('[data-flows=less]');
      await page.waitForSelector(fold, {state: 'attached'});
      assert.equal(await turns(), before);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        360,
      );
      await page.close();
    },
  );
  await check('画面の誤りがない', async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  stop();
}
