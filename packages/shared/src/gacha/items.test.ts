import { describe, expect, it } from "vitest";
import { GACHA_ID_PATTERN, gachaItemSchema, gachaItemsSchema, isGachaId, type GachaItem } from "./index";

// 暇つぶしガチャの中身のスキーマと、結果の番号の確かめ（docs/specs/T-84-gacha.md「データ」「テスト計画」）。
// items.json と表・OGP の画像の突き合わせは apps/web/gacha/data.test.ts（ファイルを読むため）

const sample: GachaItem = {
  id: 1,
  title: "見出し",
  description: "説明",
  duration: "30分",
  budget: "free",
  people: "together",
  place: "outdoor",
  invite: "行かない？",
  rare: false,
};

describe("gachaItemSchema", () => {
  it("正しい1件は通る", () => {
    expect(gachaItemSchema.safeParse(sample).success).toBe(true);
    expect(gachaItemSchema.safeParse({ ...sample, people: "solo", invite: null }).success).toBe(true);
    expect(gachaItemSchema.safeParse({ ...sample, retired: true }).success).toBe(true);
  });

  it.each([
    ["知らない項目（strict）", { ...sample, emoji: "x" }],
    ["誰かとで誘い文句がない", { ...sample, invite: null }],
    ["1人で誘い文句がある", { ...sample, people: "solo" }],
    ["知らない予算", { ...sample, budget: "low" }],
    ["id が 0", { ...sample, id: 0 }],
    ["id が小数", { ...sample, id: 1.5 }],
    ["見出しが41文字", { ...sample, title: "あ".repeat(41) }],
    ["説明が81文字", { ...sample, description: "あ".repeat(81) }],
    ["時間が11文字", { ...sample, duration: "あ".repeat(11) }],
    ["誘い文句が81文字", { ...sample, invite: "あ".repeat(81) }],
    ["見出しに改行", { ...sample, title: "あ\nい" }],
    ["前後に空白", { ...sample, title: " あ" }],
    ["retired が false", { ...sample, retired: false }],
  ])("%s は通らない", (_name, value) => {
    expect(gachaItemSchema.safeParse(value).success).toBe(false);
  });

  it("配列：id の重なり・空・すべて外した結果は通らない", () => {
    expect(gachaItemsSchema.safeParse([sample, { ...sample }]).success).toBe(false);
    expect(gachaItemsSchema.safeParse([]).success).toBe(false);
    expect(gachaItemsSchema.safeParse([{ ...sample, retired: true }]).success).toBe(false);
  });
});

describe("isGachaId（Worker が使う結果の番号の確かめ）", () => {
  it("形に合い、データにある番号だけ", () => {
    for (const ok of ["1", "37", "100", "200"]) expect(isGachaId(ok), ok).toBe(true);
    for (const ng of ["0", "-1", "1.5", "abc", "201", "999", "99999", "999999", "01", "1e2", " 1", "1/", "%31", "<script>", ""]) {
      expect(isGachaId(ng), ng).toBe(false);
    }
  });

  it("形は ^[1-9][0-9]{0,4}$。外した結果の番号もページがあるので true", () => {
    expect(GACHA_ID_PATTERN.source).toBe("^[1-9][0-9]{0,4}$");
    expect(isGachaId("12345", new Set([12345]))).toBe(true);
    expect(isGachaId("123456", new Set([123456]))).toBe(false);
  });
});
