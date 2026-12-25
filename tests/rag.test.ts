import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { systemPrompt } from "@/lib/chat/prompts";
import { blendRankings, formatSources, searchSources } from "@/lib/rag/search";
import { placesIn } from "@/lib/rag/places";
import { reiwaFiscalYear, scorePage, selectExcerpts } from "@/lib/rag/rank";
import { type D1Like, type IndexPage, type VectorizeLike, chunkId, ingestPages, requestRecheck } from "@/lib/rag/store";
import { prioritizeSmallSources, refreshBatch } from "@/lib/rag/refresh";
import { parseRegistry } from "@/crawler/registry";
import { asksLocation, chunkText, clip, ftsQuery, ftsQueryAll, keywords, searchQuestion, synonyms, toBigramText } from "@/lib/rag/text";
import { fakeD1 } from "./helpers/d1";

const TODAY = { today: "2026-12-25" };

// 文字の出現数だけの単純な「埋め込み」と、内積で並べる Vectorize の代わり
const fakeAi = { run: async (_m: string, input: Record<string, unknown>) => ({ data: (input.text as string[]).map(vec) }) };
function vec(t: string) {
  const v = new Array(8).fill(0);
  for (const ch of t) v[ch.charCodeAt(0) % 8] += 1;
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}
function fakeVectorize(): VectorizeLike & { ids: Set<string> } {
  const store = new Map<string, { values: number[]; metadata?: Record<string, unknown> }>();
  return {
    ids: new Set(),
    async upsert(vs) {
      for (const v of vs) store.set(v.id, v);
    },
    async deleteByIds(ids) {
      for (const id of ids) store.delete(id);
    },
    async query(q, { topK }) {
      return {
        matches: [...store.entries()]
          .map(([id, v]) => ({ id, metadata: v.metadata, score: v.values.reduce((s, x, i) => s + x * q[i], 0) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, topK),
      };
    },
  };
}

const page = (url: string, title: string, text: string, extra: Partial<IndexPage> = {}): IndexPage => ({
  url,
  sourceId: "hyogo-pref",
  lgCode: "280003",
  jurisdiction: "pref",
  title,
  breadcrumb: ["くらし・環境", title],
  updatedAt: "2026-04-01",
  contact: { department: "テスト部 テスト課", tel: "078-000-0000", fax: null, email: null },
  kind: "article",
  contentHash: "h",
  chunks: chunkText(text),
  vector: true,
  ...extra,
});

describe("text", () => {
  it("bigram にする（記号で区切り、英数は小文字・半角に）", () => {
    expect(toBigramText("児童手当（ＡＢ）")).toBe("児童 童手 手当 ab");
    expect(toBigramText("申")).toBe("申");
  });

  it("質問から検索語を取り出し、FTS の式にする", () => {
    expect(keywords("パスポートの申請はどこでできますか？")).toEqual(["パスポート", "申請"]);
    expect(ftsQuery("パスポートの申請")).toBe('"パス スポ ポー ート" OR "申請" OR "旅券"');
    expect(ftsQuery("こんにちは")).toBeNull();
    // 利用者が入れた引用符や演算子は語として扱われ、式を壊さない
    expect(ftsQuery('"申請" OR x')).toBe('"申請" OR "or"');
  });

  it("本文を段落ごとにまとめて区切る", () => {
    const chunks = chunkText(["あ".repeat(300), "い".repeat(300), "う".repeat(1200)].join("\n"), 500);
    expect(chunks.map((c) => [...c].length)).toEqual([300, 300, 500, 500, 200]);
  });
});

describe("store + search", () => {
  it("全文検索で語が一致するページを見つけ、資料の形にする", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [
      page("https://x/passport", "パスポートの申請", "旅券事務所で申請します。必要書類は一般旅券発給申請書です。"),
      page("https://x/kids", "児童手当", "児童手当はお住まいの市町で申請します。"),
    ]);
    const found = await searchSources({ db }, "パスポートを申請したい", TODAY);
    expect(found[0].url).toBe("https://x/passport");
    expect(found[0].contact?.tel).toBe("078-000-0000");
    const text = formatSources(found);
    expect(text).toContain("[資料1] パスポートの申請（くらし・環境 > パスポートの申請、更新日 2026-04-01）");
    expect(text).toContain("問い合わせ: テスト部 テスト課 電話 078-000-0000");
    expect(text).not.toMatch(/\n\n/);
  });

  it("入れ直すと古い断片と索引が消える", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [page("https://x/a", "古い題", "旧制度の説明です。")]);
    await ingestPages({ db }, [page("https://x/a", "新しい題", "新制度の説明です。")]);
    expect(await searchSources({ db }, "旧制度", TODAY)).toEqual([]);
    expect((await searchSources({ db }, "新制度", TODAY))[0].title).toBe("新しい題");
    const { results } = await db.prepare("SELECT count(*) AS n FROM chunks").all<{ n: number }>();
    expect(results[0].n).toBe(1);
    expect(await chunkId("https://x/a", 0)).toBe(await chunkId("https://x/a", 0));
  });

  it("意味検索の結果も混ぜ、vector: false のページは Vectorize から消す", async () => {
    const db = fakeD1();
    const vectorize = fakeVectorize();
    await ingestPages({ db, vectorize, ai: fakeAi }, [page("https://x/v", "ああああ", "ああああああ")]);
    const found = await searchSources({ db, vectorize, ai: fakeAi }, "ああああ", { ...TODAY, minVectorScore: 0 });
    expect(found.map((s) => s.url)).toEqual(["https://x/v"]);
    await ingestPages({ db, vectorize, ai: fakeAi }, [page("https://x/v", "ああああ", "ああああああ", { vector: false })]);
    expect((await vectorize.query(vec("ああ"), { topK: 5 })).matches).toEqual([]);
  });
});

