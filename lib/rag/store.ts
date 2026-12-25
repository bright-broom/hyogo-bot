// 検索インデックス（D1 の全文検索 + Vectorize の意味検索）への書き込みと検索。
// Cloudflare のバインディングは最小限の型で受け取り、テストでは node:sqlite などで差し替える。
import { sha256Hex } from "../hash";
import { toBigramText } from "./text";

// ---- バインディングの型（使う部分だけ） ----
export type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
};
export type D1Like = {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown>;
};
export type VectorizeLike = {
  query(
    vector: number[],
    opts: { topK: number; returnMetadata?: "all" | "none" | "indexed" },
  ): Promise<{ matches: { id: string; score: number; metadata?: Record<string, unknown> }[] }>;
  upsert(vectors: { id: string; values: number[]; metadata?: Record<string, unknown> }[]): Promise<unknown>;
  deleteByIds(ids: string[]): Promise<unknown>;
};
export type EmbedderLike = { run(model: string, input: Record<string, unknown>): Promise<unknown> };

/** 多言語対応の埋め込みモデル（1024 次元）。Vectorize のインデックスも 1024 次元・cosine で作る */
export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EMBEDDING_DIMENSIONS = 1024;

// ---- 取り込み用のデータ ----
export type IndexPage = {
  url: string;
  sourceId: string;
  lgCode: string;
  jurisdiction: "pref" | "municipality";
  title: string;
  breadcrumb: string[];
  updatedAt: string | null;
  contact: { department: string | null; tel: string | null; fax: string | null; email: string | null } | null;
  kind: "article" | "listing";
  contentHash: string;
  /** 本文の断片（lib/rag/text.ts の chunkText） */
  chunks: string[];
  /** Vectorize にも入れるか（無料枠の容量に収めるため、主要なページだけ true にする） */
  vector: boolean;
  /** 次回の条件付き取得に使う（定期更新の状態 crawl_state に入れる） */
  etag?: string | null;
  lastModified?: string | null;
};

/** 断片の id（FTS の rowid と共通）。URL から決まるので、入れ直しても同じ id になる */
export async function chunkId(url: string, ord: number): Promise<number> {
  return Number.parseInt((await sha256Hex(url)).slice(0, 10), 16) * 1000 + ord;
}

/** Vectorize の id（64 バイト以内） */
export async function vectorId(url: string): Promise<string> {
  return (await sha256Hex(url)).slice(0, 32);
}

/** 意味検索に使う文章（タイトル・分類・本文の冒頭） */
export function vectorText(page: Pick<IndexPage, "title" | "breadcrumb" | "chunks">): string {
  return [page.title, page.breadcrumb.join(" > "), page.chunks[0] ?? ""].join("\n").slice(0, 1200);
}

/** 埋め込みを計算する（Workers AI の bge-m3） */
export async function embed(ai: EmbedderLike, texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const out = (await ai.run(EMBEDDING_MODEL, { text: texts })) as { data?: number[][] };
  if (!out?.data || out.data.length !== texts.length) throw new Error("埋め込みの結果が不正です");
  return out.data;
}

