// HTML 断片をプレーンテキストにする、日付を読むなどの共通処理
import type { HTMLElement, Node, TextNode } from "node-html-parser";

const BLOCK = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "figure",
  "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre",
  "section", "table", "tbody", "td", "th", "thead", "tr", "ul",
]);
const SKIP = new Set(["script", "style", "noscript", "template", "button", "input", "select", "textarea", "iframe"]);

/** 要素の中身を、ブロック要素ごとに改行したプレーンテキストにする */
export function toPlainText(root: HTMLElement): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      // .text はエンティティ（&times; など）を戻した文字列
      parts.push((node as TextNode).text);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.rawTagName?.toLowerCase() ?? "";
    if (SKIP.has(tag)) return;
    const block = BLOCK.has(tag);
    if (block) parts.push("\n");
    if (tag === "td" || tag === "th") parts.push(" ");
    for (const child of el.childNodes) walk(child);
    if (block) parts.push("\n");
  };
  walk(root);
  return normalizeText(parts.join(""));
}

/** 連続する空白をまとめ、空行を除く */
export function normalizeText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[\t 　 ]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join("\n")
    .trim();
}

/** 全角数字を半角にする */
export function toHalfWidthDigits(s: string): string {
  return s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

const ERA_START: Record<string, number> = { 令和: 2018, 平成: 1988, 昭和: 1925 };

/**
 * 「更新日：2025年5月1日」「令和7年5月1日」「2025/05/01」などを YYYY-MM-DD にする。
 * 読めなければ null。
 */
export function parseJapaneseDate(raw: string): string | null {
  const s = toHalfWidthDigits(raw).replace(/元年/g, "1年");
  let y: number, m: number, d: number;
  const western = s.match(/(\d{4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/);
  const era = s.match(/(令和|平成|昭和)\s*(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (western) {
    [y, m, d] = [Number(western[1]), Number(western[2]), Number(western[3])];
  } else if (era) {
    [y, m, d] = [ERA_START[era[1]] + Number(era[2]), Number(era[3]), Number(era[4])];
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
