import { describe, expect, it } from "vitest";
import { GACHA_BUDGETS, GACHA_ITEMS, GACHA_PEOPLE, GACHA_PLACES, type GachaItem } from "@kokohima/shared/gacha";
import { cryptoRandomInt, filterQuery, matches, NO_FILTERS, pickItem, readFilters, resultFromPath, resultPath, type Filters } from "./model";

// 抽選・絞り込みのクエリ・結果の URL（docs/specs/T-84-gacha.md「振る舞い 1.」の5、「2.」、セキュリティの要件3）

const lists = { budgets: GACHA_BUDGETS, people: GACHA_PEOPLE, places: GACHA_PLACES };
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

describe("絞り込みのクエリ", () => {
  it("読み書き", () => {
    const f = readFilters("?budget=u1000&people=together&place=indoor", lists);
    expect(f).toEqual({ budget: "u1000", people: "together", place: "indoor" });
    expect(filterQuery(f)).toBe("?budget=u1000&people=together&place=indoor");
    expect(filterQuery(NO_FILTERS)).toBe("");
    expect(filterQuery({ ...NO_FILTERS, place: "outdoor" })).toBe("?place=outdoor");
    expect(readFilters(filterQuery({ budget: "free", people: "solo", place: null }), lists)).toEqual({ budget: "free", people: "solo", place: null });
  });

  it("知らない値・空・<script> は「指定なし」", () => {
    for (const search of ["?budget=low&people=pair&place=either", "?budget=&people=", "?budget=%3Cscript%3E&place=<script>", "?budget=FREE", "?budget=free%00", "?__proto__=1&budget=toString"]) {
      expect(readFilters(search, lists), search).toEqual(NO_FILTERS);
    }
  });

  it("予算は上限で絞る（500円以内は無料も含む）。人数・場所は一致", () => {
    const f: Filters = { budget: "u500", people: null, place: null };
    expect(matches(item({ budget: "free" }), f, GACHA_BUDGETS)).toBe(true);
    expect(matches(item({ budget: "u500" }), f, GACHA_BUDGETS)).toBe(true);
    expect(matches(item({ budget: "u1000" }), f, GACHA_BUDGETS)).toBe(false);
    expect(matches(item({ people: "together" }), { ...NO_FILTERS, people: "solo" }, GACHA_BUDGETS)).toBe(false);
    expect(matches(item({ place: "outdoor" }), { ...NO_FILTERS, place: "indoor" }, GACHA_BUDGETS)).toBe(false);
  });
});

describe("抽選", () => {
  const items = [
    item({ id: 1 }),
    item({ id: 2, budget: "u3000" }),
    item({ id: 3, retired: true }),
    item({ id: 4, people: "together", invite: "x", rare: true }),
    item({ id: 5 }),
  ];

  it("条件に合うものだけから選び、外した結果と今の結果を選ばない。乱数を差し替えると、どの1件も選ばれうる", () => {
    const picked = new Set<number>();
    for (let r = 0; r < 10; r++) picked.add(pickItem(items, NO_FILTERS, 1, GACHA_BUDGETS, (n) => r % n)?.id ?? 0);
    expect([...picked].sort()).toEqual([2, 4, 5]);
    const cheap = new Set<number>();
    for (let r = 0; r < 10; r++) cheap.add(pickItem(items, { ...NO_FILTERS, budget: "free" }, null, GACHA_BUDGETS, (n) => r % n)?.id ?? 0);
    expect([...cheap].sort()).toEqual([1, 4, 5]);
  });

  it("当てはまるものがなければ null。当てはまるのが今の結果だけなら、今の結果", () => {
    expect(pickItem(items, { budget: "free", people: "together", place: "outdoor" }, null, GACHA_BUDGETS)).toBeNull();
    expect(pickItem(items, { ...NO_FILTERS, people: "together" }, 4, GACHA_BUDGETS)?.id).toBe(4);
  });

  it("乱数は crypto.getRandomValues で、範囲の外は引き直す（偏りなし）", () => {
    const values = [0xffffffff, 7];
    let calls = 0;
    const fake = {
      getRandomValues: <T extends ArrayBufferView | null>(a: T) => {
        (a as unknown as Uint32Array)[0] = values[calls++] ?? 0;
        return a;
      },
    } as Pick<Crypto, "getRandomValues">;
    expect(cryptoRandomInt(3, fake)).toBe(1);
    expect(calls).toBe(2);
    for (let i = 0; i < 50; i++) expect(cryptoRandomInt(100)).toBeLessThan(100);
    expect(() => cryptoRandomInt(0)).toThrow();
  });

  it("レアも同じ確率（100件中5件）。v2 のどの条件の組み合わせでも、1件以上ある", () => {
    const active = GACHA_ITEMS.filter((it) => !it.retired);
    expect(active.filter((it) => it.rare).length / active.length).toBe(0.05);
    for (const budget of [null, ...GACHA_BUDGETS])
      for (const people of [null, ...GACHA_PEOPLE])
        for (const place of [null, ...GACHA_PLACES]) {
          const f = { budget, people, place };
          expect(pickItem(GACHA_ITEMS, f, null, GACHA_BUDGETS), JSON.stringify(f)).not.toBeNull();
        }
  });
});

describe("結果の URL", () => {
  it("/gacha/r/<id> の番号は、形に合いデータにあるものだけ", () => {
    expect(resultFromPath("/gacha/r/37", GACHA_ITEMS)?.id).toBe(37);
    for (const path of ["/gacha/r/0", "/gacha/r/-1", "/gacha/r/1.5", "/gacha/r/abc", "/gacha/r/<script>", "/gacha/r/999999", "/gacha/r/%3Cimg%3E", "/gacha/r/101", "/gacha/r/37/", "/gacha/r/037", "/gacha", "/gacha/r/", "/gachax/r/1"]) {
      expect(resultFromPath(path, GACHA_ITEMS), path).toBeNull();
    }
  });

  it("絞り込みを保った結果の URL", () => {
    expect(resultPath(37, NO_FILTERS)).toBe("/gacha/r/37");
    expect(resultPath(37, { budget: "u1000", people: "together", place: "indoor" })).toBe("/gacha/r/37?budget=u1000&people=together&place=indoor");
  });
});
