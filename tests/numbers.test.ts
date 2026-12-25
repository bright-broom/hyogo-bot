import { describe, expect, it } from "vitest";
import { createCitationTransform } from "@/lib/chat/citations";
import { createNumberCheck, UNVERIFIED_AMOUNT as Y, UNVERIFIED_NUMBER as N } from "@/lib/chat/numbers";
import { chain } from "@/lib/chat/transform";

const KNOWN = `〒661-0012 架空市南塚口町2丁目 1-2-316 架空ビル３階 TEL：06-6428-7600
架空市中央通5丁目10番1号 電話 078（362）3104、078-362-3108
架空市本町68番290 / 手当は月額1万5,000円、上限３０万円、時間額1,172円`;

/** size 文字ずつ流して、つなげた結果を返す（どこで区切れても同じになるはず） */
function run(text: string, size: number) {
  const t = createNumberCheck(KNOWN);
  let out = "";
  for (let i = 0; i < text.length; i += size) out += t.push(text.slice(i, i + size));
  return out + t.flush();
}

describe("createNumberCheck", () => {
  it.each([
    ["資料にある番地・電話はそのまま", "架空市南塚口町2丁目1-2-316、電話06-6428-7600です", "架空市南塚口町2丁目1-2-316、電話06-6428-7600です"],
    ["実際にあった番地の書き間違いを直す", "架空市南塚口町2丁目1-12-316 架空ビル", "架空市南塚口町2丁目1-2-316 架空ビル"],
    ["地名が 4 文字以上同じなら、番地の違い方が大きくても直す", "架空市南塚口町2-16 架空ビル", "架空市南塚口町2丁目1-2-316 架空ビル"],
    ["書き方の違い（番・号、全角、かっこ）は同じとみなす", "中央通５丁目１０－１、078-362-3104", "中央通５丁目１０－１、078-362-3104"],
    ["電話番号は 1 文字違いでも直さず伏せる", "電話 078-362-3105 へ", `電話 ${N} へ`],
    ["地名が違う番地は直さず伏せる", "別の町2丁目1-12-316 です", `別の町${N} です`],
    ["金額は書き方が違っても値で比べる", "15,000円、1万5000円、300,000円、1172円、0円", "15,000円、1万5000円、300,000円、1172円、0円"],
    ["資料にない金額は伏せる", "月額2万円です", `月額${Y}です`],
    ["日付・時間・期間・URL・資料番号は対象外", "2026-12-25の9:00-16:30、2-3週間、[資料1]、https://a.example/2024-4-15-728 と10か月", "2026-12-25の9:00-16:30、2-3週間、[資料1]、https://a.example/2024-4-15-728 と10か月"],
  ])("%s", (_name, input, expected) => {
    for (const size of [1, 2, 3, 7, 1000]) expect(run(input, size)).toBe(expected);
  });

  it("数字のない文章は溜めずに流し、直した数・伏せた数を数える", () => {
    const stats = { corrected: 0, withheld: 0 };
    const t = createNumberCheck(KNOWN, stats);
    expect(t.push("兵庫県の窓口です。")).toBe("兵庫県の窓口です。");
    t.push("南塚口町2丁目1-12-316、9,999円。");
    expect(stats).toEqual({ corrected: 1, withheld: 1 });
  });

  it("出典のリンク化とつなげても、最後まで流れる", () => {
    const source = { url: "https://a.lg.jp/2024-4-15.html", title: "制度", breadcrumb: "", updatedAt: null, contact: null, excerpts: [] };
    const t = chain(createNumberCheck(KNOWN), createCitationTransform([source]));
    expect(t.push("1,172円\n出典: [資料1") + t.push("]") + t.flush()).toBe("1,172円\n出典: [制度](https://a.lg.jp/2024-4-15.html)");
  });
});
