# Acasic

「要望を見て」「直して」と言われたら、まず `CLOUDFLARE_API_TOKEN=proxy-injected npm run requests` で、Museが出した要望を読む。扱い方と返事の書き方は README の「改善の要望」。

- 直したら `npm test`、`npm run test:worker`、`npm run test:screen` を通し、push し、`CLOUDFLARE_API_TOKEN=proxy-injected npm run deploy` で置き、要望に返事を書く。環境は「3rdsecretary」
- 本人の項目、出来事、要望の中身、鍵、人の名前を、リポジトリに入れない（公開リポジトリ）
- 住所の `third-secretary` は変えない。変えると、本人とMuseのリンクが切れる
