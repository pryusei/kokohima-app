import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GachaItem } from "../packages/shared/src/schemas/gacha";
import { ogPageHtml, readTokens } from "./gacha-og-page";

// OGP の画像用のページ（docs/specs/T-84-gacha.md「振る舞い 4.」）

const tokens = readTokens(readFileSync(join(import.meta.dirname, "../apps/web/src/index.css"), "utf8"));
const item: GachaItem = {
  id: 37,
  title: "<b>写真</b>",
  description: "d",
  duration: "40分",
  budget: "free",
  people: "together",
  place: "outdoor",
  invite: "x",
  rare: false,
};

describe("OGP の画像用のページ", () => {
  it("色は index.css の明るい表示のトークン（夜・灯り）", () => {
    expect(tokens).toMatchObject({ night: "#1b1a17", lamp: "#ffcc17", "on-night": "#f2f1f0", "on-lamp": "#23221e" });
  });

  it("番号・見出し（逃がす）・時間と予算・ガチャの名前と URL。レアは縁と札", () => {
    const html = ogPageHtml(item, tokens);
    expect(html).toContain("<span>No.</span>37");
    expect(html).toContain("&lt;b&gt;写真&lt;/b&gt;");
    expect(html).not.toContain("<b>写真");
    for (const s of ["40分", "無料", "暇つぶしガチャ", "kokohima.app/gacha"]) expect(html).toContain(s);
    expect(html).not.toContain("レア");
    const rare = ogPageHtml({ ...item, rare: true }, tokens);
    expect(rare).toContain('class="card rare"');
    expect(rare).toContain(">レア<");
    expect(ogPageHtml("default", tokens)).toContain("No.</span>?");
  });

  it("外のものを読まない（http の URL・link・script がない）", () => {
    const html = ogPageHtml(item, tokens);
    expect(html).not.toMatch(/https?:\/\/|<link\b|<script\b|@import/);
    expect(() => ogPageHtml(item, {})).toThrow(/トークン/);
  });
});
