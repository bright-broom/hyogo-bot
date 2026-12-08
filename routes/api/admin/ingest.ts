// POST /api/admin/ingest — 集めたページを検索インデックス（D1・Vectorize）に入れる管理用 API。
// 送り手は scripts/upload-index.ts。合言葉（シークレット INGEST_TOKEN）がないと使えない。
// 無料プランの CPU 上限（1 回 10ms）に収まるよう、1 回に送るのは数ページにする。
import { defineHandler } from "void";
import { type D1Like, type EmbedderLike, type IndexPage, type VectorizeLike, ingestPages, vectorId } from "../../../lib/rag/store";

const MAX_PAGES = 10;

/** 長さで結果が変わらない比較（合言葉の総当たり対策） */
function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export const POST = defineHandler(async (c) => {
  const env = c.env as unknown as { INGEST_TOKEN?: string; DB?: D1Like; VECTORIZE?: VectorizeLike; AI?: EmbedderLike };
  const token = env.INGEST_TOKEN;
  const given = (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "");
  // 合言葉が未設定なら、この API は存在しないものとして扱う
  if (!token || token.length < 32) return c.text("Not Found", 404);
  if (!safeEqual(given, token)) return c.text("Unauthorized", 401);
  if (!env.DB) return c.text("D1 のバインディングがありません", 500);

  const body = (await c.req.json().catch(() => null)) as { pages?: IndexPage[]; deleted?: string[] } | null;
  const pages = body?.pages ?? [];
  const deleted = body?.deleted ?? [];
  if (!Array.isArray(pages) || !Array.isArray(deleted) || pages.length + deleted.length > MAX_PAGES) {
    return c.text(`1 回に送れるのは ${MAX_PAGES} 件までです`, 400);
  }

  const result = await ingestPages({ db: env.DB, vectorize: env.VECTORIZE, ai: env.AI }, pages);
  if (deleted.length) {
    await env.DB.batch(
      deleted.flatMap((url) => [
        env.DB!.prepare("DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE url = ?1)").bind(url),
        env.DB!.prepare("DELETE FROM chunks WHERE url = ?1").bind(url),
        env.DB!.prepare("DELETE FROM pages WHERE url = ?1").bind(url),
      ]),
    );
    if (env.VECTORIZE) await env.VECTORIZE.deleteByIds(await Promise.all(deleted.map(vectorId)));
  }
  return { ...result, deleted: deleted.length };
});
