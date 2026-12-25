// 取り出した内容 → 保存用レコード
import { sha256Hex } from "../lib/hash";
import type { ExtractedPage, PageRecord, Source } from "./types";

/**
 * 取り出し方の版。crawler/extract/ や crawler/text.ts を変えて「同じ HTML から違う本文が出る」ようになったら上げる。
 * 版が古いページは、サイト側で変わっていなくても（304 になるはずでも）取り直して索引を作り直す。
 */
export const EXTRACTOR_VERSION = 2;
const HASH_PREFIX = `v${EXTRACTOR_VERSION}:`;

/** 本文がこれより短いページ（リンクだけの目次ページなど）は検索対象にしない */
export const MIN_TEXT_CHARS = 40;

/** 検索対象にする中身があるか */
export function isIndexable(page: Pick<ExtractedPage, "text">): boolean {
  return page.text.length >= MIN_TEXT_CHARS;
}

/** 変更検知用のハッシュ。本文が同じでも、電話番号や更新日だけの変更を取りこぼさないよう、使う項目をすべて含める */
export async function contentHashOf(page: ExtractedPage): Promise<string> {
  const { title, breadcrumb, text, updatedAt, contact, kind } = page;
  return HASH_PREFIX + (await sha256Hex(JSON.stringify([title, breadcrumb, text, updatedAt, contact, kind])));
}

/** いまの取り出し方で作った内容か（違えば条件付き取得を使わずに取り直す） */
export function isCurrentHash(hash: string | null | undefined): boolean {
  return hash?.startsWith(HASH_PREFIX) ?? false;
}

export async function toRecord(
  page: ExtractedPage,
  meta: { url: string; source: Source; fetchedAt: Date; etag: string | null; lastModified: string | null },
): Promise<PageRecord> {
  return {
    url: meta.url,
    sourceId: meta.source.id,
    lgCode: meta.source.lgCode,
    jurisdiction: meta.source.jurisdiction,
    ...page,
    fetchedAt: meta.fetchedAt.toISOString(),
    contentHash: await contentHashOf(page),
    etag: meta.etag,
    lastModified: meta.lastModified,
  };
}
