import { describe, expect, it } from "vitest";
import { dropStaleLegalHead, LEGAL_HEAD_ATTR } from "./legalHead";

// 静的HTML由来の canonical・meta description の後始末（docs/specs/T-122-legal-static-pages.md 決めたこと8）

function headOf(path: string) {
  document.head.innerHTML = [
    "<title>ここ暇</title>",
    '<meta name="viewport" content="width=device-width" />',
    `<meta name="description" content="説明" ${LEGAL_HEAD_ATTR}="${path}" />`,
    `<link rel="canonical" href="https://kokohima.app${path}" ${LEGAL_HEAD_ATTR}="${path}" />`,
  ].join("");
  return document.head;
}

describe("dropStaleLegalHead", () => {
  it("同じページにいる間は残す", () => {
    const head = headOf("/privacy");
    dropStaleLegalHead("/privacy", head);
    expect(head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://kokohima.app/privacy");
    expect(head.querySelector('meta[name="description"]')).not.toBeNull();
  });

  it("ほかの経路（規約からポリシーへ・ホームへ）に移ったら取り除き、目印のない要素は残す", () => {
    for (const next of ["/privacy", "/"]) {
      const head = headOf("/terms");
      dropStaleLegalHead(next, head);
      expect(head.querySelector('link[rel="canonical"]'), next).toBeNull();
      expect(head.querySelector('meta[name="description"]'), next).toBeNull();
      expect(head.querySelector('meta[name="viewport"]'), next).not.toBeNull();
      expect(head.querySelector("title"), next).not.toBeNull();
    }
  });
});
