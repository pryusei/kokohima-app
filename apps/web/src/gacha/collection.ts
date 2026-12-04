import { candidates, cryptoRandomInt, type Filters, type GachaItem } from "./model";
import type { GachaBudget } from "@kokohima/shared/gacha";

// 暇つぶしガチャ v3 の純粋な部分（docs/specs/T-90-gacha-v3.md）：図鑑・10連・デイリー当たり・排出率。
// ブラウザのストレージやネットワークには触れない（読み書きは app.ts が、入口の main.ts から渡された場所で行う）

/** 図鑑を置く名前（引いた結果の番号の配列。このブラウザにだけ残る） */
export const DEX_KEY = "kh_gacha_dex";

/** 図鑑の値を読む。番号として正しく、データにあるものだけ（壊れていれば空）。値は DOM に入れない */
export function parseDex(raw: string | null, items: readonly GachaItem[]): Set<number> {
  if (raw === null) return new Set();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return new Set();
  }
  if (!Array.isArray(value)) return new Set();
  const known = new Set(items.map((it) => it.id));
  return new Set(value.filter((v): v is number => typeof v === "number" && Number.isInteger(v) && known.has(v)));
}

export const serializeDex = (owned: ReadonlySet<number>) => JSON.stringify([...owned].sort((a, b) => a - b));

export type Tally = { owned: number; total: number };
export type DexProgress = Tally & { rare: Tally; solo: Tally; together: Tally; indoor: Tally; outdoor: Tally };

/** 図鑑の進み具合（外した結果は数えない）。カテゴリはレア・人数・場所 */
export function dexProgress(owned: ReadonlySet<number>, items: readonly GachaItem[]): DexProgress {
  const active = items.filter((it) => !it.retired);
  const tally = (f: (it: GachaItem) => boolean): Tally => {
    const all = active.filter(f);
    return { owned: all.filter((it) => owned.has(it.id)).length, total: all.length };
  };
  return {
    ...tally(() => true),
    rare: tally((it) => it.rare),
    solo: tally((it) => it.people === "solo"),
    together: tally((it) => it.people === "together"),
    indoor: tally((it) => it.place === "indoor"),
    outdoor: tally((it) => it.place === "outdoor"),
  };
}

/** 未所持の見出しの伏せ字（文字数だけ分かる。図鑑の1枚に1行で入るよう、最大8文字） */
export const maskTitle = (title: string) => "？".repeat(Math.min(Array.from(title).length, 8));

/** 10連の件数 */
export const TEN = 10;

/** 10連：条件に合うものから、同じ確率で10回（重なってもよい）。当てはまるものがなければ空 */
export function drawTen(
  items: readonly GachaItem[],
  f: Filters,
  budgets: readonly GachaBudget[],
  random: (n: number) => number = cryptoRandomInt,
): GachaItem[] {
  const pool = candidates(items, f, budgets);
  if (pool.length === 0) return [];
  return Array.from({ length: TEN }, () => pool[random(pool.length)] as GachaItem);
}

/** 10連の中で大きく見せる1件：今日の当たり → レア → 最初の新しい結果 → 最初の1件 */
export function headline(ten: readonly GachaItem[], owned: ReadonlySet<number>, dailyId: number | null): GachaItem | null {
  return ten.find((it) => it.id === dailyId) ?? ten.find((it) => it.rare) ?? ten.find((it) => !owned.has(it.id)) ?? ten[0] ?? null;
}

/** 日本時間の日付（YYYY-MM-DD） */
export const jstDay = (now: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date(now));

/** FNV-1a（32bit）。日付から、全員に同じ番号を決めるためだけに使う（暗号ではない） */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(text)) {
    h ^= c;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 今日の当たり：日本時間の日付をシードに、外した結果を除く中から1件（全員に同じ） */
export function dailyPick(items: readonly GachaItem[], day: string): GachaItem | null {
  const active = items.filter((it) => !it.retired);
  if (active.length === 0) return null;
  return active[fnv1a(`kokohima-gacha:${day}`) % active.length] ?? null;
}

/** 排出率（同じ確率で選ぶので、件数の割合）。百分率は小数1桁 */
export function rates(items: readonly GachaItem[]): { rare: Tally; normal: Tally; rarePercent: string; normalPercent: string } {
  const active = items.filter((it) => !it.retired);
  const rare = active.filter((it) => it.rare).length;
  const pct = (n: number) => (active.length === 0 ? "0.0" : ((n / active.length) * 100).toFixed(1));
  return {
    rare: { owned: rare, total: active.length },
    normal: { owned: active.length - rare, total: active.length },
    rarePercent: pct(rare),
    normalPercent: pct(active.length - rare),
  };
}
