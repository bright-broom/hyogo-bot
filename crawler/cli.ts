// クローラーの実行口
//   npm run crawl -- --source hyogo-pref [--limit 20] [--out data/pages]
//
// URL の集め方: 台帳の seeds（分類トップなど）＋前回取れたページ＋サイトマップを起点にし、
// 取得したページ内のリンクもたどる（幅優先）。サイトマップだけだと古い URL が多く、新しいページを取りこぼすため。
//
// 出力: <out>/<source>.jsonl（1 行 1 ページ）。前回の出力があれば ETag / Last-Modified を使い、
// 変わっていないページは前回のレコードをそのまま引き継ぐ。
//
// 途中で止まっても続きから再開できるよう、確認したページを 1 件ずつ <out>/<source>.progress.jsonl に追記する。
// 次に起動したときに progress があれば、そこまでの結果と見つけたリンクを読み戻して続きから回る（--fresh で破棄）。
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { getExtractor } from "./extract";
import { createFetcher, fetchText } from "./fetcher";
import { extractLinks } from "./links";
import { isCurrentHash, isIndexable, toRecord } from "./record";
import { parseRegistry } from "./registry";
import { filterUrls, isSitemapIndex, parseSitemapLocs } from "./sitemap";
import type { PageRecord, Source } from "./types";

const ROOT = resolve(import.meta.dirname, "..");

async function sitemapUrls(source: Source): Promise<string[]> {
  const locs: string[] = [];
  const queue = [...source.sitemaps];
  for (let i = 0; i < queue.length && i < 50; i++) {
    try {
      const xml = await fetchText(queue[i]);
      if (isSitemapIndex(xml)) queue.push(...parseSitemapLocs(xml));
      else locs.push(...parseSitemapLocs(xml));
    } catch (e) {
      console.warn(`  ! サイトマップを読めませんでした: ${e instanceof Error ? e.message : e}`);
    }
  }
  return filterUrls(locs, source);
}

function loadPrevious(path: string): Map<string, PageRecord> {
  const map = new Map<string, PageRecord>();
  if (!existsSync(path)) return map;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as PageRecord;
    map.set(r.url, r);
  }
  return map;
}

