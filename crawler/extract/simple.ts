// 作りが単純なサイト用の取り出し。本文などの場所を CSS セレクタで指定するだけで済む
import { parseHtml } from "../html";
import { normalizeText, toPlainText } from "../text";
import type { Contact, Extractor } from "../types";

export type SimpleTemplate = {
  /** 本文の要素 */
  content: string;
  /** ページ名の要素（本文の中にあれば本文からは除く） */
  title: string;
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
    const content = root.querySelector(t.content);
    if (!content) return null;
    const h = content.querySelector(t.title);
    const title = (h && normalizeText(toPlainText(h)).replace(/\n/g, " ")) || root.querySelector("title")?.text.trim() || t.siteName;
    h?.remove();
    for (const sel of t.remove ?? []) for (const el of content.querySelectorAll(sel)) el.remove();
    const crumbs = [...normalizeText(root.querySelector(t.breadcrumb)?.text ?? "").split(/[>＞\n]/)]
      .map((s) => s.trim())
      .filter((s) => s && !/^(ホーム|トップページ)$/.test(s));
    const noticeEl = t.notice ? root.querySelector(t.notice) : null;
    const notice = noticeEl ? normalizeText(toPlainText(noticeEl)).replace(/\n/g, " ") : "";
    const body = toPlainText(content, { baseUrl: url });
    return {
      title,
      breadcrumb: [t.siteName, ...crumbs],
      text: body && notice ? `【重要なお知らせ】${notice.slice(0, MAX_NOTICE_CHARS)}\n${body}` : body,
      updatedAt: null,
      contact: t.contact,
      pageId: null,
      kind: "article",
    };
  };
}

/** 兵庫県旅券事務所（www.hyogo-passport.jp） */
export const extractHyogoPassport = createSimpleExtractor({
  siteName: "兵庫県旅券事務所（パスポート）",
  content: ".pico_body",
  title: "h1",
  breadcrumb: ".pico_breadcrumbs",
  // 閉じタグの漏れがあるページでは、本文の要素に後ろのフッターまで入るので除く
  remove: [".pico_print_icon", "#sitemap", "footer", ".centeroutline", ".bottom_of_content_body"],
  notice: ".newsheader",
  contact: { department: "兵庫県旅券事務所（本所）", tel: "078-222-8700", fax: null, email: null },
});

/** 兵庫県警察（www.police.pref.hyogo.lg.jp）。電話番号は手続きごとに違うので本文にあるものだけを使う */
export const extractHyogoPolice = createSimpleExtractor({
  siteName: "兵庫県警察",
  content: "main",
  title: "h2",
  breadcrumb: "#breadcrumb",
  remove: ["nav", ".row_btns"],
  contact: { department: "兵庫県警察", tel: null, fax: null, email: null },
});
