import { describe, expect, it } from "vitest";
import landingHtml from "../landing.html?raw";

// 紹介のページの最初の1画面で、何のアプリか・誰のためかを言い切る（docs/specs/T-117-lp-who-what.md「テスト計画」。Issue #418）。
// 紹介のページは JavaScript なし（T-44）なので、静的な HTML に書いてあることを確かめる

const doc = new DOMParser().parseFromString(landingHtml, "text/html");
const hero = doc.querySelector(".lp-hero") as HTMLElement;
const lpText = hero.querySelector(".lp-text") as HTMLElement;
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, "");
const isBefore = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("紹介のページの最初の1画面：何のアプリか・誰のためか（T-117）", () => {
  it("何のアプリかの一文が、説明の列のいちばん上（キャッチの下）にある", () => {
    const what = lpText.querySelector(".lp-what");
    expect(text(what)).toBe("友達の「空いてる時間」だけが見えて、そのまま誘えるアプリ。");
    expect(lpText.firstElementChild).toBe(what);
    // キャッチは夜の街の絵の中にあり、説明の列より前
    expect(isBefore(hero.querySelector(".lp-copy") as Element, what as Element)).toBe(true);
  });

  it("誰のためかが、安心の3つのすぐ上にある", () => {
    const assure = lpText.querySelector(".lp-assure") as Element;
    const who = assure.previousElementSibling;
    expect(who?.classList.contains("lp-who")).toBe(true);
    expect(text(who)).toBe("サークル・クラス・バイト仲間で、空きコマや放課後に誘い合う人へ");
  });

  it("「はじめる」の下に注記と、その横に見本のリンク（同じページの「さわってみる」へ。ログインのリンクではない）", () => {
    const cta = lpText.querySelector('a[href="/login?from=lp_hero"]') as Element;
    const after = cta.nextElementSibling as Element;
    expect(after.classList.contains("lp-after")).toBe(true);
    const [note, sample] = [...after.children];
    expect(note?.classList.contains("lp-note")).toBe(true);
    expect(text(note)).toBe("ブラウザのまま10秒。はじめたら友達に招待リンクを送るだけ");
    expect(sample?.tagName).toBe("A");
    expect(text(sample)).toBe("ログインなしで見本をさわる");
    expect(sample?.getAttribute("href")).toBe("#try");
    // 行き先の「さわってみる」が同じページにあり、見本の週の帯を持つ
    const target = doc.getElementById("try")?.closest("section");
    expect(target?.querySelector("fieldset.lp-try-grid legend")?.textContent).toBe("見本の週の帯");
  });

  it("「はじめる」・安心の3つ・ページの終わりのボタンと暇つぶしガチャのリンクは今のまま", () => {
    expect(text(lpText.querySelector('a[href="/login?from=lp_hero"]'))).toBe("はじめる");
    expect([...lpText.querySelectorAll(".lp-assure li")].map((li) => text(li))).toEqual(["無料", "アプリ不要", "予定の中身は非公開"]);
    expect(text(doc.querySelector('a[href="/login?from=lp_end"]'))).toBe("灯りをつけにいく");
    expect(text(doc.querySelector('a[href="/gacha"]'))).toBe("ログインなしで遊ぶ：暇つぶしガチャ");
  });
});