async function main() {
  const { values } = parseArgs({
    options: {
      source: { type: "string", default: "hyogo-pref" },
      limit: { type: "string" },
      out: { type: "string", default: "data/pages" },
      fresh: { type: "boolean", default: false },
    },
  });
  const registry = parseRegistry(JSON.parse(readFileSync(join(ROOT, "sources/registry.json"), "utf8")));
  const source = registry.find((s) => s.id === values.source);
  if (!source) throw new Error(`source "${values.source}" は台帳にありません`);
  if (!source.enabled) throw new Error(`source "${source.id}" は enabled: false です`);

  const extract = getExtractor(source.extractor);
  const outDir = resolve(ROOT, values.out!);
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${source.id}.jsonl`);
  const previous = loadPrevious(outPath);
  const maxPages = values.limit ? Math.min(Number(values.limit), source.maxPages) : source.maxPages;

  // 先に seeds と前回取れたページから幅優先でリンクをたどり、最後にサイトマップの残り（古い URL が多い）を確認する
  const queue = filterUrls([...source.seeds, ...previous.keys()], source);
  const queued = new Set(queue);
  const fromSitemap = await sitemapUrls(source);
  let sitemapAdded = false;
  console.log(`[${source.id}] 起点 ${queue.length} 件・サイトマップ ${fromSitemap.length} 件（前回 ${previous.size} 件）、上限 ${maxPages} 件`);

  const get = createFetcher({ intervalMs: source.intervalMs });
  const records = new Map<string, PageRecord>();
  const stats = { ok: 0, unchanged: 0, empty: 0, skipped: 0, error: 0, discovered: 0, resumed: 0 };
  const addLinks = (links: string[]) => {
    for (const link of links) {
      if (queued.has(link)) continue;
      queued.add(link);
      queue.push(link);
      stats.discovered++;
    }
  };

  // 途中経過（再開用）。1 行 = { u: URL, s: 結果, l?: 見つけたリンク, r?: レコード }
  type Progress = { u: string; s: keyof typeof stats; l?: string[]; r?: PageRecord };
  const progressPath = join(outDir, `${source.id}.progress.jsonl`);
  if (values.fresh) rmSync(progressPath, { force: true });
  const seen = new Set<string>();
  if (existsSync(progressPath)) {
    for (const line of readFileSync(progressPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      let p: Progress;
      try {
        p = JSON.parse(line);
      } catch {
        continue; // 書きかけの最終行
      }
      seen.add(p.u);
      if (p.r) records.set(p.u, p.r);
      if (p.l) addLinks(p.l);
      stats.resumed++;
    }
    console.log(`[${source.id}] 前回の途中から再開（確認済み ${seen.size} 件）`);
  }
  const record = (p: Progress) => appendFileSync(progressPath, JSON.stringify(p) + "\n");

  let visited = seen.size;
  for (let i = 0; visited < maxPages; i++) {
    if (i >= queue.length) {
      if (sitemapAdded) break;
      sitemapAdded = true;
      for (const u of fromSitemap) if (!queued.has(u)) (queued.add(u), queue.push(u));
      if (i >= queue.length) break;
    }
    const url = queue[i];
    if (seen.has(url)) continue;
    visited++;
    seen.add(url);
    const prev = previous.get(url);
    // 取り出し方が古い版のページは、変わっていなくても取り直す
    const cond = prev && isCurrentHash(prev.contentHash) ? { etag: prev.etag, lastModified: prev.lastModified } : {};
    const r = await get(url, cond);
    if (r.status === "not-modified" && prev) {
      // 変わっていないページはリンクをたどれない（HTML がない）が、前回の起点に含めているので取りこぼさない
      records.set(url, prev);
      stats.unchanged++;
      record({ u: url, s: "unchanged", r: prev });
    } else if (r.status === "ok") {
      const links = extractLinks(r.html, url, source);
      addLinks(links);
      const page = extract(r.html, url);
      if (page && isIndexable(page)) {
        const rec = await toRecord(page, { url, source, fetchedAt: new Date(), etag: r.etag, lastModified: r.lastModified });
        records.set(url, rec);
        stats.ok++;
        record({ u: url, s: "ok", l: links, r: rec });
      } else {
        stats.empty++;
        record({ u: url, s: "empty", l: links });
      }
    } else if (r.status === "moved") {
      const links = filterUrls([r.url], source);
      addLinks(links);
      stats.skipped++;
      record({ u: url, s: "skipped", l: links });
    } else if (r.status === "skipped" || r.status === "not-modified") {
      // 404 などは前回のレコードも捨てる（ページが消えた）
      stats.skipped++;
      record({ u: url, s: "skipped" });
    } else {
      stats.error++;
      // 一時的な失敗なら前回の内容を残す
      if (prev) records.set(url, prev);
      record({ u: url, s: "error", r: prev });
      console.warn(`  ! ${url}: ${r.reason}`);
    }
    if (visited % 100 === 0) console.log(`  ${visited}/${Math.min(queue.length, maxPages)}`, stats);
  }

  // 上限で打ち切ったときは、今回確認できなかったページの前回分を残す
  for (const [url, rec] of previous) if (!seen.has(url)) records.set(url, rec);

  // 途中で落ちても前回のファイルを壊さないよう、一時ファイルに書いてから置き換える
  const tmp = `${outPath}.tmp`;
  const all = [...records.values()];
  writeFileSync(tmp, all.map((r) => JSON.stringify(r)).join("\n") + (all.length ? "\n" : ""));
  renameSync(tmp, outPath);
  rmSync(progressPath, { force: true });
  console.log(`[${source.id}] 完了（${visited} 件を確認）`, stats, `→ ${outPath}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
