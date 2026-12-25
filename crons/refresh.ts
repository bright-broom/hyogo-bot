// 1 分ごとに、確認が古いページから数件ずつ取り直す（変わったページだけ索引を入れ替える）。中身は lib/rag/refresh.ts
// 1 回の CPU 時間を増やせないので、件数ではなく回数で稼ぐ
import { defineScheduled } from "void";
import { parseRegistry } from "../crawler/registry";
import { errorSummary, log } from "../lib/chat/log";
import { refreshBatch } from "../lib/rag/refresh";
import type { D1Like, EmbedderLike, VectorizeLike } from "../lib/rag/store";
import registry from "../sources/registry.json";

export const cron = "* * * * *";

export default defineScheduled(async (_controller, env) => {
  const e = env as unknown as { DB?: D1Like; VECTORIZE?: VectorizeLike; AI?: EmbedderLike };
  if (!e.DB) return;
  try {
    const stats = await refreshBatch({ db: e.DB, vectorize: e.VECTORIZE, ai: e.AI }, parseRegistry(registry));
    log.info("refresh.completed", stats);
    if (stats.unreadable) log.error("refresh.unreadable", { count: stats.unreadable });
  } catch (err) {
    log.error("refresh.failed", { error: errorSummary(err) });
  }
});
