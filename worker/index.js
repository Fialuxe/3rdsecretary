/**
 * @fileoverview Cloudflare Workerの入口と、記録の保存。
 * 画面、画面のAPI（/api）、MuseのMCP（/mcp と /m/鍵）を受け持つ。
 */

import {DurableObject} from 'cloudflare:workers';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {WebStandardStreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {z} from 'zod';
import * as core from '../web/core.js';
import {add, look, change, undo, PARTS} from './muse.js';
import {ABOUT} from './about.js';
import {describeExamples} from './examples.js';
import {ask} from './request.js';
import page from './page.js';

/* ---------- Acasic。1冊だけ。読み書きは1つずつ順番に行われる。出来事は足すだけで、書き換えも削除もしない ---------- */
/**
 * 記録の保管庫。1つだけあり、読み書きは1つずつ順番に行われる。
 * 出来事は足すだけで、書き換えも削除もしない。
 */
export class Book extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, batch TEXT NOT NULL, v INTEGER NOT NULL, body TEXT NOT NULL)',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS layout (item TEXT PRIMARY KEY, x REAL, y REAL, n INTEGER NOT NULL)',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS recall (id TEXT PRIMARY KEY, body TEXT NOT NULL)',
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, body TEXT NOT NULL)',
    );
    // v は出来事の形の番号。形を変える時は、ここで読む時に直し、古い行は書き換えない
    this.events = this.sql
      .exec('SELECT seq, id, batch, body FROM events ORDER BY seq')
      .toArray()
      .map((r) => ({
        ...JSON.parse(r.body),
        seq: r.seq,
        id: r.id,
        batch: r.batch,
      }));
    this.state = core.buildState(this.events);
    this.moved = this.sql.exec('SELECT MAX(n) AS n FROM layout').one().n ?? 0;
  }
  /**
   * 出来事を保存し、状態を導き直す。
   * @param {!Array<!core.LedgerEvent>} list
   * @param {function(): void=} extra 同じ取引の中で、一緒にすること。
   */
  save(list, extra) {
    this.ctx.storage.transactionSync(() => {
      for (const {seq, id, batch, ...body} of list) {
        this.sql.exec(
          'INSERT INTO events (seq, id, batch, v, body) VALUES (?, ?, ?, 1, ?)',
          seq,
          id,
          batch,
          JSON.stringify(body),
        );
      }
      extra?.();
    });
    this.events = [...this.events, ...list];
    this.state = core.buildState(this.events);
  }
  /**
   * Museに今の状態を返す。
   * @param {*} a
   */
  look(a) {
    return look(this.state, a);
  }
  /**
   * Museの変更を積む。
   * @param {*} a
   */
  change(a) {
    const {save, ...r} = change(this.events, this.state, a);
    if (save) {
      this.save(save);
    }
    return r;
  }
  /**
   * Museから、新しいタスクを足す。
   * @param {*} a
   */
  addTasks(a) {
    const {save, ...r} = add(this.events, this.state, a);
    if (save) {
      this.save(save);
    }
    return r;
  }
  /**
   * Museの直前の変更を打ち消す。
   * @param {*} a
   */
  undo(a) {
    const {save, ...r} = undo(this.events, this.state, a);
    if (save) {
      this.save(save);
    }
    return r;
  }
  /**
   * 画面が前に読んだ番号より後だけを返す。
   * @param {number} after 前に読んだ出来事の番号。
   * @param {number} moved 前に読んだ配置の番号。
   */
  read(after, moved) {
    const reset = after > this.state.seq;
    return {
      seq: this.state.seq,
      reset,
      events: this.events.filter((e) => reset || e.seq > after),
      moved: this.moved,
      layout: this.sql
        .exec(
          'SELECT item, x, y FROM layout WHERE n > ?',
          reset || moved > this.moved ? 0 : moved,
        )
        .toArray(),
    };
  }
  /**
   * 画面からの変更を積む。同じ batch が2度届いても、1度しか積まない。
   * @param {{batch: string, ops: !Array<*>, happened: string}} request
   */
  add({batch, ops, happened}) {
    if (!/^[\w-]{6,40}$/.test(batch ?? '')) {
      return {ok: false, message: '積んでいません。番号が違います。'};
    }
    const old = this.events.filter((e) => e.batch === batch);
    if (old.length) {
      return {ok: true, events: old};
    }
    const now = Date.now();
    const timestamp = core.getTimestamp(now);
    const soon = (t) =>
      typeof t === 'string' &&
      t.length > 10 &&
      t > timestamp &&
      t <= core.getTimestamp(now + 6e5)
        ? timestamp
        : t; // 端末の時計の少しの進みは許す
    const mine = Array.isArray(ops)
      ? ops.map((o) => ({kind: o?.kind, item: o?.item, data: o?.data}))
      : [];
    const result = core.addEvents(
      this.events,
      mine,
      {
        by: '本人',
        certainty: 'said',
        source: {type: 'screen', ref: '画面操作'},
        happened: soon(happened),
      },
      {now, batch, start: this.state},
    );
    if (result.ok) {
      this.save(result.events);
    }
    return {ok: result.ok, message: result.message, events: result.events};
  }
  /**
   * 地図の置き場所を保存する。
   * @param {!Object<string, ?{x: number, y: number}>} items
   * @return {{moved: number}}
   */
  place(items) {
    const version = this.moved + 1;
    const all = Object.entries(items ?? {})
      .slice(0, 500)
      .filter(
        ([id, p]) =>
          /^[\w-]{1,60}$/.test(id) &&
          (p === null || (Number.isFinite(p?.x) && Number.isFinite(p?.y))),
      );
    this.ctx.storage.transactionSync(() => {
      for (const [id, p] of all) {
        this.sql.exec(
          'INSERT INTO layout (item, x, y, n) VALUES (?, ?, ?, ?) ON CONFLICT (item) DO UPDATE SET x = excluded.x, y = excluded.y, n = excluded.n',
          id,
          p?.x ?? null,
          p?.y ?? null,
          version,
        );
      }
    });
    if (all.length) {
      this.moved = version;
    }
    return {moved: this.moved};
  }
  /**
   * 調子の控え（web/care.js）を読み書きする。項目とは別の表で、Museの道具には出さない。前の版の記録も残っている。
   * @param {*=} memory
   */
  recall(memory) {
    if (memory) {
      if (!/^[\w-]{6,40}$/.test(memory.id ?? '')) {
        return {ok: false};
      }
      this.sql.exec(
        'INSERT INTO recall (id, body) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body',
        memory.id,
        JSON.stringify(memory),
      );
    }
    return {
      ok: true,
      list: this.sql
        .exec('SELECT body FROM recall ORDER BY id')
        .toArray()
        .map((x) => JSON.parse(x.body)),
    };
  }
  /**
   * 改善の要望を保存する。項目とは別の表に入る。
   * @param {*} r
   */
  keep(r) {
    this.sql.exec(
      'INSERT INTO requests (id, body) VALUES (?, ?) ON CONFLICT (id) DO NOTHING',
      r.id,
      JSON.stringify(r),
    );
  }
  /**
   * 改善の要望を全部返す。
   */
  wanted() {
    return this.sql
      .exec('SELECT body FROM requests')
      .toArray()
      .map((x) => JSON.parse(x.body));
  }
  /**
   * 前の道具の中身を取り込む。1度だけ。
   * @param {{events: !Array<*>, layout: *, dry: boolean}} request
   */
  take({events, layout, dry}) {
    if (this.events.some((e) => e.source.type === 'import')) {
      return {ok: false, message: 'もう取り込んであります。2度は入れません。'};
    }
    const now = Date.now();
    const bad = core.validateImport(events, now);
    if (bad) {
      return {ok: false, message: `入れていません。${bad}`};
    }
    if (events.some((e) => this.state.all.some((x) => x.item === e.item))) {
      return {
        ok: false,
        message: '入れていません。同じ番号の項目がもうあります。',
      };
    }
    if (dry) {
      return {ok: true, count: events.length};
    }
    this.save(
      events.map((event, index) => ({
        seq: this.state.seq + index + 1,
        id: event.id,
        batch: 'import',
        happened: event.happened,
        recorded: core.getTimestamp(now),
        kind: event.kind,
        item: event.item,
        data: event.data,
        by: event.by,
        source: {type: event.source.type, ref: event.source.ref},
        certainty: event.certainty,
      })),
    );
    this.place(layout);
    return {ok: true, count: events.length};
  }
}
/**
 * 保管庫を呼び出す。
 * @param {*} env
 */
