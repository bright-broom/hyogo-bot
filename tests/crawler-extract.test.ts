import { describe, expect, it } from "vitest";
import { extractHyogoPref, MIN_TEXT_CHARS } from "@/crawler/extract/hyogo-pref";
import { getExtractor } from "@/crawler/extract";

// 県の CMS テンプレートの作りだけを真似た見本（文章は架空。県のページの本文は使わない）
const page = (body: string, extra = "") => `<!DOCTYPE html>
<html lang="ja"><head>
<title>テスト制度のご案内 | 兵庫県</title>
<meta property="og:title" content="テスト制度のご案内">
<meta name="page_id" content="12345">
</head><body>
<div id="tmp_pankuzu"><div class="container"><p class="active"><a href="/index.html">ホーム</a> &gt; <a href="/life/index.html">暮らし・教育</a> &gt; テスト制度のご案内</p></div></div>
<div id="tmp_wrap_main">
<div id="tmp_custom_update"><p id="tmp_update">更新日：2025年5月1日</p></div>
<div id="tmp_main">
<div id="tmp_contents" class="oto_reader_contents">
<div id="title"><h1>テスト制度のご案内</h1></div>
<p>A&times;B&amp;C</p>
${body}
</div>
${extra}
<div id="tmp_inquiry"><div id="tmp_inquiry_ttl"><h2>お問い合わせ</h2></div>
<div id="tmp_inquiry_cnt"><form method="post" action="/cgi-bin/simple_faq/form.cgi">
<div class="inquiry_parts">
<p>【お問い合わせ先】</p>
<p>テスト部　テスト課</p>
<p>電話番号：０７８-０００-００００</p>
<p>FAX：078-000-0001</p>
<p>Eメール：<a href="mailto:test@example.invalid">test@example.invalid</a></p>
</div>
<p><input type="hidden" name="code" value="000"></p>
</form></div></div>
</div></div>
<script>var x = "本文に入れない";</script>
</body></html>`;

const BODY = `<h2>対象となる方</h2>
<p>県内にお住まいで、架空の条件を満たす方が対象です。申請は所定の様式で行ってください。</p>
<table><tr><th>区分</th><th>金額</th></tr><tr><td>A</td><td>1&nbsp;000円</td></tr></table>
<ul><li>必要書類その1</li><li>必要書類その2</li></ul>
<style>.x{color:red}</style>`;

describe("extractHyogoPref", () => {
  it("タイトル・パンくず・更新日・ページ ID を取り出す", () => {
    const p = extractHyogoPref(page(BODY), "https://web.pref.hyogo.lg.jp/test.html")!;
    expect(p.title).toBe("テスト制度のご案内");
    expect(p.breadcrumb).toEqual(["暮らし・教育", "テスト制度のご案内"]);
    expect(p.updatedAt).toBe("2025-05-01");
    expect(p.pageId).toBe("12345");
  });

  it("本文はブロックごとに改行し、h1・script・style を含めない", () => {
    const p = extractHyogoPref(page(BODY), "https://web.pref.hyogo.lg.jp/test.html")!;
    expect(p.text).toContain("対象となる方\n県内にお住まいで");
    expect(p.text).toContain("必要書類その1\n必要書類その2");
    expect(p.text).toContain("1 000円");
    expect(p.text).toContain("A×B&C");
    expect(p.text).not.toContain("テスト制度のご案内");
    expect(p.text).not.toContain("本文に入れない");
    expect(p.text).not.toContain("color:red");
  });

  it("問い合わせ先の部署・電話（全角数字は半角に）・FAX・メールを取り出す", () => {
    const p = extractHyogoPref(page(BODY), "https://web.pref.hyogo.lg.jp/test.html")!;
    expect(p.contact).toEqual({
      department: "テスト部 テスト課",
      tel: "078-000-0000",
      fax: "078-000-0001",
      email: "test@example.invalid",
    });
  });

  it(`本文が ${MIN_TEXT_CHARS} 字未満の目次ページは対象外（null）`, () => {
    expect(extractHyogoPref(page(`<ul><li><a href="/a.html">リンク</a></li></ul>`), "https://x")).toBeNull();
  });

  it("本文の領域がないページは null", () => {
    expect(extractHyogoPref("<html><body><p>no template</p></body></html>", "https://x")).toBeNull();
  });

  it("リンクの注記を除き、中身のあるページは article", () => {
    const p = extractHyogoPref(page(BODY + `<p><a href="https://example.com/">関連サイト（外部サイトへリンク）（別ウィンドウで開きます）</a></p>`), "https://x")!;
    expect(p.text).toContain("関連サイト");
    expect(p.text).not.toContain("外部サイトへリンク");
    expect(p.kind).toBe("article");
  });

  it("本文の大半がリンクなら listing", () => {
    const links = Array.from({ length: 8 }, (_, i) => `<li><a href="/p${i}.html">架空の制度についてのご案内その${i}</a></li>`).join("");
    expect(extractHyogoPref(page(`<ul>${links}</ul>`), "https://x")!.kind).toBe("listing");
  });

  it("分類ページ（#tmp_idx_*）は listing。#title がなく h1 が直下でも本文に入れない", () => {
    const html = page("").replace('<div id="title"><h1>テスト制度のご案内</h1></div>', `<h1>テスト分類</h1><p>テスト分類の説明文です。架空の情報を掲載しています。</p>
      <div id="tmp_idx_2"><div class="idx_2_box"><p><a href="/x/cate3_1.html">子の分類</a></p><p>子の分類について、架空の説明を長めに掲載しています。</p></div></div>`);
    const p = extractHyogoPref(html, "https://x")!;
    expect(p.title).toBe("テスト分類");
    expect(p.text).not.toContain("テスト分類\n");
    expect(p.kind).toBe("listing");
  });

  it("台帳の名前から取り出し関数を引ける。未登録ならエラー", () => {
    expect(getExtractor("hyogo-pref")).toBe(extractHyogoPref);
    expect(() => getExtractor("nope")).toThrow(/登録されていません/);
  });
});
