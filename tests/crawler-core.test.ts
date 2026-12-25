import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFetcher, USER_AGENT } from "@/crawler/fetcher";
import { contentHashOf, isCurrentHash, toRecord } from "@/crawler/record";
import { parseRegistry } from "@/crawler/registry";
import { filterUrls, isSitemapIndex, normalizeUrl, parseSitemapLocs } from "@/crawler/sitemap";
import { parseHtml } from "@/crawler/html";
import { normalizeText, parseJapaneseDate, toPlainText } from "@/crawler/text";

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

  it("表は 1 行を 1 行の文字列にし、縦に結合したセルは下の行にも入れる", () => {
    const t = (html: string) => toPlainText(parseHtml(html));
    expect(t(`<table><tr><th>業種</th><th>時間額</th></tr><tr><td>甲</td><td rowspan="2">1,206円</td></tr><tr><td><p>乙</p><p>丙</p></td></tr><tr><td>丁</td><td>900円</td></tr></table>`)).toBe(
      "業種 | 時間額\n甲 | 1,206円\n乙 丙 | 1,206円\n丁 | 900円",
    );
    // 長文のセルがある表はレイアウト用とみなし、段落のまま読む
    expect(t(`<table><tr><td><p>${"あ".repeat(150)}</p><p>${"い".repeat(150)}</p></td></tr></table>`)).toContain("あ\nい");
  });

  it("ほかのサイトへのリンクには URL を添える（PDF・同じサイトは除く）", () => {
    const root = parseHtml(`<p><a href="https://b.example/x">申請はこちら</a>と<a href="https://a.example/y">同じ</a>と<a href="https://b.example/z.pdf">PDF</a></p>`);
    expect(toPlainText(root, { baseUrl: "https://a.example/" })).toBe("申請はこちら https://b.example/x と同じとPDF");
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

  it("別の URL に転送されたら moved（http → https だけなら同じページ）", async () => {
    const to = (url: string) => Object.defineProperties(html("<p>x</p>"), { redirected: { value: true }, url: { value: url } });
    const queue = [to("https://a/new.html"), to("https://a/old.html")];
    const get = createFetcher({ intervalMs: 0, sleep: async () => {}, fetchImpl: async () => queue.shift()! });
    expect(await get("https://a/old.html")).toEqual({ status: "moved", url: "https://a/new.html" });
    expect((await get("http://a/old.html")).status).toBe("ok");
  });

  it("通信エラーが 2 回続いたら error", async () => {
    const get = createFetcher({ intervalMs: 0, sleep: async () => {}, fetchImpl: async () => { throw new Error("ECONNRESET"); } });
    expect(await get("u")).toEqual({ status: "error", reason: "ECONNRESET" });
  });
});

describe("record", () => {
  it("台帳の管轄情報とハッシュを付ける", async () => {
    const [src] = parseRegistry(JSON.parse(readFileSync("sources/registry.json", "utf8")));
    const r = await toRecord(
      { title: "t", breadcrumb: [], text: "本文", updatedAt: null, contact: null, pageId: null, kind: "article" },
      { url: "https://web.pref.hyogo.lg.jp/a.html", source: src, fetchedAt: new Date("2026-12-08T00:00:00Z"), etag: null, lastModified: null },
    );
    expect(r).toMatchObject({ sourceId: "hyogo-pref", lgCode: "280003", jurisdiction: "pref", fetchedAt: "2026-12-08T00:00:00.000Z" });
    expect(isCurrentHash(r.contentHash)).toBe(true);
  });

  it("本文が同じでも、電話番号や更新日が変わればハッシュが変わる。古い版のハッシュは見分けられる", async () => {
    const p = { title: "t", breadcrumb: [], text: "本文", updatedAt: "2026-04-01", contact: { department: "課", tel: "1", fax: null, email: null }, pageId: null, kind: "article" as const };
    const h = await contentHashOf(p);
    expect(await contentHashOf({ ...p, contact: { ...p.contact, tel: "2" } })).not.toBe(h);
    expect(await contentHashOf({ ...p, updatedAt: "2026-05-01" })).not.toBe(h);
    expect(await contentHashOf({ ...p })).toBe(h);
    expect(isCurrentHash("0123abcd")).toBe(false);
    expect(isCurrentHash(null)).toBe(false);
  });
});

describe("links", () => {
  it("base 要素があれば、それを基準に解決する。「?」付きの URL は集めない", async () => {
    const { extractLinks } = await import("@/crawler/links");
    const html = `<base href="https://web.pref.hyogo.lg.jp/"><a href="main/a.html">a</a><a href="/main/a.html?page=print">印刷</a>`;
    expect(extractLinks(html, "https://web.pref.hyogo.lg.jp/main/b.html", source)).toEqual(["https://web.pref.hyogo.lg.jp/main/a.html"]);
  });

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
