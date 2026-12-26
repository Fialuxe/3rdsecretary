/**
 * @fileoverview Museが出す改善の要望。
 * 原本は保管庫（書いた直後から読める）に置き、作る側が読めるようにKVへ写す。返事はKVに来る。
 * KVの一覧には、書いた直後のものが最大1分ほど出ないので、読み戻しには使わない。
 */

/**
 * 返事の種類と、Museに見せる言葉。
 */
export const ANSWER_LABELS = {
  done: '直した',
  wont: '直さない',
  ask: '聞きたいことがある',
  hold: '本人の承認待ち',
};
/**
 * 日本時間の今を、分まで返す。
 * @return {string}
 */
const getTimestamp = () =>
  new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16);
/**
 * 要望を受け取る。題も中身もなければ、前に出した要望と返事を返す。
 * @param {*} requestStore
 * @param {{keep: function(*): *, all: function(): *}} bookStore
 * @param {{title?: string, text?: string, kind?: string}} request
 * @return {!Promise<{ok: boolean, text: string}>}
 */
export async function ask(requestStore, bookStore, request) {
  const all = new Map((await bookStore.all()).map((r) => [r.id, r]));
  for (const {name} of (await requestStore.list({prefix: 'r:'})).keys) {
    const id = name.slice(2);
    if (!all.has(id)) {
      const r = await requestStore.get(name, 'json');
      if (r) {
        all.set(id, {...r, id});
      }
    }
  } // 前の版で出したもの
  if (!request.title && !request.text) {
    const list = [...all.values()].sort((x, y) => (x.at < y.at ? 1 : -1));
    const rows = await Promise.all(
      list.slice(0, 20).map(async (r) => {
        const b = await requestStore.get(`a:${r.id}`, 'json');
        return `- ${r.at.slice(0, 10)} ${r.title}［${r.id}］ ${b ? `${ANSWER_LABELS[b.state] ?? b.state}（${b.at.slice(0, 10)}）: ${b.text}${b.checked ? `。確かめたこと: ${b.checked}` : ''}` : 'まだ返事はない'}`;
      }),
    );
    return {
      ok: true,
      text: [
        `要望 ${list.length}件（新しい順、20件まで。返事は、書かれてから1分ほど遅れて出ることがある）`,
        ...rows,
      ].join('\n'),
    };
  }
  const title = request.title?.trim();
  const text = request.text?.trim();
  if (!title || !text) {
    return {
      ok: false,
      text: '出していません。title と text の両方が要ります。',
    };
  }
  const print = [
    ...new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify([title, text])),
      ),
    ),
  ]
    .slice(0, 5)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const save = ({id, ...r}) => requestStore.put(`r:${id}`, JSON.stringify(r));
  const old = [...all.values()].find((r) => r.id.endsWith(print));
  if (old) {
    await save(old);
    return {
      ok: true,
      text: `同じ要望は、もう届いています［${old.id}］。増やしていません。`,
    };
  }
  if (all.size >= 500) {
    return {
      ok: false,
      text: '出していません。要望が500件たまっています。本人に知らせてください。',
    };
  }
  const timestamp = getTimestamp();
  const entry = {
    id: `${timestamp.slice(0, 10).replaceAll('-', '')}-${print}`,
    at: timestamp,
    kind: request.kind ?? 'want',
    title,
    text,
  };
  await bookStore.keep(entry);
  await save(entry);
  return {
    ok: true,
    text: `要望を出しました［${entry.id}］。Claudeが週1回（月曜の朝）に1件ずつ読み、要るかを検討してから、直すか、理由を付けて断る。結果は、request を引数なしで呼ぶと読める。`,
  };
}
