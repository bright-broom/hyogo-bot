// 検索用の文字列処理（純粋関数）。
// D1 の全文検索（FTS5）には日本語の単語分割がないので、本文を「2 文字ずつずらした組（bigram）」に変えて索引する。
// 例: 「児童手当」→「児童 童手 手当」。質問側も同じ形にしてフレーズ検索すると、2 文字の語も部分一致で見つかる。

/** 全角英数を半角に・英字を小文字にそろえる */
export function normalize(s: string): string {
  return s.normalize("NFKC").toLowerCase();
}

// 索引に使う文字（漢字・カタカナ・ひらがな・英数字）。記号や空白は区切りになる
const WORD_CHAR = /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ー々〆a-z0-9]/u;

/** 連続する索引用文字のまとまりに分ける */
function runs(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const ch of normalize(s)) {
    if (WORD_CHAR.test(ch)) cur += ch;
    else if (cur) (out.push(cur), (cur = ""));
  }
  if (cur) out.push(cur);
  return out;
}

function bigramsOf(run: string): string[] {
  const chars = [...run];
  if (chars.length === 1) return chars;
  const out: string[] = [];
  for (let i = 0; i < chars.length - 1; i++) out.push(chars[i] + chars[i + 1]);
  return out;
}

/** 本文を bigram の並び（空白区切り）にする。FTS5（unicode61）にそのまま入れる */
export function toBigramText(s: string): string {
  return runs(s).map((r) => bigramsOf(r).join(" ")).join(" ");
}

// 質問から外す語（ひらがなだけの語・よくある言い回し）
const STOP = new Set(["について", "ください", "教えて", "おしえて", "どこ", "どう", "なに", "いつ", "ですか", "ますか", "したい", "できる", "ある", "いい", "方法", "場合"]);

/**
 * 質問を検索語に分ける。漢字・カタカナ・英数字のまとまりを語とみなし、ひらがなは区切りとして扱う
 * （「パスポートの申請はどこ」→「パスポート」「申請」）。1 文字の語は外す。
 */
export function keywords(question: string): string[] {
  const words: string[] = [];
  for (const r of runs(question)) {
    for (const w of r.split(/[\p{Script=Hiragana}]+/u)) {
      if ([...w].length >= 2 && !STOP.has(w) && !words.includes(w)) words.push(w);
    }
  }
  return words.slice(0, 8);
}

/**
 * FTS5 の MATCH に渡す式を作る。語ごとに bigram のフレーズにして OR でつなぐ。
 * 語がなければ null（全文検索はしない）。利用者の入力はフレーズ内に入れるので演算子として解釈されない。
 */
export function ftsQuery(question: string): string | null {
  const phrases = keywords(question).map((w) => `"${bigramsOf(w).join(" ").replace(/"/g, "")}"`);
  return phrases.length ? phrases.join(" OR ") : null;
}

/**
 * 本文を検索用の断片に分ける。行（段落）単位でまとめ、maxChars を超えたら区切る。
 * 1 行が長すぎる場合は文字数で切る。
 */
export function chunkText(text: string, maxChars = 500): string[] {
  const chunks: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = "";
  };
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (!l) continue;
    if ([...l].length > maxChars) {
      flush();
      const chars = [...l];
      for (let i = 0; i < chars.length; i += maxChars) chunks.push(chars.slice(i, i + maxChars).join(""));
      continue;
    }
    if ([...cur].length + [...l].length + 1 > maxChars) flush();
    cur += (cur ? "\n" : "") + l;
  }
  flush();
  return chunks;
}