describe("prompt", () => {
  const base = { webSearch: false, allowedDomains: ["go.jp"], today: "2026年12月8日(火)" };
  it("資料があれば根拠にさせ、なければ推測させない。資料なし（インデックスなし）では何も足さない", () => {
    expect(systemPrompt("chat", false, { ...base, sources: "[資料1] テスト" })).toContain("[資料1] テスト");
    expect(systemPrompt("chat", false, { ...base, sources: null })).toContain("見つからなかった");
    expect(systemPrompt("chat", false, base)).not.toContain("兵庫県の資料");
  });
});

describe("refresh", () => {
  // 起点（seeds）は別のテストで見るので外しておく
  const registry = parseRegistry(JSON.parse(readFileSync("sources/registry.json", "utf8")));
  const sources = [{ ...registry[0], seeds: [] }];
  const base = "https://web.pref.hyogo.lg.jp";
  const T0 = "2026-12-01T00:00:00.000Z";
  const now = Date.parse("2026-12-08T00:00:00Z");
  const LONG = "十分な長さの本文をここに書いておきます。検索の対象になるだけの、架空の長い説明文です。";
  const html = (title: string, body: string, links = "") => `<html><head><meta name="page_id" content="1"></head><body>
<div id="tmp_pankuzu"><p><a href="#">ホーム</a> &gt; ${title}</p></div><p id="tmp_update">更新日：2026年12月1日</p>
<div id="tmp_contents"><div id="title"><h1>${title}</h1></div><p>${body}</p>${links}</div></body></html>`;
  const rows = async (db: D1Like, sql: string) => (await db.prepare(sql).all<Record<string, unknown>>()).results;

  it("304 は確認時刻だけ更新、変わったページは入れ替え、消えたページは削除し、新しいリンクを未確認で登録する", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [
      page(`${base}/same.html`, "同じ", "変わらない本文です。十分な長さの本文をここに書いておきます。", { etag: '"1"' }),
      page(`${base}/changed.html`, "古い題", "古い本文です。十分な長さの本文をここに書いておきます。"),
      page(`${base}/gone.html`, "消える", "消える本文です。十分な長さの本文をここに書いておきます。"),
    ], "2026-12-01T00:00:00.000Z");
    const calls: string[] = [];
    const stats = await refreshBatch(
      {
        db,
        get: async (url) => {
          calls.push(url);
          if (url.endsWith("same.html")) return { status: "not-modified" };
          if (url.endsWith("gone.html")) return { status: "skipped", reason: "HTTP 404" };
          return { status: "ok", etag: '"2"', lastModified: null, html: html("新しい題", "新しい本文です。お知らせを更新しました。十分な長さの本文をここに書いておきます。", '<a href="/new/page.html">新しいページ</a>') };
        },
      },
      sources,
      { now: Date.parse("2026-12-08T00:00:00Z") },
    );
    expect(calls).toHaveLength(3);
    expect(stats).toMatchObject({ checked: 3, unchanged: 1, updated: 1, removed: 1, errors: 0 });
    expect((await searchSources({ db }, "更新", TODAY))[0].title).toBe("新しい題");
    expect(await rows(db, `SELECT url FROM pages WHERE url = '${base}/gone.html'`)).toEqual([]);
    expect(await rows(db, `SELECT checked_at FROM crawl_state WHERE url = '${base}/new/page.html'`)).toEqual([{ checked_at: 0 }]);
    expect(await rows(db, `SELECT etag FROM crawl_state WHERE url = '${base}/changed.html'`)).toEqual([{ etag: '"2"' }]);
  });

  it("解析の上限に達したら残りは次回に回す", async () => {
    const db = fakeD1();
    await ingestPages({ db }, ["a", "b", "c"].map((n) => page(`https://web.pref.hyogo.lg.jp/${n}.html`, n, `本文${n}`)));
    const stats = await refreshBatch(
      { db, get: async () => ({ status: "ok", etag: null, lastModified: null, html: html("t", "十分な長さの本文をここに書いておきます。更新があった本文です。") }) },
      sources,
      { maxParse: 2 },
    );
    expect(stats.checked).toBe(2);
  });

  it("未確認の URL がたまっていても、確認が古いページを毎回混ぜて取り直す", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [page(`${base}/known.html`, "既存", LONG)], T0);
    for (let i = 0; i < 20; i++) await db.prepare("INSERT INTO crawl_state (url, source_id, checked_at) VALUES (?1, 'hyogo-pref', 0)").bind(`${base}/new${i}.html`).run();
    const calls: string[] = [];
    await refreshBatch({ db, get: async (url) => (calls.push(url), { status: "ok", etag: null, lastModified: null, html: html("t", LONG) }) }, sources, { now });
    expect(calls).toHaveLength(2);
    expect(calls).toContain(`${base}/known.html`);
  });

  it("取り出し方の版が古いページは、条件付き取得を使わずに取り直す", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [page(`${base}/a.html`, "a", LONG, { etag: '"1"', contentHash: "旧" })], T0);
    const conds: unknown[] = [];
    const get = async (_: string, cond: unknown) => (conds.push(cond), { status: "ok" as const, etag: '"2"', lastModified: null, html: html("a", LONG) });
    await refreshBatch({ db, get }, sources, { now });
    await refreshBatch({ db, get }, sources, { now: now + 1 });
    expect(conds).toEqual([{}, { etag: '"2"', lastModified: null }]);
  });

  it("電話番号だけの変更も反映する", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [page(`${base}/a.html`, "a", LONG)], T0);
    const get = (tel: string) => async () => ({ status: "ok" as const, etag: null, lastModified: null, html: html("a", LONG) + `<div id="tmp_inquiry_cnt"><p>テスト課</p><p>電話番号：${tel}</p></div>` });
    await refreshBatch({ db, get: get("078-111-1111") }, sources, { now });
    const stats = await refreshBatch({ db, get: get("078-222-2222") }, sources, { now: now + 1 });
    expect(stats.updated).toBe(1);
    expect((await searchSources({ db }, "検索の対象", TODAY))[0].contact?.tel).toBe("078-222-2222");
  });

  it("対象外の URL は取りに行かずに消し、転送・中身が空のページは検索結果から外す。読めないページは前の内容を残す", async () => {
    const db = fakeD1();
    const urls = ["list.html?p=1", "moved.html", "empty.html", "redesigned.html"].map((p) => `${base}/${p}`);
    await ingestPages({ db }, urls.map((u) => page(u, u, LONG)), T0);
    const calls: string[] = [];
    const stats = await refreshBatch(
      {
        db,
        get: async (url) => {
          calls.push(url);
          if (url.endsWith("moved.html")) return { status: "moved", url: `${base}/dest.html` };
          return { status: "ok", etag: null, lastModified: null, html: url.endsWith("empty.html") ? html("空", "") : "<main>新しい作り</main>" };
        },
      },
      sources,
      { now, maxParse: 9 },
    );
    expect(calls).toHaveLength(3);
    expect(stats).toMatchObject({ removed: 3, unreadable: 1 });
    expect(await rows(db, "SELECT url FROM pages")).toEqual([{ url: `${base}/redesigned.html` }]);
    expect(await rows(db, "SELECT url FROM crawl_state WHERE url LIKE '%/dest.html' AND checked_at = 0")).toHaveLength(1);
    // 中身が空のページは URL を覚えておき、転送・対象外の URL は忘れる
    expect(await rows(db, "SELECT url FROM crawl_state WHERE checked_at > 0 ORDER BY url")).toEqual([{ url: `${base}/empty.html` }, { url: `${base}/redesigned.html` }]);
  });

  it("台帳の起点を登録し、起点が 404 でも何度も取りに行かない", async () => {
    const db = fakeD1();
    const only = [{ ...registry[1], seeds: ["https://www.hyogo-passport.jp/main/x.html"] }];
    const get = async () => ({ status: "skipped" as const, reason: "HTTP 404" });
    expect((await refreshBatch({ db, get }, only, { now })).checked).toBe(1);
    await refreshBatch({ db, get }, only, { now: now + 1 });
    expect(await rows(db, "SELECT url, checked_at FROM crawl_state")).toEqual([{ url: "https://www.hyogo-passport.jp/main/x.html", checked_at: now + 1 }]);
  });

  it("起点とページ数の少ない情報源は、先にたまっていた未確認の URL より先に取りに行く", async () => {
    const db = fakeD1();
    const seed = "https://www.hyogo-passport.jp/main/x.html";
    const insert = (url: string, id: string) => db.prepare("INSERT INTO crawl_state (url, source_id, checked_at) VALUES (?1, ?2, 0)").bind(url, id).run();
    for (let i = 0; i < 20; i++) await insert(`${base}/new${i}.html`, "hyogo-pref");
    await insert(seed, "hyogo-passport"); // 以前の版で最後尾に入った起点も、先頭に繰り上げる
    const calls: string[] = [];
    const get = async (url: string) => {
      calls.push(url);
      const body = `<div class="pico_body"><h1>t</h1>${LONG}<a href="/main/child.html">子</a></div>`;
      return { status: "ok" as const, etag: null, lastModified: null, html: body };
    };
    const both = [...sources, { ...registry[1], seeds: [seed] }];
    await refreshBatch({ db, get }, both, { now, maxParse: 1 });
    await refreshBatch({ db, get }, both, { now: now + 1, maxParse: 1 });
    expect(calls).toEqual([seed, "https://www.hyogo-passport.jp/main/child.html"]);
  });

  it("ページ数の少ない情報源だけを、確認の列の先頭に戻す", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [page(`${base}/a.html`, "a", LONG), page("https://www.hyogo-passport.jp/main/x.html", "x", LONG, { sourceId: "hyogo-passport" })], T0);
    await prioritizeSmallSources(db, registry);
    expect(await rows(db, "SELECT url FROM crawl_state WHERE checked_at = 1")).toEqual([{ url: "https://www.hyogo-passport.jp/main/x.html" }]);
  });

  it("回答に使ったページは次に確認させる（1 日以内に確認したものは除く）", async () => {
    const db = fakeD1();
    await ingestPages({ db }, [page(`${base}/old.html`, "a", LONG)], T0);
    await ingestPages({ db }, [page(`${base}/recent.html`, "b", LONG)], new Date(now - 1000).toISOString());
    await requestRecheck(db, [`${base}/old.html`, `${base}/recent.html`], now);
    expect(await rows(db, "SELECT url FROM crawl_state WHERE checked_at = 1")).toEqual([{ url: `${base}/old.html` }]);
  });
});

