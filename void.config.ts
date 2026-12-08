import { defineConfig } from "void/config";

export default defineConfig({
  inference: {
    // Workers AI（LLM）。routes/api/chat.ts で c.env.AI として使う
    bindings: { ai: true },
  },
  worker: {
    compatibility_date: "2026-11-01",
    compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"],
  },
  cloudflare: {
    name: "hyogo-bot",
    observability: { enabled: true },
    // 独自ドメイン hyogo-bot.brightbroom.dpdns.org はダッシュボードで設定済み（ここに routes を書くと、
    // Workers Builds のビルドトークンにゾーンの権限が必要になるため書かない）
  },
  // セキュリティヘッダーは config/_headers に書き、ビルド後に dist/client へコピーする
  // （scripts/copy-static-headers.mjs）。routing.headers や public/_headers を使うと
  // 全リクエストが Worker を通り、画面やフォントの取得まで無料枠のリクエスト数を消費するため
});