/** 1 ページ分の入れ替え（古い断片と索引を消してから入れる）SQL を作る */
export async function pageStatements(db: D1Like, page: IndexPage, now: string): Promise<D1Statement[]> {
  const st: D1Statement[] = [
    db.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE url = ?1)").bind(page.url),
    db.prepare("DELETE FROM chunks WHERE url = ?1").bind(page.url),
    db
      .prepare(
        `INSERT INTO pages (url, source_id, lg_code, jurisdiction, title, breadcrumb, updated_at, contact, kind, content_hash, has_vector, indexed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(url) DO UPDATE SET source_id = ?2, lg_code = ?3, jurisdiction = ?4, title = ?5, breadcrumb = ?6,
           updated_at = ?7, contact = ?8, kind = ?9, content_hash = ?10, has_vector = ?11, indexed_at = ?12`,
      )
      .bind(
        page.url,
        page.sourceId,
        page.lgCode,
        page.jurisdiction,
        page.title,
        page.breadcrumb.join(" > "),
        page.updatedAt,
        page.contact ? JSON.stringify(page.contact) : null,
        page.kind,
        page.contentHash,
        page.vector ? 1 : 0,
        now,
      ),
  ];
  st.push(
    db
      .prepare(
        `INSERT INTO crawl_state (url, source_id, etag, last_modified, content_hash, checked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(url) DO UPDATE SET etag = ?3, last_modified = ?4, content_hash = ?5, checked_at = ?6`,
      )
      .bind(page.url, page.sourceId, page.etag ?? null, page.lastModified ?? null, page.contentHash, Date.parse(now) || Date.now()),
  );
  for (const [ord, text] of page.chunks.entries()) {
    const id = await chunkId(page.url, ord);
    st.push(db.prepare("INSERT INTO chunks (id, url, ord, text) VALUES (?1, ?2, ?3, ?4)").bind(id, page.url, ord, text));
    // タイトルも索引に含める（「〇〇のご案内」のようにタイトルだけに語がある場合のため）
    st.push(db.prepare("INSERT INTO chunks_fts (rowid, body) VALUES (?1, ?2)").bind(id, toBigramText(`${page.title}\n${text}`)));
  }
  return st;
}

/** ページを検索結果から外す SQL。URL の確認状態（crawl_state）は残す */
export function unindexStatements(db: D1Like, url: string): D1Statement[] {
  return [
    db.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE url = ?1)").bind(url),
    db.prepare("DELETE FROM chunks WHERE url = ?1").bind(url),
    db.prepare("DELETE FROM pages WHERE url = ?1").bind(url),
  ];
}

/** ページを索引から消し、URL も忘れる SQL（D1 の batch に入れる） */
export function deleteStatements(db: D1Like, url: string): D1Statement[] {
  return [...unindexStatements(db, url), db.prepare("DELETE FROM crawl_state WHERE url = ?1").bind(url)];
}

/** 1 日以内に確認していないページを、次の定期更新で先に確認させる（回答の根拠に使ったページを新しく保つため） */
export async function requestRecheck(db: D1Like, urls: readonly string[], now = Date.now()): Promise<void> {
  if (urls.length === 0) return;
  // 0 は「新しく見つけた URL」の意味なので、確認済みの中でいちばん古い扱いの 1 にする
  await db
    .prepare("UPDATE crawl_state SET checked_at = 1 WHERE url IN (SELECT value FROM json_each(?1)) AND checked_at BETWEEN 2 AND ?2")
    .bind(JSON.stringify(urls), now - 24 * 60 * 60 * 1000)
    .run();
}

/** ページをまとめて取り込む（D1 は 1 回の batch、埋め込みと Vectorize も 1 回ずつ） */
export async function ingestPages(
  deps: { db: D1Like; vectorize?: VectorizeLike; ai?: EmbedderLike },
  pages: IndexPage[],
  now = new Date().toISOString(),
): Promise<{ pages: number; chunks: number; vectors: number }> {
  if (pages.length === 0) return { pages: 0, chunks: 0, vectors: 0 };
  const statements = (await Promise.all(pages.map((p) => pageStatements(deps.db, p, now)))).flat();
  await deps.db.batch(statements);

  let vectors = 0;
  if (deps.vectorize && deps.ai) {
    const withVector = pages.filter((p) => p.vector);
    const without = pages.filter((p) => !p.vector);
    if (withVector.length) {
      const values = await embed(deps.ai, withVector.map(vectorText));
      await deps.vectorize.upsert(
        await Promise.all(
          withVector.map(async (p, i) => ({
            id: await vectorId(p.url),
            values: values[i],
            metadata: { url: p.url, title: p.title },
          })),
        ),
      );
      vectors = withVector.length;
    }
    if (without.length) await deps.vectorize.deleteByIds(await Promise.all(without.map((p) => vectorId(p.url))));
  }
  return { pages: pages.length, chunks: pages.reduce((n, p) => n + p.chunks.length, 0), vectors };
}
