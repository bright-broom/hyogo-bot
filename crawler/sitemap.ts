// サイトマップ（sitemap.xml / sitemapindex）から対象 URL を取り出す
import type { Source } from "./types";

/** XML から <loc> の中身をすべて取り出す（エンティティは最低限だけ戻す） */
export function parseSitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) =>
    m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"),
  );
}

/** sitemapindex（子サイトマップの一覧）かどうか */
export function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/.test(xml);
}

/**
 * URL を正規化する。台帳の baseUrl と同じホストでなければ null。
 * - http → https（県のサイトマップは http で書かれている）
 * - フラグメントを除く
 * - 「?」付きは対象外（検索条件や印刷用など、同じ内容の別 URL が際限なく増えるため）
 */
export function normalizeUrl(raw: string, source: Pick<Source, "baseUrl">): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const base = new URL(source.baseUrl);
  if (u.hostname.toLowerCase() !== base.hostname.toLowerCase()) return null;
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.search) return null;
  u.protocol = "https:";
  u.hash = "";
  return u.href;
}

/** include / exclude で絞り込み、重複を除いて返す（順序は維持） */
export function filterUrls(urls: Iterable<string>, source: Pick<Source, "baseUrl" | "include" | "exclude">): string[] {
  const include = source.include.map((p) => new RegExp(p, "i"));
  const exclude = source.exclude.map((p) => new RegExp(p, "i"));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const url = normalizeUrl(raw, source);
    if (!url || seen.has(url)) continue;
    const path = new URL(url).pathname;
    if (!include.some((r) => r.test(path))) continue;
    if (exclude.some((r) => r.test(path))) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}
