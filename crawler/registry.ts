// sources/registry.json の読み込みと検証
import type { Source } from "./types";

const LG_CODE = /^\d{6}$/;

/** 台帳の JSON を検証して Source の配列にする。不正な項目があれば例外 */
export function parseRegistry(json: unknown): Source[] {
  if (!json || typeof json !== "object" || !Array.isArray((json as { sources?: unknown }).sources)) {
    throw new Error("registry: sources 配列がありません");
  }
  const sources = (json as { sources: unknown[] }).sources;
  const ids = new Set<string>();
  return sources.map((raw, i) => {
    const s = raw as Partial<Source>;
    const where = `registry.sources[${i}]`;
    if (!s.id || typeof s.id !== "string") throw new Error(`${where}: id がありません`);
    if (ids.has(s.id)) throw new Error(`${where}: id "${s.id}" が重複しています`);
    ids.add(s.id);
    if (!s.name) throw new Error(`${where}: name がありません`);
    if (!s.lgCode || !LG_CODE.test(s.lgCode)) throw new Error(`${where}: lgCode は 6 桁の数字にしてください`);
    if (s.jurisdiction !== "pref" && s.jurisdiction !== "municipality") {
      throw new Error(`${where}: jurisdiction は pref か municipality です`);
    }
    if (!s.baseUrl || !/^https:\/\//.test(s.baseUrl)) throw new Error(`${where}: baseUrl は https:// で始めてください`);
    const sitemaps = s.sitemaps ?? [];
    const seeds = s.seeds ?? [];
    if (sitemaps.length === 0 && seeds.length === 0) throw new Error(`${where}: sitemaps か seeds のどちらかが必要です`);
    for (const p of [...(s.include ?? []), ...(s.exclude ?? [])]) {
      try {
        new RegExp(p);
      } catch {
        throw new Error(`${where}: 正規表現 "${p}" が不正です`);
      }
    }
    if (!s.extractor) throw new Error(`${where}: extractor がありません`);
    return {
      id: s.id,
      name: s.name,
      lgCode: s.lgCode,
      jurisdiction: s.jurisdiction,
      baseUrl: s.baseUrl,
      sitemaps,
      seeds,
      maxPages: Math.max(1, Number(s.maxPages ?? 20000)),
      include: s.include ?? ["^/"],
      exclude: s.exclude ?? [],
      extractor: s.extractor,
      intervalMs: Math.max(500, Number(s.intervalMs ?? 1000)),
      semantic: s.semantic === true,
      enabled: s.enabled !== false,
    };
  });
}
