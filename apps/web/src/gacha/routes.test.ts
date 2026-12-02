import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 本体の SPA の経路（/login・/invite・/settings など）と、ガチャの経路（/gacha と /gacha/ で始まるもの）の名前が重ならない
// （docs/specs/T-84-gacha.md「セキュリティの要件5」）

const src = join(import.meta.dirname, "..");

describe("経路の名前", () => {
  it("SPA のコードの経路（path の文字列）に /gacha で始まるものがない", () => {
    const files = ["App.tsx", "router.ts", ...readdirSync(join(src, "pages")).map((f) => `pages/${f}`)].filter((f) => !/\.test\.tsx?$/.test(f));
    const paths = files.flatMap((f) => [...readFileSync(join(src, f), "utf8").matchAll(/["'`](\/[a-z][\w/-]*)["'`]/g)].map((m) => m[1] ?? ""));
    expect(paths).toEqual(expect.arrayContaining(["/login", "/invite", "/settings", "/privacy", "/terms"]));
    expect(paths.filter((p) => p === "/gacha" || p.startsWith("/gacha/"))).toEqual([]);
  });
});
