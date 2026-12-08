// 5 分ごとに、確認が古いページから 20 件ずつ取り直す（変わったページだけ索引を入れ替える）。中身は lib/rag/refresh.ts
import { defineScheduled } from "void";
import { parseRegistry } from "../crawler/registry";
import { errorSummary, log } from "../lib/chat/log";
import { refreshBatch } from "../lib/rag/refresh";
import type { D1Like, EmbedderLike, VectorizeLike } from "../lib/rag/store";
import registry from "../sources/registry.json";

export const cron = "*/5 * * * *";

export default defineScheduled(async (_controller, env) => {
  const e = env as unknown as { DB?: D1Like; VECTORIZE?: VectorizeLike; AI?: EmbedderLike };
  if (!e.DB) return;
  for (const source of parseRegistry(registry).filter((s) => s.enabled)) {
    try {
      const stats = await refreshBatch({ db: e.DB, vectorize: e.VECTORIZE, ai: e.AI }, source);
      log.info("refresh.completed", { source: source.id, ...stats });
    } catch (err) {
      log.error("refresh.failed", { source: source.id, error: errorSummary(err) });
    }
  }
});
