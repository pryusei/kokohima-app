import { describe, expect, it } from "vitest";
import landingHtml from "../landing.html?raw";

// 紹介のページの最初の1画面の安心根拠（docs/specs/T-91-lp-reassurance.md「テスト計画」。Issue #349）。
// 紹介のページは JavaScript なし（T-44）なので、静的な HTML に書いてあることを確かめる

const doc = new DOMParser().parseFromString(landingHtml, "text/html");
const hero = doc.querySelector(".lp-hero") as HTMLElement;
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, "");

describe("紹介のページの最初の1画面（T-91）", () => {
  it("メインのキャッチは「予定は見えない。『暇』だけ重なる。」", () => {
    expect(text(hero.querySelector(".lp-copy"))).toBe("予定は見えない。「暇」だけ重なる。");
  });

  it("安心の3つは「無料／アプリ不要／予定の中身は非公開」（「ずっと無料」にはしない）", () => {
    const items = [...hero.querySelectorAll(".lp-assure li")].map((li) => text(li));
    expect(items).toEqual(["無料", "アプリ不要", "予定の中身は非公開"]);
    expect(landingHtml).not.toContain("ずっと無料");
  });

  it("「はじめる」のすぐ下に、アクションの直前の一言。安心の3つは「はじめる」より上", () => {
    const cta = hero.querySelector('a[href="/login?from=lp_hero"]') as HTMLElement;
    expect(text(cta)).toBe("はじめる");
    expect(cta.nextElementSibling?.classList.contains("lp-note")).toBe(true);
    expect(text(cta.nextElementSibling)).toBe("※ブラウザのまま10秒で完了・勝手に投稿されません");
    const assure = hero.querySelector(".lp-assure") as Element;
    expect(assure.compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("数字の社会的証明（利用者数など）は入れない", () => {
    expect(text(hero)).not.toMatch(/\d+人|\d+万|利用者/);
  });
});
