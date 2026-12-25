// 定期更新（crons/refresh.ts から呼ぶ）。確認が古い URL から少しずつ取り直し、変わったページだけ索引を入れ替える。
// 無料プランの制約に合わせている:
// - CPU 時間が短い → HTML を解析するのは 1 回あたり maxParse 件まで（変わっていないページは 304 で解析しない）
// - D1 のクエリは 1 回 50 件まで → 状態の更新は最後に batch 1 回でまとめる
// - D1 の書き込みは 1 日 10 万行まで → 1 回に確認する件数（limit）と実行間隔で抑える
//
// 確認の順番: 新しく見つけた URL と、確認済みで古い URL を必ず混ぜる。新しい URL だけを優先すると、
// 未確認の URL が何千件もある間、既存のページが一度も確認されず、古い情報で答え続けることになるため。
import { getExtractor } from "../../crawler/extract";
import { type Conditional, createFetcher, type FetchResult } from "../../crawler/fetcher";
import { extractLinks } from "../../crawler/links";
import { contentHashOf, isCurrentHash, isIndexable } from "../../crawler/record";
import { filterUrls } from "../../crawler/sitemap";
import type { ExtractedPage, Source } from "../../crawler/types";
import {
  type D1Like,
  type D1Statement,
  type EmbedderLike,
  type IndexPage,
  type VectorizeLike,
  deleteStatements,
  ingestPages,
  unindexStatements,
  vectorId,
} from "./store";
import { chunkText } from "./text";

type StateRow = {
  url: string;
  source_id: string;
  etag: string | null;
  last_modified: string | null;
  content_hash: string | null;
  /** 索引にないページは null */
  has_vector: number | null;
};

/**
 * 未確認の URL の checked_at。先に取りに行くもの（起点と、ページ数の少ない情報源）を負の値にして列の先頭に置く。
 * 県庁サイトの未確認が何千件もあるとき、足したばかりの情報源が最後尾で待たされるのを防ぐ。
 */
const UNVISITED_FIRST = -1;
const UNVISITED = 0;

type Get = (url: string, cond: Conditional) => Promise<FetchResult>;

export type RefreshDeps = {
  db: D1Like;
  vectorize?: VectorizeLike;
  ai?: EmbedderLike;
  /** テスト用に差し替えられる取得関数（既定はサイトごとの間隔をあけ、名乗って取得） */
  get?: Get;
};

/**
 * discovered はページ内で見つけたリンクの数（すでに登録済みの URL も含む）。
 * unreadable は索引にあるのに本文を読み取れなかったページの数。増えたらサイトの作りが変わった疑いがある。
 */
export type RefreshStats = {
  checked: number;
  unchanged: number;
  updated: number;
  removed: number;
  discovered: number;
  unreadable: number;
  errors: number;
};

/** 確認する URL を選ぶ。新しい URL は 1 件ずつ、残りを確認が古いページに充てる */
async function pickRows(db: D1Like, limit: number): Promise<StateRow[]> {
  const select = (where: string, n: number) =>
    db
      .prepare(
        `SELECT s.url, s.source_id, s.etag, s.last_modified, s.content_hash, p.has_vector FROM crawl_state s
         LEFT JOIN pages p ON p.url = s.url WHERE ${where} ORDER BY s.checked_at LIMIT ?1`,
      )
      .bind(n)
      .all<StateRow>();
  const [{ results: fresh }, { results: known }] = await Promise.all([
    select("s.checked_at <= 0", limit),
    select("s.checked_at > 0", limit),
  ]);
  // 新しい URL 1 件 → 古いページ → 余った分をほかの新しい URL に
  return [...fresh.slice(0, 1), ...known.slice(0, limit - Math.min(1, fresh.length)), ...fresh.slice(1)].slice(0, Math.max(limit, 1));
}

/** 台帳の起点（seeds）を未確認の URL として登録する。台帳に情報源を足せば、次の定期更新から集まり始める */
function seedStatement(db: D1Like, sources: Source[]): D1Statement | null {
  const seeds = sources.flatMap((s) => filterUrls(s.seeds, s).map((url) => ({ url, id: s.id })));
  if (seeds.length === 0) return null;
  // 値は JSON 1 つで渡す（D1 はパラメータ数に上限がある）
  return db
    .prepare(
      // 「WHERE true」は、SELECT からの INSERT で ON CONFLICT を使うときに SQLite の構文上必要
      `INSERT INTO crawl_state (url, source_id, checked_at)
       SELECT json_extract(value, '$.url'), json_extract(value, '$.id'), ${UNVISITED_FIRST} FROM json_each(?1) WHERE true
       ON CONFLICT(url) DO UPDATE SET checked_at = ${UNVISITED_FIRST} WHERE checked_at = ${UNVISITED}`,
    )
    .bind(JSON.stringify(seeds));
}

/**
 * ページ数の少ない情報源を、確認の列の先頭に戻す（1 日 1 回呼ぶ）。
 * 旅券事務所の休業や受付停止のお知らせなどは、県庁サイト全体を 1 周する数日を待つと間に合わないため。
 */
