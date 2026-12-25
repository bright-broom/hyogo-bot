// HTML の読み込み。解析の設定をここにそろえる
import { type HTMLElement, parse } from "node-html-parser";

/**
 * 自治体のページには閉じタグの漏れがよくある。既定の設定だと、閉じていない要素が中身ごと消えて
 * 「本文なし」になるため、漏れを補って読む。
 */
export function parseHtml(html: string): HTMLElement {
  return parse(html, { comment: false, parseNoneClosedTags: true });
}
