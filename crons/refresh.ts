// 1 分ごとに、確認が古いページから数件ずつ取り直す（変わったページだけ索引を入れ替える）。中身は lib/rag/refresh.ts
// 1 回の CPU 時間を増やせないので、件数ではなく回数で稼ぐ
import { defineScheduled } from "void";
import { parseRegistry } from "../crawler/registry";
import { errorSummary, log } from "../lib/chat/log";
import { prioritizeSmallSources, refreshBatch } from "../lib/rag/refresh";
import type { D1Like, EmbedderLike, VectorizeLike } from "../lib/rag/store";
import registry from "../sources/registry.json";

export const cron = "* * * * *";

export default defineScheduled(async (controller, env) => {
  const e = env as unknown as { DB?: D1Like; VECTORIZE?: VectorizeLike; AI?: EmbedderLike };
  if (!e.DB) return;
  try {
    const sources = parseRegistry(registry);
    const at = new Date(controller.scheduledTime);
    // 毎日 3 時（日本時間）
    if (at.getUTCHours() === 18 && at.getUTCMinutes() === 0) await prioritizeSmallSources(e.DB, sources);
    const stats = await refreshBatch({ db: e.DB, vectorize: e.VECTORIZE, ai: e.AI }, sources);
    log.info("refresh.completed", stats);
    if (stats.unreadable) log.error("refresh.unreadable", { count: stats.unreadable });
  } catch (err) {
    log.error("refresh.failed", { error: errorSummary(err) });
  }
});
