// 兵庫県内の市町と、窓口の案内でよく使う地域名。質問に地名があれば、その地名を含むページを優先する

/** 県内 41 市町（「市」「町」を除いた名前） */
export const MUNICIPALITIES = [
  "神戸", "姫路", "尼崎", "明石", "西宮", "洲本", "芦屋", "伊丹", "相生", "豊岡", "加古川", "赤穂", "西脇", "宝塚", "三木",
  "高砂", "川西", "小野", "三田", "加西", "丹波篠山", "養父", "丹波", "南あわじ", "朝来", "淡路", "宍粟", "加東", "たつの",
  "猪名川", "多可", "稲美", "播磨", "市川", "福崎", "神河", "太子", "上郡", "佐用", "香美", "新温泉",
] as const;

const REGIONS = ["阪神", "但馬", "三宮"] as const;

/** 質問に出てくる地名。長い名前を先に見る（「丹波篠山」を「丹波」としない） */
export function placesIn(question: string): string[] {
  let rest = question.normalize("NFKC");
  const found: string[] = [];
  for (const name of [...MUNICIPALITIES, ...REGIONS].sort((a, b) => b.length - a.length)) {
    if (!rest.includes(name)) continue;
    found.push(name);
    rest = rest.replaceAll(name, " ");
  }
  return found;
}
