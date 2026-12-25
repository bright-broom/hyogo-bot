// 回答に出てくる番地・電話番号・金額を、モデルに渡した資料と照合する。
// モデルは資料が正しくても数字を書き間違えることがある（「1-2-316」を「1-12-316」と書いた例がある）。
// - 資料にある数字: そのまま出す
// - 番地で、直前の地名が同じ番地が資料に 1 つだけある: 書き間違いとみなし、資料の番地に直す
//   （地名が 4 文字以上同じなら番地の違い方は問わない。2〜3 文字だけ同じなら 1 文字違いに限る）
// - それ以外: 誤った番号に電話したり、別の場所へ行ったりするのを防ぐため、数字を出さずに確認を促す
import type { TextTransform } from "./transform";

export const UNVERIFIED_NUMBER = "（番号は公式ページでご確認ください）";
export const UNVERIFIED_AMOUNT = "（金額は公式ページでご確認ください）";

const D = "[0-9０-９]";
const HYPHEN = "[-‐‑‒–—―−ー－]";
/** 番地・電話番号の区切り（「5丁目10番1号」と「5-10-1」を同じに扱う） */
const SEP = `[ 　]*(?:丁目|番地の?|番|${HYPHEN})[ 　]*`;
const CODE = `${D}+(?:${SEP}${D}+)+(?:号(?!館|室|線|車))?`;
const NUM = `${D}[0-9０-９,，]*(?:[.．]${D}+)?`;
const YEN = `(?:${NUM}[ 　]*[億万千])*(?:${NUM})?[ 　]*円`;
const TOKEN = new RegExp(`(?<![\\w./=&?_-])(?:(${CODE})|((?=${D})${YEN}))`, "g");
/** 続きが来るかもしれない末尾。長い数字の並びはないので上限を付ける */
const PENDING = new RegExp(`${D}[0-9０-９,，.．億万千丁目番地の 　‐‑‒–—―−ー－-]{0,60}$`);

/** 区切りをそろえて数字だけの並びにする（例: 5丁目10番1号 → 5-10-1） */
function codeKey(s: string): string {
  return (s.normalize("NFKC").match(/\d+/g) ?? []).join("-");
}

const UNITS: Record<string, number> = { 億: 1e8, 万: 1e4, 千: 1e3 };

/** 金額を円の数値にする（例: 1万5,000円 → 15000） */
function yenValue(s: string): number {
  let total = 0;
  for (const m of s.normalize("NFKC").replace(/[,\s]/g, "").matchAll(/(\d+(?:\.\d+)?)([億万千]?)/g)) {
    total += Number(m[1]) * (UNITS[m[2]] ?? 1);
  }
  return Math.round(total);
}

/** 番号の並びのうち、番地・電話番号・郵便番号として照合するものか（日付・時間・「2-3週間」などは除く） */
function isChecked(token: string, before: string): boolean {
  const parts = codeKey(token).split("-");
  if (/^(19|20)\d{2}$/.test(parts[0]) && parts.length === 3 && Number(parts[1]) <= 12) return false;
  if (/丁目|番/.test(token) || parts.length >= 3) return true;
  return /[町通条字]$/.test(before) || /^\d{3}-\d{4}$/.test(parts.join("-"));
}

/** 1 文字だけの違い（置きかえ・抜け・余分）か */
function isOneEdit(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
  const skip = (long: string, short: string) => long.slice(i + 1) === short.slice(i);
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? skip(a, b) : skip(b, a);
}

/** 番地の直前にある地名（漢字・かなの並び。最大 10 文字） */
const placeBefore = (before: string) => before.replace(/[\s*]/g, "").match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々ヶ]{1,10}$/u)?.[0] ?? "";

/** 末尾から何文字同じか */
function commonSuffix(a: string, b: string): number {
  let n = 0;
  while (n < Math.min(a.length, b.length) && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

export type NumberCheck = { corrected: number; withheld: number };

/**
 * @param known 正しいとみなす文章（資料を含むシステムプロンプトと、利用者自身の発言）
 * @param stats 直した数・伏せた数を数える（ログ用）
 */
export function createNumberCheck(known: string, stats: NumberCheck = { corrected: 0, withheld: 0 }): TextTransform {
  const codes: { key: string; text: string; place: string }[] = [];
  const amounts = new Set<number>();
  // 「078（222）8700」の形も拾えるよう、かっこを区切りにそろえておく
  const source = known.replace(/([0-9０-９])[（(]([0-9０-９]+)[）)](?=[0-9０-９])/g, "$1-$2-");
  for (const m of source.matchAll(TOKEN)) {
    if (m[1]) codes.push({ key: codeKey(m[1]), text: m[1].replace(/[ 　]/g, ""), place: placeBefore(source.slice(Math.max(0, m.index - 12), m.index)) });
    else amounts.add(yenValue(m[2]));
  }
  // 「2丁目1-2」を「1-2」とだけ書くことがあるので、区切りの位置で一部が一致すれば資料にあるとみなす
  const isKnown = (key: string) => codes.some((c) => `-${c.key}-`.includes(`-${key}-`));

  const checkCode = (token: string, before: string): string => {
    const key = codeKey(token);
    if (!isChecked(token, before) || isKnown(key)) return token;
    const place = placeBefore(before);
    // 電話番号は 1 文字違いの別の窓口が多いので、直さずに伏せる
    const isPhone = /^0\d*-\d+-\d+$/.test(key);
    const near = isPhone
      ? []
      : codes.filter((c) => {
          const same = commonSuffix(c.place, place);
          return same >= 4 || (same >= 2 && isOneEdit(c.key, key));
        });
    if (new Set(near.map((c) => c.key)).size === 1) {
      stats.corrected++;
      return near[0].text;
    }
    stats.withheld++;
    return UNVERIFIED_NUMBER;
  };
  const checkYen = (token: string): string => {
    const value = yenValue(token);
    if (value === 0 || amounts.has(value)) return token;
    stats.withheld++;
    return UNVERIFIED_AMOUNT;
  };

  let buffer = "";
  /** すでに流した末尾（直前の文字を見るため） */
  let tail = "";
  const release = (ready: string): string => {
    const text = tail + ready;
    const out = text.replace(TOKEN, (token: string, code: string | undefined, _yen, offset: number) => {
      if (offset < tail.length) return token;
      return code ? checkCode(code, text.slice(Math.max(0, offset - 12), offset)) : checkYen(token);
    });
    const result = out.slice(tail.length);
    tail = text.slice(-12);
    return result;
  };

  return {
    push(text) {
      buffer += text;
      const cut = buffer.search(PENDING);
      const ready = cut < 0 ? buffer : buffer.slice(0, cut);
      buffer = buffer.slice(ready.length);
      return release(ready);
    },
    flush() {
      const rest = release(buffer);
      buffer = "";
      return rest;
    },
  };
}
