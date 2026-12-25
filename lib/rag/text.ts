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

// 質問から外す語（よくある言い回し）
const STOP = new Set(["場合", "方法", "必要", "可能", "教", "詳細", "情報", "一覧", "最新", "現在", "今年", "今日"]);
// ほぼ全ページに出てくるので、ほかの語があれば検索に使わない語
const TOO_COMMON = new Set(["兵庫", "兵庫県", "県内", "兵庫県内", "兵庫県庁"]);

/**
 * 話し言葉 → 公式ページで使われる言葉。質問に左の表現があれば、右の語でも探す。
 * 質問の言葉がページに出てこないために見つからない、という例が見つかったら足す。
 */
const SYNONYMS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/引っ?越|転居/, ["転入", "転出", "住所変更"]],
  [/ごみ|ゴミ/, ["廃棄物"]],
  [/免許/, ["運転免許"]],
  [/(納付|支払い?|納税)期限/, ["納期限"]],
  [/車検|車の税|自動車の税/, ["自動車税"]],
  [/パスポート/, ["旅券"]],
  [/(パスポート|旅券).*(更新|切り?替)/, ["有効なパスポート", "切替"]],
  [/どこ|場所|窓口|住所|所在地/, ["窓口", "所在地"]],
  [/高校/, ["高等学校"]],
  [/入試|受験/, ["入学者選抜"]],
  [/授業料|学費/, ["就学支援金", "奨学給付金"]],
  [/保育園/, ["保育所"]],
  [/知事/, ["知事のプロフィール"]],
  [/県庁/, ["兵庫県ホームページの概要", "代表"]],
  [/人口/, ["推計人口"]],
  [/時給/, ["最低賃金"]],
  [/申し?込/, ["申込", "申込方法", "募集"]],
  [/条件|資格|入れる|対象/, ["申込資格", "対象"]],
  // 「円」は検索では使われず（1 文字のため）、金額の載った断片を選ぶのに効く
  [/いくら|料金|手数料|費用|金額/, ["手数料", "円"]],
];

// 送り仮名を挟む語（子育て支援・引っ越し・申し込み）。助詞の「の・は・を…」でつながるものは含めない
// 「使える子育て支援」から「子育て支援」も取れるよう、重なりを許して探す
const COMPOUND = /(?<!\p{Script=Han})(?=(\p{Script=Han}+(?:(?![のはをがにでとへもやな])\p{Script=Hiragana}){1,2}\p{Script=Han}+))/gu;

const MAX_KEYWORDS = 10;

/**
 * 質問を検索語に分ける。漢字・カタカナ・英数字のまとまりを語とみなし、ひらがなは区切りとして扱う
 * （「パスポートの申請はどこ」→「パスポート」「申請」）。1 文字の語は外す。
 */
export function keywords(question: string): string[] {
  const words = new Set<string>();
  for (const r of runs(question)) {
    for (const [, w] of r.matchAll(COMPOUND)) {
      // 「申し込み方法」の「込み方法」のように、よくある言い回しで終わるものは語とみなさない
      if (!STOP.has(w.split(/\p{Script=Hiragana}+/u).at(-1)!)) words.add(w);
    }
    for (const w of r.split(/[\p{Script=Hiragana}]+/u)) if ([...w].length >= 2) words.add(w);
  }
  const specific = [...words].filter((w) => !STOP.has(w) && !TOO_COMMON.has(w));
  const list = specific.length ? specific : [...words].filter((w) => !STOP.has(w));
  return list.slice(0, MAX_KEYWORDS);
}

/** 場所や連絡先を聞いている質問か（「住所変更」のような手続きの質問は除く） */
export function asksLocation(question: string): boolean {
  return /どこ|場所|窓口|所在地|住所(?!を?変|の変|が変|変更|地)|電話番号|連絡先/.test(normalize(question));
}

