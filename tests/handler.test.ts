import { describe, expect, it } from "vitest";
import { handleChat, stringEnv } from "@/lib/chat/handler";
import type { WorkersAiBinding } from "@/lib/chat/llm/workers-ai";
import { ingestPages } from "@/lib/rag/store";
import { fakeD1 } from "./helpers/d1";

// Workers AI の SSE 応答を真似たストリーム
function fakeAi(chunks: string[]): WorkersAiBinding & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    async run(_model, input) {
      calls.push(input);
      const enc = new TextEncoder();
      return new ReadableStream<Uint8Array>({
        start(c) {
          for (const t of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify({ response: t })}\n\n`));
          c.enqueue(enc.encode("data: [DONE]\n\n"));
          c.close();
        },
      });
    },
  };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://hyogo-bot.example/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", host: "hyogo-bot.example", origin: "https://hyogo-bot.example", ...headers },
    body: JSON.stringify(body),
  });

const deps = (ai?: WorkersAiBinding, env: Record<string, unknown> = {}) => ({
  env: { RATE_LIMIT_PER_MINUTE: "0", RATE_LIMIT_PER_DAY: "0", ...env },
  ai,
  waitUntil: () => {},
});

describe("handleChat", () => {
  it("Workers AI の応答を本文テキストのストリームにして返す", async () => {
    const ai = fakeAi(["兵庫県の", "窓口です。"]);
    // 61 字以上にしてキャッシュ（Cloudflare の Cache API）を使わない経路にする
    const question = "パスポートの申請について教えてください。".repeat(4);
    const res = await handleChat(post({ messages: [{ role: "user", content: question }] }), deps(ai));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("兵庫県の窓口です。");
    const messages = ai.calls[0].messages as { role: string; content: string }[];
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("兵庫県の公式サービスではない");
  });

  it("検索で見つけた資料をプロンプトに入れ、出典は番号から本物のリンクにして返す", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [
      {
        url: "https://web.pref.hyogo.lg.jp/x.html", sourceId: "hyogo-pref", lgCode: "280003", jurisdiction: "pref", title: "架空手当のご案内", breadcrumb: ["福祉"],
        updatedAt: "2026-04-01", contact: null, kind: "article", contentHash: "h", chunks: ["架空手当は月額1,234円です。"], vector: false,
      },
    ]);
    const ai = fakeAi(["月額1,234円です。\n出典: [資", "料1]"]);
    const question = "架空手当の金額を教えてください。".repeat(5);
    const res = await handleChat(post({ messages: [{ role: "user", content: question }] }), { ...deps(ai), db });
    expect(await res.text()).toBe("月額1,234円です。\n出典: [架空手当のご案内](https://web.pref.hyogo.lg.jp/x.html)");
    const [system] = ai.calls[0].messages as { content: string }[];
    expect(system.content).toContain("架空手当は月額1,234円です。");
    expect(system.content).not.toContain("https://web.pref.hyogo.lg.jp/x.html");
  });

  it("別サイトからの送信・不正な形式・AI の設定なしを断る", async () => {
    const q = { messages: [{ role: "user", content: "こんにちは" }] };
    expect((await handleChat(post(q, { origin: "https://evil.example", "sec-fetch-site": "cross-site" }), deps(fakeAi([])))).status).toBe(403);
    expect((await handleChat(new Request("https://x/api/chat", { method: "POST", body: "x" }), deps(fakeAi([])))).status).toBe(415);
    expect((await handleChat(post({ messages: [] }), deps(fakeAi([])))).status).toBe(400);
    expect((await handleChat(post(q), deps(undefined))).status).toBe(500);
  });

  it("環境変数は文字列だけを設定として読む", () => {
    expect(stringEnv({ A: "1", AI: { run() {} }, N: 3 })).toEqual({ A: "1" });
  });
});
