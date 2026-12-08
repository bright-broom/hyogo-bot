// 台帳の extractor 名 → 取り出し関数
// 市町を追加するときは、そのサイト用の関数を作ってここに登録する。
import type { Extractor } from "../types";
import { extractHyogoPref } from "./hyogo-pref";

export const extractors: Record<string, Extractor> = {
  "hyogo-pref": extractHyogoPref,
};

export function getExtractor(name: string): Extractor {
  const fn = extractors[name];
  if (!fn) throw new Error(`extractor "${name}" は登録されていません（crawler/extract/index.ts）`);
  return fn;
}
