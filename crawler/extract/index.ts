// 台帳の extractor 名 → 取り出し関数
// 市町を追加するときは、そのサイト用の関数を作ってここに登録する（作りが単純なら simple.ts に設定を足すだけ）。
import type { Extractor } from "../types";
import { extractHyogoPref } from "./hyogo-pref";
import { extractHyogoPassport, extractHyogoPolice } from "./simple";

export const extractors: Record<string, Extractor> = {
  "hyogo-pref": extractHyogoPref,
  "hyogo-passport": extractHyogoPassport,
  "hyogo-police": extractHyogoPolice,
};

export function getExtractor(name: string): Extractor {
  const fn = extractors[name];
  if (!fn) throw new Error(`extractor "${name}" は登録されていません（crawler/extract/index.ts）`);
  return fn;
}
