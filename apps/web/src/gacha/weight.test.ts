// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Rollup } from "vite";
import { describe, expect, it } from "vitest";
import { ANIMATED_PROPERTIES, BADGE_IN, CARD_DON, HUH, reelHold, reelSpin } from "./motion";

// 重さ（docs/specs/T-84-gacha.md「振る舞い 2b.」「テスト計画」）：ガチャの JavaScript（データを除く）は gzip で 20KB 以内。
// 動かすのは transform と opacity だけ。本番のビルドの大きさは apps/api/scripts/check-web-dist.mjs でも確かめる

const GZIP_LIMIT = 20 * 1024;

describe("重さ", () => {
  it("ガチャの JavaScript を本番と同じく圧縮して束ねると、gzip で 20KB 以内。Zod・React を含まない", async () => {
    const out = (await build({
      configFile: false,
      logLevel: "silent",
      root: join(import.meta.dirname, "../.."),
      build: {
        write: false,
        minify: true,
        modulePreload: false,
        rollupOptions: { input: join(import.meta.dirname, "main.ts") },
      },
    })) as Rollup.RollupOutput;
    const chunks = out.output.filter((o): o is Rollup.OutputChunk => o.type === "chunk");
    const code = chunks.map((c) => c.code).join("\n");
    // 画面の本体（抽選・演出・描画）が束ねられている
    expect(code).toContain("gacha-pull");
    expect(code.length).toBeGreaterThan(5000);
    expect(gzipSync(code).length).toBeLessThanOrEqual(GZIP_LIMIT);
    expect(code).not.toMatch(/ZodError|\$ZodType|react\.element|__SECRET_INTERNALS/);
    // データ（中身の文）は束ねない（HTML の JSON で渡す）
    expect(code).not.toContain("写真しりとり散歩");
  }, 60_000);

  it("CSS のアニメーションと transition は transform・opacity だけ", () => {
    const css = readFileSync(join(import.meta.dirname, "../gacha.css"), "utf8");
    const keyframes = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)];
    expect(keyframes.length).toBeGreaterThan(0);
    const props = keyframes.flatMap((m) => [...(m[1] ?? "").matchAll(/([\w-]+)\s*:/g)].map((p) => p[1]));
    for (const p of props) expect(["opacity", "transform"]).toContain(p);
    const transitions = [...css.matchAll(/transition(?:-property)?\s*:\s*([^;]+);/g)].map((m) => (m[1] ?? "").trim().split(/\s+/)[0]);
    expect(transitions.length).toBeGreaterThan(0);
    for (const t of transitions) expect(["opacity", "transform"]).toContain(t);
    // transition の長さは動きのトークン（T-56 決めたこと5）。窓の点滅と縁の光の animation（T-84「2b.」）と、10連のカードを配る動き（T-90）だけが例外
    const values = [...css.matchAll(/transition\s*:\s*([^;]+);/g)].map((m) => m[1] ?? "");
    for (const v of values) expect(v).toMatch(/^\w+ var\(--duration-[a-z]+\) var\(--ease-[a-z]+\)$/);
    const animations = [...css.matchAll(/animation\s*:\s*([\w-]+)/g)].map((m) => m[1]);
    expect(new Set(animations)).toEqual(new Set(["g-flicker", "g-flash", "g-deal", "none"]));
  });

  it("Web Animations の動きも transform・opacity だけ", () => {
    const allowed = new Set<string>([...ANIMATED_PROPERTIES, "offset", "easing"]);
    for (const frames of [reelSpin(9), reelHold(9), CARD_DON, HUH, BADGE_IN]) {
      for (const f of frames) expect(Object.keys(f).filter((k) => !allowed.has(k))).toEqual([]);
    }
  });
});
