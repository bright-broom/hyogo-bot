// クローラーの出力（data/pages/<source>.jsonl）を、本番の検索インデックスに送る。
//   INGEST_TOKEN=... npm run upload-index -- [--source hyogo-pref] [--max-rows 80000] [--vectors 4500]
//
// - 前回送った内容（data/state/upload-<source>.json）と比べ、変わったページ・消えたページだけを送る
// - D1 の無料枠（1 日 10 万行の書き込み）を超えないよう、--max-rows で 1 回に書く行数の目安を区切る（翌日続きから）
// - Vectorize の無料枠（保存 500 万次元 = 1024 次元で約 4,800 件）に収まるよう、意味検索に入れるページ数を --vectors で絞る
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { PageRecord } from "../crawler/types";
import type { IndexPage } from "../lib/rag/store";
import { chunkText } from "../lib/rag/text";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    source: { type: "string", default: "hyogo-pref" },
    endpoint: { type: "string", default: "https://hyogo-bot.brightbroom.dpdns.org/api/admin/ingest" },
    "max-rows": { type: "string", default: "80000" },
    vectors: { type: "string", default: "4500" },
    batch: { type: "string", default: "4" },
    "dry-run": { type: "boolean", default: false },
  },
});
const token = process.env.INGEST_TOKEN;
if (!token && !values["dry-run"]) throw new Error("環境変数 INGEST_TOKEN を設定してください");

function readRecords(path: string): PageRecord[] {
  if (!existsSync(path)) return [];
  const map = new Map<string, PageRecord>();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      const rec: PageRecord | undefined = v.r ?? (v.url ? v : undefined); // progress 形式にも対応
      if (rec) map.set(rec.url, rec);
    } catch {}
  }
  return [...map.values()];
}

const dir = join(ROOT, "data", "pages");
const records = [
  ...new Map(
    [...readRecords(join(dir, `${values.source}.jsonl`)), ...readRecords(join(dir, `${values.source}.progress.jsonl`))].map(
      (r) => [r.url, r] as const,
    ),
  ).values(),
];

// 意味検索に入れるページ: 中身のあるページを、更新日の新しい順に上限まで
const vectorUrls = new Set(
  records
    .filter((r) => r.kind === "article")
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
    .slice(0, Number(values.vectors))
    .map((r) => r.url),
);

const stateDir = join(ROOT, "data", "state");
mkdirSync(stateDir, { recursive: true });
const statePath = join(stateDir, `upload-${values.source}.json`);
const state: Record<string, string> = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
const signature = (r: PageRecord) => `${r.contentHash}:${vectorUrls.has(r.url) ? 1 : 0}`;

const toSend = records.filter((r) => state[r.url] !== signature(r));
const current = new Set(records.map((r) => r.url));
const toDelete = Object.keys(state).filter((u) => !current.has(u));
console.log(`対象 ${records.length} 件（意味検索 ${vectorUrls.size} 件）: 送る ${toSend.length} 件・消す ${toDelete.length} 件`);

const toIndexPage = (r: PageRecord): IndexPage => ({
  url: r.url,
  sourceId: r.sourceId,
  lgCode: r.lgCode,
  jurisdiction: r.jurisdiction,
  title: r.title,
  breadcrumb: r.breadcrumb,
  updatedAt: r.updatedAt,
  contact: r.contact,
  kind: r.kind ?? "article",
  contentHash: r.contentHash,
  chunks: chunkText(r.text),
  vector: vectorUrls.has(r.url),
  etag: r.etag,
  lastModified: r.lastModified,
});

// D1 の書き込み行数の目安（ページ 1 + 断片ごとに本体 1・索引 2 + 削除ぶん）
const rowsOf = (p: IndexPage) => 5 + p.chunks.length * 3;

async function post(body: unknown): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(values.endpoint!, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    if (res.ok) return;
    const text = await res.text();
    if (res.status < 500 || attempt === 2) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

const maxRows = Number(values["max-rows"]);
const batchSize = Number(values.batch);
let rows = 0;
let sent = 0;
const save = () => writeFileSync(statePath, JSON.stringify(state));

for (let i = 0; i < toDelete.length; i += batchSize) {
  const urls = toDelete.slice(i, i + batchSize);
  if (!values["dry-run"]) await post({ deleted: urls });
  for (const u of urls) delete state[u];
  rows += urls.length * 4;
}
for (let i = 0; i < toSend.length; i += batchSize) {
  const pages = toSend.slice(i, i + batchSize).map(toIndexPage);
  const n = pages.reduce((s, p) => s + rowsOf(p), 0);
  if (rows + n > maxRows) {
    console.log(`書き込み行数の上限（${maxRows}）に近づいたので止めます。続きは明日（UTC 0 時以降）に同じコマンドで`);
    break;
  }
  if (!values["dry-run"]) await post({ pages });
  for (const r of toSend.slice(i, i + batchSize)) state[r.url] = signature(r);
  rows += n;
  sent += pages.length;
  if (sent % 100 < batchSize) {
    if (!values["dry-run"]) save();
    console.log(`  ${sent}/${toSend.length} 件・約 ${rows} 行`);
  }
}
if (!values["dry-run"]) save();
console.log(`完了: ${sent} 件を送信・${toDelete.length} 件を削除（約 ${rows} 行）${values["dry-run"] ? "（dry-run）" : ""}`);
