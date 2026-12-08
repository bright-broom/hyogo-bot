// 質問に関係するページを探し、回答の根拠（資料）としてプロンプトに渡す形にする。
// 全文検索（D1・全ページ）と意味検索（Vectorize・主要ページ）の結果を順位で混ぜる（Reciprocal Rank Fusion）。
import { type D1Like, type EmbedderLike, type VectorizeLike, embed } from "./store";
import { ftsQuery } from "./text";

export type Source = {
  url: string;
  title: string;
  breadcrumb: string;
  updatedAt: string | null;
  contact: { department: string | null; tel: string | null; email: string | null } | null;
  /** 関係する本文（最大 2 断片） */
  excerpts: string[];
};

type ChunkRow = { id: number; url: string; ord: number; text: string };
type PageRow = { url: string; title: string; breadcrumb: string; updated_at: string | null; contact: string | null };

const RRF_K = 60;

export type SearchOptions = { ftsLimit?: number; vectorTopK?: number; maxSources?: number; minVectorScore?: number };

export async function searchSources(
  deps: { db: D1Like; vectorize?: VectorizeLike; ai?: EmbedderLike },
  question: string,
  opts: SearchOptions = {},
): Promise<Source[]> {
  const { ftsLimit = 12, vectorTopK = 6, maxSources = 4, minVectorScore = 0.45 } = opts;
  const score = new Map<string, number>();
  const chunksByUrl = new Map<string, ChunkRow[]>();
  const addChunk = (c: ChunkRow) => {
    const list = chunksByUrl.get(c.url) ?? [];
    if (!list.some((x) => x.id === c.id)) list.push(c);
    chunksByUrl.set(c.url, list);
  };

  // 1) 全文検索（bigram のフレーズ検索。語の一致に強い）
  const match = ftsQuery(question);
  if (match) {
    const { results } = await deps.db
      .prepare(
        `SELECT c.id, c.url, c.ord, c.text FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid
         WHERE chunks_fts MATCH ?1 ORDER BY bm25(chunks_fts) LIMIT ?2`,
      )
      .bind(match, ftsLimit)
      .all<ChunkRow>();
    const seen = new Set<string>();
    for (const c of results) {
      addChunk(c);
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      score.set(c.url, (score.get(c.url) ?? 0) + 1 / (RRF_K + seen.size));
    }
  }

  // 2) 意味検索（言い換えに強い。主要ページだけが入っている）
  if (deps.vectorize && deps.ai) {
    try {
      const [vector] = await embed(deps.ai, [question]);
      const { matches } = await deps.vectorize.query(vector, { topK: vectorTopK, returnMetadata: "all" });
      matches
        .filter((m) => m.score >= minVectorScore && typeof m.metadata?.url === "string")
        .forEach((m, i) => {
          const url = m.metadata!.url as string;
          score.set(url, (score.get(url) ?? 0) + 1 / (RRF_K + i + 1));
        });
    } catch {
      // 意味検索が使えなくても全文検索の結果で続ける
    }
  }

  const urls = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxSources).map(([u]) => u);
  if (urls.length === 0) return [];

  // 意味検索だけで見つかったページは、冒頭の断片を根拠にする
  const missing = urls.filter((u) => !chunksByUrl.has(u));
  const placeholders = (n: number) => Array.from({ length: n }, (_, i) => `?${i + 1}`).join(", ");
  if (missing.length) {
    const { results } = await deps.db
      .prepare(`SELECT id, url, ord, text FROM chunks WHERE ord = 0 AND url IN (${placeholders(missing.length)})`)
      .bind(...missing)
      .all<ChunkRow>();
    results.forEach(addChunk);
  }
  const { results: pages } = await deps.db
    .prepare(`SELECT url, title, breadcrumb, updated_at, contact FROM pages WHERE url IN (${placeholders(urls.length)})`)
    .bind(...urls)
    .all<PageRow>();
  const pageByUrl = new Map(pages.map((p) => [p.url, p]));

  return urls.flatMap((url) => {
    const p = pageByUrl.get(url);
    if (!p) return [];
    const excerpts = (chunksByUrl.get(url) ?? [])
      .sort((a, b) => a.ord - b.ord)
      .slice(0, 2)
      .map((c) => c.text);
    let contact: Source["contact"] = null;
    try {
      contact = p.contact ? JSON.parse(p.contact) : null;
    } catch {}
    return [{ url, title: p.title, breadcrumb: p.breadcrumb, updatedAt: p.updated_at, contact, excerpts }];
  });
}

/** 検索結果をプロンプトに入れる「資料」の文章にする（1 資料あたり本文は最大 maxChars 文字。空行は入れない） */
export function formatSources(sources: Source[], maxChars = 700): string {
  return sources
    .map((s, i) => {
      const head = `[資料${i + 1}] ${s.title}（${s.breadcrumb}${s.updatedAt ? `、更新日 ${s.updatedAt}` : ""}）\nURL: ${s.url}`;
      const body = s.excerpts.join("\n").replace(/\n{2,}/g, "\n").slice(0, maxChars);
      const c = s.contact;
      const contact = c && (c.department || c.tel) ? `\n問い合わせ: ${[c.department, c.tel && `電話 ${c.tel}`].filter(Boolean).join(" ")}` : "";
      return `${head}\n${body}${contact}`;
    })
    .join("\n");
}
