# BrightBroom Bot 兵庫県版（hyogo-bot）

兵庫県の公式情報をもとに、行政手続きや公的制度を案内するチャットボットです。BrightBroom が個人で運営しており、**兵庫県の公式サービスではありません**。

**公開中: https://hyogo-bot.bright-broom.com**

全国向けの [BrightBroom Bot（bright-broom/chat-bot）](https://github.com/bright-broom/chat-bot) を履歴ごと引き継いで作った兵庫県版です。元をたどると [チームみらい](https://github.com/team-mirai) の [mirai-gbot](https://github.com/team-mirai/mirai-gbot) をフォークして改変したもので、ライセンスは同じ AGPL-3.0-or-later です。

[Void](https://github.com/voidzero-dev/void)（Vite ベース）+ React + TypeScript のチャットボットで、回答は [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) の LLM（既定は Google Gemma 4）で生成します。API キーは不要で、Workers AI の無料枠（1 日 10,000 Neurons）の範囲なら無料で動きます。[Cloudflare Workers](https://developers.cloudflare.com/workers/) 上で動かしています。画面の切り替えスイッチなどには [React Aria](https://react-aria.adobe.com/) を使い、キーボード操作や読み上げへの対応をそろえています。

## 兵庫県版のロードマップ

Web 検索に頼らず、兵庫県の公式ページを自分で集めて検索インデックス（RAG）を作り、見つかった根拠だけで答える形に移行します。

| フェーズ | 内容 | 状態 |
| --- | --- | --- |
| P1 収集 | 県庁サイト（web.pref.hyogo.lg.jp）のクローラー。本文・更新日・問い合わせ先を取り出して保存（`crawler/`、`sources/registry.json`） | 公開中（県庁・旅券事務所・県警の免許と手続き） |
| P2 インデックス | D1 の全文検索（全ページ）＋ Vectorize の意味検索（主要ページ）。取り込み API・送信スクリプト・定期更新 | 公開中 |
| P3 回答 | 検索結果だけを根拠に回答し、出典を必ず付ける。市町の担当なら市町の窓口へ案内 | 公開中 |
| P4 評価 | `bench/` に兵庫県向けの質問セットを追加し、正しいページを引けたかも測る | 検索の評価のみ（`npm run bench:retrieval`） |
| P5 公開 | 非公式の明示・免責・リンク切れの監視を入れて公開 | 公開中（監視はこれから） |
| P6 拡張 | 神戸市など県内 41 市町のサイト、PDF、多言語 | 未着手 |

県内の市町は、`sources/registry.json` に 1 件ずつ追加していきます（全国地方公共団体コードで管轄を区別）。

### 県のページの扱い

兵庫県ホームページの文章の著作権は兵庫県にあり、著作権法で認められた範囲を超える複製・転用はできません。このため、集めた本文は検索用にだけ使い、画面には要約と出典リンクだけを出します（本文をそのまま長く表示しない）。集めたデータ（`data/`）はリポジトリに含めません。リンクは通常のリンクで張り、フレーム内には表示しません。

## クローラー（P1）

```bash
npm run crawl -- --source hyogo-pref --limit 20   # 動作確認（先頭 20 ページ）
npm run crawl -- --source hyogo-pref              # 全件（1 秒に 1 回のペース）
```

- 対象 URL は、分類トップなど `seeds` からリンクを幅優先でたどって集め、最後に県のサイトマップの残りを確認します。県のサイトマップ（約 2 万 3 千件）は古い URL が多く、2026 年 12 月に 60 件を抜き取ったところ 44 件が 404 だったため、サイトマップだけには頼りません
- 県庁サイトのほか、県庁サイトから案内だけされている旅券事務所（www.hyogo-passport.jp）と、県警の免許・手続きのページも集めます。作りが単純なサイトは `crawler/extract/simple.ts` に本文の場所を書くだけで足せます
- `sources/registry.json` の `include` / `exclude` で絞ります。県庁サイトでは記者発表（`/press/`）・知事関連（`/governor/`、プロフィールを除く）・PDF などのファイルを除外。「?」付きの URL は、同じ内容の別 URL が際限なく増えるため、どのサイトでも対象外
- 表は 1 行を「 | 」区切りの 1 行にし（結合セルは下の行にも値を入れる）、ほかのサイトへのリンクには URL を添えます。取り出し方を変えたら `crawler/record.ts` の `EXTRACTOR_VERSION` を上げてください（全ページを順に取り直します）
- 取り出す項目: タイトル、パンくず、本文（`#tmp_contents`）、更新日（`#tmp_update`）、問い合わせ先（`#tmp_inquiry_cnt` の部署・電話・FAX・メール）、ページ ID、種類（`article` 中身のあるページ / `listing` 分類ページなどの一覧）
- 結果は `data/pages/<source>.jsonl`（1 行 1 ページ）に出力。2 回目以降は ETag / Last-Modified を使って変わったページだけ取り直します
- アクセスは 1 秒に 1 回、User-Agent にこのリポジトリの URL を入れて名乗ります

## 検索インデックス（P2）

回答の根拠にする県のページを、Cloudflare の無料枠の中で 2 通りに索引しています。

- **全文検索（D1・全ページ）**: 本文を 500 字前後の断片に分け、2 文字ずつずらした組（bigram）にして FTS5 に入れる（`lib/rag/text.ts`・`db/schema.sql`）。日本語の単語分割がなくても「申請」のような 2 文字の語まで部分一致で見つかる
- **意味検索（Vectorize・主要ページ）**: Workers AI の `@cf/baai/bge-m3`（1024 次元）で埋め込みを作る。無料枠の保存量（500 万次元）に収まるよう、中身のあるページを更新日の新しい順に約 4,500 件まで入れる
- 質問が来たら両方で探し、順位を混ぜたうえで、語の一致・年度の新しさ・ページの種類で並べ直す（`lib/rag/rank.ts`）。上位 4 ページから質問に関係する部分を選び、「資料」としてプロンプトに入れる（`lib/rag/search.ts`）。資料がなければ推測せず窓口を案内させる
- 話し言葉と公式ページの言葉の違い（引っ越し → 転入・転出など）は `lib/rag/text.ts` の `SYNONYMS` で補う
- 出典は、モデルに「[資料1]」と番号だけを書かせ、題名と URL はプログラムが検索結果から付ける。モデルが書いた URL は、資料にあるものだけを残す（`lib/chat/citations.ts`）
- 番地・電話番号・金額は、回答を流しながら資料と照合する（`lib/chat/numbers.ts`）。資料にない数字は「公式ページでご確認ください」に置きかえ、直前の地名が同じ番地が資料に 1 つだけあれば、それに直す。件数は `chat.completed` ログの `numbersCorrected` / `numbersWithheld` で分かる

取り込みの流れ:

1. `npm run crawl` で県のページを集める（途中で止めても続きから再開）
2. `INGEST_TOKEN=... npm run upload-index` で、変わったページだけを本番の `/api/admin/ingest` に送る。D1 の無料枠（1 日 10 万行の書き込み）を超えないよう、1 回に書く量を区切る（`--max-rows`、既定 8 万行。続きは翌日）
3. `/api/admin/ingest` は Worker のシークレット `INGEST_TOKEN`（32 文字以上）がないと使えない

初回の取り込みのあとは、Cloudflare の定期実行（`crons/refresh.ts`、1 分ごと）が、最大 8 件ずつ取り直します（`lib/rag/refresh.ts`）。

- 新しく見つけた URL と、確認が古いページを必ず混ぜます（新しい URL だけを優先すると、既存ページの内容が古いまま残るため）
- 回答の根拠に使ったページは、最後の確認から 1 日以上たっていれば次の回で優先して確認します
- 旅券事務所・県警など、ページ数の少ない情報源は毎日 3 時（日本時間）から全ページを確認します（休業や受付停止のお知らせに間に合わせるため）
- 変わっていないページは 304 で済ませ、変わったページだけ索引を入れ替えます。本文が同じでも、電話番号や更新日が変われば反映します
- 消えた・転送された・中身がなくなった・対象外になったページは索引から消します。サイトの作りが変わって読めないときは前の内容を残し、`refresh.unreadable` をエラーログに出します
- 台帳に情報源や `seeds` を足すと、デプロイ後の定期更新から、ほかの未確認の URL より先に集まり始めます
- 無料プランの CPU 時間に合わせ、1 回に HTML を解析するのは 2 件まで（1 日 最大 2,880 件）。全ページの作り直しには 5〜8 日かかります

D1 のデータベース `hyogo-bot` はダッシュボードで作成済み（`void.config.ts`）。Vectorize のインデックス `hyogo-bot-pages`（1024 次元・cosine）はダッシュボードから作れないため、Workers Builds のビルド時に `scripts/ensure-vectorize.mjs` が作る（作成済み）。

## ローカルで動かす

```bash
npm install
npx void account login   # Workers AI は手元からも Cloudflare 上で実行されるため、ログインが必要
npm run dev
```

http://localhost:5173 を開きます。設定値を変えたいときは、ルートに `.env` を作って書きます（使える名前は `env.ts` を参照。空でも動きます）。

本番と同じ形（ビルド後の Worker）で確認したいときは:

```bash
npm run build
npx wrangler dev --config dist/ssr/wrangler.json   # http://localhost:8787
```

## Cloudflare にデプロイ

設定は `void.config.ts`（Worker 名 `hyogo-bot`・Workers AI）にあります。`npm run build` で `dist/client`（画面）と `dist/ssr`（Worker と `wrangler.json`）ができ、それを Wrangler でデプロイします。

### GitHub 連携（Workers Builds、推奨）

GitHub Actions の実行枠を使わずに、Cloudflare 側でビルド・デプロイします。

1. Cloudflare ダッシュボードの **Workers & Pages → Create → Import a repository** でこのリポジトリを選ぶ
2. ビルド設定
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy --config dist/ssr/wrangler.json`
   - Non-production branch deploy command: `npx wrangler versions upload --config dist/ssr/wrangler.json`
3. 任意の設定値があれば、Worker の **Settings → Variables and Secrets** に追加（Workers AI を使うだけなら不要）
4. 独自ドメインは Worker の **Settings → Domains & Routes → Add → Custom domain** で `hyogo-bot.bright-broom.com` を追加する（1 階層のサブドメインなので、無料の Universal SSL の対象になる）

以降は `main` への push で本番が自動デプロイされます。

### 手元から直接デプロイ

```bash
npx wrangler login
npm run deploy
```

`npx void deploy --platform cloudflare` でもデプロイできますが、このリポジトリでは Workers Builds と同じ Wrangler の経路にそろえています。

## 構成

- `src/App.tsx` — 画面全体の状態と送信。トップは `src/Landing.tsx`、会話は `src/chat/ChatView.tsx`。回答の途中で止める「停止」、回答の「コピー」、エラー時の「もう一度送る」、支援制度モードの「この内容で制度を案内して」、長い回答の続きへ進む「続きを見る」があります。入力欄は複数行で、パソコンでは Enter で送信・Shift+Enter で改行（日本語入力の確定では送信しない）。「文字・ふりがな」で文字サイズ（標準・大・特大）・ふりがな・「やさしい日本語」モードを切り替えられます（設定はブラウザに保存）。切り替えのスイッチとボタンは React Aria の `Switch` / `ToggleButtonGroup`
- お住まいの市町: 地図（`src/map/HyogoMap.tsx`）か一覧（`src/map/TownPicker.tsx`）で選ぶと、`/api/chat` に `place` として送ります。プロンプトに「相談者は兵庫県◯◯市に住んでいる」と入れ、場所を聞く質問で地名がないときだけ検索にも足します（`lib/rag/places.ts` の `withPlace`）。選んだ市町はブラウザにだけ保存します
- 地図のデータ: `src/map/hyogo-map.ts` は `node scripts/build-map.mjs` で作ります。元は「国土数値情報（行政区域データ）」（国土交通省）をスマートニュース メディア研究所が加工したものです
- 出典と電話番号: 回答の末尾の「出典:」は本文から分けて一覧で見せ（`lib/client/answer.ts`）、電話番号は押すとかけられるリンクにします
- `src/useSpeechRecognition.ts` — ブラウザの Web Speech API による日本語の音声入力。対応ブラウザ（Chrome・Edge・Safari など）でのみ入力欄にマイクボタンが表示されます
- `routes/api/chat.ts` — チャット API の入口（Void のサーバールート）。Cloudflare のバインディングを `lib/chat/handler.ts` に渡すだけです。`handler.ts` は検証 → レート制限 → プロンプト組み立て → LLM 呼び出し → ストリーミング返却の流れだけを書き、処理の中身は `lib/chat/` に分けています（下の「コードの構成」参照）
- LLM: 既定は Cloudflare Workers AI の `@cf/google/gemma-4-26b-a4b-it`（`void.config.ts` の `ai` バインディング）。環境変数 `WORKERS_AI_MODEL` で別のモデル（例: `@cf/zai-org/glm-4.7-flash`）に変えられます
  - 費用: Workers AI は 1 日 10,000 Neurons まで無料（毎日 0 時 UTC にリセット）。1 往復あたり数十 Neurons 程度なので、1 日数百回の会話までは無料枠に収まる見込みです。**Workers の無料プランなら、無料枠を超えた分はエラーになるだけで課金されません**（有料プランでは超過分が $0.011 / 1,000 Neurons で課金）
  - Workers AI では Web 検索をせず、検索インデックスで見つけた公式ページを根拠にして出典を付けます
  - `OPENROUTER_API_KEY` を設定すると OpenRouter に切り替わり、政府・自治体サイトに限定した Web 検索と出典表示が使えます（モデルは `OPENROUTER_MODEL`、既定 `openai/gpt-6-luna`）
- 振り仮名: 「文字・ふりがな」のスイッチで、漢字に振り仮名（HTML の `<ruby>` 要素）を付けて表示できます。読みは形態素解析ライブラリ [kuromoji](https://github.com/takuyaa/kuromoji.js) を使って**ブラウザ上で**求めます（`src/Furigana.tsx` / `lib/furigana-core.ts`、外部 API は使いません）。辞書（約 17MB）は Worker に同梱できないため、ビルド時に `public/kuromoji-dict/` へコピーして静的ファイルとして配り、振り仮名を初めてオンにしたときだけ読み込みます
- 支援制度を探す（AI インタビュー）: 最初の画面の「使える支援制度を探す」ボタンで開始。ボットが困りごと・世帯構成・市区町村・収入の目安などを一問ずつ聞き取り、利用できそうな給付・手当・減免・貸付・相談窓口を、申請先・期限・出典つきで一覧表示します。氏名や詳しい住所などの個人情報は聞きません。API には `mode: "support"` を付けて送り、専用のシステムプロンプトに切り替えます
- 回答しない話題: `lib/chat/blocked.ts` に名前（表記ゆれは正規化して比較）を登録すると、その人物についての質問には LLM を呼ばずに定型の断り文を返します。間接的に指す質問用の指示文も `BLOCKED_TOPIC_RULE` に書けます。既定では何も登録していません
- Web 検索（OpenRouter 利用時のみ）: OpenRouter の web プラグインで最新情報を検索した上で回答します。検索対象は政府・自治体の公式ドメイン（`go.jp` / `lg.jp` とそのサブドメイン）だけに限定しており、それ以外のサイトは検索・出典表示の対象になりません。対象ドメインは `SEARCH_ALLOWED_DOMAINS`（カンマ区切り）で変更できます。参照したページは回答末尾に出典として表示されます。`OPENROUTER_WEB_SEARCH=false` で無効化できます（検索 1 回あたり追加コストがかかります）

## 全体の仕組み

```mermaid
flowchart LR
  user(["利用者のブラウザ"])

  subgraph edge["Cloudflare（エッジ）"]
    direction TB
    assets["静的ファイル<br/>画面・振り仮名辞書"]
    worker["Worker: Void<br/>POST /api/chat"]
    cache[("回答キャッシュ<br/>Cache API")]
    ai["Workers AI<br/>Gemma 4（既定）"]
  end

  openrouter["OpenRouter<br/>（API キーを設定したときだけ）<br/>go.jp / lg.jp 限定の Web 検索"]

  user -- "ページ表示" --> assets
  user -- "質問（ストリーミング）" --> worker
  worker <-- "1 問目の短い質問" --> cache
  worker -- "既定" --> ai
  worker -. "OPENROUTER_API_KEY" .-> openrouter
  user -. "振り仮名はブラウザ内で解析<br/>（kuromoji）" .-> assets
```

### 質問が届いてから回答を返すまで

```mermaid
sequenceDiagram
  autonumber
  participant B as ブラウザ
  participant W as /api/chat（Worker）
  participant C as 回答キャッシュ
  participant L as LLM（Workers AI / OpenRouter）

  B->>W: 会話（直近 10 件まで）・モード・やさしい日本語
  W->>W: 送信元チェック・レート制限・入力の検証と切り詰め
  alt 1 問目の短い質問
    W->>C: キー = SHA-256（プロンプトの版・モデル・モード・日付・質問）
    alt キャッシュあり
      C-->>W: 当日の回答
      W-->>B: そのまま返す（LLM は呼ばない・X-Answer-Cache: HIT）
    end
  end
  W->>L: 短いシステムプロンプト ＋ 圧縮した履歴（出力上限つき）
  L-->>W: SSE で少しずつ
  W-->>B: 本文テキストだけを順に流す（出典は許可ドメインのみ）
  W->>W: 完了ログ（トークン数・キャッシュ結果。入力本文は残さない）
  opt 1 問目で成功した回答
    W->>C: 保存（レスポンス後に waitUntil）
  end
  Note over B,W: 「停止」「新しい相談」で中断すると、上流の生成も止める
```

## LLM の消費を抑える工夫

Workers AI の無料枠（1 日 10,000 Neurons）を長く使えるよう、トークンを使う場所ごとに対策しています。入力（システムプロンプトと履歴）が費用の大半を占めるので、そこを中心に削っています。

```mermaid
flowchart TD
  q["質問が届く"] --> blocked{"回答しない話題？"}
  blocked -- "はい" --> fixed["定型文を返す<br/>（LLM なし）"]
  blocked -- "いいえ" --> first{"1 問目で 60 字以内？"}
  first -- "はい" --> hit{"当日のキャッシュあり？"}
  hit -- "あり" --> zero["キャッシュを返す<br/>消費 0"]
  hit -- "なし" --> trim
  first -- "いいえ" --> trim["履歴を圧縮<br/>直近 10 件・合計 6,000 字<br/>過去の回答は冒頭 800 字"]
  trim --> prompt["短いシステムプロンプト<br/>（使わない機能の指示は入れない）"]
  prompt --> cap["出力の上限<br/>通常 1,200 / 支援制度 2,400 トークン"]
  cap --> llm["LLM を呼ぶ"]
  llm --> stop{"途中で停止？"}
  stop -- "はい" --> abort["上流の生成も中断"]
  stop -- "いいえ" --> done["完了ログ → 成功したら 1 問目はキャッシュ"]
```

| 対策 | 内容 | 効果の目安 |
| --- | --- | --- |
| システムプロンプトの圧縮 | 重複した指示を削り、Web 検索がないときは検索の指示を入れない。安全に関わる指示（緊急時の窓口・個人情報）は残す | 通常 1,795 → 833 字（-54%）、支援制度 2,512 → 1,479 字（-41%）。毎回の入力に効く |
| 履歴の圧縮 | 送る履歴を直近 10 件・合計 6,000 字に。過去の回答は冒頭 800 字だけ | 長い会話ほど効く（以前は 20 件・12,000 字） |
| 出力の上限 | 通常の相談は 1,200、支援制度の一覧は 2,400 トークン（推論は無効化） | 長すぎる回答での消費を防ぐ |
| 回答キャッシュ | 1 問目の短い質問は、同じ日・同じ設定の回答を Cloudflare のエッジキャッシュから返す。トップの「よくある質問」や「使える支援制度を探す」の 1 問目が当たる | 当たれば消費 0 で、表示も一瞬 |
| 中断の伝播 | 「停止」「新しい相談」や画面を閉じたとき、LLM の生成も止める | 読まれない回答の生成をしない |
| 計測 | 1 回ごとに入出力トークン数・キャッシュの当たり外れを構造化ログに出す（`chat.completed`） | Cloudflare の Workers Logs で効果を確認できる |

上限値は環境変数（`MAX_HISTORY_MESSAGES` / `MAX_HISTORY_CHARS` / `MAX_ASSISTANT_CHARS` / `MAX_OUTPUT_TOKENS_CHAT` / `MAX_OUTPUT_TOKENS_SUPPORT`）で変えられます。プロンプトを変えたら `lib/chat/prompts.ts` の `PROMPT_VERSION` を上げてください（古いキャッシュを使わなくなります）。プロンプトの文字数はテストで上限を見張っています。

## コードの構成

```
index.html               画面の入口（public/init.js で文字サイズを先に反映）
src/
  main.tsx               React の起動・フォント（BIZ UDPゴシック）の読み込み
  App.tsx                画面全体の状態と送信
  Landing.tsx            トップ画面
  DisplaySettings.tsx    文字の大きさ・ふりがな・やさしい日本語
  Swallow.tsx            キャラクター「ブルーム」の絵
  map/                   兵庫県の地図と、市町の一覧
  Furigana.tsx / Markdown.tsx / useSpeechRecognition.ts
  chat/
    ChatView.tsx         会話の画面
    Composer.tsx         入力欄（複数行・Enter 送信・IME 対応・停止ボタン）
    MessageActions.tsx   回答の操作（コピー・もう一度送る）・出典の一覧・回答待ちの表示
routes/
  api/chat.ts            POST /api/chat（Void のサーバールート。lib/chat/handler.ts を呼ぶだけ）
lib/
  chat/
    handler.ts           /api/chat の本体（フレームワークに依存しない）
    config.ts            環境変数の読み取り（リクエストごとに読む）
    request.ts           リクエスト本文の検証
    guard.ts             入力の上限・クロスサイト拒否・レート制限（RateLimiter）
    prompts.ts           システムプロンプトの組み立て（純粋関数）
    sse.ts               LLM の SSE 応答 → 本文テキストのストリーム（出典の付与）
    domains.ts           検索・出典に使ってよいドメインの判定
    blocked.ts           回答しない話題
    numbers.ts           番地・電話番号・金額を資料と照合する
    transform.ts         回答を流す前の書きかえの共通の型
    citations.ts         出典の番号を、検索結果の題名とリンクに置きかえる
    log.ts               構造化ログ（JSON 1 行。利用者の入力は出さない）
    cache.ts             1 問目の回答キャッシュ（Cloudflare Cache API）
    llm/                 LLM の呼び出し先（共通インターフェース ChatProvider）
      workers-ai.ts      Cloudflare Workers AI（既定）
      openrouter.ts      OpenRouter（OPENROUTER_API_KEY があるとき。Web 検索つき）
  client/chat-stream.ts  ブラウザ側のストリーミング受信（中断対応）
  client/answer.ts       回答の本文と出典を分ける
  client/useStickToBottom.ts  チャットのスクロール制御
  furigana-core.ts       振り仮名の付与ロジック
  rag/
    search.ts            資料の検索（全文検索 + 意味検索）とプロンプト用の整形
    places.ts            県内の市町と地域の名前
    rank.ts              ページの並べ替えと、資料に入れる本文の選び方（純粋関数）
    text.ts              検索語・同義語・bigram・本文の分割（純粋関数）
    store.ts             索引（D1・Vectorize）への読み書き
    refresh.ts           定期更新
crawler/ / sources/      公式サイトのクローラーと台帳（P1）
config/_headers          静的ファイルのセキュリティヘッダー（ビルド後に dist/client へコピー）
vite.config.ts / void.config.ts / env.ts   Vite・Void・環境変数の設定
tests/                   Vitest のユニットテスト
```

### テストとチェック

```bash
npm run check   # 型チェック（tsc）＋ユニットテスト（Vitest）
npm test        # テストだけ
npm run bench:retrieval -- data/pages/hyogo-pref.jsonl   # 検索の評価（LLM は使わない。先に npm run crawl が必要）
FTS_LIMIT=8 npm run bench:retrieval   # 候補を減らし、ページ数の多い本番に近い条件で測る
```

```mermaid
flowchart LR
  push["main に push"] --> build["Cloudflare Workers Builds"]
  build --> check{"npm run check<br/>型チェック + テスト"}
  check -- "失敗" --> stopx["ビルド中止<br/>本番は前の版のまま"]
  check -- "成功" --> next["vite build（Void）"]
  next --> deploy["本番にデプロイ<br/>hyogo-bot.bright-broom.com"]
```

`npm run build` の前に `npm run check` が自動で走るため、型エラーやテストの失敗があると Cloudflare のビルド（Workers Builds）も止まり、本番には出ません。GitHub Actions は使っていません。

## セキュリティ

アプリ側で行っている対策:

- `/api/chat` の入力検証: 文字列以外の content を拒否、1 メッセージ 2000 文字・履歴 20 件・本文 64KB まで（下記「不正利用・コスト対策」の環境変数で変更可）
- IP ごとの簡易レート制限（既定 10 回/分・100 回/日）
- 他サイトからのブラウザ経由の呼び出し（`Sec-Fetch-Site: cross-site` / Origin 不一致）を拒否
- LLM（Workers AI / OpenRouter）のエラー詳細はクライアントに返さずサーバーログのみに出す
- Workers AI は入力をモデルの学習に使わない。OpenRouter 利用時は `provider.data_collection: "deny"` を指定し、入力を学習・保存するプロバイダーを使わない
- CSP・`X-Frame-Options`・HSTS などのセキュリティヘッダー（`config/_headers`）。インラインスクリプトを使わないので、CSP の `script-src` は `'self'` だけ
- Markdown 表示は innerHTML を使わず、リンクは http(s)/mailto のみ許可

運用側で設定してください（コードでは防ぎきれないもの）:

- **Workers の無料プランのまま使う**か、有料プランなら Workers AI の使用量を確認する（無料プランなら無料枠超過はエラーになるだけで課金されない）。OpenRouter を使う場合は **API キーに利用上限（クレジット上限）を設定**する。`/api/chat` は認証なしの公開エンドポイントなので、上限が最後の砦になります
- **Cloudflare の WAF でレート制限ルールを追加**する（例: `/api/chat` に IP あたり 10 回/分）。アプリ内のレート制限はアイソレートごとのメモリなので完全ではありません。WAF のルールは独自ドメイン（Cloudflare に追加したゾーン）で配信する場合に使えます
- 必要なら Bot Fight Mode や Cloudflare Turnstile を有効にする

## 不正利用・コスト対策

`/api/chat` は 1 回ごとに LLM の利用量（Workers AI の Neurons、または OpenRouter の従量課金）を消費するため、次の制限を入れています（`lib/chat/config.ts` で読み込み、`lib/chat/guard.ts` で適用）。値は環境変数で変更でき、`0` で無効になります。

| 環境変数 | 既定値 | 内容 |
| --- | --- | --- |
| `RATE_LIMIT_PER_MINUTE` | 10 | IP あたり 1 分間のリクエスト上限。超えると 429 |
| `RATE_LIMIT_PER_DAY` | 100 | IP あたり 1 日のリクエスト上限。超えると 429 |
| `MAX_INPUT_CHARS` | 2000 | 1 メッセージの最大文字数。超えると 400 |
| `MAX_HISTORY_MESSAGES` | 10 | モデルに送る会話履歴の最大件数（古い分は切り捨て） |
| `MAX_HISTORY_CHARS` | 6000 | モデルに送る会話履歴の合計最大文字数（古い分は切り捨て） |
| `MAX_ASSISTANT_CHARS` | 800 | 履歴として送る過去の回答 1 件あたりの最大文字数（冒頭だけ送る） |
| `MAX_OUTPUT_TOKENS_CHAT` | 1200 | 通常の相談の 1 回の出力上限（トークン） |
| `MAX_OUTPUT_TOKENS_SUPPORT` | 2400 | 支援制度モードの 1 回の出力上限（トークン） |
| `WORKERS_AI_MODEL` | `@cf/google/gemma-4-26b-a4b-it` | Workers AI のモデル |

レート制限のカウンタはサーバーのメモリ上に持っているため、Cloudflare Workers のように複数のアイソレートで動く環境や再起動後はカウントが分散・リセットされます。あくまで目安の上限なので、**確実な上限として OpenRouter 側でも利用上限を設定してください**。

### OpenRouter の利用上限を設定する（OpenRouter を使う場合）

1. [OpenRouter の Keys ページ](https://openrouter.ai/settings/keys) で本番用の API キーを開き（または新しく作成し）、**Credit limit** に上限額（例: 月の予算）を設定する
2. 上限に達するとそのキーでのリクエストは失敗するので、ボットはエラーを返して止まり、それ以上は課金されない
3. 自動チャージ（Auto top-up）を使う場合は、チャージ額・上限も予算に合わせておく
4. [Activity ページ](https://openrouter.ai/activity) で利用状況を定期的に確認する

さらに強い対策が必要になった場合は、Cloudflare WAF のレート制限ルールや Bot 対策（Bot Fight Mode）、Cloudflare Turnstile の導入を検討してください。

## 元プロジェクトからの主な変更点

- ボットの名前・運営者を BrightBroom Bot / BrightBroom に変更（`lib/chat/prompts.ts` の自己紹介情報、画面のロゴ、タイトル）
- ロゴ（ツバメ）とキャラクター「ブルーム」（ツバメ、`public/bot-avatar.webp`。Google Gemini で生成）を新しく作成（元のロゴとキャラクター画像は使っていません）
- 元プロジェクト固有の回答 NG 人物の指定を削除（仕組みは残しています）
- トップのプロトタイプ告知（YouTube 配信へのリンク）を削除
- Issue 自動実装・コンフリクト自動解決の GitHub Actions を削除
- ブラウザ保存キーの接頭辞を `bb-chat-bot:` に変更（兵庫県版では `bb-hyogo-bot:`）
- LLM の既定を OpenRouter から Cloudflare Workers AI（無料枠あり・API キー不要）に変更。OpenRouter はキーを設定したときだけ使う
- 公開先を Vercel から Cloudflare Workers に変更。振り仮名の解析をサーバーからブラウザへ移動、クライアント IP は `cf-connecting-ip` を優先
- 兵庫県版で、フレームワークを Next.js（OpenNext）から Void（Vite）に変更し、画面の切り替え部品を React Aria に置き換え

## ライセンス

[GNU Affero General Public License v3.0 or later](LICENSE)（AGPL-3.0-or-later）で公開しています。

AGPL のため、このソフトウェアを改変してネットワーク越しにサービスとして提供する場合は、利用者に対して改変後のソースコードを入手できる手段を提供する必要があります。このリポジトリ（https://github.com/bright-broom/hyogo-bot）を公開しておくことで、その条件を満たしています。

Copyright (C) チームみらい（mirai-gbot の原著作者）  
Copyright (C) 2026 BrightBroom（改変部分）