describe("clip", () => {
  it("行・文の途中で切らず、数字の途中では絶対に切らない", () => {
    expect(clip("短い文", 10)).toBe("短い文");
    expect(clip("姫路 | 北条1丁目98\n次の行です", 13)).toBe("姫路 | 北条1丁目98");
    expect(clip("一行目\n姫路市北条1丁目98", 12)).toBe("一行目");
    expect(clip("最初の文です。姫路市北条1丁目98", 15)).toBe("最初の文です。");
    const line = "架空市北条1丁目98 電話078-281-9112";
    for (let n = 1; n < line.length; n++) expect(clip(line, n)).not.toMatch(/1丁目9$|\d-?$(?<!98)/);
  });

  it("長い行を断片に分けても、番地や金額が 2 つに割れない", () => {
    const text = Array.from({ length: 60 }, (_, i) => `窓口${i}は架空町1丁目${100 + i}`).join("、");
    const joined = chunkText(text, 100);
    expect(joined.length).toBeGreaterThan(5);
    for (let i = 0; i < 60; i++) expect(joined.some((c) => c.includes(`1丁目${100 + i}`))).toBe(true);
  });
});

describe("blendRankings", () => {
  it("意味検索に入っていないだけのページが、両方に入っているページに大きく負けない", () => {
    const s = blendRankings([["a", "b", "c", "d"], ["d", "x"]]);
    expect(s.get("a")!).toBeGreaterThan(s.get("x")!);
    // 両方で見つかったことは少しだけ有利に働く
    expect(s.get("d")!).toBeGreaterThan(s.get("a")!);
    expect(s.get("d")! / s.get("a")!).toBeLessThan(1.2);
  });
});

