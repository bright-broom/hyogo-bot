// HTML 断片をプレーンテキストにする、日付を読むなどの共通処理
import type { HTMLElement, Node, TextNode } from "node-html-parser";

const BLOCK = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "figure",
  "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre",
  "section", "table", "tbody", "td", "th", "thead", "tr", "ul",
]);
const SKIP = new Set(["script", "style", "noscript", "template", "button", "input", "select", "textarea", "iframe"]);

/** これより長いセルを含む表は、レイアウト目的とみなして 1 行にまとめない */
const MAX_CELL_CHARS = 200;

const tagOf = (node: Node) => (node.nodeType === 1 ? ((node as HTMLElement).rawTagName?.toLowerCase() ?? "") : "");
const spanOf = (cell: HTMLElement, name: string) => Math.min(100, Math.max(1, Number.parseInt(cell.getAttribute(name) ?? "1", 10) || 1));

/**
 * データの表を「1 行 = 1 レコード」の文字列にする（セルは「 | 」区切り）。
 * セルごとに改行すると、どの金額・電話番号がどの行のものか分からなくなり、回答で取り違えるため。
 * 縦に結合されたセル（rowspan）は、下の行にも同じ値を入れる。
 * 入れ子の表や長文のセルがある表（レイアウト用）は null。
 */
function tableToLines(table: HTMLElement, options: PlainTextOptions): string | null {
  if (table.querySelector("table")) return null;
  const lines: string[] = [];
  const caption = table.querySelector("caption");
  if (caption) lines.push(toPlainText(caption, options));
  /** 列番号 → 上の行から続く結合セル */
  const carried = new Map<number, { text: string; rows: number }>();
  for (const tr of table.querySelectorAll("tr")) {
    const row: string[] = [];
    let col = 0;
    const takeCarried = () => {
      for (let c = carried.get(col); c; c = carried.get(col)) {
        row.push(c.text);
        if (--c.rows === 0) carried.delete(col);
        col++;
      }
    };
    for (const cell of tr.childNodes) {
      if (!["td", "th"].includes(tagOf(cell))) continue;
      const el = cell as HTMLElement;
      takeCarried();
      const text = toPlainText(el, options).replace(/\n/g, " ");
      if (text.length > MAX_CELL_CHARS) return null;
      row.push(text);
      const rows = spanOf(el, "rowspan") - 1;
      if (rows > 0) carried.set(col, { text, rows });
      col += spanOf(el, "colspan");
    }
    takeCarried();
    const line = row.filter(Boolean).join(" | ");
    if (line) lines.push(line);
  }
  return lines.join("\n");
}

export type PlainTextOptions = {
  /** 指定すると、ほかのサイトへのリンクに URL を添える（「詳しくはこちら」の行き先を案内できるように） */
  baseUrl?: string;
};

/** ほかのサイトの HTML ページへのリンクなら、その URL */
function externalHref(a: HTMLElement, baseUrl: string): string | null {
  const href = a.getAttribute("href")?.trim() ?? "";
  if (!/^https?:\/\//i.test(href) || /\.(pdf|docx?|xlsx?|zip)$/i.test(href) || href.length > 200) return null;
  try {
    const url = new URL(href);
    return url.hostname === new URL(baseUrl).hostname ? null : url.href;
  } catch {
    return null;
  }
}

/** 要素の中身を、ブロック要素ごとに改行したプレーンテキストにする */
export function toPlainText(root: HTMLElement, options: PlainTextOptions = {}): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      // .text はエンティティ（&times; など）を戻した文字列
      parts.push((node as TextNode).text);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = tagOf(el);
    if (SKIP.has(tag)) return;
    if (tag === "table") {
      const table = tableToLines(el, options);
      if (table !== null) {
        parts.push("\n", table, "\n");
        return;
      }
    }
    const block = BLOCK.has(tag);
    if (block) parts.push("\n");
    if (tag === "td" || tag === "th") parts.push(" ");
    for (const child of el.childNodes) walk(child);
    const external = tag === "a" && options.baseUrl ? externalHref(el, options.baseUrl) : null;
    if (external && el.text.trim()) parts.push(` ${external} `);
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