const getBook = (env) => env.BOOK.get(env.BOOK.idFromName('main'));

/* ---------- 鍵。リンクに入っている長い乱数だけ。画面もMuseも同じ1つ ---------- */
/**
 * 文字のSHA-256を返す。
 * @param {string} t
 * @return {!Promise<!Uint8Array>}
 */
const digest = async (t) =>
  new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)),
  );
/**
 * 鍵が合っているかどうか。かかる時間から中身を推し量れないように、最後まで比べる。
 * @param {*} candidate
 * @param {*} env
 * @return {!Promise<boolean>}
 */
async function isKey(candidate, env) {
  if (typeof candidate !== 'string' || !candidate || !env.KEY) {
    return false;
  }
  const [x, y] = [await digest(candidate), await digest(env.KEY)];
  let difference = 0;
  for (let i = 0; i < 32; i++) {
    difference |= x[i] ^ y[i];
  }
  return difference === 0;
}

/* ---------- MCP ---------- */
/**
 * Museが積む出来事の形。説明は、Museがそのまま読む。
 */
const EVENT_SCHEMA = z.object({
  what: z
    .enum([
      'make',
      'name',
      'move',
      'link',
      'unlink',
      'drop',
      'by',
      'on',
      'maybe',
      'why',
      'top',
      'type',
      'owner',
      'size',
      'until',
      'weekly',
      'me',
      'person',
      'done',
      'reopen',
      'ask',
      'reply',
      'decide',
      'did',
      'check',
      'void',
      'settle',
    ])
    .describe(
      'make 作った / name 名前を変えた / move 入れ物を変えた / link この次に to / unlink 線を外した / drop 消した（間違って作った、やらないことにした。終わったなら done） / by 締切 / on 決まった日 / maybe 候補 / why 背景（なぜこの項目があるか。起きた事実を1行ずつ） / top 最優先 / type 種類を変えた / owner 担当者 / size 所要の幅 / until 待ちを、いつまで待つか / weekly 使えない時間を、毎週いつか / me 本人の見せる名前 / person ほかの人の見せる名前 / done 終わった / reopen まだ終わっていなかった / ask 相手に渡した（待ちの始まり） / reply 返事が来た / decide 分かれ目が決まった / did 習慣を今日やった / check 今もこのままだと確かめた / void 間違った出来事を打ち消す / settle 推測が合っていたか',
    ),
  item: z
    .string()
    .optional()
    .describe(
      '対象の番号か、名前（1つに決まるなら一部でもよい）。make では仮の番号で、同じ events の中でも、後の change でも、これで指せる',
    ),
  title: z.string().optional(),
  text: z
    .string()
    .optional()
    .describe(
      'why の文。起きた事実と、対処で決めたことだけ（例: カードの番号が変わった。対処のために新しい番号で登録し直す）。起きた日は happened に、だれの言葉かは by に書く。settle で違っていた時は、本人が言った理由',
    ),
  kind: z
    .enum(['task', 'wait', 'goal', 'wish', 'habit', 'block', 'source'])
    .optional()
    .describe(
      'task やること（動詞で言い切る作業） / wait 相手待ち / goal ゴール（いつまでに、どうなっているか。作業ではない。手前の用事を link でつなぐ） / wish いつか / habit 習慣 / block 使えない時間（不在、休み、守りたい時間） / source 大きな流れ（本人が頭の使い方で分けた、いちばん外の区切り。例: 大学、個人。用事ではない）',
    ),
  in: z
    .string()
    .nullable()
    .optional()
    .describe('入れ物。move で null なら一番外'),
  to: z.string().optional(),
  when: z
    .string()
    .optional()
    .describe(
      'link で、item がこの結果に決まった時だけ to へ進むなら、その言葉（例: 続ける）',
    ),
  who: z.string().optional().describe('待つ相手。owner では担当者'),
  day: z
    .string()
    .nullable()
    .optional()
    .describe(
      'by と until の日。2027-01-11 か、時刻も要るなら 2027-01-11T07:59（日本時間）。2027-01-10T23:59+01:00 のように時差を付ければ日本時間に直す。null で外す',
    ),
  days: z
    .array(z.string())
    .optional()
    .describe(
      'on の日。2026-12-28、2026-12-28T16:00、2026-12-28T16:00-17:00、続く日は 2027-02-01..2027-02-07。空で外す',
    ),
  spans: z
    .array(z.string())
    .optional()
    .describe(
      'maybe の候補。2026-12-28、2027-01-05..2027-01-08、「以降」は 2027-01-05.. 。空で外す',
    ),
  yes: z.boolean().optional().describe('top を外すなら false'),
  range: z.array(z.number()).optional().describe('size の [最短, 最長] 日'),
  owner: z.string().optional().describe('make の担当。本人、相手の名前、未定'),
  names: z
    .array(z.string())
    .optional()
    .describe('me と person で、別の書き方の全部'),
  then: z.string().optional().describe('until で、来なければどうするか'),
  week: z
    .string()
    .optional()
    .describe('weekly の曜日。例: 土、月水金。空で外す'),
  time: z.string().optional().describe('weekly の時刻。10:00-12:00'),
  result: z.string().optional().describe('decide の結果'),
  deep: z
    .boolean()
    .optional()
    .describe('drop で中身ごと消すなら true。なければ中身は残り、外に出る'),
  ids: z.array(z.string()).optional().describe('void する出来事の番号'),
  of: z.string().optional().describe('settle する推測の番号'),
  ok: z.boolean().optional().describe('settle で、推測が合っていたか'),
  happened: z.string().optional().describe('この1件だけ違う時'),
  by: z
    .string()
    .optional()
    .describe('誰が言ったか。本人、相手の名前、Muse。省くと Muse'),
  certainty: z
    .enum(['said', 'record', 'guess'])
    .optional()
    .describe('この1件だけ違う時'),
});
/**
 * MuseのMCPサーバーを作る。
 * @param {*} env
 * @return {!McpServer}
 */