export async function prioritizeSmallSources(db: D1Like, sources: Source[]): Promise<void> {
  const ids = sources.filter((s) => s.enabled && s.semantic).map((s) => s.id);
  await db
    .prepare("UPDATE crawl_state SET checked_at = 1 WHERE checked_at > 1 AND source_id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(ids))
    .run();
}

function toIndexPage(url: string, source: Source, page: ExtractedPage, rest: Pick<IndexPage, "contentHash" | "vector" | "etag" | "lastModified">): IndexPage {
  const { title, breadcrumb, updatedAt, contact, kind, text } = page;
  return {
    url,
    sourceId: source.id,
    lgCode: source.lgCode,
    jurisdiction: source.jurisdiction,
    title,
    breadcrumb,
    updatedAt,
    contact,
    kind,
    chunks: chunkText(text),
    ...rest,
  };
}

export async function refreshBatch(
  deps: RefreshDeps,
  sources: Source[],
  opts: { limit?: number; maxParse?: number; now?: number } = {},
): Promise<RefreshStats> {
  const { limit = 8, maxParse = 2, now = Date.now() } = opts;
  const { db } = deps;
  const byId = new Map(sources.filter((s) => s.enabled).map((s) => [s.id, s]));
  const fetchers = new Map<string, Get>();
  const getFor = (source: Source): Get => {
    if (deps.get) return deps.get;
    const get = fetchers.get(source.id) ?? createFetcher({ intervalMs: source.intervalMs });
    fetchers.set(source.id, get);
    return get;
  };
  const stats: RefreshStats = { checked: 0, unchanged: 0, updated: 0, removed: 0, discovered: 0, unreadable: 0, errors: 0 };

  const seed = seedStatement(db, [...byId.values()]);
  if (seed) await seed.run();

  const statements: D1Statement[] = [];
  const changed: IndexPage[] = [];
  const removedVectors: string[] = [];
  let parsed = 0;

  const touch = (row: StateRow, etag?: string | null, lastModified?: string | null) =>
    statements.push(
      db
        .prepare("UPDATE crawl_state SET checked_at = ?2, etag = COALESCE(?3, etag), last_modified = COALESCE(?4, last_modified) WHERE url = ?1")
        .bind(row.url, now, etag ?? null, lastModified ?? null),
    );
  const discover = (urls: string[], source: Source) => {
    stats.discovered += urls.length;
    if (urls.length === 0) return;
    statements.push(
      db
        .prepare("INSERT OR IGNORE INTO crawl_state (url, source_id, checked_at) SELECT value, ?2, ?3 FROM json_each(?1)")
        .bind(JSON.stringify(urls), source.id, source.semantic ? UNVISITED_FIRST : UNVISITED),
    );
  };
  /** 検索結果から外す。keepUrl なら URL は確認済みとして覚えておく（忘れると、リンクからまた見つけて何度も取りに行くため） */
  const remove = async (row: StateRow, keepUrl: boolean) => {
    stats.removed++;
    if (keepUrl) {
      statements.push(...unindexStatements(db, row.url));
      touch(row);
    } else {
      statements.push(...deleteStatements(db, row.url));
    }
    if (row.has_vector) removedVectors.push(await vectorId(row.url));
  };
  const isSeed = (url: string, source: Source) => filterUrls(source.seeds, source).includes(url);

  for (const row of await pickRows(db, limit)) {
    // 解析の上限に達したら、残りは次回に回す（checked_at を更新しないので先頭に残る）
    if (parsed >= maxParse) break;
    stats.checked++;
    const source = byId.get(row.source_id);
    // 台帳から外れた情報源・対象外になった URL は、取りに行かずに消す
    if (!source || filterUrls([row.url], source)[0] !== row.url) {
      await remove(row, false);
      continue;
    }

    const cond = isCurrentHash(row.content_hash) ? { etag: row.etag, lastModified: row.last_modified } : {};
    const r = await getFor(source)(row.url, cond);
    if (r.status === "not-modified") {
      stats.unchanged++;
      touch(row);
    } else if (r.status === "moved") {
      discover(filterUrls([r.url], source), source);
      await remove(row, isSeed(row.url, source));
    } else if (r.status === "skipped") {
      // ページが消えた（404・410）か、HTML ではない
      await remove(row, isSeed(row.url, source));
    } else if (r.status === "error") {
      stats.errors++;
      touch(row); // 失敗が続く URL で先頭が詰まらないよう、確認済みとして後ろに回す
    } else {
      parsed++;
      discover(extractLinks(r.html, row.url, source), source);
      const page = getExtractor(source.extractor)(r.html, row.url);
      const indexed = row.has_vector !== null;
      if (page && isIndexable(page)) {
        const contentHash = await contentHashOf(page);
        if (contentHash === row.content_hash) {
          stats.unchanged++;
          touch(row, r.etag, r.lastModified);
        } else {
          stats.updated++;
          // 意味検索に入っていたページは入れたまま。新しいページは容量のため、小さいサイトだけ入れる
          const vector = row.has_vector === 1 || source.semantic;
          changed.push(toIndexPage(row.url, source, page, { contentHash, vector, etag: r.etag, lastModified: r.lastModified }));
        }
      } else if (page && indexed) {
        // 中身がなくなったページは、古い内容で答えないよう検索結果から外す
        await remove(row, true);
      } else {
        // 作りが想定と違って読めないときは、サイト改修で索引が全部消えるのを避けるため、前の内容を残して数える
        if (indexed) stats.unreadable++;
        else stats.unchanged++;
        touch(row, r.etag, r.lastModified);
      }
    }
  }

  if (statements.length) await db.batch(statements);
  if (changed.length) await ingestPages(deps, changed, new Date(now).toISOString());
  if (removedVectors.length && deps.vectorize) await deps.vectorize.deleteByIds(removedVectors);
  return stats;
}
