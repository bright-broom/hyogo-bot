import { describe, expect, it } from "vitest";
import { createCitationTransform } from "@/lib/chat/citations";
import type { Source } from "@/lib/rag/search";

const source = (url: string, title: string, excerpt = ""): Source => ({ url, title, breadcrumb: "", updatedAt: null, contact: null, excerpts: [excerpt] });
const sources = [source("https://a.lg.jp/1.html", "制度[その1]", "詳しくは https://b.example/form へ"), source("https://a.lg.jp/2.html", "制度2")];

/** size 文字ずつ流して、つなげた結果を返す（どこで区切れても同じになるはず） */
function run(text: string, size: number) {
  const t = createCitationTransform(sources);
  let out = "";
  for (let i = 0; i < text.length; i += size) out += t.push(text.slice(i, i + size));
  return out + t.flush();
}

describe("createCitationTransform", () => {
  it.each([
    ["番号を題名とリンクに置きかえる", "出典: [資料1]", "出典: [制度 その1](https://a.lg.jp/1.html)"],
    ["まとめ書き・全角・重複", "出典: 【資料２、資料1】[資料2, 資料2]", "出典: [制度2](https://a.lg.jp/2.html)、[制度 その1](https://a.lg.jp/1.html)、[制度2](https://a.lg.jp/2.html)"],
    ["モデルが付けた URL は使わず、検索結果のものにする", "[資料2](https://wrong.example/x)", "[制度2](https://a.lg.jp/2.html)"],
    ["出典の行では、番号だけの書き方も資料の番号とみなす", "[1] 手順\n出典: [1] [2]", "[1] 手順\n出典: [制度 その1](https://a.lg.jp/1.html) [制度2](https://a.lg.jp/2.html)"],
    ["存在しない番号は消す", "出典: [資料9]", "出典: "],
    ["資料にない URL のリンクは文字だけ残す", "[県の案内](https://wrong.example/x)です", "県の案内です"],
    ["資料にない裸の URL は消す", "詳細は https://wrong.example/x を", "詳細は  を"],
    ["資料の本文にある URL は残す", "[申請](https://b.example/form) か https://b.example/form へ", "[申請](https://b.example/form) か https://b.example/form へ"],
    ["ふつうの文章・かっこはそのまま", "【重要】受付は[平日]のみ。https もhも残る", "【重要】受付は[平日]のみ。https もhも残る"],
  ])("%s", (_name, input, expected) => {
    for (const size of [1, 2, 5, 1000]) expect(run(input, size)).toBe(expected);
  });

  it("ふつうの文章は溜めずにすぐ流す", () => {
    expect(createCitationTransform(sources).push("兵庫県の窓口です。")).toBe("兵庫県の窓口です。");
  });
});
