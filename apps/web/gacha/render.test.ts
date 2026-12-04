import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GACHA_ITEMS, type GachaItem } from "../../../packages/shared/src/gacha/index";
import { escapeHtml, jsonForScript, renderGachaPage, SLOT } from "./render";
import { checkedItems, gachaExcludePlugin, gachaPages } from "./vitePlugin";

// 結果のページを作るスクリプト（docs/specs/T-84-gacha.md「振る舞い 3.」「テスト計画」、docs/specs/T-86-gacha-spin.md「テスト計画」）。ひな形はリポジトリの gacha.html

const template = readFileSync(join(import.meta.dirname, "../gacha.html"), "utf8");
const items = [...GACHA_ITEMS];
const pages = gachaPages(template, items);
const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
const meta = (doc: Document, key: string) =>
  doc.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute("content") ?? null;

describe("結果のページ", () => {
  it("結果ごとに HTML ができ、ほかに gacha.html。404 のページは作らない（ない番号は Worker が /gacha に移す）", () => {
    expect(pages.size).toBe(items.length + 1);
    for (const it of items) expect(pages.has(`gacha/r/${it.id}.html`), `${it.id}`).toBe(true);
    expect(pages.has("gacha.html")).toBe(true);
    expect(pages.has("gacha/404.html")).toBe(false);
  });

  it("<title>・OGP の meta が結果の文と画像の URL。カードに番号・見出し・説明・札", () => {
    const it = items.find((x) => x.id === 37) as GachaItem;
    const doc = parse(pages.get("gacha/r/37.html") ?? "");
    expect(doc.title).toBe(`No.37 ${it.title} | 暇つぶしガチャ`);
    expect(meta(doc, "description")).toBe(it.description);
    expect(meta(doc, "og:title")).toBe(`No.37 ${it.title} | 暇つぶしガチャ`);
    expect(meta(doc, "og:description")).toBe(it.description);
    expect(meta(doc, "og:image")).toBe("https://kokohima.app/gacha/og/37.jpg");
    expect(meta(doc, "og:url")).toBe("https://kokohima.app/gacha/r/37");
    // canonical は og:url と同じ（docs/specs/T-87-seo-basics.md 決めたこと5）
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://kokohima.app/gacha/r/37");
    expect(meta(doc, "twitter:card")).toBe("summary_large_image");
    const card = doc.getElementById("gacha-card");
    expect(card?.querySelector(".g-no")?.textContent).toBe("No.37");
    expect(card?.querySelector("h2")?.textContent).toBe(it.title);
    expect(card?.querySelector(".g-d")?.textContent).toBe(it.description);
    expect([...(card?.querySelectorAll(".g-tags li") ?? [])].map((li) => li.textContent)).toEqual(["40分", "無料", "誰かと", "屋外"]);
    // JavaScript なしでも本体へのリンクが読める
    expect(doc.querySelector('#gacha-home[href="/?src=gacha"]')?.textContent).toBe("暇が合う日を見つける");
    // 自社広告（docs/specs/T-90-gacha-v3.md「6.」）：「PR・自社広告」と明示し、ここ暇の本体（/?src=gacha）へ
    const house = doc.getElementById("gacha-house");
    expect(house?.getAttribute("aria-label")).toBe("PR・自社広告");
    expect(house?.querySelector(".g-pr")?.textContent).toBe("PR・自社広告");
    expect(house?.querySelector("a")?.getAttribute("href")).toBe("/?src=gacha");
    // 直接開いたとき：カードの上に小さな文、カードの下に「自分もガチャを回す」（/gacha。T-86 決めたこと7）
    expect(doc.querySelector(".g-lead")?.textContent).toBe("暇つぶしガチャでこれが出ました");
    const own = doc.getElementById("gacha-own");
    expect(own?.textContent).toBe("自分もガチャを回す");
    expect(own?.getAttribute("href")).toBe("/gacha");
    const machine = doc.getElementById("gacha-machine") as Node;
    expect(machine.compareDocumentPosition(own as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("レアの結果は「レア」の札と is-rare。ふつうの結果には札がない", () => {
    const rare = items.find((x) => x.rare) as GachaItem;
    const rareCard = parse(pages.get(`gacha/r/${rare.id}.html`) ?? "").getElementById("gacha-card");
    expect(rareCard?.classList.contains("is-rare")).toBe(true);
    expect(rareCard?.querySelector(".g-badge")?.textContent).toBe("レア");
    const normalCard = parse(pages.get("gacha/r/37.html") ?? "").getElementById("gacha-card");
    expect(normalCard?.querySelector(".g-badge")).toBeNull();
  });

  it("/gacha は全体の絵（default.jpg）で、結果を出さない（カプセルの絵と説明だけ。T-86 決めたこと1）", () => {
    const doc = parse(pages.get("gacha.html") ?? "");
    expect(doc.title).toBe("暇つぶしガチャ | ここ暇");
    expect(meta(doc, "og:image")).toBe("https://kokohima.app/gacha/og/default.jpg");
    expect(meta(doc, "og:url")).toBe("https://kokohima.app/gacha");
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://kokohima.app/gacha");
    const card = doc.getElementById("gacha-card");
    expect(card?.classList.contains("is-idle")).toBe(true);
    expect(card?.querySelector(".g-no, h2")).toBeNull();
    expect(doc.querySelector(".g-lead")?.textContent).toBe("条件を選んで回すと、今日の暇つぶしが1つ出ます。");
    expect(doc.getElementById("gacha-own")).toBeNull();
    expect(doc.getElementById("gacha-pull")?.textContent).toBe("ガチャを回す");
  });

  it("retired のページは「終わりました」と「自分もガチャを回す」。上の小さな文はない", () => {
    const retired = { ...(items[0] as GachaItem), retired: true as const };
    const doc = parse(renderGachaPage(template, { kind: "result", item: retired }, items));
    expect(doc.getElementById("gacha-card")?.querySelector("h2")?.textContent).toBe("この結果は終わりました");
    expect(doc.getElementById("gacha-own")?.getAttribute("href")).toBe("/gacha");
    expect(doc.querySelector(".g-lead")).toBeNull();
    expect(meta(doc, "og:image")).toBe("https://kokohima.app/gacha/og/default.jpg");
  });

  it("HTML の script は同じオリジンの src のものと、データの JSON だけ。差し込み口・コメント・style 属性が残らない", () => {
    for (const [name, html] of pages) {
      const doc = parse(html);
      for (const s of doc.querySelectorAll("script")) {
        const src = s.getAttribute("src");
        if (src === null) expect(s.getAttribute("type"), name).toBe("application/json");
        else expect(src, name).toMatch(/^\/(?!\/)/);
      }
      expect(html, name).not.toContain("<!--");
      expect(html, name).not.toMatch(/\sstyle\s*=/i);
      for (const slot of Object.values(SLOT)) expect(html, name).not.toContain(slot);
    }
  });

  it("データの JSON は埋め込んだ中身と同じ（画面が読む）", () => {
    const doc = parse(pages.get("gacha/r/1.html") ?? "");
    const data = JSON.parse(doc.getElementById("gacha-data")?.textContent ?? "null");
    expect(data.items).toEqual(items);
    expect(data.labels.budget.u1000).toBe("1,000円以内");
    expect(data.budgets).toEqual(["free", "u500", "u1000", "u3000"]);
  });

  it("ひな形に差し込み口がちょうど1つずつないと止まる", () => {
    expect(() => renderGachaPage(template.replace(SLOT.card, ""), { kind: "draw" }, items)).toThrow(/差し込み口/);
    expect(() => renderGachaPage(template + SLOT.head, { kind: "draw" }, items)).toThrow(/差し込み口/);
  });

  it("iOS のアプリ用のビルドからは、public から写したガチャの画像（gacha/）を外す", () => {
    const dir = mkdtempSync(join(tmpdir(), "gacha-app-"));
    mkdirSync(join(dir, "out/gacha/og"), { recursive: true });
    writeFileSync(join(dir, "out/gacha/og/1.jpg"), "x");
    writeFileSync(join(dir, "out/index.html"), "x");
    const plugin = gachaExcludePlugin() as unknown as {
      configResolved: (c: { root: string; build: { outDir: string } }) => void;
      closeBundle: () => void;
    };
    plugin.configResolved({ root: dir, build: { outDir: "out" } });
    plugin.closeBundle();
    expect(existsSync(join(dir, "out/gacha"))).toBe(false);
    expect(existsSync(join(dir, "out/index.html"))).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it("中身がスキーマに合わなければビルドを止める", () => {
    expect(() => checkedItems([{ ...(items[0] as GachaItem), budget: "low" }])).toThrow(/スキーマ/);
    expect(checkedItems(items)).toHaveLength(200);
  });
});

describe("データの文の逃がし（セキュリティの要件3）", () => {
  const evil: GachaItem = {
    id: 7,
    title: `<b>太字</b><script>alert(1)</script>`,
    description: `"><img src=x onerror=alert(1)> & '引用'`,
    duration: "30分",
    budget: "free",
    people: "together",
    place: "outdoor",
    invite: "</script><script>alert(2)</script><!--",
    rare: true,
  };

  it("<b> などは HTML として解釈されず、文字のまま出る（見出し・説明・meta）", () => {
    const html = renderGachaPage(template, { kind: "result", item: evil }, [evil]);
    const doc = parse(html);
    expect(doc.querySelector("#gacha-card h2")?.textContent).toBe(evil.title);
    expect(doc.querySelector("#gacha-card b")).toBeNull();
    expect(doc.querySelector("#gacha-card .g-d")?.textContent).toBe(evil.description);
    expect(doc.querySelector("img")).toBeNull();
    expect(doc.title).toBe(`No.7 ${evil.title} | 暇つぶしガチャ`);
    expect(meta(doc, "og:description")).toBe(evil.description);
    // 実行される script は、もとのひな形の src 付きの1つだけ
    const scripts = [...doc.querySelectorAll("script")];
    expect(scripts.map((s) => s.getAttribute("type"))).toEqual(["application/json", "module"]);
  });

  it("データの JSON の中の </script> や <!-- で抜け出せず、もとの文に戻る", () => {
    const html = renderGachaPage(template, { kind: "result", item: evil }, [evil]);
    const doc = parse(html);
    const data = JSON.parse(doc.getElementById("gacha-data")?.textContent ?? "null");
    expect(data.items[0]).toEqual(evil);
    expect(jsonForScript({ a: "</script><!--&\u2028" })).toBe('{"a":"\\u003c/script\\u003e\\u003c!--\\u0026\\u2028"}');
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });
});
