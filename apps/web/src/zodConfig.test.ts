import { describe, expect, it } from "vitest";

// 画面のビルドで `zod` を読むと、スキーマを作る前に jitless が済んでいる（docs/specs/T-12-release.md「セキュリティのヘッダー」）

describe("zod の読み込み（vite.config.ts の resolve.alias）", () => {
  it("main.tsx を通らずに共有のスキーマだけを読んでも、jitless が済んでいる", async () => {
    // main.tsx も zodConfig.ts も直接は読まない。共有のスキーマ（`zod` を読む）だけを読む
    await import("@kokohima/shared");
    const core = await import("zod/v4/core");
    expect(core.globalConfig.jitless).toBe(true);
  });

  it("`zod` の名前空間と既定の取り込みは、zod 本体と同じ値", async () => {
    const viaAlias = await import("zod");
    const real = await import("zod/v4");
    expect(viaAlias.object).toBe(real.object);
    expect(viaAlias.z).toBe(real.z);
    expect(viaAlias.default).toBe(real.z);
  });
});
