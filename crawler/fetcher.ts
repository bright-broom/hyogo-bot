// 行儀のよい取得: 間隔をあける・名乗る・条件付き GET・タイムアウト・1 回だけ再試行

export const USER_AGENT = "hyogo-bot-crawler/0.1 (+https://github.com/bright-broom/hyogo-bot)";

export type FetchResult =
  | { status: "ok"; html: string; etag: string | null; lastModified: string | null }
  | { status: "not-modified" }
  /** 別の URL に転送された。転送先の内容を元の URL のものとして扱わない */
  | { status: "moved"; url: string }
  | { status: "skipped"; reason: string }
  | { status: "error"; reason: string };

export type Conditional = { etag?: string | null; lastModified?: string | null };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type FetcherOptions = {
  intervalMs: number;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/** http と https の違いだけなら同じページとみなす */
function sameUrl(a: string, b: string): boolean {
  const key = (u: string) => u.replace(/^https?:/i, "").replace(/#.*$/, "");
  return key(a) === key(b);
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 同じサイトへのリクエストを intervalMs 以上あけて送る取得器を作る */
export function createFetcher(opts: FetcherOptions) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? 20_000;
  let last = -Infinity;

  async function wait() {
    const delta = now() - last;
    if (delta < opts.intervalMs) await sleep(opts.intervalMs - delta);
    last = now();
  }

  async function once(url: string, cond: Conditional): Promise<FetchResult> {
    await wait();
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" };
    if (cond.etag) headers["If-None-Match"] = cond.etag;
    if (cond.lastModified) headers["If-Modified-Since"] = cond.lastModified;
    const res = await fetchImpl(url, { headers, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 304) return { status: "not-modified" };
    if (res.status === 404 || res.status === 410) return { status: "skipped", reason: `HTTP ${res.status}` };
    if (!res.ok) return { status: "error", reason: `HTTP ${res.status}` };
    if (res.redirected && res.url && !sameUrl(res.url, url)) {
      await res.body?.cancel();
      return { status: "moved", url: res.url };
    }
    const type = res.headers.get("content-type") ?? "";
    if (!/html/i.test(type)) return { status: "skipped", reason: `content-type ${type || "なし"}` };
    return {
      status: "ok",
      html: await res.text(),
      etag: res.headers.get("etag"),
      lastModified: res.headers.get("last-modified"),
    };
  }

  /** HTML ページを取る。5xx・通信エラーは 1 回だけ再試行する */
  return async function get(url: string, cond: Conditional = {}): Promise<FetchResult> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await once(url, cond);
        if (r.status === "error" && /HTTP 5\d\d/.test(r.reason) && attempt === 0) continue;
        return r;
      } catch (e) {
        if (attempt === 1) return { status: "error", reason: e instanceof Error ? e.message : String(e) };
      }
    }
    return { status: "error", reason: "unreachable" };
  };
}

/** テキスト（サイトマップなど）を取る。HTML 以外も受け付ける */
export async function fetchText(url: string, fetchImpl: FetchLike = fetch): Promise<string> {
  const res = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}
