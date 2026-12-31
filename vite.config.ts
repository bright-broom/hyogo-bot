import { fileURLToPath } from "node:url";
import { voidReact } from "@void/react/plugin";
import { defineConfig } from "vite";
import { voidPlugin } from "void";

// Void アプリ（SPA + API）。画面は src/、API は routes/。
// ビルドすると dist/client（画面）と dist/ssr（Worker と wrangler.json）ができる。
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  // 小さいフォントを data: で埋め込むと CSP（font-src 'self'）で止まるため、必ずファイルに分ける
  build: { assetsInlineLimit: 0 },
  plugins: [voidPlugin(), voidReact()],
});
