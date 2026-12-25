// 回答の中の出典を、検索で見つけた資料のリンクに置きかえる。
// モデルに URL やページ名を書かせると、実在しない URL や別のページの題名を書くことがある。
// そこでモデルには「[資料1]」と番号だけを書かせ、題名と URL は検索結果のものを使う。
// モデルが自分で書いた URL は、資料に出てくるものだけを残す。
import type { Source } from "../rag/search";

export type TextTransform = {
  /** 届いた文字列を渡すと、画面に出してよい分だけ返す（途中の記法は次まで持ち越す） */
  push(text: string): string;
  /** 最後に、持ち越していた分を返す */
  flush(): string;
};

const TOKEN =
  /[[【]\s*((?:資料\s*[0-9０-９]+[\s、,，・]*)+)[\]】](?:\([^()\s]*\))?|\[([^\][\n]{1,200})\]\(([^()\s]{1,500})\)|https?:\/\/[\x21-\x27\x2a-\x7e]+/g;

/** まだ続きが来るかもしれない末尾（書きかけの「[…」「[…](…」「https://…」） */
const PENDING = /(?:[[【][^\]】\n]{0,200}|\[[^\][\n]{1,200}\](?:\([^()\s]{0,500})?|[[【][^\]】\n]{1,200}[\]】]|h(?:t(?:t(?:ps?(?::(?:\/(?:\/[\x21-\x27\x2a-\x7e]{0,500})?)?)?)?)?)?)$/;

function urlsIn(text: string): string[] {
  return text.match(/https?:\/\/[\x21-\x27\x2a-\x7e]+/g) ?? [];
}

const label = (title: string) => title.replace(/[[\]\n]/g, " ").trim();

export function createCitationTransform(sources: readonly Source[]): TextTransform {
  const known = new Set(sources.flatMap((s) => [s.url, ...s.excerpts.flatMap(urlsIn)]));
  let buffer = "";

  const replace = (text: string) =>
    text.replace(TOKEN, (whole, refs: string | undefined, linkText: string | undefined, linkUrl: string | undefined) => {
      if (refs !== undefined) {
        const numbers = [...refs.normalize("NFKC").matchAll(/\d+/g)].map((m) => Number(m[0]));
        return [...new Set(numbers)]
          .flatMap((n) => (sources[n - 1] ? [`[${label(sources[n - 1].title)}](${sources[n - 1].url})`] : []))
          .join("、");
      }
      if (linkText !== undefined) return known.has(linkUrl!) ? whole : linkText;
      return known.has(whole) ? whole : "";
    });

  return {
    push(text) {
      buffer += text;
      const pending = buffer.match(PENDING);
      const cut = pending ? pending.index! : buffer.length;
      const ready = buffer.slice(0, cut);
      buffer = buffer.slice(cut);
      return replace(ready);
    },
    flush() {
      const rest = replace(buffer);
      buffer = "";
      return rest;
    },
  };
}
