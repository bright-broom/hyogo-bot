// 作りが単純なサイト用の取り出し。本文などの場所を CSS セレクタで指定するだけで済む
import { clip } from "../../lib/rag/text";
import { parseHtml } from "../html";
import { normalizeText, parseJapaneseDate, toPlainText } from "../text";
import type { Contact, Extractor } from "../types";

export type SimpleTemplate = {
  /** 本文の場所。ページの種類で作りが違うサイトは複数書く（先に見つかったものを使う） */
  layouts: {
    /** 本文の要素 */
    content: string;
    /** ページ名の要素（本文からは除く）。見つからなければパンくずの末尾を使う */
    title: string;
    /** 更新日の要素（あれば。本文からは除く） */
    date?: string;
  }[];
  breadcrumb: string;
  /** 本文から除く要素（印刷ボタンなど） */
  remove?: string[];
  /** 全ページ共通の重要なお知らせ（受付停止など）。どのページが見つかっても伝わるよう本文の先頭に付ける */
  notice?: string;
  /** 分類の先頭に付ける名前（ページ名だけでは何のサイトか分からないため） */
  siteName: string;
  contact: Contact;
};

const MAX_NOTICE_CHARS = 260;

export function createSimpleExtractor(t: SimpleTemplate): Extractor {
  return (html, url) => {
    const root = parseHtml(html);
    const layout = t.layouts.find((l) => root.querySelector(l.content));
    const content = layout && root.querySelector(layout.content);
    if (!layout || !content) return null;
    const h = content.querySelector(layout.title);
    h?.remove();
    const date = layout.date ? content.querySelector(layout.date) : null;
    const updatedAt = date ? parseJapaneseDate(date.text) : null;
    date?.remove();
    for (const sel of t.remove ?? []) for (const el of content.querySelectorAll(sel)) el.remove();
    const crumbs = [...normalizeText(root.querySelector(t.breadcrumb)?.text ?? "").split(/[>＞\n]/)]
      .map((s) => s.trim())
      .filter((s) => s && !/^(ホーム|トップページ)$/.test(s));
    const title = (h && normalizeText(toPlainText(h)).replace(/\n/g, " ")) || crumbs.at(-1) || t.siteName;
    const noticeEl = t.notice ? root.querySelector(t.notice) : null;
    const notice = noticeEl ? normalizeText(toPlainText(noticeEl)).replace(/\n/g, " ") : "";
    const body = toPlainText(content, { baseUrl: url });
    return {
      title,
      breadcrumb: [t.siteName, ...crumbs],
      text: body && notice ? `【重要なお知らせ】${clip(notice, MAX_NOTICE_CHARS)}\n${body}` : body,
      updatedAt,
      contact: t.contact,
      pageId: null,
      kind: "article",
    };
  };
}

/** 兵庫県旅券事務所（www.hyogo-passport.jp） */
export const extractHyogoPassport = createSimpleExtractor({
  siteName: "兵庫県旅券事務所（パスポート）",
  layouts: [
    { content: ".pico_body", title: "h1" },
    // 「重要なお知らせ」「お知らせ」の記事
    { content: ".item", title: ".itemTitle", date: ".itemInfo" },
    // Q&A（題名はパンくずにだけある）
    { content: "#faq_box", title: "h1" },
  ],
  breadcrumb: ".pico_breadcrumbs",
  // 閉じタグの漏れがあるページでは、本文の要素に後ろのフッターまで入るので除く
  remove: [".pico_print_icon", "#sitemap", "footer", ".centeroutline", ".bottom_of_content_body", ".faq_content_up"],
  notice: ".newsheader",
  contact: { department: "兵庫県旅券事務所（本所）", tel: "078-222-8700", fax: null, email: null },
});

/** 兵庫県警察（www.police.pref.hyogo.lg.jp）。電話番号は手続きごとに違うので本文にあるものだけを使う */
export const extractHyogoPolice = createSimpleExtractor({
  siteName: "兵庫県警察",
  layouts: [{ content: "main", title: "h2" }],
  breadcrumb: "#breadcrumb",
  remove: ["nav", ".row_btns"],
  contact: { department: "兵庫県警察", tel: null, fax: null, email: null },
});
