import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFetcher, USER_AGENT } from "@/crawler/fetcher";
import { sha256, toRecord } from "@/crawler/record";
import { parseRegistry } from "@/crawler/registry";
import { filterUrls, isSitemapIndex, normalizeUrl, parseSitemapLocs } from "@/crawler/sitemap";
import { normalizeText, parseJapaneseDate } from "@/crawler/text";

const source = {
  baseUrl: "https://web.pref.hyogo.lg.jp/",
  include: ["^/"],
  exclude: ["^/press/", "^/governor/", "\\.(pdf|docx?)$"],
};

describe("registry", () => {
  it("リポジトリの sources/registry.json が検証を通る", () => {
    const list = parseRegistry(JSON.parse(readFileSync("sources/registry.json", "utf8")));
    const pref = list.find((s) => s.id === "hyogo-pref")!;
    expect(pref.lgCode).toBe("280003");
    expect(pref.jurisdiction).toBe("pref");
    expect(pref.intervalMs).toBeGreaterThanOrEqual(1000);
  });

  it("不正な項目はエラーにする", () => {
    const ok = { id: "a", name: "A", lgCode: "281000", jurisdiction: "municipality", baseUrl: "https://a.example/", sitemaps: ["https://a.example/s.xml"], extractor: "x" };
    expect(() => parseRegistry({})).toThrow();
    expect(() => parseRegistry({ sources: [{ ...ok, lgCode: "28100" }] })).toThrow(/lgCode/);
    expect(() => parseRegistry({ sources: [{ ...ok, baseUrl: "http://a.example/" }] })).toThrow(/https/);
    expect(() => parseRegistry({ sources: [ok, ok] })).toThrow(/重複/);
    expect(() => parseRegistry({ sources: [{ ...ok, exclude: ["("] }] })).toThrow(/正規表現/);
    expect(parseRegistry({ sources: [{ ...ok, intervalMs: 10 }] })[0].intervalMs).toBe(500);
  });
});

describe("sitemap", () => {
  it("loc を取り出し、sitemapindex を見分ける", () => {
    const xml = `<?xml version="1.0"?><urlset><url><loc>http://web.pref.hyogo.lg.jp/a.html?x=1&amp;y=2</loc></url>\r\n<url><loc> http://web.pref.hyogo.lg.jp/b.html </loc></url></urlset>`;
    expect(parseSitemapLocs(xml)).toEqual(["http://web.pref.hyogo.lg.jp/a.html?x=1&y=2", "http://web.pref.hyogo.lg.jp/b.html"]);
    expect(isSitemapIndex(xml)).toBe(false);
    expect(isSitemapIndex("<sitemapindex><sitemap><loc>x</loc></sitemap></sitemapindex>")).toBe(true);
  });

  it("http を https にし、別ホストは除く", () => {
    expect(normalizeUrl("http://web.pref.hyogo.lg.jp/a.html#top", source)).toBe("https://web.pref.hyogo.lg.jp/a.html");
    expect(normalizeUrl("https://www.city.kobe.lg.jp/a.html", source)).toBeNull();
    expect(normalizeUrl("not a url", source)).toBeNull();
  });

  it("include / exclude で絞り、重複を除く", () => {
    const urls = [
      "http://web.pref.hyogo.lg.jp/kk33/a.html",
      "https://web.pref.hyogo.lg.jp/kk33/a.html",
      "http://web.pref.hyogo.lg.jp/press/b.html",
      "http://web.pref.hyogo.lg.jp/governor/c.html",
      "http://web.pref.hyogo.lg.jp/kk33/d.PDF",
      "http://example.com/e.html",
    ];
    expect(filterUrls(urls, source)).toEqual(["https://web.pref.hyogo.lg.jp/kk33/a.html"]);
  });
});

describe("text", () => {
  it("西暦・和暦・全角数字・元年の日付を読む", () => {
    expect(parseJapaneseDate("更新日：2025年5月1日")).toBe("2025-05-01");
    expect(parseJapaneseDate("更新日：２０２４年１２月３日")).toBe("2024-12-03");
    expect(parseJapaneseDate("令和7年4月1日")).toBe("2025-04-01");
    expect(parseJapaneseDate("令和元年5月1日")).toBe("2019-05-01");
    expect(parseJapaneseDate("平成31年4月30日")).toBe("2019-04-30");
    expect(parseJapaneseDate("2026/11/28")).toBe("2026-11-28");
    expect(parseJapaneseDate("2025年2月30日")).toBeNull();
    expect(parseJapaneseDate("更新日：未定")).toBeNull();
  });

  it("空白をまとめ、空行を除く", () => {
    expect(normalizeText("  a　 b \n\n\n c\t\n")).toBe("a b\nc");
  });
});

