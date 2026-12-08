// 取り出した内容 → 保存用レコード
import { createHash } from "node:crypto";
import type { ExtractedPage, PageRecord, Source } from "./types";

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function toRecord(
  page: ExtractedPage,
  meta: { url: string; source: Source; fetchedAt: Date; etag: string | null; lastModified: string | null },
): PageRecord {
  return {
    url: meta.url,
    sourceId: meta.source.id,
    lgCode: meta.source.lgCode,
    jurisdiction: meta.source.jurisdiction,
    ...page,
    fetchedAt: meta.fetchedAt.toISOString(),
    contentHash: sha256(page.text),
    etag: meta.etag,
    lastModified: meta.lastModified,
  };
}
