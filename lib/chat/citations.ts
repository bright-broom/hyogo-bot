// 回答の中の出典を、検索で見つけた資料のリンクに置きかえる。
// モデルに URL やページ名を書かせると、実在しない URL や別のページの題名を書くことがある。
// そこでモデルには「[資料1]」と番号だけを書かせ、題名と URL は検索結果のものを使う。
// モデルが自分で書いた URL は、資料に出てくるものだけを残す。
import type { Source } from "../rag/search";
import type { TextTransform } from "./transform";

const TOKEN =
  /[[【]\s*((?:資料\s*[0-9０-９]+[\s、,，・]*)+)[\]】](?:\([^()\s]*\))?|\[\s*(\d+(?:[\s、,，]+\d+)*)\s*\](?!\()|\[([^\][\n]{1,200})\]\(([^()\s]{1,500})\)|https?:\/\/[\x21-\x27\x2a-\x7e]+/g;

/** まだ続きが来るかもしれない末尾（書きかけの「[…」「[…](…」「https://…」） */
const PENDING = /(?:[[【][^\]】\n]{0,200}|\[[^\][\n]{1,200}\](?:\([^()\s]{0,500})?|[[【][^\]】\n]{1,200}[\]】]|h(?:t(?:t(?:ps?(?::(?:\/(?:\/[\x21-\x27\x2a-\x7e]{0,500})?)?)?)?)?)?)$/;

function urlsIn(text: string): string[] {
  return text.match(/https?:\/\/[\x21-\x27\x2a-\x7e]+/g) ?? [];
}

const label = (title: string) => title.replace(/[[\]\n]/g, " ").trim();

export function createCitationTransform(sources: readonly Source[]): TextTransform {
  const known = new Set(sources.flatMap((s) => [s.url, ...s.excerpts.flatMap(urlsIn)]));
  let buffer = "";
  /** いま書いている行の、流し終えた部分（「出典:」の行かどうかを見る） */
  let line = "";
  /** 直前が出典のリンクで終わったか（続けて書かれたリンクの間に区切りを入れる） */
  let afterLink = false;

  const links = (refs: string) =>
    [...new Set([...refs.normalize("NFKC").matchAll(/\d+/g)].map((m) => Number(m[0])))]
      .flatMap((n) => (sources[n - 1] ? [`[${label(sources[n - 1].title)}](${sources[n - 1].url})`] : []))
      .join("、");

  const replace = (text: string) => {
    let end = afterLink ? 0 : -1;
    const out = text.replace(TOKEN, (whole, refs?: string, bare?: string, linkText?: string, linkUrl?: string, offset = 0) => {
      const before = (line + text.slice(0, offset)).split("\n").at(-1)!;
      // 「[1]」のような番号だけの書き方は、出典の行にあるときだけ資料の番号とみなす
      const cited = refs ?? (bare !== undefined && /出典/.test(before) ? bare : undefined);
      if (cited !== undefined) {
        const link = links(cited);
        const separator = link && end === offset ? "、" : "";
        if (link) end = offset + whole.length;
        return separator + link;
      }
      if (bare !== undefined) return whole;
      if (linkText !== undefined) return known.has(linkUrl!) ? whole : linkText;
      return known.has(whole) ? whole : "";
    });
    if (text) afterLink = end === text.length;
    line = (line + text).split("\n").at(-1)!.slice(-100);
    return out;
  };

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
