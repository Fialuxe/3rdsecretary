// 本物の workerd と、スマホの幅のブラウザで、指の操作を通しで確かめる: npm run test:screen（Playwright が要る。実機の代わりにはならない）
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import * as C from '../web/core.js';
import { boot } from './boot.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright'), shots = process.env.SHOTS;
const { at, KEY, stop } = await boot(8788), browser = await chromium.launch(), errors = [], api = async p => (await fetch(`${at}/api${p}`, { headers: { authorization: `Bearer ${KEY}` } })).json();
const ok = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { process.exitCode = 1; console.log('NG  ', name, '\n', e.stack.slice(0, 900)); } };
const open = async opt => { const c = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...opt }), p = await c.newPage(); p.setDefaultTimeout(5000); p.on('pageerror', e => errors.push(e.message)); return p; };
const snap = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
try {
  const p = await open(devices['Pixel 7']), cdp = await p.context().newCDPSession(p), T = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }), wait = ms => p.waitForTimeout(ms);
  const tap = async (x, y) => { await T('touchStart', { x, y }); await T('touchEnd'); }, twice = async (x, y) => { await tap(x, y); await wait(90); await tap(x, y); await wait(80); };
  const spot = async (sel, text) => { let b; for (let i = 0; !b && i < 10; i++) b = await p.locator(sel, text ? { hasText: text } : {}).first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const pull = async (a, b, hold = 0) => { await T('touchStart', a); await wait(hold); for (let i = 1; i <= 6; i++) await T('touchMove', { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 }); await T('touchEnd'); await wait(100); };
  const until = async (f, what) => { for (let i = 0; i < 30; i++) { if (await f()) return; await wait(100); } assert.fail(what); }, saved = async () => C.build((await api('/state')).events);
  await ok('リンクを貼る欄があり、違えば断り、合えば開く', async () => {
    await p.goto(at, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#f-key'); await snap(p, 'key'); await p.fill('#f-key', 'chigau-kagi-chigau-kagi'); await p.click('#keyform button'); await until(async () => /もう使えません/.test(await p.textContent('#toast')), '断らない');
    await p.fill('#f-key', `${at}/#key=${KEY}`); await p.click('#keyform button'); await until(async () => !(await p.isVisible('#side')), '開かない');
  });
  await ok('ダブルタップした場所に項目が生え、名前を書ける', async () => {
    await twice(200, 280); assert.equal(await p.evaluate(() => document.activeElement.id), 'newname'); await p.keyboard.type('一つ目'); await p.keyboard.press('Enter'); await wait(100);
    const s = await spot('.n', '一つ目'); assert.ok(Math.hypot(s.x - 200, s.y - 280) < 4, JSON.stringify(s)); await twice(200, 500); await p.keyboard.type('二つ目'); await p.keyboard.press('Enter'); await wait(100); await twice(90, 640); await p.keyboard.type('三つ目'); await p.keyboard.press('Enter');
    await until(async () => (await saved()).nodes.length === 3, '保存されない'); const n = (await saved()).nodes[0]; assert.deepEqual([n.made.source.ref, n.made.by], ['画面操作', '本人']);
  });
  await ok('丸から線を引くと順番、線に条件、長押しで重ねると中に入る', async () => {
    const id = (await saved()).nodes.find(n => n.title === '一つ目').id; await pull(await spot(`.dot[data-dot="${id}"]`), await spot('.n', '二つ目')); await p.click('#toast button'); await p.click('[data-a="cond:続ける"]'); await until(async () => (await saved()).links[0]?.when === '続ける', '条件がない'); await p.click('#close');
    await wait(400); await pull(await spot('.n', '三つ目'), await spot('.n', '二つ目'), 450); await until(async () => { const s = await saved(); return s.nodes.find(n => n.title === '三つ目').in === s.nodes.find(n => n.title === '二つ目').id; }, '中に入らない'); await snap(p, 'map');
  });
  const c = new Client({ name: 't', version: '1' }); await c.connect(new StreamableHTTPClientTransport(new URL(`${at}/mcp`), { requestInit: { headers: { authorization: `Bearer ${KEY}` } } }));
  const muse = async (events, o = {}) => { const t = (await c.callTool({ name: 'look', arguments: {} })).content[0].text; const r = await c.callTool({ name: 'change', arguments: { events, source: { type: 'mail', ref: '試験のメール「日程」', quote: '28日でお願いします' }, certainty: 'record', happened: C.today(), seen: +/seen (\d+)/.exec(t)[1], ...o } }); assert.ok(!r.isError, r.content[0].text); };
  await ok('Museが積むと画面に届き、押すと最後の出来事と出典が見える', async () => {
    await muse([{ what: 'by', item: '一つ目', day: '2027-12-28' }]); await muse([{ what: 'owner', item: '一つ目', who: '甲さん' }], { certainty: 'guess' }); await until(async () => { await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); return /12\/28まで/.test(await p.textContent('#world')); }, '届かない');
    const s = await spot('.n', '一つ目'); await tap(s.x, s.y); await wait(100); const t = await p.textContent('.last'); assert.match(t, /締切を12\/28にした/); assert.match(t, /メール 試験のメール「日程」/); assert.match(t, /照合はしていません/); await snap(p, 'item');
    await p.click('[data-a^="yes:"]'); await until(async () => (await saved()).nodes.find(n => n.title === '一つ目').owner === '甲さん', '「そう」が効かない'); await p.click('#close');
  });
  await ok('つながらない間に置いたものは、つながったら送られ、開き直しても残る', async () => {
    await p.context().setOffline(true); await twice(300, 160); await p.keyboard.type('圏外で置いた'); await p.keyboard.press('Enter'); await until(async () => /つながったら送ります/.test(await p.textContent('#net')), '知らせない'); await p.context().setOffline(false);
    await until(async () => (await saved()).nodes.some(n => n.title === '圏外で置いた'), '送られない'); await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('.n >> text=圏外で置いた'); assert.match(await p.textContent('#back'), /前に触ったのは「圏外で置いた」/);
  });
  await ok('今日と7日の枠が開き、推測の項目に答えられ、締切の時刻を書ける', async () => {
    const near = C.addDays(C.today(), 3); await muse([{ what: 'make', item: 'm1', title: '会議', owner: '本人' }, { what: 'on', item: 'm1', day: `${C.today()}T16:00-17:00` }, { what: 'make', item: 'm2', title: '休憩', kind: 'block' }, { what: 'weekly', item: 'm2', week: '日月火水木金土', time: '16:30-16:45' }]); await muse([{ what: 'make', title: '推測の項目' }], { certainty: 'guess' });
    await until(async () => { await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); return /休憩/.test(await p.textContent('#world')); }, '届かない'); await p.click('#b-day'); assert.match(await p.textContent('#body'), /16:00-17:00会議予定.*重なり: 会議と休憩/s); await snap(p, 'day'); await p.click('[data-a="span:7"]'); assert.match(await p.textContent('#title'), /〜/); await snap(p, 'week');
    await p.click('.pick >> text=会議'); await p.fill('#f-byt', '07:59'); await p.fill('#f-by', near); await p.locator('#f-by').blur(); await until(async () => (await saved()).nodes.find(n => n.title === '会議').by === `${near}T07:59`, '時刻が残らない'); await p.click('#close');
    await p.click('#b-list'); await p.click('[data-a=skip]'); await p.click('[data-a^="yes:"]'); await until(async () => (await saved()).nodes.some(n => n.title === '推測の項目'), '「そう」で項目にならない'); await p.click('#close'); for (let i = 0; i < 2; i++) { const s = await saved(); await p.click('#b-undo'); await until(async () => (await saved()).seq > s.seq, '戻らない'); }
    await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('.n');
  });
  await ok('30日と締切までの1枚が開き、名前を1度押すと担当が揃い、ほかの人の番は分かれる', async () => {
    const d = n => C.addDays(C.today(), n); await muse([{ what: 'make', item: 'q1', title: '遠い締切', owner: 'Taro' }, { what: 'by', item: 'q1', day: d(65) }, { what: 'make', item: 'q2', title: '動画', owner: '甲さん' }, { what: 'by', item: 'q2', day: d(2) }, { what: 'make', item: 'q3', title: '閉まる', kind: 'block' }, { what: 'on', item: 'q3', days: [`${d(5)}..${d(12)}`] }]);
    await until(async () => { await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); return /遠い締切/.test(await p.textContent('#world')); }, '届かない'); await p.click('#b-day'); await p.click('[data-a="me:Taro"]'); await until(async () => (await saved()).nodes.find(n => n.title === '遠い締切').owner === '本人', '揃わない');
    await p.click('[data-a="span:30"]'); assert.ok(!/遠い締切2\//.test(await p.textContent('.axis'))); assert.match(await p.textContent('#body'), /ほかの人の番.*動画/s); await snap(p, 'month'); await p.click('[data-a="shift:1"]'); assert.match(await p.textContent('#body'), /今日へ/); await p.click('[data-a="span:0"]'); assert.match(await p.textContent('.axis'), /遠い締切.*あと65日、使える日58日/); await snap(p, 'until');
    assert.ok(await p.evaluate(() => document.querySelector('#body').scrollWidth <= document.querySelector('#body').clientWidth)); await p.click('#close'); const s = await saved(); await p.click('#b-undo'); await until(async () => (await saved()).seq > s.seq, '戻らない');
  });
  await ok('項目を開いた時、何に効くか分からない「別の日に起きたなら」の日付欄が出ない。終わったは今日で積まれる', async () => {
    const id = (await saved()).nodes.find(n => n.title === '動画').id; await p.evaluate(i => document.querySelector(`.n[data-id="${i}"]`).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), id); await p.waitForSelector('[data-a=done]'); assert.ok(!/別の日に起きた/.test(await p.textContent('#body')));
    await p.click('[data-a=done]'); await until(async () => C.find(await saved(), id).doneAt === C.today(), '今日で積まれない'); await p.click('#close'); await p.click('#b-undo'); await until(async () => !C.find(await saved(), id).done, '戻らない');
  });
  await ok('実例: 項目を開き、最後の出来事のすぐ下にメモを書くと、開き直しても残る', async () => {
    const id = (await saved()).nodes.find(n => n.title === '動画').id, show = async () => { await p.evaluate(i => document.querySelector(`.n[data-id="${i}"]`).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), id); await p.waitForSelector('#f-note'); };
    await show(); await p.fill('#f-note', '音が小さい\n先に3本だけ見る'); await snap(p, 'note'); await p.click('#close'); await until(async () => C.find(await saved(), id).note === '音が小さい\n先に3本だけ見る', '残らない');
    await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('.n'); await show(); assert.equal(await p.inputValue('#f-note'), '音が小さい\n先に3本だけ見る'); await p.click('#close'); await p.click('#b-undo'); await until(async () => !C.find(await saved(), id).note, '戻らない');
  });
  await ok('一覧は、先に思い出してから。飛ばせる。戻すと直前だけ消える', async () => {
    await p.click('#b-list'); await p.fill('#q0', '一つ目'); await p.click('[data-a=answer]'); await p.click('[data-a="judge:0:合っていた"]'); await until(async () => (await api('/recall')).list[0]?.verdicts[0] === '合っていた', '残らない'); await p.click('[data-a=list]'); assert.match(await p.textContent('#body'), /今できること/); await snap(p, 'list'); await p.click('#close');
    await p.click('#b-out'); await until(async () => /合っていた1/.test(await p.textContent('#measure')), '測れない'); const [f] = await Promise.all([p.waitForEvent('download'), p.click('[data-a=o-json]')]); assert.match(f.suggestedFilename(), /\.json$/); await snap(p, 'out'); await p.click('#close');
    await p.click('#b-undo'); await until(async () => !(await saved()).nodes.some(n => n.title === '圏外で置いた'), '戻らない');
  });
  await ok('リンクで開くだけで使え、鍵は住所には残らない。パソコンの幅でも開く', async () => {
    const q = await open({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' }); await q.goto(`${at}/#key=${KEY}`, { waitUntil: 'domcontentloaded' }); await q.waitForSelector('.n'); assert.equal(q.url(), `${at}/`); await snap(q, 'wide');
  });
  await ok('幅360でも横にはみ出さず、画面に誤りは出ていない', async () => { await p.setViewportSize({ width: 360, height: 700 }); for (const b of ['#b-day', '#b-list', '#b-out']) { await p.click(b); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#body').scrollWidth <= document.querySelector('#body').clientWidth)); } assert.deepEqual(errors, []); });
} finally { await browser.close(); stop(); }
