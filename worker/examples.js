/**
 * @fileoverview Museに見せる、道具の使い方の例。道具の説明に、そのまま入る。
 * どれも test/worker.mjs が本物の道具に順に通すので、通らない例は残らない。中身は作り物。
 */

/**
 * change の全部に要る、出典、確かさ、起きた日時。seen は直前に読んだ番号に変える。
 * @param {string} day
 */
const said = (day) => ({
  source: {type: 'chat', ref: 'Museとの会話'},
  certainty: 'said',
  happened: day,
  seen: 42,
});

/**
 * @typedef {{when: string, tool: string, args: !Object}} Example when は、本人が何を言ったか、何が分かった時か。
 */

/** @type {!Array<Example>} */
export const EXAMPLES = [
  {
    when: '「本を返さなきゃ、1月8日まで。あと牛乳も」',
    tool: 'add',
    args: {
      items: [{title: '本を返す', by: '2027-01-08'}, {title: '牛乳を買う'}],
      said: '本を返さなきゃ、1月8日まで。あと牛乳も',
    },
  },
  {
    when: '「2月末までに申請を通したい。申請書は自分で書いて、甲さんに見てもらう」。1回で、順番までつなぐ',
    tool: 'add',
    args: {
      items: [
        {
          title: '2月末までに申請が通っている',
          goal: true,
          by: '2027-02-28',
        },
        {title: '申請書を書く', for: '申請書を見てもらう'},
        {
          title: '申請書を見てもらう',
          who: '甲さん',
          waiting: true,
          for: '2月末までに申請が通っている',
        },
      ],
    },
  },
  {
    when: 'メールから、たぶん要る用事に気づいた。本人はまだ言っていない',
    tool: 'add',
    args: {
      items: [
        {
          title: '会費を2万円送る',
          guess: true,
          why: [
            {
              day: '2026-12-20',
              text: '会費の案内が届いた。期限までに送る',
              by: '乙さん',
            },
          ],
        },
      ],
    },
  },
  {
    when: '「何からやればいい？」',
    tool: 'look',
    args: {},
  },
  {
    when: '「申請って、今どうなってる？」',
    tool: 'look',
    args: {item: '申請書を書く'},
  },
  {
    when: '「申請書、書き終わった」',
    tool: 'change',
    args: {
      events: [{what: 'done', item: '申請書を書く'}],
      ...said('2026-12-26'),
    },
  },
  {
    when: '甲さんから返事のメールが来た',
    tool: 'change',
    args: {
      events: [{what: 'reply', item: '申請書を見てもらう'}],
      source: {type: 'mail', ref: 'メール「申請書の件」12/27 甲さん'},
      certainty: 'record',
      happened: '2026-12-27',
      seen: 42,
    },
  },
  {
    when: '「本を返すの、10日でいいって。あと、牛乳はもういらない」',
    tool: 'change',
    args: {
      events: [
        {what: 'by', item: '本を返す', day: '2027-01-10'},
        {what: 'drop', item: '牛乳を買う'},
      ],
      ...said('2026-12-27'),
    },
  },
  {
    when: '「大学と個人で分けて。本を返すのは大学」。大きな流れは、頼まれた時だけ作る',
    tool: 'change',
    args: {
      events: [
        {what: 'make', item: 'univ', title: '大学', kind: 'source'},
        {what: 'make', item: 'home', title: '個人', kind: 'source'},
        {what: 'move', item: '本を返す', in: 'univ'},
      ],
      ...said('2026-12-27'),
    },
  },
];

/**
 * 1つの道具の例を、説明の終わりに付ける文にする。
 * @param {string} tool
 * @return {string}
 */
export const describeExamples = (tool) =>
  `\n例\n${EXAMPLES.filter((x) => x.tool === tool)
    .map(({when, args}) => `- ${when}\n  ${JSON.stringify(args)}`)
    .join('\n')}`;
