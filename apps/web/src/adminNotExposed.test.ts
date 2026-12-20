import { isSpaPath } from "@kokohima/shared";
import { describe, expect, it } from "vitest";

// 管理画面（/admin）を、一般の利用者の画面と導線に出さない（docs/specs/T-118-admin-dashboard.md 決めたこと8）。
// 管理画面は Worker が返す別のページで、画面（apps/web）のコード・紹介のページ・静的ファイルには、そのパスもリンクも置かない

const sources = import.meta.glob<string>(["./**/*.{ts,tsx,css}", "!./**/*.test.{ts,tsx}", "../*.html", "../public/**/*"], {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("管理画面を一般の画面に出さない", () => {
  it("画面のコード・HTML・静的ファイルに /admin がない", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const found = Object.entries(sources)
      .filter(([, text]) => typeof text === "string" && /\/admin\b/.test(text))
      .map(([file]) => file);
    expect(found).toEqual([]);
  });

  it("/admin は SPA の経路ではない（画面の index.html を返さない）", () => {
    expect(isSpaPath("/admin")).toBe(false);
    expect(isSpaPath("/admin/")).toBe(false);
  });
});
