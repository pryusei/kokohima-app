import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isSpaPath } from "@kokohima/shared";

// SPA の経路の表（packages/shared/src/spaRoutes.ts）と、画面の振り分け（App.tsx）を突き合わせる（docs/specs/T-87-seo-basics.md「テスト計画」）。
// 表から漏れた経路は、本番で 404 になる（Worker が index.html を返さない）

const app = readFileSync(join(import.meta.dirname, "App.tsx"), "utf8");
const router = readFileSync(join(import.meta.dirname, "router.ts"), "utf8");

describe("SPA の経路の表", () => {
  it("App.tsx の `pathname === \"/...\"` の経路と、タブの経路はすべて表にある", () => {
    const exact = [...app.matchAll(/pathname === "(\/[^"]*)"/g)].map((m) => m[1] ?? "");
    const tabs = [...router.matchAll(/TAB_PATHS = \[([^\]]*)\]/g)].flatMap((m) => [...(m[1] ?? "").matchAll(/"(\/[^"]*)"/g)].map((t) => t[1] ?? ""));
    expect(exact.length).toBeGreaterThan(15);
    expect(tabs).toEqual(["/", "/availability", "/invites", "/friends"]);
    for (const p of [...exact, ...tabs]) expect(isSpaPath(p), p).toBe(true);
  });

  it("App.tsx の ID のある経路（正規表現）は、ID を入れた形が表にある", () => {
    const patterns = [...app.matchAll(/\/\^\\\/([a-z]+)\\\/\(\[\^\/\]\+\)\$\//g)].map((m) => m[1] ?? "");
    expect(patterns.sort()).toEqual(["broadcasts", "friends", "invites", "meetups", "rings"]);
    for (const name of patterns) expect(isSpaPath(`/${name}/abc123`), name).toBe(true);
    // 設定の下の知らない経路は画面が設定のトップに移す（T-81）ので、1つの区切りは表にある
    expect(app).toContain('pathname.startsWith("/settings/")');
    expect(isSpaPath("/settings/help")).toBe(true);
  });

  it("App.tsx が pathname を見る書き方は、上の2つ（===・正規表現）と /settings/ の startsWith だけ（ほかの書き方で経路を足すと、表への足し忘れを見逃すため）", () => {
    const uses = [...app.matchAll(/pathname\.(\w+)\(/g)].map((m) => m[1]);
    expect([...new Set(uses)]).toEqual(["startsWith"]);
    expect([...app.matchAll(/pathname\.startsWith\("([^"]*)"\)/g)].map((m) => m[1])).toEqual(["/settings/"]);
    expect(app).not.toMatch(/pathname\s*(?:!==|==(?!=)|\.includes|\.match|\.endsWith)/);
  });

  it("表にないもの（ないパス・区切りが多い・似た名前・攻撃の探り）は当てはまらない", () => {
    for (const p of [
      "/x",
      "/definitely-not-a-page-xyz",
      "/invites/a/b",
      "/invites/",
      "/settingsx",
      "/settings/a/b",
      "/loginx",
      "/wp-login.php",
      "/.env",
      "/gacha",
      "/gacha/xyz",
      "/api/v1/me",
      "/LOGIN",
      "//login",
    ]) {
      expect(isSpaPath(p), p).toBe(false);
    }
  });
});
