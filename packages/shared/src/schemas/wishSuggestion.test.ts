import { describe, expect, it } from "vitest";
import { createWishSuggestionRequestSchema, wishSuggestionCandidateSchema } from "./wishSuggestion";

// 行きたいのAI提案の入力と候補（docs/specs/T-76-wish-connect-place.md「入力」「候補」）

describe("createWishSuggestionRequestSchema", () => {
  it("ひとこととエリアを前後の空白を除いて受け取る。エリアは省略・空なら null", () => {
    expect(createWishSuggestionRequestSchema.parse({ message: " 宇田川カフェ行きたい ", area: " 渋谷 " })).toEqual({
      message: "宇田川カフェ行きたい",
      area: "渋谷",
    });
    expect(createWishSuggestionRequestSchema.parse({ message: "夜カフェ行きたい" })).toEqual({ message: "夜カフェ行きたい", area: null });
    expect(createWishSuggestionRequestSchema.parse({ message: "夜カフェ行きたい", area: "" }).area).toBeNull();
  });

  it("ひとことは置くときと同じ検査（100文字・改行5つまで）", () => {
    expect(createWishSuggestionRequestSchema.safeParse({ message: "あ".repeat(100) }).success).toBe(true);
    expect(createWishSuggestionRequestSchema.safeParse({ message: "1\n2\n3\n4\n5\n6" }).success).toBe(true);
  });

  it.each([
    [{ message: "   " }, "message"],
    [{}, "message"],
    [{ message: "あ".repeat(101) }, "message"],
    [{ message: "1\n2\n3\n4\n5\n6\n7" }, "message"],
    [{ message: "ラー​メン" }, "message"],
    [{ message: "ラーメン", area: "あ".repeat(31) }, "area"],
    [{ message: "ラーメン", area: "渋\n谷" }, "area"],
  ])("空・長すぎ・改行の多すぎ・見えない文字は通さない（%#）", (body, field) => {
    const r = createWishSuggestionRequestSchema.safeParse(body);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual([field]);
  });

  it("知らない項目（T-29 の query など）は通さない", () => {
    expect(createWishSuggestionRequestSchema.safeParse({ message: "x", extra: 1 }).success).toBe(false);
    expect(createWishSuggestionRequestSchema.safeParse({ area: "渋谷", query: "ラーメン" }).success).toBe(false);
  });
});

describe("wishSuggestionCandidateSchema", () => {
  const ok = { placeName: "宇田川カフェ", url: "https://example.test/a", kind: "カフェ", area: "渋谷駅" };

  it("形が合えば通る。ジャンルとエリアは省略・空なら null", () => {
    expect(wishSuggestionCandidateSchema.parse(ok)).toEqual(ok);
    expect(wishSuggestionCandidateSchema.parse({ ...ok, kind: "", area: "" })).toMatchObject({ kind: null, area: null });
    expect(wishSuggestionCandidateSchema.parse({ ...ok, kind: undefined, area: undefined })).toMatchObject({ kind: null, area: null });
  });

  it("ひとことの案・理由が来ても、候補には入らない", () => {
    expect(wishSuggestionCandidateSchema.parse({ ...ok, message: "行きたい", reason: "夜2時まで" })).toEqual(ok);
  });

  it.each([
    { ...ok, url: "javascript:alert(1)" },
    { ...ok, url: null },
    { ...ok, kind: "あ".repeat(13) },
    { ...ok, kind: "カフェ\nバー" },
    { ...ok, placeName: "あ".repeat(41) },
    { ...ok, placeName: "" },
    { ...ok, area: "あ".repeat(31) },
  ])("URL の形・文字数・改行・空は通さない（%#）", (c) => {
    expect(wishSuggestionCandidateSchema.safeParse(c).success).toBe(false);
  });
});
