import { describe, expect, it } from "vitest";
import { parseAnswer } from "@/lib/client/answer";

const A = "[旅券事務所](https://www.hyogo-passport.jp/a)";
const B = "[県税事務所](https://web.pref.hyogo.lg.jp/b.html)";

describe("parseAnswer", () => {
  it("末尾の出典を本文から分ける", () => {
    expect(parseAnswer(`三宮で申請できます。\n\n出典: ${A}、${B}\n`)).toEqual({
      body: "三宮で申請できます。",
      sources: [
        { title: "旅券事務所", url: "https://www.hyogo-passport.jp/a", host: "www.hyogo-passport.jp" },
        { title: "県税事務所", url: "https://web.pref.hyogo.lg.jp/b.html", host: "web.pref.hyogo.lg.jp" },
      ],
    });
  });
  it("同じ URL は 1 つにまとめる", () => {
    expect(parseAnswer(`本文\n出典：${A}、${A}`).sources).toHaveLength(1);
  });
  it.each(["本文だけ", "本文\n出典: 確認できません", `本文\n出典: ${A} ほかに電話でも確認してください`, `${A} を見てください`])(
    "出典の行でなければ、そのまま残す: %s",
    (text) => {
      expect(parseAnswer(text)).toEqual({ body: text, sources: [] });
    },
  );
});
