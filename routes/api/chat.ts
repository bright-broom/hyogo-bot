// POST /api/chat — 行政相談チャットの入口（Void のサーバールート）。
// 中身は lib/chat/handler.ts。ここでは Cloudflare のバインディングと waitUntil を渡すだけ。
import { defineHandler } from "void";
import { handleChat } from "../../lib/chat/handler";
import type { WorkersAiBinding } from "../../lib/chat/llm/workers-ai";

export const POST = defineHandler((c) => {
  const env = c.env as unknown as Record<string, unknown> & { AI?: WorkersAiBinding };
  return handleChat(c.req.raw, {
    env,
    ai: env.AI,
    waitUntil: (promise) => {
      try {
        c.executionCtx.waitUntil(promise);
      } catch {
        // 実行コンテキストがない環境（テストなど）ではそのまま流す
        void promise;
      }
    },
  });
});