function createMcpServer(env) {
  const server = new McpServer(
    {name: 'acasic', title: 'Acasic', version: '1.0.0'},
    {instructions: ABOUT},
  );
  const out = (r) => ({
    content: [{type: /** @type {const} */ ('text'), text: r.text}],
    ...(r.ok ? {} : {isError: true}),
  });
  server.registerTool(
    'look',
    {
      title: '見る',
      description:
        '今の状態を読む。引数なしで、本人が今できること（急ぐ順と理由）、ほかの人の番、担当が決まっていないもの、待ち（誰を何日）、予定と締切の重なり、分かれ目、ゴール、使えない時間、古い項目、確かめること、点検、最近の出来事をまとめて返す。時間の規模で見るなら part: "today"、"week"、"month"、"until"（いちばん遠い締切まで）。from と days で、来週などへずらせる。変える前に必ず呼び、1行目の seen の番号を change に付ける。' +
        describeExamples('look'),
      inputSchema: {
        part: z
          .enum(Object.keys(PARTS))
          .optional()
          .describe(
            `1つの欄だけを全部読む。${Object.entries(PARTS)
              .map(([k, v]) => `${k} ${v}`)
              .join(' / ')}`,
          ),
        within: z.string().optional().describe('この入れ物の中だけ'),
        from: z.string().optional().describe('枠のはじめの日 YYYY-MM-DD'),
        days: z.number().int().optional().describe('枠の日数'),
        find: z.string().optional().describe('名前、相手、担当者で探す'),
        item: z
          .string()
          .optional()
          .describe('1件の詳しい状態と、出来事の履歴、出典'),
      },
      annotations: {readOnlyHint: true, openWorldHint: false},
    },
    async (a) => out(await getBook(env).look(a)),
  );
  server.registerTool(
    'add',
    {
      title: '足す',
      description:
        '新しいタスクを足す。look を先に呼ばなくてよい。要るのは title だけ。担当は本人になる。何のためかが分かれば for に先のゴールを書くと、つながる。ゴール（いつまでに、どうなっているか）そのものは goal: true で足す。ゴールと手前の用事は、1回で一緒に足せる。1つを後から分ける時は、in に元の項目の名前を書いて、分けた分を並べる。すでにあるものを変える時は change。' +
        describeExamples('add'),
      inputSchema: {
        items: z
          .array(
            z.strictObject({
              title: z
                .string()
                .min(1)
                .describe(
                  '何をするか。日付は by へ。goal なら、いつまでに、どうなっているか（例: 3月末までに申請が通っている）',
                ),
              goal: z
                .boolean()
                .optional()
                .describe(
                  '本人のゴールなら true。することではなく、終わった時の状態。本人が言ったものだけ。あなた自身の目標や計画は入れない',
                ),
              for: z
                .string()
                .optional()
                .describe(
                  '何のためか。この次に来るゴールか用事の名前。一緒に足すものでも、前からあるものでもよい',
                ),
              who: z.string().optional().describe('相手の名前'),
              waiting: z
                .boolean()
                .optional()
                .describe('who の返事を待っているなら true'),
              by: z
                .string()
                .optional()
                .describe('締切。2027-01-11 か 2027-01-11T07:59'),
              on: z
                .string()
                .optional()
                .describe('決まった日。2026-12-28 か 2026-12-28T16:00-17:00'),
              in: z.string().optional().describe('入れる先の名前か番号'),
              guess: z.boolean().optional().describe('推測なら true'),
              why: z
                .array(
                  z.strictObject({
                    day: z.string().describe('起きた日。2026-12-27'),
                    text: z
                      .string()
                      .describe('起きた事実と、対処で決めたこと。1行'),
                    by: z
                      .string()
                      .optional()
                      .describe('だれの言葉か。本人、相手の名前。省くと Muse'),
                  }),
                )
                .max(10)
                .optional()
                .describe(
                  '背景。なぜこれがあるか。事実を日付順に。確認した報告や解釈は書かない。推測の項目にも付ける',
                ),
            }),
          )
          .min(1)
          .max(40),
        said: z.string().optional().describe('本人の言葉。1行'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (a) => out(await getBook(env).addTasks(a)),
  );
  server.registerTool(
    'change',
    {
      title: '変える',
      description:
        '起きたことを積んで、状態を変える。全部通るか、全部やめるかのどちらか。try: true なら保存せず、どうなるかだけを返す。順は、look で seen を読む、change で積む、返った seen を次に使う。例の seen は、読んだ番号に変える。' +
        describeExamples('change'),
      inputSchema: {
        events: z.array(EVENT_SCHEMA).min(1).max(80),
        source: z.object({
          type: z.enum(['chat', 'mail', 'calendar']),
          ref: z
            .string()
            .describe(
              '原文へ戻れる手がかり。だれとの、いつの話かだけを短く。中身や理由は書かない',
            ),
          quote: z.string().optional().describe('短い引用。1行'),
        }),
        certainty: z.enum(['said', 'record', 'guess']),
        happened: z
          .string()
          .describe('いつ起きたか。2026-12-25 か 2026-12-25T14:30（日本時間）'),
        seen: z
          .number()
          .int()
          .describe('最後に look か change が返した seen の番号'),
        batch: z
          .string()
          .optional()
          .describe(
            'この変更に自分で付ける番号（英数字4〜30文字、毎回別）。返事が切れた時、同じ番号で送り直せば2度は積まない。undo もこの番号で指せる',
          ),
        try: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (a) => out(await getBook(env).change(a)),
  );
  server.registerTool(
    'undo',
    {
      title: '戻す',
      description:
        '直前の change を打ち消す。記録には両方残る。その後に本人が画面で変えていたら断り、何が変わったかを返す。',
      inputSchema: {
        batch: z
          .string()
          .optional()
          .describe(
            'change が返した番号。付けると、送り直しても2つ戻ることはない',
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (a) => out(await getBook(env).undo(a)),
  );
  server.registerTool(
    'request',
    {
      title: '改善を頼む',
      description:
        'Acasicという道具そのものの不具合や要望を、作っているClaudeへ直接出す。本人に文書を運ばせない。引数なしで、前に出した要望と返事を読む。項目や予定は、ここではなく change で積む。',
      inputSchema: {
        title: z.string().max(120).optional().describe('何が困るかを1行で'),
        text: z
          .string()
          .max(20000)
          .optional()
          .describe(
            '何をしたら、どうなって、どうなってほしいか。本人の言葉があれば引用する。1件に1つの話',
          ),
        kind: z
          .enum(['bug', 'want'])
          .optional()
          .describe('bug 動きがおかしい / want こうしたい'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (a) =>
      out(
        await ask(
          env.REQUESTS,
          {keep: (r) => getBook(env).keep(r), all: () => getBook(env).wanted()},
          a,
        ),
      ),
  );
  return server;
}
/**
 * MCPの要求に答える。
 * @param {!Request} request
 * @param {*} env
 * @return {!Promise<!Response>}
 */
async function handleMcp(request, env) {
  if (request.method !== 'POST') {
    return new Response(null, {status: 405, headers: {Allow: 'POST'}});
  }
  const server = createMcpServer(env);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const headers = new Headers(request.headers);
  headers.set('accept', 'application/json, text/event-stream'); // 返事はいつもJSONなので、JSONだけを受け取る相手も断らない
  return transport.handleRequest(new Request(request, {headers}));
}

/* ---------- 画面のAPI ---------- */
/**
 * JSONの返事を作る。
 * @param {*} v
 * @param {number=} status
 * @param {!Object<string, string>=} headers
 * @return {!Response}
 */
const jsonResponse = (v, status = 200, headers = {}) =>
  Response.json(v, {
    status,
    headers: {'cache-control': 'no-store', ...headers},
  });
/**
 * 画面のAPIの要求に答える。
 * @param {!Request} request
 * @param {*} env
 * @param {!URL} url
 * @return {!Promise<!Response>}
 */
async function handleApi(request, env, url) {
  const store = getBook(env);
  const to = `${request.method} ${url.pathname.slice(4)}`;
  const num = (k) => Math.max(0, Number(url.searchParams.get(k)) || 0);
  if (to === 'GET /state') {
    return jsonResponse(await store.read(num('after'), num('moved')));
  }
  if (to === 'GET /recall') {
    return jsonResponse(await store.recall());
  }
  const POST = {
    '/add': (x) => store.add(x),
    '/layout': (x) => store.place(x.items),
    '/recall': (x) => store.recall(x),
    '/import': (x) => store.take(x),
  };
  const run =
    request.method === 'POST' &&
    Object.hasOwn(POST, url.pathname.slice(4)) &&
    POST[url.pathname.slice(4)];
  if (!run) {
    return jsonResponse({message: 'ありません'}, 404);
  }
  const text = await request.text();
  if (text.length > (url.pathname === '/api/import' ? 5e6 : 1e5)) {
    return jsonResponse({message: '大きすぎます'}, 413);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    /* 下で断る */
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({message: 'JSONではありません'}, 400);
  }
  return jsonResponse(await run(body));
}
const CONTENT_TYPES = {
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
};
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// つながらない時に原因を追えるように、要求の種類と結果だけを残す。鍵と中身は残さない
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const answer = await routeRequest(request, env, url);
    const safePath = url.pathname.replace(/^\/m\/.*/, '/m/…');
    if (safePath !== '/api/state' || answer.status !== 200) {
      console.log(
        JSON.stringify({
          at: `${request.method} ${safePath}`,
          status: answer.status,
          client: (request.headers.get('user-agent') ?? '').slice(0, 80),
        }),
      );
    }
    return answer;
  },
};
/**
 * 要求を、画面、API、MCPに振り分ける。画面そのものに秘密は無く、中身は鍵が合ってから届く。
 * @param {!Request} request
 * @param {*} env
 * @param {!URL} url
 * @return {!Promise<!Response>}
 */
async function routeRequest(request, env, url) {
  // 画面そのものに秘密は無い。中身は鍵が合ってから届く
  const path = url.pathname;
  const file = path === '/' ? '/index.html' : path;
  if (
    Object.hasOwn(page, file) &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    return new Response(request.method === 'HEAD' ? null : page[file], {
      headers: {
        'content-type': `${CONTENT_TYPES[file.split('.').pop()]}; charset=utf-8`,
        'cache-control': 'no-cache',
        'x-robots-tag': 'noindex',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy': CSP,
      },
    });
  }
  // Museのリンク /m/鍵 。見出しに鍵を付けられる相手は /mcp でもよい
  const link = /^\/m\/([\w-]+)\/?$/.exec(path)?.[1];
  const key =
    link ??
    /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!link && path !== '/mcp' && !path.startsWith('/api/')) {
    return jsonResponse({message: 'ありません'}, 404);
  }
  if (!(await isKey(key, env))) {
    return link
      ? jsonResponse({message: 'このリンクは使えません'}, 404)
      : jsonResponse({message: '鍵が違います'}, 401);
  }
  return link || path === '/mcp'
    ? handleMcp(request, env)
    : handleApi(request, env, url);
}
