// 使う場面を通しで確かめる。追加、後からの分割、人、待ち、分かれ目、中断、Museとの行き来: node test/scenario-screen.mjs（ほかの画面の試験と同時に動かせる）
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import * as core from '../web/core.js';
import {startServer} from './boot.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
const {at: baseUrl, KEY, stop} = await startServer(8796);
const browser = await chromium.launch();
const errors = [];
const day = (n) => core.addDays(core.getToday(), n);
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
  const context = await browser.newContext({
    viewport: {width: 360, height: 640},
    hasTouch: true,
    isMobile: true,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', (e) => errors.push(e.message));
  const saved = async () =>
    core.buildState(
      (
        await (
          await fetch(`${baseUrl}/api/state`, {
            headers: {authorization: `Bearer ${KEY}`},
          })
        ).json()
      ).events,
    );
  const until = async (test, what) => {
    for (let turn = 0; turn < 40; turn++) {
      if (await test()) {
        return;
      }
      await page.waitForTimeout(80);
    }
    assert.fail(what);
  };
  const find = async (title) =>
    (await saved()).nodes.find((n) => n.title === title);
  const exists = (title) =>
    until(async () => !!(await find(title)), `${title}がない`);
  const close = async () => {
    if (await page.isVisible('#panel-close')) {
      await page.click('#panel-close');
    }
  };
  const addLine = async (line) => {
    await close();
    await page.click('#add-button');
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  };
  const openItem = async (title) => {
    await close();
    await page.fill('#find', title);
    await page.click(`#found .item-row >> text=${title}`);
    await page.waitForSelector('#panel.is-open');
  };
  const centerOf = async (selector) => {
    let box = null;
    for (let turn = 0; !box && turn < 9; turn++) {
      box = await page.locator(selector).first().boundingBox();
    }
    return {x: box.x + box.width / 2, y: box.y + box.height / 2};
  };
  const snap = async (name) => {
    if (shots) {
      await page.waitForTimeout(250);
      await page.screenshot({path: `${shots}/${name}.png`});
    }
  };
  const client = new Client({name: 't', version: '1'});
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {headers: {authorization: `Bearer ${KEY}`}},
    }),
  );
  const muse = async (name, args = {}) => {
    const result = await client.callTool({name, arguments: args});
    return {ok: !result.isError, text: result.content[0].text};
  };
  const change = async (events, more = {}) =>
    muse('change', {
      events,
      source: {type: 'chat', ref: '試験の会話'},
      certainty: 'said',
      happened: core.getToday(),
      seen: +/seen (\d+)/.exec((await muse('look')).text)[1],
      ...more,
    });
  // Museが先に1件入れておく。空だと、はじめの案内が出る
  await muse('add', {items: [{title: '部屋を片付ける'}]});
  await page.goto(`${baseUrl}/#key=${KEY}`, {waitUntil: 'domcontentloaded'});
  await page.waitForSelector('#page .item-row');

  await check(
    '追加: 1行に書けば、締切と相手が入る。押すのは「追加」と決定だけ',
    async () => {
      await page.click('#add-button');
      await page.keyboard.type('甲さんに図を送る 明日まで');
      assert.match(await page.innerText('#add-read'), /まで[\s\S]*甲さん/);
      await snap('s-add');
      await page.keyboard.press('Enter');
      await exists('甲さんに図を送る');
      const node = await find('甲さんに図を送る');
      assert.equal(node.by, day(1));
      assert.match(
        await page.innerText('#toast'),
        /「甲さんに図を送る」を追加しました.*まで/,
      );
      assert.match(await page.innerText('#page'), /甲さんに図を送る/);
    },
  );
  await check(
    '追加: 読み取りが違う時は、1回押して外せる。文は書いたまま残る',
    async () => {
      await page.click('#add-button');
      await page.keyboard.type('夏祭り 8/3');
      await page.click('#add-read button');
      await page.press('#add-name', 'Enter');
      await exists('夏祭り 8/3');
      assert.equal((await find('夏祭り 8/3')).by, '');
    },
  );
  await check(
    '人: 相手の欄がなくても、題に「〇〇さん」とあれば人の地図に出る。書き方が違っても1人になる',
    async () => {
      await addLine('さくらさんに本を返す');
      await addLine('鈴木に名簿を渡す');
      await exists('鈴木に名簿を渡す');
      await change([
        {what: 'make', title: '契約書の返事', kind: 'wait', who: '鈴木 一郎'},
        {what: 'make', title: '図の確認', kind: 'wait', who: '鈴木さん'},
        {what: 'make', title: '予定の返事', kind: 'wait', who: '甲'},
      ]);
      await page.reload({waitUntil: 'domcontentloaded'});
      await close();
      await page.click('nav [data-tab=people]');
      await until(
        async () => (await page.locator('.person').count()) > 3,
        '人が出ない',
      );
      assert.deepEqual(
        (await page.locator('.person b').allTextContents()).sort(),
        ['本人', 'さくらさん', '鈴木 一郎', '甲'].sort(),
      );
      await snap('s-people');
    },
  );
  await check(
    '人: それでも2人に分かれた時は、まとめられて、1回で戻せる',
    async () => {
      await change([
        {what: 'make', title: '写真の返事', kind: 'wait', who: 'ichiro'},
      ]);
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.locator('.person[data-near="ichiro"]').press('Enter');
      await page.click('[data-fold=same] summary');
      await page.selectOption('#merge-person', '鈴木 一郎');
      await until(
        async () => (await find('写真の返事')).who === '鈴木 一郎',
        'まとまらない',
      );
      assert.equal(
        await page.locator('.person[data-near="ichiro"]').count(),
        0,
      );
      await page.click('#toast button');
      await until(
        async () => (await find('写真の返事')).who === 'ichiro',
        '戻らない',
      );
    },
  );
  await check(
    '後から分割: 締切も前後もあるタスクを、1回で3つに分けられる。元の締切と順番は残り、今日の一覧には分けた方が出る',
    async () => {
      await addLine('発表の準備をする 6日後まで');
      await addLine('会場へ行く');
      await exists('会場へ行く');
      const [whole, next] = [
        await find('発表の準備をする'),
        await find('会場へ行く'),
      ];
      await change([{what: 'link', item: whole.id, to: next.id}]);
      await openItem('発表の準備をする');
      await page.click('#panel-body >> text=中に足す');
      await page.fill(
        '#add-name',
        '図を作る 明日まで\n原稿を書く\n\n乙山さんに見てもらう',
      );
      await snap('s-split');
      await page.click('#add-form button.primary');
      await exists('乙山さんに見てもらう');
      const state = await saved();
      const inside = core.getChildren(
        state,
        state.nodes.find((n) => n.title === '発表の準備をする').id,
      );
      assert.deepEqual(
        inside.map((n) => [n.title, n.by]),
        [
          ['図を作る', day(1)],
          ['原稿を書く', ''],
          ['乙山さんに見てもらう', ''],
        ],
      );
      assert.equal(core.findItem(state, whole.id).by, day(6));
      const view = core.buildView(state, core.getToday());
      const now = view.now.map((x) => x.node.title);
      assert.ok(now.includes('図を作る') && !now.includes('発表の準備をする'));
      assert.ok(!now.includes('会場へ行く'), '分けただけで、先のものが動く');
      // 分けたのは1つの操作。戻すのも1回
      await page.click('#toast button');
      await until(async () => !(await find('図を作る')), '戻らない');
      assert.ok(await find('発表の準備をする'));
      await openItem('発表の準備をする');
      await page.click('#panel-body >> text=中に足す');
      await page.fill(
        '#add-name',
        '図を作る 明日まで\n原稿を書く\n乙山さんに見てもらう',
      );
      await page.click('#add-form button.primary');
      await exists('原稿を書く');
    },
  );
  await check(
    '後から分割: 分けたものを、また分けられる。待っているものも、中に持てる',
    async () => {
      await openItem('図を作る');
      await page.click('#panel-body >> text=中に足す');
      await page.fill('#add-name', '材料を集める\n色を決める');
      await page.click('#add-form button.primary');
      await exists('色を決める');
      await openItem('契約書の返事');
      await page.click('#panel-body >> text=中に足す');
      await page.fill('#add-name', '控えを探す');
      await page.click('#add-form button.primary');
      await exists('控えを探す');
      const state = await saved();
      const path = core
        .getAncestors(
          state,
          state.nodes.find((n) => n.title === '色を決める').id,
        )
        .map((n) => n.title);
      assert.deepEqual(path, ['図を作る', '発表の準備をする']);
      // 開いた項目に、親へ戻る道が出る
      await openItem('色を決める');
      assert.match(
        await page.innerText('.breadcrumbs'),
        /発表の準備をする[\s\S]*図を作る/,
      );
      await page.click('.breadcrumbs >> text=図を作る');
      assert.equal(await page.innerText('#panel-title'), '図を作る');
      await close();
    },
  );
  await check(
    '全部終わった時: 分けたものを全部終えても、元のものは勝手に終わらず、今できることに戻る。次の順番も進む',
    async () => {
      for (const title of ['材料を集める', '色を決める']) {
        await openItem(title);
        await page.click('#panel-body [data-action=done]');
        await until(async () => (await find(title)).done, '終わらない');
      }
      const titles = async () => {
        const state = await saved();
        return core
          .buildView(state, core.getToday())
          .now.map((x) => x.node.title);
      };
      // 中が終わったことは「決めること」に出て、終わりにするかは本人が決める
      await page.click('nav [data-tab=todo]');
      assert.match(await page.innerText('#page'), /決めること[\s\S]*図を作る/);
      for (const title of [
        '図を作る',
        '原稿を書く',
        '乙山さんに見てもらう',
        '発表の準備をする',
      ]) {
        await openItem(title);
        await page.click('#panel-body [data-action=done]');
        await until(async () => (await find(title)).done, `${title}`);
      }
      assert.ok((await titles()).includes('会場へ行く'));
    },
  );
  await check(
    'Museから: look なしの1回で足せる。締切も担当も入る。送り直しても2つにならず、画面から足したものとも重ならない',
    async () => {
      const items = [
        {title: '家賃を払う', by: day(3)},
        {title: '丙川に電話する', who: '丙川'},
        {title: '印刷の返事', who: '丙川', waiting: true},
        {title: '甲さんに図を送る'},
      ];
      const first = await muse('add', {items, said: '家賃とか'});
      assert.match(first.text, /足しました（3件）/);
      assert.match(first.text, /家賃を払う。.*まで/);
      assert.match(first.text, /「甲さんに図を送る」は、もうあります/);
      const again = await muse('add', {items});
      assert.match(again.text, /足したものはありません/);
      const state = await saved();
      const rent = state.nodes.filter((n) => n.title === '家賃を払う');
      assert.deepEqual(
        rent.map((n) => [n.by, core.getAssignee(state, n).side]),
        [[day(3), 'me']],
      );
      const wrong = await muse('add', {items: [{title: 'x', day: day(1)}]});
      assert.ok(!wrong.ok, '知らない欄を、黙って捨てている');
      const vague = await muse('add', {items: [{title: '払う', by: '来週'}]});
      assert.ok(!vague.ok, '読めない日付で足している');
      assert.ok(!(await find('払う')));
    },
  );
  await check(
    'Museから: change で作る時に書いた日付も消えない。後から分割も、名前を書くだけでできる',
    async () => {
      const made = await change([
        {what: 'make', title: '保険の更新', owner: '本人', day: day(9)},
      ]);
      assert.ok(made.ok, made.text);
      assert.equal((await find('保険の更新')).by, day(9));
      const wrong = await change([
        {what: 'make', title: '車検', owner: '本人', by: day(9)},
      ]);
      assert.ok(!wrong.ok);
      const split = await muse('add', {
        items: [
          {title: '書類を探す', in: '保険の更新'},
          {title: '保険を比べる', in: '保険の更新', by: day(5)},
        ],
      });
      assert.ok(split.ok, split.text);
      const state = await saved();
      assert.deepEqual(
        core
          .getChildren(
            state,
            state.nodes.find((n) => n.title === '保険の更新').id,
          )
          .map((n) => n.title),
        ['書類を探す', '保険を比べる'],
      );
    },
  );
  await check(
    '確かめること: どの画面からも件数が見え、1回で着く。1件ずつ答え、ボタンは動かず、あとでの分は残る',
    async () => {
      await muse('add', {
        items: ['傘を買う', '靴を直す', '電池を買う', '鍵を作る'].map(
          (title) => ({title, guess: true}),
        ),
      });
      await page.reload({waitUntil: 'domcontentloaded'});
      for (const tab of ['todo', 'map', 'plan', 'people']) {
        await page.click(`nav [data-tab=${tab}]`);
        const isToday = tab === 'todo';
        await page.waitForSelector(
          `${isToday ? '.ask-entry' : '#ask-button'} >> text=4件`,
        );
        // 同じ件数を、1つの画面に2つ出さない
        assert.equal(
          await page
            .locator('#ask-button, .ask-entry')
            .filter({visible: true})
            .count(),
          1,
        );
      }
      await page.click('#ask-button');
      assert.equal(await page.innerText('#panel-title'), '1 / 4');
      await snap('s-ask');
      const place = async () => {
        const {x, y} = await centerOf('[data-action^="ask-yes"]');
        return [Math.round(x), Math.round(y)];
      };
      const before = await place();
      await page.click('.ask-buttons >> text=そう');
      assert.equal(await page.innerText('#panel-title'), '2 / 4');
      assert.deepEqual(await place(), before);
      await page.click('.ask-buttons >> text=違う');
      await page.click('.ask-buttons >> text=あとで');
      await page.click('.ask-buttons >> text=そう');
      assert.match(await page.innerText('#panel-body'), /あとで見るもの 1件/);
      await page.click('text=もう一度見る');
      assert.equal(await page.innerText('#panel-title'), '1 / 1');
      assert.match(await page.innerText('.ask'), /電池を買う/);
      await close();
      await page.waitForSelector('#ask-button >> text=1件');
      await until(async () => !!(await find('鍵を作る')), '入らない');
      assert.ok((await find('傘を買う')) && !(await find('靴を直す')));
    },
  );
  await check(
    '出典が長い時: 確かめる画面には、聞きたいことだけが出る。元の記録は、開くと文ごとに分かれ、同じ引用は2度出ない',
    async () => {
      const quote = '順番を整理して';
      const made = await change(
        [{what: 'make', title: '旅程を直す', owner: '本人'}],
        {
          certainty: 'guess',
          source: {
            type: 'chat',
            ref: `甲野 2026-12-26 18:57 JST ${quote}。空き: 下見(12/28)→予約(1/3)、予約→出発(1/11)。担当と中身は未確認`,
            quote,
          },
        },
      );
      assert.ok(made.ok, made.text);
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('#ask-button >> text=2件');
      await page.click('#ask-button');
      await page.click('.ask-buttons >> text=あとで');
      assert.match(await page.innerText('.ask'), /旅程を直す/);
      assert.doesNotMatch(await page.innerText('.ask'), /JST|空き|未確認/);
      await snap('s-source');
      const top = () =>
        page.$eval('.ask-buttons', (e) => e.getBoundingClientRect().top);
      const before = await top();
      await page.click('.ask summary');
      assert.ok(Math.abs((await top()) - before) < 2, 'ボタンが動いた');
      assert.ok(
        await page.$eval('.ask', (e) => {
          const line = e.querySelector('.source p').getBoundingClientRect();
          return line.bottom <= e.getBoundingClientRect().bottom + 1;
        }),
        '記録がボタンの下に隠れた',
      );
      const text = await page.innerText('.ask .source');
      assert.equal(await page.locator('.ask .source p').count(), 3);
      assert.equal(text.split(quote).length, 2);
      await snap('s-source-open');
      await page.click('.ask-buttons >> text=違う');
      await close();
    },
  );
  await check(
    '確かめることの入口と中身: 今日の画面から1回で着く。背景が読め、用事と行き先は1回で答えられ、結果が見え、理由を残せ、やめた続きから始まる',
    async () => {
      const today = core.getToday();
      const got = await muse('add', {
        items: [
          {
            title: '旅券を更新する',
            guess: true,
            for: '新しい旅券が手元にある',
            by: core.addDays(today, 3),
            why: [{day: today, text: '期限が切れると知らせが来た', by: '窓口'}],
          },
          {title: '新しい旅券が手元にある', goal: true, guess: true},
          {title: '写真を撮り直す', guess: true},
          {title: '印紙を買う', guess: true},
        ],
      });
      assert.ok(got.ok, got.text);
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.click('nav [data-tab=todo]');
      // 電池を買うが、前から1件残っている
      const entry = page.locator('.ask-entry');
      await entry.filter({hasText: '確かめること 4件'}).waitFor();
      assert.match(await entry.innerText(), /今日に/);
      await snap('s-ask-entry');
      await entry.click();
      const title = () => page.innerText('#panel-title');
      const card = () => page.innerText('.ask');
      assert.equal(await title(), '1 / 4');
      await page.click('.ask-buttons >> text=あとで');
      assert.equal(await title(), '2 / 4');
      assert.match(await card(), /期限が切れると知らせが来た/);
      assert.match(await card(), /窓口/);
      assert.match(await card(), /あと3日/);
      assert.deepEqual(await page.locator('.ask-spot li').allInnerTexts(), [
        '旅券を更新する',
        '新しい旅券が手元にある',
      ]);
      await snap('s-ask-pair');
      await page.click('.ask-more >> text=前へ');
      assert.equal(await title(), '1 / 4');
      await page.click('.ask-buttons >> text=あとで');
      // やめて開き直しても、続きから
      await close();
      await page.reload({waitUntil: 'domcontentloaded'});
      await entry.click();
      assert.equal(await title(), '2 / 4');
      await page.click('.ask-buttons >> text=そう');
      assert.match(
        await page.innerText('.ask-last'),
        /「旅券を更新する」.*「新しい旅券が手元にある」と一緒に入れました/,
      );
      assert.equal(await title(), '3 / 4');
      await snap('s-ask-after');
      await until(
        async () =>
          !!(await find('旅券を更新する')) &&
          !!(await find('新しい旅券が手元にある')),
        '対で入らない',
      );
      await page.click('.ask-last >> text=戻す');
      assert.equal(await title(), '2 / 4');
      await page.click('.ask-buttons >> text=そう');
      await page.click('.ask-buttons >> text=違う');
      await page.fill('#ask-why', '去年の写真が使える');
      await page.press('#ask-why', 'Enter');
      assert.match(await page.innerText('.ask-last'), /理由を残しました/);
      assert.equal(await title(), '4 / 4');
      await page.click('.ask-buttons >> text=違う');
      await close();
      await page.waitForSelector('#page .ask-entry >> text=1件');
      await until(
        async () =>
          !(await find('写真を撮り直す')) && !!(await find('旅券を更新する')),
        '答えが残らない',
      );
      const read = await muse('add', {
        items: [{title: '写真を撮り直す', guess: true}],
      });
      assert.match(read.text, /去年の写真が使える/);
      assert.ok((await muse('undo', {})).ok);
    },
  );
  await check(
    '確かめることをまとめて: 同じ記録から出たものは、並べて見て1回で答えられ、1回で戻せる',
    async () => {
      const titles = ['封筒を買う', '切手を買う', '宛名を書く'];
      const made = await change(
        titles.map((title) => ({what: 'make', title, owner: '本人'})),
        {certainty: 'guess', source: {type: 'mail', ref: '同窓会の案内'}},
      );
      assert.ok(made.ok, made.text);
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.click('#page .ask-entry');
      await page.click('.ask-buttons >> text=あとで');
      await page.click('.ask-more >> text=同じ記録の3件');
      assert.deepEqual(
        await page.locator('.ask-list b').allInnerTexts(),
        titles,
      );
      await snap('s-ask-group');
      await page.click('.ask-buttons >> text=全部、そう');
      assert.match(await page.innerText('.ask-last'), /3件を入れました/);
      await until(async () => !!(await find('宛名を書く')), '入らない');
      await page.click('.ask-last >> text=戻す');
      await until(async () => !(await find('封筒を買う')), '戻らない');
      await page.click('.ask-more >> text=同じ記録の3件');
      await page.click('.ask-buttons >> text=全部違う');
      await close();
      await page.waitForSelector('#page .ask-entry >> text=1件');
    },
  );
  await check(
    '戻す: 何をいつしたかが、どの画面でも同じ所に出ていて、カードを覆わない。続けて戻せる',
    async () => {
      await openItem('家賃を払う');
      await page.click('#panel-body [data-action=done]');
      await until(async () => (await find('家賃を払う')).done, '終わらない');
      await close();
      for (const tab of ['todo', 'map', 'plan', 'people']) {
        await page.click(`nav [data-tab=${tab}]`);
        assert.match(
          await page.innerText('#toast'),
          /\d\d:\d\d\s*「家賃を払う」/,
        );
      }
      assert.ok(
        await page.evaluate(
          () =>
            document.querySelector('main').getBoundingClientRect().bottom <=
            document.querySelector('.band').getBoundingClientRect().top + 1,
        ),
        'カードを覆う',
      );
      await page.click('#toast button');
      await until(async () => !(await find('家賃を払う')).done, '戻らない');
    },
  );
  await check(
    '分かれ目: 決めた方だけが進み、決めなかった方は今できることに出ない',
    async () => {
      await change([
        {what: 'make', item: 'c', title: '住まいを決める', owner: '本人'},
        {what: 'make', item: 'a', title: '引っ越し屋を探す', owner: '本人'},
        {what: 'make', item: 'b', title: '更新料を払う', owner: '本人'},
        {what: 'link', item: 'c', to: 'a', when: '引っ越す'},
        {what: 'link', item: 'c', to: 'b', when: '更新する'},
      ]);
      await page.reload({waitUntil: 'domcontentloaded'});
      await until(async () => {
        await openItem('住まいを決める');
        return page.isVisible('#panel-body >> text=引っ越す');
      }, '選べない');
      await page
        .locator('#panel-body button', {hasText: '引っ越す'})
        .first()
        .click();
      await until(
        async () => (await find('住まいを決める')).done,
        '決まらない',
      );
      const view = core.buildView(await saved(), core.getToday());
      const now = view.now.map((x) => x.node.title);
      assert.ok(now.includes('引っ越し屋を探す'));
      assert.ok(!now.includes('更新料を払う'));
      await close();
    },
  );
  await check(
    '返事が来た時: 待ちが終わり、その先が今できることになる',
    async () => {
      const wait = await find('印刷の返事');
      await addLine('冊子を配る');
      await exists('冊子を配る');
      await change([{what: 'link', item: wait.id, to: '冊子を配る'}]);
      const list = async () =>
        core
          .buildView(await saved(), core.getToday())
          .now.map((x) => x.node.title);
      assert.ok(!(await list()).includes('冊子を配る'));
      await openItem('印刷の返事');
      await page.click('#panel-body [data-action=reply]');
      await until(
        async () => (await list()).includes('冊子を配る'),
        '先へ進まない',
      );
      await close();
    },
  );
  await check(
    '予定: 横にはみ出さず、続く空の日は1行にまとまり、誤りも出ていない',
    async () => {
      await page.click('nav [data-tab=plan]');
      await page.click('[data-action="span:7"]');
      const text = await page.innerText('#page');
      assert.ok((text.match(/^なし$/gm) ?? []).length <= 4, text);
      assert.doesNotMatch(text, /今日の日付のものは/);
      await snap('s-plan');
      for (const tab of ['todo', 'map', 'plan', 'people']) {
        await page.click(`nav [data-tab=${tab}]`);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          tab,
        );
      }
      assert.deepEqual(errors, []);
    },
  );
} finally {
  await browser.close();
  stop();
}