describe("質問の読み取り", () => {
  it("送り仮名を挟む語をまとめ、どのページにもある「兵庫県」は使わない", () => {
    expect(keywords("兵庫県で使える子育て支援は？")).toContain("子育て支援");
    expect(keywords("兵庫県の最低賃金は？")).toEqual(["最低賃金"]);
    expect(keywords("兵庫県とは")).toEqual(["兵庫県"]);
  });

  it("すべての語がそろう断片を探す式を作る（知りたい項目の語は条件にしない）", () => {
    expect(ftsQueryAll("県営住宅の申し込み")).toBe('("申し し込" OR "申込" OR "申込 込方 方法" OR "募集") AND ("県営 営住 住宅")');
    expect(keywords("県営住宅の申し込み方法")).toEqual(["申し込", "県営住宅"]);
    expect(ftsQueryAll("県営住宅の電話番号は？")).toBeNull();
    expect(ftsQueryAll("最低賃金は？")).toBeNull();
  });

  it("よくある語のページに埋もれず、すべての語がそろうページを見つける", async () => {
    const db = fakeD1();
    const noise = Array.from({ length: 30 }, (_, i) => page(`https://x/n${i}`, `寄附${i}`, "申し込み 申し込み 申し込み"));
    await ingestPages({ db }, [...noise, page("https://x/house", "県営住宅の募集", `${"県営住宅の説明です。".repeat(30)}申込は郵送です。`)]);
    const found = await searchSources({ db }, "県営住宅の申し込み", { ...TODAY, ftsLimit: 4 });
    expect(found[0].url).toBe("https://x/house");
  });

  it("話し言葉を公式ページの言葉でも探す", () => {
    expect(synonyms("引っ越しの手続き")).toContain("転入");
    expect(synonyms("こんにちは")).toEqual([]);
  });

  it("最後の質問だけで語が足りるなら前の質問を混ぜず、足りなければ足す", () => {
    expect(searchQuestion(["自動車税の納期限は？", "県営住宅の募集時期は？"])).toBe("県営住宅の募集時期は？");
    expect(searchQuestion(["パスポートの申請窓口は？", "姫路にもある？"])).toBe("姫路にもある？\nパスポートの申請窓口は？");
  });
});

