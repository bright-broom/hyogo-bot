// 定期更新（crons/refresh.ts から呼ぶ）。確認が古い URL から少しずつ取り直し、変わったページだけ索引を入れ替える。
// 無料プランの制約に合わせている:
// - CPU は 1 回 10ms まで → HTML を解析するのは 1 回あたり maxParse 件まで（変わっていないページは 304 で解析しない）
// - D1 のクエリは 1 回 50 件まで → 状態の更新は最後に batch 1 回でまとめる
// - D1 の書き込みは 1 日 10 万行まで → 5 分ごと・1 回 limit 件（既定 20）で 1 日約 5,800 件。県サイト全体を約 3 日で 1 周
import { getExtractor } from "../../crawler/extract";
import { createFetcher, type FetchResult } from "../../crawler/fetcher";
import { extractLinks } from "../../crawler/links";
import type { Source } from "../../crawler/types";
import { type D1Like, type D1Statement, type EmbedderLike, type IndexPage, type VectorizeLike, deleteStatements, ingestPages, vectorId } from "./store";
import { chunkText } from "./text";

type StateRow = {
  url: string;
  etag: string | null;
  last_modified: string | null;
  content_hash: string | null;
  has_vector: number | null;
};

/** discovered はページ内で見つけたリンクの数（すでに登録済みの URL も含む） */
export type RefreshStats = { checked: number; unchanged: number; updated: number; removed: number; discovered: number; errors: number };

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function refreshBatch(
  deps: {
    db: D1Like;
    vectorize?: VectorizeLike;
    ai?: EmbedderLike;
    /** テスト用に差し替えられる取得関数（既定は 1 秒間隔で名乗って取得） */
    get?: (url: string, cond: { etag?: string | null; lastModified?: string | null }) => Promise<FetchResult>;
  },
  source: Source,
  opts: { limit?: number; maxParse?: number; now?: number } = {},
): Promise<RefreshStats> {
  const { limit = 20, maxParse = 2, now = Date.now() } = opts;
  const get = deps.get ?? createFetcher({ intervalMs: source.intervalMs });
  const extract = getExtractor(source.extractor);
  const stats: RefreshStats = { checked: 0, unchanged: 0, updated: 0, removed: 0, discovered: 0, errors: 0 };

  const { results } = await deps.db
    .prepare(
      `SELECT s.url, s.etag, s.last_modified, s.content_hash, p.has_vector FROM crawl_state s
       LEFT JOIN pages p ON p.url = s.url WHERE s.source_id = ?1 ORDER BY s.checked_at LIMIT ?2`,
    )
    .bind(source.id, limit)
    .all<StateRow>();

  const statements: D1Statement[] = [];
  const touch = (url: string, etag?: string | null, lastModified?: string | null) =>
    statements.push(
      deps.db
        .prepare("UPDATE crawl_state SET checked_at = ?2, etag = COALESCE(?3, etag), last_modified = COALESCE(?4, last_modified) WHERE url = ?1")
        .bind(url, now, etag ?? null, lastModified ?? null),
    );
  const changed: IndexPage[] = [];
  const removedVectors: string[] = [];
  let parsed = 0;

  for (const row of results) {
    // 解析の上限に達したら、残りは次回に回す（checked_at を更新しないので先頭に残る）
    if (parsed >= maxParse) break;
    stats.checked++;
    const r = await get(row.url, { etag: row.etag, lastModified: row.last_modified });
    if (r.status === "not-modified") {
      stats.unchanged++;
      touch(row.url);
    } else if (r.status === "skipped" && /HTTP 4(04|10)/.test(r.reason)) {
      // ページが消えた
      stats.removed++;
      statements.push(...deleteStatements(deps.db, row.url));
      if (row.has_vector) removedVectors.push(await vectorId(row.url));
    } else if (r.status === "ok") {
      parsed++;
      // 新しいリンクを見つけたら、未確認（checked_at = 0）として登録する
      const links = extractLinks(r.html, row.url, source);
      stats.discovered += links.length;
      for (const link of links) {
        statements.push(
          deps.db.prepare("INSERT OR IGNORE INTO crawl_state (url, source_id, checked_at) VALUES (?1, ?2, 0)").bind(link, source.id),
        );
      }
      const page = extract(r.html, row.url);
      const hash = page ? await sha256Hex(page.text) : null;
      if (page && hash !== row.content_hash) {
        stats.updated++;
        changed.push({
          url: row.url,
          sourceId: source.id,
          lgCode: source.lgCode,
          jurisdiction: source.jurisdiction,
          title: page.title,
          breadcrumb: page.breadcrumb,
          updatedAt: page.updatedAt,
          contact: page.contact,
          kind: page.kind,
          contentHash: hash!,
          chunks: chunkText(page.text),
          // 意味検索に入っていたページは入れたまま。新しいページは容量のため全文検索だけ
          vector: row.has_vector === 1,
          etag: r.etag,
          lastModified: r.lastModified,
        });
      } else {
        stats.unchanged++;
        touch(row.url, r.etag, r.lastModified);
      }
    } else {
      stats.errors++;
      touch(row.url); // 失敗が続く URL で先頭が詰まらないよう、確認済みとして後ろに回す
    }
  }

  if (statements.length) await deps.db.batch(statements);
  if (changed.length) await ingestPages({ db: deps.db, vectorize: deps.vectorize, ai: deps.ai }, changed, new Date(now).toISOString());
  if (removedVectors.length && deps.vectorize) await deps.vectorize.deleteByIds(removedVectors);
  return stats;
}