/** 質問の言葉に対応する、公式ページ側の言葉 */
export function synonyms(question: string): string[] {
  const q = normalize(question);
  return [...new Set(SYNONYMS.filter(([re]) => re.test(q)).flatMap(([, words]) => words))];
}

/** 1 語を bigram のフレーズにする */
const phrase = (w: string) => `"${toBigramText(w).replace(/"/g, "")}"`;

/**
 * FTS5 の MATCH に渡す式を作る。語ごとに bigram のフレーズにして OR でつなぐ。
 * 語がなければ null（全文検索はしない）。利用者の入力はフレーズ内に入れるので演算子として解釈されない。
 */
export function ftsQuery(question: string): string | null {
  const words = new Set([...keywords(question), ...synonyms(question)]);
  const phrases = [...words].map(phrase);
  return phrases.length ? phrases.join(" OR ") : null;
}

// 何について聞いているかではなく、何を知りたいかを表す語。どのページにも出てくるので、絞り込みの条件にはしない
const ATTRIBUTES = new Set(["電話番号", "電話", "住所", "連絡先", "場所", "窓口", "所在地", "受付時間", "時間", "金額"]);

/**
 * 質問の語がすべてそろう断片だけを探す式。語が 2 つ以上あるときだけ使う（なければ null）。
 * ftsQuery（どれかの語）だけだと、「申し込み」のようにどこにでもある語のページに埋もれる
 * （本番では「県営住宅の申し込み方法」の正しいページが 18 番目だった。この式なら 1 番目）。
 */
export function ftsQueryAll(question: string): string | null {
  const groups = keywords(question)
    .filter((w) => !ATTRIBUTES.has(w))
    // 「子育て支援」と「子育」「支援」のように、長い語に含まれる語は重ねて条件にしない
    .filter((w, _, all) => !all.some((x) => x !== w && x.includes(w)))
    .map((w) => [...new Set([w, ...synonyms(w)])].map(phrase).join(" OR "));
  return groups.length >= 2 ? groups.map((g) => `(${g})`).join(" AND ") : null;
}

/** 検索に使う質問文。最後の質問だけで語が足りなければ、前の質問も足して話の流れを拾う */
export function searchQuestion(userMessages: readonly string[], maxTurns = 2): string {
  const recent = userMessages.slice(-maxTurns).reverse();
  let question = "";
  for (const m of recent) {
    question = question ? `${question}\n${m}` : m;
    if (keywords(question).length >= 2) break;
  }
  return question;
}

/**
 * 文章を max 文字以内に切る。行の終わり → 文の終わり → 読点や空白の順に、切れのよい所を探す。
 * 途中で切ると「1丁目98」が「1丁目9」になり、誤った番地や金額が正しい資料として扱われてしまうため、
 * 切れのよい所がなければ、末尾にかかった数字ごと落とす。
 */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, Math.max(0, max));
  if (text[head.length] === "\n") return head;
  for (const [mark, least] of [["\n", 0], ["。", 0], ["、", 0.5], [" ", 0.5]] as const) {
    const at = head.lastIndexOf(mark);
    if (at > 0 && at >= max * least) return head.slice(0, mark === "。" ? at + 1 : at).trimEnd();
  }
  return head.replace(/[0-9０-９][0-9０-９,，.．:：丁目番地号の〜～-]*$/, "").replace(/[\uD800-\uDBFF]$/, "");
}

/**
 * 本文を検索用の断片に分ける。行（段落）単位でまとめ、maxChars を超えたら区切る。
 * 1 行が長すぎる場合は、文の終わりなど切れのよい所で切る（clip）。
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
      for (let rest = l; rest; ) {
        const piece = clip(rest, maxChars) || rest.slice(0, maxChars);
        chunks.push(piece);
        rest = rest.slice(piece.length).trimStart();
      }
      continue;
    }
    if ([...cur].length + [...l].length + 1 > maxChars) flush();
    cur += (cur ? "\n" : "") + l;
  }
  flush();
  return chunks;
}
