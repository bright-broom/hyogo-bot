// 検索で見つかったページの並べ替えと、資料として渡す本文の選び方（純粋関数）
import { asksLocation, clip, normalize } from "./text";

/** 日本の年度（4 月始まり）を令和の年数で返す */
export function reiwaFiscalYear(day: string): number {
  const [y, m] = day.split("-").map(Number);
  return (m >= 4 ? y : y - 1) - 2018;
}

function eraYears(s: string): number[] {
  const t = normalize(s).replace(/元年/g, "1年");
  return [
    ...[...t.matchAll(/令和(\d{1,2})年/g)].map((m) => Number(m[1])),
    ...[...t.matchAll(/平成(\d{1,2})年/g)].map((m) => Number(m[1]) - 30),
    ...[...t.matchAll(/(20\d{2})年/g)].map((m) => Number(m[1]) - 2018),
  ];
}

/** 含まれる語の割合（0〜1） */
function coverage(text: string, words: readonly string[]): number {
  if (words.length === 0) return 0;
  const t = normalize(text);
  return words.filter((w) => t.includes(w)).length / words.length;
}

/** 住所らしい表記（normalize 済みの文章用）。番地まであるもの、または郵便番号 */
const HAS_ADDRESS = /〒\s*\d{3}|\d丁目|[市区町村][^\s、。|]{1,12}\d+(?:番|-\d)/;

export type Candidate = {
  title: string;
  breadcrumb: string;
  updatedAt: string | null;
  kind: string;
  /** 全文検索で当たった断片の本文 */
  matched: string;
  /** 全文検索と意味検索の順位を混ぜた点（Reciprocal Rank Fusion） */
  base: number;
};

/**
 * ページの点数。順位の点に、次の補正をかける:
 * - 質問の語をどれだけ含むか（とくにページ名に含むか）
 * - ページ名の年度が過ぎている（「令和7年度〇〇の募集」など）・何年も更新されていないなら下げる
 * - 質問に地名があるのに、その地名が出てこないページを下げる（「尼崎で申請できる場所」に、場所の載っていないページを返さない）
 * - 場所を聞く質問では、所在地が載っているページを上げ、載っていないページを下げる
 * - 分類の一覧ページは中身が薄いので下げる
 */
export function scorePage(c: Candidate, ctx: { question: string; words: readonly string[]; places: readonly string[]; today: string }): number {
  let score = c.base;
  const text = `${c.title}\n${c.breadcrumb}\n${c.matched}`;
  score *= 0.4 + coverage(text, ctx.words);
  // 質問の語が見出しになっているページは、その説明が載っている見込みが高い（「4. 申込資格」など）
  if (hasHeading(c.matched, ctx.words)) score *= 1.3;
  if (ctx.places.length) score *= 0.4 + 0.6 * coverage(text, ctx.places);
  // パンくずの末尾は、ページ名より具体的なことがある（「旅券事務所」に対して「旅券事務所（申請窓口）」）
  score *= 1 + coverage(`${c.title}\n${c.breadcrumb.split(" > ").at(-1)}`, ctx.words);
  if (asksLocation(ctx.question)) score *= HAS_ADDRESS.test(normalize(text)) ? 1.5 : 0.7;
  if (c.kind === "listing") score *= 0.75;

  const years = eraYears(c.title);
  const latest = Math.max(...years);
  const asked = eraYears(ctx.question);
  if (years.length && latest < reiwaFiscalYear(ctx.today) && !years.some((y) => asked.includes(y))) score *= 0.4;
  if (c.updatedAt) {
    const age = Number(ctx.today.slice(0, 4)) - Number(c.updatedAt.slice(0, 4));
    if (age >= 5) score *= 0.6;
    else if (age >= 3) score *= 0.8;
  }
  return score;
}

export type Chunk = { ord: number; text: string };

/** 冒頭から必ず入れる文字数（「受付は終了しました」などの大事なお知らせが冒頭にあるため） */
const LEAD_CHARS = 200;
const MIN_PIECE_CHARS = 20;
const OMITTED = "（中略）";

/** 見出しらしい短い行から、番号や記号を除いたもの（「4. 申込資格」→「申込資格」） */
function headings(text: string): string[] {
  return normalize(text)
    .split("\n")
    .filter((l) => l.length <= 30)
    .map((l) => l.replace(/^[\s\d.()（）・■○◎●【〇ア-オ]+/, "").replace(/[\s】:]+$/, ""));
}

/** 質問の語がそのまま見出しになっているか */
function hasHeading(text: string, words: readonly string[]): boolean {
  const lines = headings(text);
  return words.some((w) => lines.includes(w));
}

/** 断片が質問にどれだけ関係するか。語が見出しになっている断片は、その説明が続くので優先する */
function relevance(text: string, words: readonly string[]): number {
  const hit = coverage(text, words);
  return hit > 0 && hasHeading(text, words) ? hit + 0.5 : hit;
}

/**
 * 1 ページの断片から、質問に関係するところを budget 文字まで選ぶ。
 * 関係の深い断片とその続きを優先し、残りは冒頭から埋めて、元の順番に並べて返す。
 * 飛ばした所には印を入れる（別々の窓口の住所と電話番号などが、続きの文章に見えて取り違えるのを防ぐ）。
 */
export function selectExcerpts(chunks: readonly Chunk[], words: readonly string[], budget: number): string[] {
  const sorted = [...chunks].sort((a, b) => a.ord - b.ord);
  const picked = new Map<number, string>();
  let left = budget;
  const take = (c: Chunk | undefined, max = left) => {
    if (!c || left <= 0) return;
    const before = picked.get(c.ord)?.length ?? 0;
    const text = clip(c.text, Math.min(max, left + before));
    if (text.length <= before) return;
    // 数文字だけの切れ端は意味をなさないので入れない
    if (text.length < c.text.length && text.length < MIN_PIECE_CHARS) return;
    left -= text.length - before;
    picked.set(c.ord, text);
  };
  take(sorted[0], LEAD_CHARS);
  const ranked = sorted
    .map((c, i) => ({ c, i, hit: relevance(c.text, words) }))
    .filter((x) => x.hit > 0)
    .sort((a, b) => b.hit - a.hit || a.i - b.i);
  for (const { c, i } of ranked) {
    take(c);
    take(sorted[i + 1]);
  }
  for (const c of sorted) take(c);
  const out: string[] = [];
  let contiguous = true;
  sorted.forEach((c) => {
    const text = picked.get(c.ord);
    if (text !== undefined) {
      if (!contiguous) out.push(OMITTED);
      out.push(text);
    }
    contiguous = text?.length === c.text.length;
  });
  return out;
}
