// 意味検索用の Vectorize インデックス（hyogo-bot-pages・1024 次元・cosine）がなければ作る。
// Vectorize はダッシュボードから作れないため、Workers Builds のビルド（API トークンがある環境）で作る。
// 失敗してもビルドは止めない（意味検索なしでも全文検索で動く）。
import { execFileSync } from "node:child_process";

const NAME = "hyogo-bot-pages";
if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.log("[vectorize] CLOUDFLARE_API_TOKEN がないので確認をスキップ（手元のビルド）");
  process.exit(0);
}
const run = (args) => execFileSync("npx", ["wrangler", ...args], { stdio: "pipe", encoding: "utf8" });
try {
  run(["vectorize", "get", NAME]);
  console.log(`[vectorize] ${NAME} はあります`);
} catch {
  try {
    console.log(run(["vectorize", "create", NAME, "--dimensions=1024", "--metric=cosine"]));
    console.log(`[vectorize] ${NAME} を作りました`);
  } catch (e) {
    console.warn(`[vectorize] ${NAME} を作れませんでした（ビルドは続けます）: ${String(e.stderr ?? e).slice(0, 500)}`);
  }
}
