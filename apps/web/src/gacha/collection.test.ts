import { describe, expect, it } from "vitest";
import { GACHA_BUDGETS, GACHA_ITEMS, type GachaItem } from "@kokohima/shared/gacha";
import { DEX_KEY, TEN, dailyPick, dexProgress, drawTen, fnv1a, headline, jstDay, maskTitle, parseDex, rates, serializeDex } from "./collection";
import { NO_FILTERS } from "./model";
import { extrasText, xShareHref, xText } from "./share";

// 暇つぶしガチャ v3 の純粋な部分（docs/specs/T-90-gacha-v3.md「テスト計画」）

const ITEMS = [...GACHA_ITEMS];
const item = (over: Partial<GachaItem>): GachaItem => ({
  id: 1,
  title: "t",
  description: "d",
  duration: "30分",
  budget: "free",
  people: "solo",
  place: "indoor",
  invite: null,
  rare: false,
  ...over,
});

describe("図鑑", () => {
  it("値は番号の配列。データにある整数だけ読み、壊れていれば空（DOM に入れない値）", () => {
    expect(DEX_KEY).toBe("kh_gacha_dex");
    expect([...parseDex("[3, 1, 3, 200]", ITEMS)].sort((a, b) => a - b)).toEqual([1, 3, 200]);
    for (const raw of [null, "", "{", "{}", "3", '"1"', "null"]) expect(parseDex(raw, ITEMS).size, String(raw)).toBe(0);
    expect([...parseDex('[0, 201, 1.5, "2", "<script>", null, 5]', ITEMS)]).toEqual([5]);
    expect(serializeDex(new Set([10, 2, 7]))).toBe("[2,7,10]");
  });

  it("進み具合：全件・レア・人数・場所の所持数（外した結果は数えない）", () => {
    const items = [
      item({ id: 1, rare: true }),
      item({ id: 2, people: "together", invite: "x", place: "outdoor" }),
      item({ id: 3, place: "outdoor" }),
      item({ id: 4, retired: true }),
    ];
    const p = dexProgress(new Set([1, 2, 4]), items);
    expect(p).toEqual({
      owned: 2,
      total: 3,
      rare: { owned: 1, total: 1 },
      solo: { owned: 1, total: 2 },
      together: { owned: 1, total: 1 },
      indoor: { owned: 1, total: 1 },
      outdoor: { owned: 1, total: 2 },
    });
    const all = dexProgress(new Set(), ITEMS);
    expect([all.total, all.rare.total, all.solo.total + all.together.total, all.indoor.total + all.outdoor.total]).toEqual([200, 10, 200, 200]);
  });

  it("未所持の見出しは伏せ字（文字数だけ。8文字まで）", () => {
    expect(maskTitle("写真しりとり")).toBe("？？？？？？");
    expect(maskTitle("あ".repeat(30))).toBe("？".repeat(8));
  });
});

describe("10連（決めたこと3）", () => {
  it("条件に合うものから10回（重なってよい）。0件なら空", () => {
    let n = 0;
    const ten = drawTen(ITEMS, { ...NO_FILTERS, place: "indoor" }, GACHA_BUDGETS, (len) => n++ % len);
    expect(ten).toHaveLength(TEN);
    expect(ten.every((it) => it.place === "indoor" && !it.retired)).toBe(true);
    expect(drawTen(ITEMS, NO_FILTERS, GACHA_BUDGETS, () => 0).map((it) => it.id)).toEqual(Array(10).fill(1));
    expect(drawTen([item({ id: 1, place: "outdoor" })], { ...NO_FILTERS, place: "indoor" }, GACHA_BUDGETS)).toEqual([]);
  });

  it("台に出す1件：今日の当たり → レア → 新しい結果 → 最初の1件", () => {
    const a = item({ id: 1 });
    const b = item({ id: 2, rare: true });
    const c = item({ id: 3 });
    expect(headline([a, b, c], new Set(), 3)?.id).toBe(3);
    expect(headline([a, b, c], new Set(), null)?.id).toBe(2);
    expect(headline([a, c], new Set([1]), null)?.id).toBe(3);
    expect(headline([a, c], new Set([1, 3]), null)?.id).toBe(1);
    expect(headline([], new Set(), null)).toBeNull();
  });

  it("排出率は件数の割合（同じ確率）。v3 はレア 5.0%（10件）", () => {
    expect(rates(ITEMS)).toEqual({ rare: { owned: 10, total: 200 }, normal: { owned: 190, total: 200 }, rarePercent: "5.0", normalPercent: "95.0" });
    expect(rates([]).rarePercent).toBe("0.0");
  });
});

describe("今日の当たり（決めたこと4）", () => {
  it("日本時間の日付で決まり、同じ日なら誰でも同じ1件。日が変われば変わりうる", () => {
    // 日本時間 12/4 0:30 は UTC 12/3 15:30
    expect(jstDay(Date.parse("2026-12-03T15:30:00Z"))).toBe("2026-12-04");
    expect(jstDay(Date.parse("2026-12-03T14:59:00Z"))).toBe("2026-12-03");
    const d1 = dailyPick(ITEMS, "2026-12-04");
    expect(d1).not.toBeNull();
    expect(dailyPick(ITEMS, "2026-12-04")?.id).toBe(d1?.id);
    const week = new Set(["01", "02", "03", "04", "05", "06", "07"].map((d) => dailyPick(ITEMS, `2026-12-${d}`)?.id));
    expect(week.size).toBeGreaterThan(3);
    expect(fnv1a("a")).toBe(0xe40c292c);
  });

  it("外した結果は今日の当たりにならない。全部外したら null", () => {
    const items = [item({ id: 1, retired: true }), item({ id: 2 })];
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) expect(dailyPick(items, d)?.id).toBe(2);
    expect(dailyPick([item({ retired: true })], "2026-12-01")).toBeNull();
  });
});

describe("シェアの文（決めたこと5）", () => {
  const it37 = ITEMS.find((it) => it.id === 37) as GachaItem;
  it("図鑑の進み具合と、今日の当たりを足す。足さなければ今までどおり", () => {
    expect(extrasText()).toBe("");
    expect(extrasText({ progress: { owned: 12, total: 200 } })).toBe(" 図鑑 12/200");
    expect(extrasText({ progress: { owned: 12, total: 200 }, daily: true })).toBe(" 今日の当たりを引いた！ 図鑑 12/200");
    expect(xText(it37)).toBe(`今日の暇つぶし No.37：${it37.title} #暇つぶしガチャ`);
    expect(xText(it37, { progress: { owned: 3, total: 200 } })).toBe(`今日の暇つぶし No.37：${it37.title} 図鑑 3/200 #暇つぶしガチャ`);
    const u = new URL(xShareHref(it37, { progress: { owned: 3, total: 200 }, daily: true }));
    expect(u.searchParams.get("text")).toContain("今日の当たりを引いた！ 図鑑 3/200");
    expect(u.searchParams.get("url")).toBe("https://kokohima.app/gacha/r/37");
  });
});