describe("fetcher", () => {
  const html = (body: string, init: ResponseInit = {}) =>
    new Response(body, { status: 200, headers: { "content-type": "text/html; charset=UTF-8", etag: '"v1"', ...(init.headers as object) }, ...init });

  it("名乗り・条件付きヘッダーを付け、間隔をあける", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const sleeps: number[] = [];
    let t = 0;
    const get = createFetcher({
      intervalMs: 1000,
      now: () => t,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
      fetchImpl: async (url, init) => {
        calls.push({ url, headers: init!.headers as Record<string, string> });
        return html("<p>x</p>");
      },
    });
    const r1 = await get("https://a/1");
    t += 200;
    await get("https://a/2", { etag: '"v1"', lastModified: "Mon, 01 Dec 2026 00:00:00 GMT" });
    expect(r1).toMatchObject({ status: "ok", etag: '"v1"' });
    expect(calls[0].headers["User-Agent"]).toBe(USER_AGENT);
    expect(calls[1].headers["If-None-Match"]).toBe('"v1"');
    expect(calls[1].headers["If-Modified-Since"]).toContain("2026");
    expect(sleeps).toEqual([800]);
  });

  it("304・404・HTML 以外・5xx の再試行を扱う", async () => {
    const queue: Response[] = [
      new Response(null, { status: 304 }),
      new Response("", { status: 404 }),
      new Response("%PDF", { status: 200, headers: { "content-type": "application/pdf" } }),
      new Response("", { status: 503 }),
      html("<p>ok</p>"),
    ];
    const get = createFetcher({ intervalMs: 0, sleep: async () => {}, fetchImpl: async () => queue.shift()! });
    expect((await get("u")).status).toBe("not-modified");
    expect(await get("u")).toEqual({ status: "skipped", reason: "HTTP 404" });
    expect((await get("u")).status).toBe("skipped");
    expect((await get("u")).status).toBe("ok");
  });

  it("通信エラーが 2 回続いたら error", async () => {
    const get = createFetcher({ intervalMs: 0, sleep: async () => {}, fetchImpl: async () => { throw new Error("ECONNRESET"); } });
    expect(await get("u")).toEqual({ status: "error", reason: "ECONNRESET" });
  });
});

describe("record", () => {
  it("台帳の管轄情報と本文のハッシュを付ける", () => {
    const [src] = parseRegistry(JSON.parse(readFileSync("sources/registry.json", "utf8")));
    const r = toRecord(
      { title: "t", breadcrumb: [], text: "本文", updatedAt: null, contact: null, pageId: null, kind: "article" },
      { url: "https://web.pref.hyogo.lg.jp/a.html", source: src, fetchedAt: new Date("2026-12-08T00:00:00Z"), etag: null, lastModified: null },
    );
    expect(r).toMatchObject({ sourceId: "hyogo-pref", lgCode: "280003", jurisdiction: "pref", fetchedAt: "2026-12-08T00:00:00.000Z" });
    expect(r.contentHash).toBe(sha256("本文"));
  });
});

describe("links", () => {
  it("相対リンクを絶対 URL にし、同じサイト・対象パスだけを返す", async () => {
    const { extractLinks } = await import("@/crawler/links");
    const html = `<a href="/kk33/a.html">a</a><a href="b.html#x">b</a><a href="../press/c.html">c</a>
      <a href="mailto:x@example.invalid">m</a><a href="https://example.com/">ext</a><a href="#top">top</a><a href="/kk33/a.html">dup</a>`;
    expect(extractLinks(html, "https://web.pref.hyogo.lg.jp/kk11/index.html", source)).toEqual([
      "https://web.pref.hyogo.lg.jp/kk33/a.html",
      "https://web.pref.hyogo.lg.jp/kk11/b.html",
    ]);
  });
});
