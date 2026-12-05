import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseGachaTable } from "../../../scripts/gacha-import.mjs";
import { GACHA_BUDGET_LABELS, GACHA_ITEMS, GACHA_LABELS, gachaItemsSchema, type GachaItem } from "../../../packages/shared/src/gacha/index";

// 暇つぶしガチャの中身（packages/shared/src/gacha/items.json。docs/specs/T-84-gacha.md「データ」「テスト計画」）。
// 表（items.source.md）・OGP の画像（apps/web/public/gacha/og）と突き合わせる

const root = join(import.meta.dirname, "../../..");
const source = readFileSync(join(root, "packages/shared/src/gacha/items.source.md"), "utf8");
const len = (s: string) => Array.from(s).length;

/** JPEG の大きさ（SOF の段の高さと幅） */
function jpegSize(buf: Buffer): { width: number; height: number } | null {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < buf.length; ) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1] ?? 0;
    const length = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

describe("items.json", () => {
  it("gachaItemsSchema を通り、v2 の表（items.source.md）を取り込んだものと同じ", () => {
    expect(gachaItemsSchema.safeParse(GACHA_ITEMS).success).toBe(true);
    expect(GACHA_ITEMS).toEqual(parseGachaTable(source, GACHA_LABELS));
  });

  it("id は1〜200で重ならず、外した結果はまだない（v3：v2 の100件＋追加100件。docs/specs/T-90-gacha-v3.md）", () => {
    const ids = GACHA_ITEMS.map((it) => it.id);
    expect(new Set(ids).size).toBe(200);
    expect([...ids].sort((a, b) => a - b)).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    expect(GACHA_ITEMS.filter((it) => it.retired)).toEqual([]);
  });

  it("文字数の上限（見出し40・説明80・時間10・誘い文句80）", () => {
    for (const it of GACHA_ITEMS) {
      expect(len(it.title), `${it.id}`).toBeLessThanOrEqual(40);
      expect(len(it.description), `${it.id}`).toBeLessThanOrEqual(80);
      expect(len(it.duration), `${it.id}`).toBeLessThanOrEqual(10);
      if (it.invite !== null) expect(len(it.invite), `${it.id}`).toBeLessThanOrEqual(80);
    }
  });

  it("「誰かと」には誘い文句があり、「1人」は null", () => {
    for (const it of GACHA_ITEMS) {
      if (it.people === "together") expect(typeof it.invite, `${it.id}`).toBe("string");
      else expect(it.invite, `${it.id}`).toBeNull();
    }
    // 内訳（表の頭書き）：v2・追加分ともに 1人 35件・誰かと 65件
    expect(GACHA_ITEMS.filter((it) => it.people === "solo")).toHaveLength(70);
  });

  it("レアは10件（全体の5%）", () => {
    expect(GACHA_ITEMS.filter((it) => it.rare)).toHaveLength(10);
  });

  it("内訳（予算・場所）が表の頭書きと合う（v2・追加分の合計）", () => {
    const count = (f: (it: GachaItem) => boolean) => GACHA_ITEMS.filter(f).length;
    expect([count((it) => it.budget === "free"), count((it) => it.budget === "u500"), count((it) => it.budget === "u1000"), count((it) => it.budget === "u3000")]).toEqual([74, 64, 44, 18]);
    expect([count((it) => it.place === "indoor"), count((it) => it.place === "outdoor")]).toEqual([96, 104]);
  });

  it("すべての id に OGP の画像（apps/web/public/gacha/og/<id>.jpg）と、全体の画像（default.jpg）がある", () => {
    const dir = join(root, "apps/web/public/gacha/og");
    const missing = [...GACHA_ITEMS.map((it) => `${it.id}.jpg`), "default.jpg"].filter((f) => !existsSync(join(dir, f)));
    expect(missing).toEqual([]);
    // データにない番号の画像を残さない
    const ids = new Set(GACHA_ITEMS.map((it) => `${it.id}.jpg`));
    expect(readdirSync(dir).filter((f) => f !== "default.jpg" && !ids.has(f))).toEqual([]);
    // 1200×630 の JPEG で、1枚 100KB 以下（目安）
    for (const f of readdirSync(dir)) {
      const buf = readFileSync(join(dir, f));
      expect(jpegSize(buf), f).toEqual({ width: 1200, height: 630 });
      expect(buf.length, f).toBeLessThanOrEqual(100 * 1024);
    }
  });
});

describe("予算の表記", () => {
  it("表記は GACHA_BUDGET_LABELS の1か所（金額の上限を書く）", () => {
    expect(GACHA_BUDGET_LABELS).toEqual({ free: "無料", u500: "500円以内", u1000: "1,000円以内", u3000: "3,000円以内" });
    // packages/shared・apps/web・apps/api のソースのうち、表記の文字を書いているのは schemas/gacha.ts だけ
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.name === "node_modules" || d.name === "dist" ? [] : d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)],
      );
    const files = ["packages/shared/src", "apps/web/src", "apps/web/gacha", "apps/api/src"]
      .flatMap((d) => walk(join(root, d)))
      .filter((f) => /\.(ts|tsx|mjs)$/.test(f) && !/\.test\.tsx?$/.test(f));
    const found = files.filter((f) => /500円以内|1,000円以内|3,000円以内/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1));
    expect(found).toEqual(["packages/shared/src/schemas/gacha.ts"]);
  });
});

