// config/_headers を dist/client/ にコピーする（vite build のあとに実行）。
// public/ に置くと Void が「全リクエストを Worker で処理する」設定にしてしまい、
// 画面やフォントの取得まで Worker の無料枠を消費するため、ビルド後に置いて Workers Assets に直接読ませる。
import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";

const dest = path.join(process.cwd(), "dist", "client");
if (!existsSync(dest)) throw new Error("dist/client がありません。先に vite build を実行してください");
copyFileSync(path.join(process.cwd(), "config", "_headers"), path.join(dest, "_headers"));
console.log("config/_headers copied to dist/client/_headers");