describe("rank", () => {
  const ctx = { question: "不妊治療の助成", words: ["不妊治療", "助成"], places: [], today: "2026-12-25" };
  const c = { title: "", breadcrumb: "", updatedAt: "2026-04-01", kind: "article", matched: "", base: 1 };

  it("年度は 4 月始まり", () => {
    expect(reiwaFiscalYear("2026-12-25")).toBe(8);
    expect(reiwaFiscalYear("2027-03-31")).toBe(8);
    expect(reiwaFiscalYear("2027-04-01")).toBe(9);
  });

  it("終わった年度のページを下げる。その年度を聞かれたときは下げない", () => {
    const last = { ...c, title: "令和7年度不妊治療助成" };
    const current = { ...c, title: "令和8年度不妊治療助成" };
    expect(scorePage(last, ctx)).toBeLessThan(scorePage(current, ctx));
    expect(scorePage(last, { ...ctx, question: "令和7年度の不妊治療の助成" })).toBe(scorePage(current, ctx));
  });

  it("質問に地名があれば、その地名が出てくるページを上げる", () => {
    const places = placesIn("尼崎市で申請できる場所は？");
    expect(places).toEqual(["尼崎"]);
    expect(placesIn("丹波篠山市の窓口")).toEqual(["丹波篠山"]);
    expect(scorePage({ ...c, matched: "尼崎出張所" }, { ...ctx, places })).toBeGreaterThan(scorePage({ ...c, matched: "申請のご案内" }, { ...ctx, places }));
  });

  it("場所を聞く質問では、所在地が載っているページを上げる", () => {
    const where = { ...ctx, question: "申請窓口の住所は？" };
    const withAddress = { ...c, matched: "架空市本町1丁目2番3号" };
    expect(scorePage(withAddress, where)).toBeGreaterThan(scorePage({ ...c, matched: "申請できる方" }, where));
    expect(asksLocation("自動車税の住所変更の手続きは？")).toBe(false);
    expect(asksLocation("引っ越して住所が変わったら？")).toBe(false);
  });

  it("一覧ページ・長く更新されていないページを下げる", () => {
    expect(scorePage({ ...c, kind: "listing" }, ctx)).toBeLessThan(scorePage(c, ctx));
    expect(scorePage({ ...c, updatedAt: "2019-04-01" }, ctx)).toBeLessThan(scorePage(c, ctx));
  });

  it("質問の語が見出しになっている断片を優先する", () => {
    const chunks = [{ ord: 0, text: "冒頭" }, { ord: 1, text: `申込資格は後で説明します。${"あ".repeat(80)}` }, { ord: 2, text: "4. 申込資格\n県内に住んでいる方" }];
    expect(selectExcerpts(chunks, ["申込資格"], 40).join("\n")).toContain("県内に住んでいる方");
  });

  it("後ろにある関係箇所を選び、飛ばした所に印を入れる", () => {
    const chunks = [0, 1, 2, 3, 4].map((ord) => ({ ord, text: ord === 3 ? "姫路の窓口は架空町1番地" : "あいうえお"[ord].repeat(300) }));
    const got = selectExcerpts(chunks, ["姫路"], 400);
    expect(got[0]).toBe("あ".repeat(200));
    expect(got.slice(1, 3)).toEqual(["（中略）", "姫路の窓口は架空町1番地"]);
    expect(got.join("").replace(/（中略）/g, "").length).toBeLessThanOrEqual(400);
  });
});
