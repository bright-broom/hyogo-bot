// ページ内のリンクを集める（サイトマップが古いサイトでもページを見つけられるように）
import { parse } from "node-html-parser";
import { filterUrls } from "./sitemap";
import type { Source } from "./types";

/** HTML 内の a[href] を絶対 URL にし、台帳の条件で絞って返す */
export function extractLinks(html: string, pageUrl: string, source: Pick<Source, "baseUrl" | "include" | "exclude">): string[] {
  const root = parse(html, { comment: false });
  const out: string[] = [];
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")?.trim();
    if (!href || /^(mailto|tel|javascript|data):/i.test(href) || href.startsWith("#")) continue;
    try {
      out.push(new URL(href, pageUrl).href);
    } catch {
      // 壊れた href は無視
    }
  }
  return filterUrls(out, source);
}
