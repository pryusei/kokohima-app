import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GACHA_LABELS } from "../packages/shared/src/schemas/gacha";
import { keepRetired, parseGachaTable } from "./gacha-import.mjs";

// 中身の取り込みのスクリプト（docs/specs/T-84-gacha.md「データ」「テスト計画」）

const HEAD = "| # | タイトル | 説明 | 時間 | 予算 | 人数 | 場所 | 誘い文句 | レア |\n|---:|---|---|---|---|---|---|---|---|\n";
const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
const ok = ["1", "見出し", "説明", "30分", "無料", "1人", "屋外", "―", ""];
const together = ["2", "見出し2", "説明2", "2時間", "3,000円以内", "誰かと", "屋内", "行かない？", "★"];
const table = (...rows: string[][]) => `# 表\n\n- 総件数：…\n\n${HEAD}${rows.map(row).join("\n")}\n\n後書き\n`;
const parse = (md: string) => parseGachaTable(md, GACHA_LABELS);

describe("parseGachaTable", () => {
  it("v2 の表（items.source.md）を読む：100件・番号の順", () => {
    const items = parse(readFileSync(join(import.meta.dirname, "../packages/shared/src/gacha/items.source.md"), "utf8"));
    expect(items).toHaveLength(100);
    expect(items[36]).toMatchObject({ id: 37, people: "together", rare: false });
    expect(items.map((it) => it.id)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  });

  it("表の値を、予算・人数・場所の値と、誘い文句（―は null）・レア（★）に直す", () => {
    expect(parse(table(together, ok))).toEqual([
      { id: 1, title: "見出し", description: "説明", duration: "30分", budget: "free", people: "solo", place: "outdoor", invite: null, rare: false },
      { id: 2, title: "見出し2", description: "説明2", duration: "2時間", budget: "u3000", people: "together", place: "indoor", invite: "行かない？", rare: true },
    ]);
  });

  it.each([
    ["知らない予算", [["1", "a", "b", "30分", "0円", "1人", "屋外", "―", ""]], /予算/],
    ["知らない人数", [["1", "a", "b", "30分", "無料", "2人", "屋外", "―", ""]], /人数/],
    ["知らない場所", [["1", "a", "b", "30分", "無料", "1人", "どちらでも", "―", ""]], /場所/],
    ["列が足りない", [["1", "a", "b", "30分", "無料", "1人", "屋外", "―"]], /列の数/],
    ["列が多い", [[...ok, "x"]], /列の数/],
    ["番号の重なり", [ok, [...ok]], /重なって/],
    ["番号が0", [["0", ...ok.slice(1)]], /番号/],
    ["番号が数字でない", [["x", ...ok.slice(1)]], /番号/],
    ["レアの欄が★でない", [[...ok.slice(0, 8), "○"]], /レア/],
    ["誘い文句が空", [[...ok.slice(0, 7), "", ""]], /誘い文句/],
  ])("%s で止まる", (_name, rows, message) => {
    expect(() => parse(table(...(rows as string[][])))).toThrow(message);
  });

  it("見出しの並びが違う・区切りの行がない・行がないと止まる", () => {
    expect(() => parse(HEAD.replace("レア", "★") + row(ok))).toThrow(/見出し/);
    expect(() => parse(`${HEAD.split("\n")[0]}\n${row(ok)}\n`)).toThrow(/区切り/);
    expect(() => parse(HEAD)).toThrow(/行がありません/);
    expect(() => parse("表なし")).toThrow(/見出し/);
  });
});

describe("keepRetired", () => {
  const prev = [
    { id: 1, title: "a", description: "x" },
    { id: 2, title: "b", description: "y" },
    { id: 3, title: "c", description: "z", retired: true as const },
  ];

  it("表から消えた番号は retired: true で残し、表にある番号は表のとおり（見出し以外の言い直しは通す）", () => {
    const next = [{ id: 1, title: "a", description: "x2" }];
    expect(keepRetired(prev, next)).toEqual([
      { id: 1, title: "a", description: "x2" },
      { id: 2, title: "b", description: "y", retired: true },
      { id: 3, title: "c", description: "z", retired: true },
    ]);
  });

  it("同じ番号で見出しが変わると止まる（--force で通す）", () => {
    const next = [
      { id: 1, title: "別の結果", description: "x" },
      { id: 2, title: "b", description: "y" },
    ];
    expect(() => keepRetired(prev, next)).toThrow(/番号 1 の見出しが変わります/);
    expect(keepRetired(prev, next, { force: true })[0]).toEqual({ id: 1, title: "別の結果", description: "x" });
  });

  it("外した番号が表に戻ると止まる（--force で通し、retired を外す）", () => {
    const next = [
      { id: 1, title: "a", description: "x" },
      { id: 3, title: "c", description: "z" },
    ];
    expect(() => keepRetired(prev, next)).toThrow(/番号 3 は外した結果/);
    expect(keepRetired(prev, next, { force: true }).find((it) => it.id === 3)).toEqual({ id: 3, title: "c", description: "z" });
  });
});
