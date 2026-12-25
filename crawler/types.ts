// クローラーで使う型

/** sources/registry.json の 1 件（クロール対象の自治体サイト） */
export type Source = {
  /** 台帳内で一意の ID（例: hyogo-pref, kobe-city） */
  id: string;
  /** 自治体名 */
  name: string;
  /** 全国地方公共団体コード（6 桁） */
  lgCode: string;
  /** 県のサイトか、市町のサイトか */
  jurisdiction: "pref" | "municipality";
  /** サイトの起点。これと同じホストの URL だけを対象にする */
  baseUrl: string;
  /** URL 一覧を取るサイトマップ（古い URL が多いこともあるので、リンクもたどる） */
  sitemaps: string[];
  /** リンクをたどり始めるページ（トップ・分類トップなど） */
  seeds: string[];
  /** 1 回のクロールで取る最大ページ数 */
  maxPages: number;
  /** 対象にするパスの正規表現（どれかに一致したもの） */
  include: string[];
  /** 除外するパスの正規表現（どれかに一致したら除外） */
  exclude: string[];
  /** 本文の取り出し方（crawler/extract/ のキー） */
  extractor: string;
  /** 1 リクエストごとの間隔（ミリ秒） */
  intervalMs: number;
  /** 定期更新で見つけた新しいページも意味検索に入れるか（ページ数の少ないサイト向け。無料枠の容量を使うため） */
  semantic: boolean;
  enabled: boolean;
};

/** 問い合わせ先（ページ下部の「お問い合わせ」） */
export type Contact = {
  department: string | null;
  tel: string | null;
  fax: string | null;
  email: string | null;
};

/** ページから取り出した内容 */
export type ExtractedPage = {
  title: string;
  /** パンくず（ホームは除く） */
  breadcrumb: string[];
  /** 本文のプレーンテキスト（検索用。画面にそのまま出さない） */
  text: string;
  /** 更新日（YYYY-MM-DD）。見つからなければ null */
  updatedAt: string | null;
  contact: Contact | null;
  /** CMS のページ ID（meta page_id） */
  pageId: string | null;
  /** article: 中身のあるページ / listing: 本文の大半がリンクの一覧ページ（分類トップなど） */
  kind: "article" | "listing";
};

/** 保存する 1 ページ分のレコード（data/pages/<source>.jsonl の 1 行） */
export type PageRecord = ExtractedPage & {
  url: string;
  sourceId: string;
  lgCode: string;
  jurisdiction: Source["jurisdiction"];
  /** 取得日時（ISO 8601） */
  fetchedAt: string;
  /** 変更検知用のハッシュ（crawler/record.ts の contentHashOf） */
  contentHash: string;
  etag: string | null;
  lastModified: string | null;
};

/** ページの取り出し関数。想定した作りのページでなければ null（中身が短いだけのページは返し、isIndexable で判定する） */
export type Extractor = (html: string, url: string) => ExtractedPage | null;
