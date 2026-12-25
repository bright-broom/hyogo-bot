// 検索だけの評価（LLM は使わない・費用なし）: 質問ごとに、正しいページが資料に入るか、答えに必要な語が本文に入るかを測る。
//   npm run bench:retrieval -- [data/pages/hyogo-pref.jsonl ...]
// 先に npm run crawl で手元にページを集めておく。意味検索は手元で動かせないので、全文検索だけの結果になる。
import { readFileSync } from "node:fs";
import type { PageRecord } from "../crawler/types";
import { dayJst } from "../lib/chat/cache";
import { formatSources, searchSources } from "../lib/rag/search";
import { ingestPages } from "../lib/rag/store";
import { chunkText } from "../lib/rag/text";
import { fakeD1 } from "../tests/helpers/d1";

type Case = { question: string; urls: string[]; facts: string[] };

async function main() {
  const files: string[] = process.argv.slice(2);
  if (files.length === 0) files.push("data/pages/hyogo-pref.jsonl");
  const records = new Map<string, PageRecord>();
  for (const line of files.flatMap((f) => readFileSync(f, "utf8").split("\n"))) {
    if (!line.trim()) continue;
    const v = JSON.parse(line);
    const r: PageRecord | undefined = v.r ?? (v.text ? v : undefined); // 途中経過（progress）の形式にも対応
    if (r) records.set(r.url, r);
  }

  // 本番はページ数が 10 倍ほど多く、よくある語で候補が埋まりやすい。候補の数を減らして、その状況に近づけて測れるようにする
  const ftsLimit = Number(process.env.FTS_LIMIT ?? 40);
  const db = fakeD1();
  await ingestPages({ db }, [...records.values()].map((r) => ({ ...r, chunks: chunkText(r.text), vector: false })));
  console.log(`${records.size} ページで評価`);

  const cases: Case[] = JSON.parse(readFileSync("bench/questions/retrieval_hyogo.json", "utf8"));
  let hits = 0;
  let complete = 0;
  let chars = 0;
  for (const c of cases) {
    const found = await searchSources({ db }, c.question, { today: dayJst(), ftsLimit });
    const text = formatSources(found);
    const rank = found.findIndex((s) => c.urls.includes(s.url)) + 1;
    const missing = c.facts.filter((f) => !text.includes(f));
    if (rank) hits++;
    if (missing.length === 0) complete++;
    chars += text.length;
    console.log(`${rank ? `${rank} 位` : "なし"}\t${missing.length ? `不足: ${missing.join("、")}` : "OK"}\t${c.question}`);
    if (!rank || missing.length) for (const s of found) console.log(`\t\t${s.title}  ${s.url}`);
  }
  console.log(`正しいページが資料に入った ${hits}/${cases.length}・必要な語がそろった ${complete}/${cases.length}・資料の平均 ${Math.round(chars / cases.length)} 字`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
