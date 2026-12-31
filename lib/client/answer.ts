// 回答の本文から、末尾の「出典: [題名](URL)、…」を取り出す（出典は本文と分けて一覧で見せるため）

export type AnswerSource = { title: string; url: string; host: string };
export type Answer = { body: string; sources: AnswerSource[] };

const LINK = /\[([^\][\n]+)\]\((https?:\/\/[^\s()]+)\)/g;
const SOURCE_LINE = /^[\s*＊・-]*(?:出典|出所|参考)[\s*＊]*[:：]/;

export function parseAnswer(text: string): Answer {
  const lines = text.trimEnd().split("\n");
  const last = lines.at(-1) ?? "";
  if (!SOURCE_LINE.test(last)) return { body: text, sources: [] };

  const byUrl = new Map<string, AnswerSource>();
  for (const [, title, url] of last.matchAll(LINK)) {
    try {
      byUrl.set(url, { title, url, host: new URL(url).hostname });
    } catch {
      // URL として読めないものは出さない
    }
  }
  // リンクのほかに文章が書かれていたら、読み落とさないように本文に残す
  const rest = last.replace(SOURCE_LINE, "").replace(LINK, "").replace(/[\s、,，。・*]/g, "");
  if (byUrl.size === 0 || rest) return { body: text, sources: [] };
  return { body: lines.slice(0, -1).join("\n").trimEnd(), sources: [...byUrl.values()] };
}
