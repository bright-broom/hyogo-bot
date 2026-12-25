// 兵庫県ホームページ（web.pref.hyogo.lg.jp）の本文の取り出し
//
// ページの作り（2026 年 12 月時点の CMS テンプレート）:
//   #tmp_pankuzu       パンくず（ホーム > 分類 > … > ページ名）
//   #tmp_update        「更新日：2025年5月1日」
//   #tmp_contents      本文（先頭の #title に h1。分類ページは h1 直下＋ #tmp_idx_* に子ページの一覧）
//   #tmp_inquiry_cnt   お問い合わせ（部署名・電話番号・FAX・Eメール）
//   meta[name=page_id] CMS のページ ID
// テンプレートが変わったら、tests/crawler-extract.test.ts の見本 HTML と合わせて直す。
import type { HTMLElement } from "node-html-parser";
import { parseHtml } from "../html";
import { normalizeText, parseJapaneseDate, toHalfWidthDigits, toPlainText } from "../text";
import type { Contact, ExtractedPage, Extractor } from "../types";

/** 本文のうちリンク文字の割合がこれ以上なら一覧ページ（listing）とみなす */
export const LISTING_LINK_RATIO = 0.6;

/** リンクに付く定型の注記（検索の邪魔になるので除く） */
const LINK_NOTES = /（(外部サイトへリンク(（[^（）]*）)?|別ウィンドウで開きます|PDF[：:][^）]*|エクセル[：:][^）]*|ワード[：:][^）]*)）/g;

/** ページ内を移動するためだけの行 */
const NAV_LINES = /^(ページの先頭へ戻る|このページの先頭へ|もっと見る…?)$/gm;

function textOf(el: HTMLElement | null): string {
  return el ? normalizeText(toPlainText(el)) : "";
}

function extractBreadcrumb(root: HTMLElement): string[] {
  const el = root.querySelector("#tmp_pankuzu");
  if (!el) return [];
  return textOf(el)
    .split(/\s*[>＞]\s*/)
    .map((s) => s.trim())
    .filter((s) => s && s !== "ホーム");
}

/** 「電話番号：078-…」のような行から値を取る */
function pickLabeled(lines: string[], label: RegExp): string | null {
  for (const line of lines) {
    const m = line.match(label);
    if (m) {
      const v = line.slice(m.index! + m[0].length).replace(/^[\s:：]+/, "").trim();
      if (v) return toHalfWidthDigits(v);
    }
  }
  return null;
}

export function extractContact(root: HTMLElement): Contact | null {
  const el = root.querySelector("#tmp_inquiry_cnt");
  if (!el) return null;
  const lines = textOf(el).split("\n").filter(Boolean);
  if (lines.length === 0) return null;
  const tel = pickLabeled(lines, /電話(番号)?/);
  const fax = pickLabeled(lines, /FAX|ＦＡＸ|ファクス/i);
  const mail = el.querySelector('a[href^="mailto:"]')?.getAttribute("href")?.replace(/^mailto:/i, "") ?? pickLabeled(lines, /E\s*メール|メール/i);
  // 部署名は、ラベル付きの行（電話・FAX・メール）より前の最初の行
  const department = lines.find((l) => !/^(部署名[:：])?\s*$/.test(l) && !/^【.*】$/.test(l) && !/電話|FAX|ＦＡＸ|ファクス|メール/i.test(l))?.replace(/^部署名[:：]\s*/, "") ?? null;
  return { department, tel, fax, email: mail ?? null };
}

export const extractHyogoPref: Extractor = (html, url): ExtractedPage | null => {
  const root = parseHtml(html);
  const contents = root.querySelector("#tmp_contents");
  if (!contents) return null;

  // ページ名は #title の h1。ないページでは、本文の h1 が節の見出しのことがあるので og:title を先に見る
  const h1 = contents.querySelector("h1");
  const title =
    textOf(contents.querySelector("#title h1")) ||
    root.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() ||
    textOf(h1) ||
    root.querySelector("title")?.text.replace(/\s*\|\s*兵庫県\s*$/, "").trim() ||
    "";

  // 本文からタイトルを除く（ページ名と違う h1 は、見出しとして残す）
  contents.querySelector("#title")?.remove();
  if (textOf(h1) === title) h1?.remove();
  // 分類ページは #tmp_idx_* に子ページの一覧が並ぶ
  const hasIndexBlock = contents.querySelector('[id^="tmp_idx"]') !== null;
  const linkChars = contents.querySelectorAll("a").reduce((n, a) => n + a.text.replace(/\s+/g, "").length, 0);
  const bodyChars = textOf(contents).replace(LINK_NOTES, "").replace(/\s+/g, "").length;
  const text = normalizeText(toPlainText(contents, { baseUrl: url }).replace(LINK_NOTES, "").replace(NAV_LINES, ""));

  const updateText = root.querySelector("#tmp_update")?.text ?? "";
  return {
    title,
    breadcrumb: extractBreadcrumb(root),
    text,
    updatedAt: parseJapaneseDate(updateText),
    contact: extractContact(root),
    pageId: root.querySelector('meta[name="page_id"]')?.getAttribute("content") ?? null,
    kind: hasIndexBlock || (bodyChars > 0 && linkChars / bodyChars >= LISTING_LINK_RATIO) ? "listing" : "article",
  };
};
