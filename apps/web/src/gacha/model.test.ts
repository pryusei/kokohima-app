import { describe, expect, it } from "vitest";
import { GACHA_BUDGETS, GACHA_ITEMS, GACHA_PEOPLE, GACHA_PLACES, type GachaItem } from "@kokohima/shared/gacha";
import { candidates, cryptoRandomInt, matches, NO_FILTERS, parseRecent, pickItem, pushRecent, RECENT_LIMIT, resultFromPath, resultPath, type Filters } from "./model";

// 条件・抽選・直近の記録・結果の URL（docs/specs/T-84-gacha.md「2.」、docs/specs/T-86-gacha-spin.md 決めたこと2〜4、セキュリティの要件3）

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

describe("条件", () => {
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
    for (let r = 0; r < 10; r++) picked.add(pickItem(items, NO_FILTERS, [], 1, GACHA_BUDGETS, (n) => r % n)?.id ?? 0);
    expect([...picked].sort()).toEqual([2, 4, 5]);
    const cheap = new Set<number>();
    for (let r = 0; r < 10; r++) cheap.add(pickItem(items, { ...NO_FILTERS, budget: "free" }, [], null, GACHA_BUDGETS, (n) => r % n)?.id ?? 0);
    expect([...cheap].sort()).toEqual([1, 4, 5]);
  });

  it("当てはまるものがなければ null。当てはまるのが今の結果だけなら、今の結果", () => {
    expect(pickItem(items, { budget: "free", people: "together", place: "outdoor" }, [], null, GACHA_BUDGETS)).toBeNull();
    expect(pickItem(items, { ...NO_FILTERS, people: "together" }, [4], 4, GACHA_BUDGETS)?.id).toBe(4);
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
          expect(pickItem(GACHA_ITEMS, f, [], null, GACHA_BUDGETS), JSON.stringify(f)).not.toBeNull();
          expect(candidates(GACHA_ITEMS, f, GACHA_BUDGETS).length, JSON.stringify(f)).toBeGreaterThan(0);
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

  it("結果の URL はクエリを付けない", () => {
    expect(resultPath(37)).toBe("/gacha/r/37");
  });
});

describe("直近の5件（T-86 決めたこと4）", () => {
  const many = Array.from({ length: 8 }, (_, i) => item({ id: i + 1 }));
  const pickAll = (list: GachaItem[], recent: number[], current: number | null) => {
    const seen = new Set<number>();
    for (let r = 0; r < 20; r++) seen.add(pickItem(list, NO_FILTERS, recent, current, GACHA_BUDGETS, (n) => r % n)?.id ?? 0);
    return [...seen].sort((a, b) => a - b);
  };

  it("候補が6件以上なら、直近の5件を除く", () => {
    expect(pickAll(many, [1, 2, 3, 4, 5], 1)).toEqual([6, 7, 8]);
    expect(pickAll(many.slice(0, 6), [1, 2, 3, 4, 5], 1)).toEqual([6]);
  });

  it("候補が5件以下なら除かない（今の結果は、ほかに候補があれば除く）", () => {
    const five = many.slice(0, 5);
    expect(pickAll(five, [1, 2, 3, 4, 5], 1)).toEqual([2, 3, 4, 5]);
    expect(pickAll(five, [1, 2, 3, 4, 5], null)).toEqual([1, 2, 3, 4, 5]);
    expect(pickAll([item({ id: 9 })], [9], 9)).toEqual([9]);
  });

  it("条件で絞った候補の数で決める（外した結果は数えない）", () => {
    const list = [...many, item({ id: 20, retired: true })];
    expect(candidates(list, NO_FILTERS, GACHA_BUDGETS).map((it) => it.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // 屋内は5件だけ：除かない（今の結果だけ除く）
    const mixed = many.map((it) => (it.id <= 5 ? it : { ...it, place: "outdoor" as const }));
    const indoor = new Set<number>();
    for (let r = 0; r < 20; r++) indoor.add(pickItem(mixed, { ...NO_FILTERS, place: "indoor" }, [1, 2, 3, 4, 5], 5, GACHA_BUDGETS, (n) => r % n)?.id ?? 0);
    expect([...indoor].sort()).toEqual([1, 2, 3, 4]);
  });

  it("記録は新しい順・5件まで・同じ番号は前に寄せる", () => {
    expect(RECENT_LIMIT).toBe(5);
    expect(pushRecent([], 3)).toEqual([3]);
    expect(pushRecent([1, 2, 3, 4, 5], 6)).toEqual([6, 1, 2, 3, 4]);
    expect(pushRecent([1, 2, 3], 2)).toEqual([2, 1, 3]);
  });

  it("壊れた値・データにない番号・数でないものは使わない（止まらない）", () => {
    expect(parseRecent(null, GACHA_ITEMS)).toEqual([]);
    for (const raw of ["", "{", "{}", '"1"', "1", "null", '{"length":3}']) expect(parseRecent(raw, GACHA_ITEMS), raw).toEqual([]);
    expect(parseRecent('[3, 3, "4", 1.5, 0, 999, null, "<script>", 7, 8, 9, 10, 11]', GACHA_ITEMS)).toEqual([3, 7, 8, 9, 10]);
  });
});
