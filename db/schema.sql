-- 兵庫県版の検索インデックス（Cloudflare D1）
-- 適用: npx wrangler d1 execute hyogo-bot --remote --file db/schema.sql

-- 集めたページ（1 行 1 ページ）。本文は検索・回答の根拠にだけ使い、画面にはそのまま出さない
CREATE TABLE IF NOT EXISTS pages (
  url TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,          -- sources/registry.json の id（hyogo-pref など）
  lg_code TEXT NOT NULL,            -- 全国地方公共団体コード
  jurisdiction TEXT NOT NULL,       -- pref / municipality
  title TEXT NOT NULL,
  breadcrumb TEXT NOT NULL,         -- 「 > 」区切り
  updated_at TEXT,                  -- ページの更新日（YYYY-MM-DD）
  contact TEXT,                     -- 問い合わせ先（JSON）
  kind TEXT NOT NULL,               -- article / listing
  content_hash TEXT NOT NULL,       -- 本文の SHA-256（変わったときだけ入れ直す）
  has_vector INTEGER NOT NULL DEFAULT 0,
  indexed_at TEXT NOT NULL
);

-- 本文の断片（検索の単位）。id は FTS の rowid と同じ
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL REFERENCES pages(url) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_url ON chunks(url, ord);

-- 全文検索。本文を bigram（2 文字ずつ）にして索引する（lib/rag/text.ts）。中身は chunks にあるので索引だけ持つ
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(body, content='', contentless_delete=1, tokenize='unicode61');

-- 定期更新（crons/refresh.ts）の状態。索引に入れないページ（一覧の空ページなど）も含めて URL ごとに持つ
CREATE TABLE IF NOT EXISTS crawl_state (
  url TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT,
  content_hash TEXT,
  checked_at INTEGER NOT NULL DEFAULT 0   -- 最後に確認した時刻（UNIX ミリ秒）。0 以下 = 未確認（-1 は先に取りに行く URL）
);
CREATE INDEX IF NOT EXISTS crawl_state_checked ON crawl_state(checked_at);
