// 質問に関係するページを探し、回答の根拠（資料）としてプロンプトに渡す形にする。
// 全文検索（D1・全ページ）と意味検索（Vectorize・主要ページ）の結果を順位で混ぜ（Reciprocal Rank Fusion）、
// 語の一致・年度の新しさなどで並べ直す（rank.ts）。
import { placesIn } from "./places";
import { type Candidate, type Chunk, scorePage, selectExcerpts } from "./rank";
import { type D1Like, type EmbedderLike, type VectorizeLike, embed } from "./store";
import { asksLocation, ftsQuery, ftsQueryAll, keywords, synonyms } from "./text";

export type Source = {
  url: string;
  title: string;
  breadcrumb: string;
  updatedAt: string | null;
  contact: { department: string | null; tel: string | null; email: string | null } | null;
  /** 質問に関係する本文 */
  excerpts: string[];
};

type PageRow = { url: string; title: string; breadcrumb: string; updated_at: string | null; contact: string | null; kind: string };

const RRF_K = 60;
/** 資料ごとの本文の長さ（上位ほど長く）。合計がそのまま毎回の入力トークンになる */
const EXCERPT_CHARS = [2000, 1200, 1000, 800];
/** 1 ページから読む断片の上限（長大なページで D1 の読み取り量が増えすぎないように） */
const MAX_CHUNKS_PER_PAGE = 80;

export type SearchDeps = { db: D1Like; vectorize?: VectorizeLike; ai?: EmbedderLike };
export type SearchOptions = {
  ftsLimit?: number;
  vectorTopK?: number;
  maxSources?: number;
  minVectorScore?: number;
  /** 今日（YYYY-MM-DD、日本時間）。年度が過ぎたページを見分けるのに使う */
  today: string;
  /** 意味検索が失敗したとき（ログ用）。全文検索の結果で続ける */
  onVectorError?: (err: unknown) => void;
};

/** 順位を点数にする（Reciprocal Rank Fusion） */
const rankScores = (urls: readonly string[]) => new Map(urls.map((url, i) => [url, 1 / (RRF_K + i + 1)]));

const placeholders = (n: number) => Array.from({ length: n }, (_, i) => `?${i + 1}`).join(", ");

/** 全文検索（bigram のフレーズ検索。語の一致に強い）。順位順の URL と、当たった断片の本文 */
async function searchText(db: D1Like, match: string | null, limit: number): Promise<Map<string, string>> {
  const byUrl = new Map<string, string>();
  if (!match) return byUrl;
  const { results } = await db
    .prepare(
      `SELECT c.url, c.text FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid
       WHERE chunks_fts MATCH ?1 ORDER BY bm25(chunks_fts) LIMIT ?2`,
    )
    .bind(match, limit)
    .all<{ url: string; text: string }>();
  for (const { url, text } of results) byUrl.set(url, byUrl.has(url) ? `${byUrl.get(url)}\n${text}` : text);
  return byUrl;
}

/** 意味検索（言い換えに強い。主要ページだけが入っている）。順位順の URL */
async function searchMeaning(deps: SearchDeps, question: string, topK: number, minScore: number): Promise<string[]> {
  if (!deps.vectorize || !deps.ai) return [];
  const [vector] = await embed(deps.ai, [question]);
  const { matches } = await deps.vectorize.query(vector, { topK, returnMetadata: "all" });
  return matches.flatMap((m) => (m.score >= minScore && typeof m.metadata?.url === "string" ? [m.metadata.url] : []));
}

function parseContact(json: string | null): Source["contact"] {
  try {
    return json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

export async function searchSources(deps: SearchDeps, question: string, opts: SearchOptions): Promise<Source[]> {
  const { ftsLimit = 40, vectorTopK = 10, minVectorScore = 0.45, today, onVectorError } = opts;
  // 窓口が複数ある手続きでは、窓口ごとにページが分かれていることが多いので 1 件増やす
  const maxSources = opts.maxSources ?? (asksLocation(question) ? 5 : 4);
  const [anyWord, allWords, similar] = await Promise.all([
    searchText(deps.db, ftsQuery(question), ftsLimit),
    searchText(deps.db, ftsQueryAll(question), ftsLimit / 2),
    searchMeaning(deps, question, vectorTopK, minVectorScore).catch((err) => {
      onVectorError?.(err);
      return [];
    }),
  ]);

  // 全文検索の 2 つの式は同じ語を見ているので、足さずに良い方の順位を使う（足すと意味検索より重くなりすぎる）
  const text = rankScores([...anyWord.keys()]);
  for (const [url, score] of rankScores([...allWords.keys()])) text.set(url, Math.max(score, text.get(url) ?? 0));
  const base = rankScores(similar);
  for (const [url, score] of text) base.set(url, score + (base.get(url) ?? 0));
  if (base.size === 0) return [];

  const matched = (url: string) => [anyWord.get(url), allWords.get(url)].filter(Boolean).join("\n");

  const urls = [...base.keys()];
  const { results: pages } = await deps.db
    .prepare(`SELECT url, title, breadcrumb, updated_at, contact, kind FROM pages WHERE url IN (${placeholders(urls.length)})`)
    .bind(...urls)
    .all<PageRow>();

  const words = [...new Set([...keywords(question), ...synonyms(question)])];
  const places = placesIn(question);
  const candidate = (p: PageRow): Candidate => ({
    title: p.title,
    breadcrumb: p.breadcrumb,
    updatedAt: p.updated_at,
    kind: p.kind,
    matched: matched(p.url),
    base: base.get(p.url)!,
  });
  const top = pages
    .map((page) => ({ page, score: scorePage(candidate(page), { question, words, places, today }) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSources)
    .map(({ page }) => page);
  if (top.length === 0) return [];

  const { results: chunks } = await deps.db
    .prepare(`SELECT url, ord, text FROM chunks WHERE url IN (${placeholders(top.length)}) AND ord < ${MAX_CHUNKS_PER_PAGE}`)
    .bind(...top.map((p) => p.url))
    .all<Chunk & { url: string }>();

  return top.map((p, i) => ({
    url: p.url,
    title: p.title,
    breadcrumb: p.breadcrumb,
    updatedAt: p.updated_at,
    contact: parseContact(p.contact),
    excerpts: selectExcerpts(chunks.filter((c) => c.url === p.url), words, EXCERPT_CHARS[i] ?? EXCERPT_CHARS.at(-1)!),
  }));
}

/**
 * 検索結果をプロンプトに入れる「資料」の文章にする（空行は入れない）。
 * URL は渡さず番号だけを付ける。モデルには番号で出典を書かせ、リンクはプログラムで付ける（lib/chat/citations.ts）
 */
export function formatSources(sources: readonly Source[]): string {
  return sources
    .map((s, i) => {
      const head = `[資料${i + 1}] ${s.title}（${s.breadcrumb}${s.updatedAt ? `、更新日 ${s.updatedAt}` : ""}）`;
      const body = s.excerpts.join("\n").replace(/\n{2,}/g, "\n");
      const c = s.contact;
      const contact = c && (c.department || c.tel) ? `\n問い合わせ: ${[c.department, c.tel && `電話 ${c.tel}`].filter(Boolean).join(" ")}` : "";
      return `${head}\n${body}${contact}`;
    })
    .join("\n");
}
