# Museのこと

台帳につなぐAI秘書「Muse」が何で、道具をどう扱うか。道具の形を変える前に読む。2026-12-27に調べた。

読んだ範囲は、どれも検索結果の要約だけ。Metaの公式ページと、下の各ページの本文は、作業環境の通信の許可の外で読めなかった。Museという名前から、Metaの製品のことだと見なしている。

| 分かったこと | 出典 | 確かさ |
|---|---|---|
| Metaの個人向けAIエージェント。2026年9月8日に米国で始まった。利用者ごとの仮想マシンで動き、会話をまたいで覚える | [1][2] | 公式の題名と報道が一致 |
| Muse自身にも「ゴール」がある。長く続く目的を渡すと、アプリを閉じた後も進める | [3] | 第三者の解説 |
| 外の道具は、公開のHTTPSで動くMCPサーバーを、会話で頼んでつなぐ | [4] | 第三者の解説。人によって使えないという記述もある |
| 道具を、読む、書く、注意が要る書き込みの3つに分ける。分け方は、道具の印 `readOnlyHint` と `destructiveHint` から決まる。読み書きが混ざる道具は、書く扱い | [5][6] | 第三者の解説 |
| 取り返しのつかないことの前に、本人に聞く | [3] | 第三者の解説 |

## 道具の形に使ったこと

- 書く道具には、`destructiveHint: false` を付けたままにする。台帳は追記だけで、`undo` で戻せるので、事実と合う
- ゴールと、手前の用事と、そのつながりを、`add` の1回で作れる。呼ぶ回数が減り、読み直しも要らない
- Muse自身の「ゴール」と取り違えないように、「本人のゴール。あなた自身の目標や計画は入れない」と道具の説明に書いた

## 見つからなかったこと

- 道具の一覧や説明を、Museがいつ読み直すか。新しい欄を使わない時は、つなぎ直して確かめる
- 道具の数、説明の長さ、待ち時間の上限

## 出典

1. Meta, "Introducing Muse: The World's First Personal AI Agent Built for Everyone", 2026. https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/
2. Axios, "Meta debuts Muse, its long-planned personal AI agent", 2026. https://www.axios.com/2026/09/08/meta-debuts-muse-personal-ai-agent
3. "How to Use Muse: The Complete Guide". https://museexplained.com/guide/ と、同じ検索に出た解説
4. Arcade, "Meta Muse MCP setup". https://www.arcade.dev/blog/connect-meta-muse-mcp-gateway/
5. refractionPOINT, lc-mcp-server PR 95. https://github.com/refractionPOINT/lc-mcp-server/pull/95
6. 9io, "Meta Muse connectors: how to build one and get it approved". https://9io.ai/blog/meta-muse-connectors
